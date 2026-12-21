/**
 * lib/customStreams.js
 * Quản lý kho phim & luồng phát tùy biến do Admin gán (Cloudflare R2, m3u8, MP4, Embed Iframe, Phim Chiếu Rạp)
 * Dữ liệu lưu vĩnh viễn trong data/custom_streams.json và đồng bộ in-memory siêu tốc
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'custom_streams.json');

let memoryStreams = {};
let isLoaded = false;
let persistInProgress = false;
let persistPending = false;
let persistPromise = null;

function ensureDataFile() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DATA_FILE)) {
        fs.writeFileSync(DATA_FILE, JSON.stringify({}, null, 2), 'utf8');
        memoryStreams = {};
        isLoaded = true;
    }
}

function loadData() {
    ensureDataFile();
    try {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        memoryStreams = JSON.parse(raw) || {};
        isLoaded = true;
    } catch (e) {
        console.error('[CustomStreams] Đọc file data lỗi, dùng bản sao bộ nhớ:', e.message);
        if (!memoryStreams) memoryStreams = {};
        isLoaded = true;
    }
    return memoryStreams;
}

function getMemoryStreams() {
    if (!isLoaded || !memoryStreams) {
        return loadData();
    }
    return memoryStreams;
}

async function flushPersistToDisk() {
    if (persistInProgress) {
        persistPending = true;
        return persistPromise;
    }
    persistInProgress = true;
    persistPromise = (async () => {
        do {
            persistPending = false;
            const snapshot = JSON.stringify(memoryStreams || {}, null, 2);
            const tmpPath = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
            try {
                await fsp.mkdir(DATA_DIR, { recursive: true });
                await fsp.writeFile(tmpPath, snapshot, 'utf8');
                await fsp.rename(tmpPath, DATA_FILE);
            } catch (e) {
                try { await fsp.unlink(tmpPath); } catch (_) {}
                console.error('[CustomStreams] Lưu file data async lỗi:', e.message);
            }
        } while (persistPending);
    })().finally(() => {
        persistInProgress = false;
        persistPromise = null;
    });
    return persistPromise;
}

function persistCustomStreamsToMongo(snapshot) {
    setImmediate(async () => {
        try {
            const SiteSetting = require('../models/SiteSetting');
            if (!SiteSetting?.db || SiteSetting.db.readyState !== 1) return;
            await SiteSetting.findOneAndUpdate(
                { key: 'custom_streams_state' },
                { $set: { key: 'custom_streams_state', value: snapshot || {} } },
                { upsert: true, returnDocument: 'after' }
            ).maxTimeMS(5000);
        } catch (e) {
            console.warn('[CustomStreams] Lưu MongoDB lỗi:', e.message);
        }
        try {
            const tvFleet = require('./tvFleet.service');
            if (typeof tvFleet.publishCatalogCacheInvalidation === 'function') {
                tvFleet.publishCatalogCacheInvalidation({ scope: 'custom_streams' });
            }
        } catch (_) {}
    });
}

function getEntryTimestampMs(entry) {
    if (!entry || typeof entry !== 'object') return 0;
    const raw = entry.updated_at ?? entry.created_at ?? 0;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string' && raw.trim()) {
        const num = Number(raw);
        if (Number.isFinite(num)) return num;
        const parsed = Date.parse(raw);
        if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
}

function mergeCustomStreamsNonDestructive(localObj, cloudObj) {
    const local = (localObj && typeof localObj === 'object') ? localObj : {};
    const cloud = (cloudObj && typeof cloudObj === 'object') ? cloudObj : {};
    const merged = {};
    let cloudNeedsUpdate = false;
    let localNeedsUpdate = false;

    const allSlugs = new Set([...Object.keys(cloud), ...Object.keys(local)]);
    for (const slug of allSlugs) {
        const lItem = local[slug];
        const cItem = cloud[slug];
        if (lItem && !cItem) {
            // Preserve local-only custom stream (e.g. VPS #1 R2 movies not yet in Atlas)
            merged[slug] = lItem;
            cloudNeedsUpdate = true;
        } else if (!lItem && cItem) {
            merged[slug] = cItem;
            localNeedsUpdate = true;
        } else if (lItem && cItem) {
            const lTs = getEntryTimestampMs(lItem);
            const cTs = getEntryTimestampMs(cItem);
            if (cTs > lTs) {
                merged[slug] = cItem;
                localNeedsUpdate = true;
            } else {
                merged[slug] = lItem;
                if (lTs > cTs) {
                    cloudNeedsUpdate = true;
                }
            }
        }
    }

    return { merged, cloudNeedsUpdate, localNeedsUpdate };
}

async function syncWithDatabase({ forceFromCloud = false } = {}) {
    try {
        const SiteSetting = require('../models/SiteSetting');
        if (!SiteSetting?.db || SiteSetting.db.readyState !== 1) return getMemoryStreams();
        const doc = await SiteSetting.findOne({ key: 'custom_streams_state' }).maxTimeMS(5000).lean();
        const hasCloudDoc = Boolean(doc && doc.value && typeof doc.value === 'object' && Object.keys(doc.value).length > 0);
        const isReplicaOrForced = process.env.TV_NODE_ROLE === 'tv-api' || Boolean(forceFromCloud);

        if (hasCloudDoc) {
            if (isReplicaOrForced) {
                memoryStreams = doc.value;
                isLoaded = true;
                return memoryStreams;
            }

            // Primary node: non-destructive union-merge so local disk R2 movies (e.g. me-min) are NEVER wiped by stale cloud docs
            const local = getMemoryStreams();
            const { merged, cloudNeedsUpdate, localNeedsUpdate } = mergeCustomStreamsNonDestructive(local, doc.value);
            memoryStreams = merged;
            isLoaded = true;

            if (localNeedsUpdate) {
                flushPersistToDisk().catch(() => {});
            }
            if (cloudNeedsUpdate) {
                await SiteSetting.findOneAndUpdate(
                    { key: 'custom_streams_state' },
                    { $set: { key: 'custom_streams_state', value: merged } },
                    { upsert: true, returnDocument: 'after' }
                ).maxTimeMS(5000);
                try {
                    const tvFleet = require('./tvFleet.service');
                    if (typeof tvFleet.publishCatalogCacheInvalidation === 'function') {
                        tvFleet.publishCatalogCacheInvalidation({ scope: 'custom_streams' });
                    }
                } catch (_) {}
                console.log(`[CustomStreams] Non-destructive sync: merged ${Object.keys(merged).length} entries back to MongoDB`);
            }
            return memoryStreams;
        }

        const local = getMemoryStreams();
        if (process.env.TV_NODE_ROLE !== 'tv-api' && local && Object.keys(local).length > 0) {
            await SiteSetting.findOneAndUpdate(
                { key: 'custom_streams_state' },
                { $setOnInsert: { key: 'custom_streams_state', value: local } },
                { upsert: true }
            ).maxTimeMS(5000);
        }
        return local;
    } catch (e) {
        console.warn('[CustomStreams] Sync MongoDB lỗi:', e.message);
        return getMemoryStreams();
    }
}

function saveData(data) {
    memoryStreams = data || {};
    isLoaded = true;
    flushPersistToDisk().catch(() => {});
    persistCustomStreamsToMongo(memoryStreams);
    return true;
}

function normalizeSearchText(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// Khởi tạo nạp dữ liệu
loadData();

function cleanSlug(slug) {
    if (!slug) return '';
    return String(slug).toLowerCase().trim();
}

/**
 * Chuẩn hóa URL luồng phát: xóa khoảng trắng và dấu "/" thừa ngay sau đuôi media (.m3u8/, .mp4/, ...)
 * (VD: https://video.twimg.com/.../08NgWqwOtYcsjW8F.m3u8/ -> .../08NgWqwOtYcsjW8F.m3u8)
 */
function sanitizeStreamUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    return rawUrl.trim().replace(/\.(m3u8|mp4|webm|m4v|mov|mkv)\/+($|[?#])/i, '.$1$2');
}

const DIRECT_CLIENT_HLS_HOST_RE = /(?:^|\.)(?:kvp\d+\.(?:com|net|xyz|vip|cc)|kkphimplayer\d*\.(?:com|net|vip|cc)|phim1280\.tv|streamvsmov\.com|vsmov\.com)$/i;

/**
 * Các CDN HLS công khai hỗ trợ CORS (*) nhưng chặn IP datacenter/VPS (trả 503/403 khi VPS tự fetch).
 * Giữ nguyên URL gốc thay vì bọc qua /api/stream/... để trình duyệt tự tải hoặc tăng tốc qua Asia Edge Proxy (hls.aphim.store).
 */
function isDirectClientHlsUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    if (!/\.m3u8(\?|#|$)/i.test(rawUrl)) return false;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        return DIRECT_CLIENT_HLS_HOST_RE.test(parsed.hostname.toLowerCase());
    } catch (_) {
        return false;
    }
}

function maskEpisodes(slug, episodes = []) {
    if (!Array.isArray(episodes)) return [];
    return episodes.map((server, sIdx) => ({
        ...server,
        server_data: Array.isArray(server.server_data) ? server.server_data.map(ep => {
            const m3u8 = sanitizeStreamUrl(ep.link_m3u8 || '');
            const embed = sanitizeStreamUrl(ep.link_embed || '');
            // Link không muốn mask (vd: m3u8 từ pool host/KVP/KKPhim/VSMov cần trình duyệt tự fetch hoặc đi qua Asia Edge Proxy, tránh VPS bị chặn 503)
            if (ep.no_mask || isDirectClientHlsUrl(m3u8)) {
                return { ...ep, link_m3u8: m3u8, link_embed: embed };
            }
            // Chỉ che giấu link file trực tiếp (mp4/m3u8/webm...); link iframe embed (vidsrc, playembed...) giữ nguyên
            const isDirectFile = Boolean(m3u8) || /\.(mp4|m3u8|webm|m4v|mov|mkv)(\?|#|$)/i.test(embed);
            if (!isDirectFile) {
                return { ...ep, link_m3u8: m3u8, link_embed: embed };
            }
            const realLink = m3u8 || embed;
            const ext = /\.m3u8(\b|\?|#|$)/i.test(realLink) ? '.m3u8' : (/\.webm(\b|\?|#|$)/i.test(realLink) ? '.webm' : '.mp4');
            const epSlug = ep.slug || 'tap-full';
            // Phân biệt nhiều server tùy biến dùng chung slug tập (vd: ?sv=1, ?sv=2) để Stream Gateway trả đúng nguồn
            const svQuery = sIdx > 0 ? `?sv=${sIdx}` : '';
            const maskedUrl = `/api/stream/${slug}/${epSlug}${ext}${svQuery}`;
            return {
                ...ep,
                link_m3u8: maskedUrl,
                link_embed: maskedUrl,
                is_secure_proxy: true
            };
        }) : []
    }));
}

/**
 * Chuẩn hóa URL luồng phát để chống trùng server giữa bản custom và API
 * (vd: .../S3W2ouOd/3500kb/hls/index.m3u8 và .../S3W2ouOd/index.m3u8 -> cùng khóa)
 */
function normalizeStreamUrlKey(rawUrl) {
    const cleaned = sanitizeStreamUrl(rawUrl || '');
    if (!cleaned) return '';
    try {
        const parsed = new URL(cleaned, 'https://aphim.store');
        let pathname = parsed.pathname
            .replace(/\/+/g, '/')
            .replace(/\/\d+kb\/hls\/index\.m3u8$/i, '/index.m3u8')
            .replace(/\/index\.m3u8$/i, '/index.m3u8')
            .replace(/\/+$/, '');
        // Giữ query sv cho link /api/stream nội bộ (bỏ hostname để đồng nhất localhost và aphim.store)
        if (pathname.startsWith('/api/stream/')) {
            const sv = parsed.searchParams.get('sv');
            return `${pathname.toLowerCase()}${sv ? `?sv=${sv}` : ''}`;
        }
        return `${parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.hostname.toLowerCase() : ''}${pathname.toLowerCase()}`;
    } catch (_) {
        return cleaned.toLowerCase().replace(/\/\d+kb\/hls\/index\.m3u8$/i, '/index.m3u8').replace(/\/+$/, '');
    }
}

/**
 * Trả về slug API đích nếu bản custom này đã được khai báo gộp (alias / redirect 301).
 * Theo dõi chuỗi tối đa 3 cấp để tránh vòng lặp.
 */
function getCanonicalSlug(slug) {
    let cur = cleanSlug(slug);
    if (!cur) return null;
    const data = getMemoryStreams();
    const visited = new Set([cur]);
    let target = null;
    for (let i = 0; i < 3; i++) {
        const item = data[cur];
        const next = cleanSlug(item && (item.canonical_slug || item.alias_of));
        if (!next || next === cur || visited.has(next)) break;
        visited.add(next);
        target = next;
        cur = next;
    }
    return target;
}

/**
 * Kiểm tra bản custom có phải bản alias đã gộp về slug API khác hay không
 */
function isAliasEntry(item) {
    if (!item || typeof item !== 'object') return false;
    const target = cleanSlug(item.canonical_slug || item.alias_of);
    const own = cleanSlug(item.slug);
    return Boolean(target && target !== own);
}

/**
 * Lấy danh sách các bản custom đang gộp về canonicalSlug
 */
function getAliasEntriesFor(canonicalSlug, mask = true) {
    const target = cleanSlug(canonicalSlug);
    if (!target) return [];
    const data = getMemoryStreams();
    const list = [];
    for (const item of Object.values(data)) {
        if (!item || !isAliasEntry(item)) continue;
        if (getCanonicalSlug(item.slug) === target) {
            list.push(mask ? {
                ...item,
                is_custom: true,
                episodes: maskEpisodes(item.slug, item.episodes)
            } : item);
        }
    }
    return list;
}

/**
 * Nhận diện nhà cung cấp nguồn phát (KKPhim, VSMov, OPhim, NguonC, SofaFlix, R2, Link riêng)
 */
function detectSourceProvider(server) {
    const sName = String((server && (server.original_server_name || server.server_name)) || '').toLowerCase();
    const ep0 = (server && Array.isArray(server.server_data) && server.server_data[0]) || {};
    const urlStr = `${ep0.link_m3u8 || ''} ${ep0.link_embed || ''}`.toLowerCase();

    if (server && server.is_custom) {
        if (urlStr.includes('.r2.dev') || urlStr.includes('r2.cloudflarestorage')) {
            return { key: 'r2', label: 'Cloudflare R2' };
        }
        return { key: 'custom', label: 'Link riêng (Admin)' };
    }
    if (urlStr.includes('.r2.dev') || urlStr.includes('r2.cloudflarestorage')) {
        return { key: 'r2', label: 'Cloudflare R2' };
    }
    if (urlStr.includes('streamvsmov.com') || urlStr.includes('vsmov.com') || sName.includes('vsmov')) {
        return { key: 'vsmov', label: 'VSMov' };
    }
    if (urlStr.includes('kvp') || urlStr.includes('kkphim') || urlStr.includes('phim1280.tv') || sName.includes('kkphim')) {
        return { key: 'kkphim', label: 'KKPhim' };
    }
    if (urlStr.includes('ophim') || sName.includes('ophim')) {
        return { key: 'ophim', label: 'OPhim' };
    }
    if (urlStr.includes('nguonc') || sName.includes('nguonc')) {
        return { key: 'nguonc', label: 'NguonC' };
    }
    if (urlStr.includes('sofaflix') || sName.includes('sofaflix')) {
        return { key: 'sofaflix', label: 'SofaFlix' };
    }
    if (urlStr.includes('/api/stream/')) {
        return { key: 'custom', label: 'Link riêng (Admin)' };
    }
    return { key: 'other', label: 'API Khác' };
}

/**
 * Chuẩn hóa danh sách server tùy biến (gồm cả bản custom trực tiếp merge_with_api và các bản alias stub còn sót)
 * gộp vào danh sách episodes của slug API gốc, chống trùng URL tuyệt đối (idempotent).
 */
function mergeCustomServerList(targetSlug, baseEpisodes = [], rawItems = []) {
    const base = Array.isArray(baseEpisodes) ? baseEpisodes : [];
    if (!Array.isArray(rawItems) || rawItems.length === 0) return base;

    const existingUrlKeys = new Set();
    const existingServerNames = new Set();
    for (const srv of base) {
        if (!srv) continue;
        const sKey = String(srv.original_server_name || srv.server_name || '').trim().toLowerCase();
        if (sKey) existingServerNames.add(sKey);
        const data = Array.isArray(srv.server_data) ? srv.server_data : [];
        for (const ep of data) {
            if (!ep) continue;
            const k1 = normalizeStreamUrlKey(ep.link_m3u8);
            const k2 = normalizeStreamUrlKey(ep.link_embed);
            if (k1) existingUrlKeys.add(k1);
            if (k2) existingUrlKeys.add(k2);
        }
    }

    const firstExtras = [];
    const backupExtras = [];
    for (const rawItem of rawItems) {
        if (!rawItem || !Array.isArray(rawItem.episodes) || rawItem.episodes.length === 0) continue;
        const itemPriority = rawItem.alias_priority === 'backup' ? 'backup' : 'first';
        const maskedServers = maskEpisodes(rawItem.slug, rawItem.episodes);
        for (let i = 0; i < rawItem.episodes.length; i++) {
            const rawSrv = rawItem.episodes[i];
            const maskedSrv = maskedServers[i];
            if (!rawSrv || !maskedSrv || !Array.isArray(rawSrv.server_data)) continue;

            const uniqueMaskedData = [];
            for (let j = 0; j < rawSrv.server_data.length; j++) {
                const rawEp = rawSrv.server_data[j];
                const maskedEp = maskedSrv.server_data?.[j];
                if (!rawEp || !maskedEp) continue;
                const k1 = normalizeStreamUrlKey(rawEp.link_m3u8);
                const k2 = normalizeStreamUrlKey(rawEp.link_embed);
                const m1 = normalizeStreamUrlKey(maskedEp.link_m3u8);
                const m2 = normalizeStreamUrlKey(maskedEp.link_embed);
                const keysToCheck = [k1, k2, m1, m2].filter(Boolean);
                if (keysToCheck.some(k => existingUrlKeys.has(k))) continue;
                keysToCheck.forEach(k => existingUrlKeys.add(k));
                uniqueMaskedData.push(maskedEp);
            }
            if (uniqueMaskedData.length === 0) continue;

            let label = String(rawSrv.server_name || 'APhim VIP (Link riêng)').trim();
            if (existingServerNames.has(label.toLowerCase())) {
                label = `${label} (VIP)`;
            }
            existingServerNames.add(label.toLowerCase());

            const extraServer = {
                ...maskedSrv,
                server_name: label,
                original_server_name: label,
                is_custom: true,
                alias_priority: itemPriority,
                from_alias_slug: rawItem.slug !== targetSlug ? rawItem.slug : undefined,
                server_data: uniqueMaskedData
            };
            if (!extraServer.from_alias_slug) delete extraServer.from_alias_slug;

            if (itemPriority === 'backup') {
                backupExtras.push(extraServer);
            } else {
                firstExtras.push(extraServer);
            }
        }
    }

    if (firstExtras.length === 0 && backupExtras.length === 0) return base;
    return [...firstExtras, ...base, ...backupExtras];
}

/**
 * Gộp các máy chủ KHÔNG trùng URL từ:
 * 1) Chính bản custom có merge_with_api=true của canonicalSlug
 * 2) Các bản custom alias khác đang trỏ canonical_slug về canonicalSlug
 */
function mergeAliasEpisodes(canonicalSlug, baseEpisodes = []) {
    const target = cleanSlug(canonicalSlug);
    const base = Array.isArray(baseEpisodes) ? baseEpisodes : [];
    if (!target) return base;

    const data = getMemoryStreams();
    const own = data[target];
    const itemsToMerge = [];
    if (own && own.merge_with_api && Array.isArray(own.episodes) && own.episodes.length > 0) {
        itemsToMerge.push(own);
    }
    const rawAliases = getAliasEntriesFor(target, false);
    for (const a of rawAliases) {
        if (Array.isArray(a.episodes) && a.episodes.length > 0) {
            itemsToMerge.push(a);
        }
    }
    if (itemsToMerge.length === 0) return base;
    return mergeCustomServerList(target, base, itemsToMerge);
}

/**
 * Áp dụng lựa chọn nguồn phát mặc định (default_source) của Admin cho một phim:
 * - 'auto' hoặc rỗng -> giữ nguyên thứ tự
 * - 'url:<normalized_key>' -> đẩy đúng máy chủ có URL khớp lên vị trí #0
 * - 'provider:<kkphim|vsmov|ophim|nguonc|sofaflix|r2|custom>' -> đẩy máy chủ thuộc nguồn API đó lên vị trí #0
 */
function applyDefaultSourcePreference(slug, episodes = []) {
    const s = cleanSlug(slug);
    const list = Array.isArray(episodes) ? episodes : [];
    if (!s || list.length <= 1) return list;

    const data = getMemoryStreams();
    const own = data[s];
    let pref = String((own && own.default_source) || '').trim().toLowerCase();
    if (!pref || pref === 'auto') return list;

    let matchedIdx = -1;
    if (pref.startsWith('url:')) {
        const targetKey = pref.slice(4);
        matchedIdx = list.findIndex((srv) => {
            if (!srv || !Array.isArray(srv.server_data)) return false;
            return srv.server_data.some(ep => {
                const k1 = normalizeStreamUrlKey(ep && ep.link_m3u8);
                const k2 = normalizeStreamUrlKey(ep && ep.link_embed);
                return k1 === targetKey || k2 === targetKey;
            });
        });
        // Nếu URL là link custom đã mask (/api/stream/:slug/:ep), so chéo với raw URL thật trong data[s]
        if (matchedIdx < 0 && own && Array.isArray(own.episodes)) {
            const rawIdx = own.episodes.findIndex((srv) =>
                Array.isArray(srv?.server_data) && srv.server_data.some(ep =>
                    normalizeStreamUrlKey(ep?.link_m3u8) === targetKey || normalizeStreamUrlKey(ep?.link_embed) === targetKey
                )
            );
            if (rawIdx >= 0) {
                const maskedSrv = maskEpisodes(s, [own.episodes[rawIdx]])[0];
                const maskedEp = maskedSrv?.server_data?.[0];
                const mk = normalizeStreamUrlKey(maskedEp?.link_m3u8) || normalizeStreamUrlKey(maskedEp?.link_embed);
                if (mk) {
                    matchedIdx = list.findIndex((srv) =>
                        Array.isArray(srv?.server_data) && srv.server_data.some(ep =>
                            normalizeStreamUrlKey(ep?.link_m3u8) === mk || normalizeStreamUrlKey(ep?.link_embed) === mk
                        )
                    );
                }
            }
        }
    } else if (pref.startsWith('provider:')) {
        const targetProv = pref.slice(9);
        matchedIdx = list.findIndex((srv) => detectSourceProvider(srv).key === targetProv);
    }

    if (matchedIdx < 0) return list;
    const chosen = { ...list[matchedIdx], is_admin_default: true };
    const others = [
        ...list.slice(0, matchedIdx),
        ...list.slice(matchedIdx + 1)
    ].map(srv => (srv && srv.is_admin_default ? { ...srv, is_admin_default: false } : srv));
    return [chosen, ...others];
}

/**
 * Chuyển (dời) toàn bộ Danh sách luồng phát từ slug cũ (aliasSlug) sang slug API mới (canonicalSlug)
 * với cờ merge_with_api=true (giữ metadata TMDB/API + gộp luồng phát API + luồng riêng Admin),
 * đồng thời giữ lại bản aliasSlug rỗng episodes làm 301 redirect stub vĩnh viễn.
 */
function migrateAliasStreamsToCanonical(aliasSlug, canonicalSlug) {
    const src = cleanSlug(aliasSlug);
    const dst = cleanSlug(canonicalSlug);
    if (!src || !dst || src === dst) return { migrated: false, movedCount: 0 };

    const data = getMemoryStreams();
    const srcItem = data[src];
    if (!srcItem || !Array.isArray(srcItem.episodes) || srcItem.episodes.length === 0) {
        return { migrated: false, movedCount: 0 };
    }

    const existingDst = data[dst] || {};
    const dstEpisodes = Array.isArray(existingDst.episodes) ? [...existingDst.episodes] : [];
    const seenKeys = new Set();
    for (const srv of dstEpisodes) {
        for (const ep of (srv?.server_data || [])) {
            const k1 = normalizeStreamUrlKey(ep?.link_m3u8);
            const k2 = normalizeStreamUrlKey(ep?.link_embed);
            if (k1) seenKeys.add(k1);
            if (k2) seenKeys.add(k2);
        }
    }

    let movedCount = 0;
    for (const srv of srcItem.episodes) {
        if (!srv || !Array.isArray(srv.server_data)) continue;
        const uniqueEps = srv.server_data.filter(ep => {
            if (!ep) return false;
            const k1 = normalizeStreamUrlKey(ep.link_m3u8);
            const k2 = normalizeStreamUrlKey(ep.link_embed);
            const keys = [k1, k2].filter(Boolean);
            if (keys.length === 0) return false;
            if (keys.some(k => seenKeys.has(k))) return false;
            keys.forEach(k => seenKeys.add(k));
            return true;
        });
        if (uniqueEps.length > 0) {
            dstEpisodes.push({
                server_name: srv.server_name || `Link riêng #${dstEpisodes.length + 1}`,
                server_data: uniqueEps
            });
            movedCount += 1;
        }
    }

    const now = Date.now();
    data[dst] = {
        ...existingDst,
        slug: dst,
        name: existingDst.name || srcItem.name || dst,
        origin_name: existingDst.origin_name || srcItem.origin_name || '',
        year: existingDst.year || srcItem.year || new Date().getFullYear(),
        quality: existingDst.quality || srcItem.quality || 'Full HD',
        lang: existingDst.lang || srcItem.lang || 'Vietsub',
        thumb_url: existingDst.thumb_url || srcItem.thumb_url || '',
        poster_url: existingDst.poster_url || srcItem.poster_url || '',
        content: existingDst.content || srcItem.content || '',
        category: existingDst.category || srcItem.category || ['Phim Chiếu Rạp'],
        country: existingDst.country || srcItem.country || ['Quốc Tế'],
        type: existingDst.type || srcItem.type || 'single',
        merge_with_api: true,
        alias_priority: existingDst.alias_priority || srcItem.alias_priority || 'first',
        default_source: existingDst.default_source || (srcItem.alias_priority === 'backup' ? 'provider:kkphim' : 'auto'),
        migrated_from_slugs: Array.from(new Set([...(Array.isArray(existingDst.migrated_from_slugs) ? existingDst.migrated_from_slugs : []), src])),
        episodes: dstEpisodes,
        created_at: existingDst.created_at || srcItem.created_at || now,
        updated_at: now
    };

    // Giữ lại bản slug cũ rỗng episodes làm stub redirect 301 vĩnh viễn + đồng bộ Atlas an toàn
    data[src] = {
        ...srcItem,
        canonical_slug: dst,
        episodes: [],
        migrated_at: now,
        updated_at: now
    };

    saveData(data);
    return { migrated: true, movedCount, targetItem: data[dst] };
}

/**
 * Lấy tất cả custom streams từ RAM (0ms, không đọc đĩa đồng bộ)
 * @param {boolean} mask Che giấu URL gốc (mặc định: true, false khi gọi trong Admin)
 * @param {object} [options]
 * @param {boolean} [options.excludeAliases] Loại bỏ bản đã gộp về canonical_slug (mặc định = mask)
 */
function getAll(mask = true, options = {}) {
    const excludeAliases = options && typeof options.excludeAliases === 'boolean'
        ? options.excludeAliases
        : Boolean(mask);
    const data = getMemoryStreams();
    const items = Object.values(data).filter(item => item && (!excludeAliases || !isAliasEntry(item)));
    if (!mask) return items;
    return items.map(item => ({
        ...item,
        is_custom: true,
        episodes: maskEpisodes(item.slug, item.episodes)
    }));
}

/**
 * Tìm kiếm custom streams trong RAM theo từ khóa (hỗ trợ tiếng Việt có dấu / không dấu)
 * @param {string} query
 * @param {boolean} mask
 * @param {object} [options]
 */
function searchStreams(query, mask = true, options = {}) {
    const excludeAliases = options && typeof options.excludeAliases === 'boolean'
        ? options.excludeAliases
        : Boolean(mask);
    const qRaw = String(query || '').trim();
    if (!qRaw) return getAll(mask, { excludeAliases });
    const qNorm = normalizeSearchText(qRaw);
    const qLower = qRaw.toLowerCase();
    const data = getMemoryStreams();
    const matches = [];

    for (const item of Object.values(data)) {
        if (!item) continue;
        if (excludeAliases && isAliasEntry(item)) continue;
        const nameLower = String(item.name || '').toLowerCase();
        const originLower = String(item.origin_name || '').toLowerCase();
        const slugLower = String(item.slug || '').toLowerCase();
        const catStr = Array.isArray(item.category) ? item.category.join(' ') : String(item.category || '');
        const matched = nameLower.includes(qLower)
            || originLower.includes(qLower)
            || slugLower.includes(qLower)
            || (qNorm && (
                normalizeSearchText(item.name).includes(qNorm)
                || normalizeSearchText(item.origin_name).includes(qNorm)
                || normalizeSearchText(item.slug).includes(qNorm)
                || normalizeSearchText(catStr).includes(qNorm)
            ));
        if (matched) {
            matches.push(mask ? {
                ...item,
                is_custom: true,
                episodes: maskEpisodes(item.slug, item.episodes)
            } : item);
        }
    }
    return matches;
}

/**
 * Lấy theo slug từ RAM (0ms, không đọc đĩa đồng bộ)
 * @param {string} slug
 * @param {boolean} mask Che giấu URL gốc (mặc định: true, false khi gọi trong Admin)
 */
function getBySlug(slug, mask = true) {
    const s = cleanSlug(slug);
    if (!s) return null;
    const data = getMemoryStreams();
    const item = data[s];
    if (!item) return null;
    if (!mask) return item;

    return {
        ...item,
        is_custom: true,
        episodes: maskEpisodes(s, item.episodes)
    };
}

/**
 * Tìm link stream phù hợp bên trong 1 server cụ thể
 */
function findUrlInServer(server, cleanEp) {
    if (!server || !Array.isArray(server.server_data)) return null;
    if (!cleanEp || cleanEp === 'tap-full' || cleanEp === 'full') {
        const first = server.server_data[0];
        if (first && (first.link_m3u8 || first.link_embed)) {
            return sanitizeStreamUrl(first.link_m3u8 || first.link_embed);
        }
    }
    const found = server.server_data.find(ep => {
        const epS = (ep.slug || '').toLowerCase();
        const epN = (ep.name || '').toLowerCase();
        return epS === cleanEp || epS === `tap-${cleanEp}` || epS.replace(/^tap-/, '') === cleanEp.replace(/^tap-/, '') || epN === cleanEp;
    });
    if (found && (found.link_m3u8 || found.link_embed)) {
        return sanitizeStreamUrl(found.link_m3u8 || found.link_embed);
    }
    return null;
}

/**
 * Lấy URL phát thật từ server nội bộ (dùng cho Stream Proxy — tra cứu RAM 0ms)
 */
function getRealStreamUrl(slug, epSlug = '', serverIdx = null) {
    const s = cleanSlug(slug);
    if (!s) return null;
    const data = getMemoryStreams();
    const item = data[s];
    if (!item || !Array.isArray(item.episodes) || item.episodes.length === 0) return null;

    const cleanEp = (epSlug || '').toLowerCase().trim();

    // Ưu tiên đúng server chỉ định qua ?sv=idx (hỗ trợ phim có nhiều server R2/CDN)
    if (Number.isInteger(serverIdx) && serverIdx >= 0 && item.episodes[serverIdx]) {
        const targeted = findUrlInServer(item.episodes[serverIdx], cleanEp);
        if (targeted) return targeted;
    }

    // Duyệt qua các server để tìm tập khớp
    for (const server of item.episodes) {
        const matched = findUrlInServer(server, cleanEp);
        if (matched) return matched;
    }

    // Fallback: lấy tập đầu tiên của server đầu tiên
    const fallbackEp = item.episodes[0]?.server_data?.[0];
    return fallbackEp?.link_m3u8 || fallbackEp?.link_embed || null;
}

/**
 * Kiểm tra xem phim có custom stream không
 */
function has(slug) {
    const s = cleanSlug(slug);
    if (!s) return false;
    const data = getMemoryStreams();
    return Boolean(data[s] && data[s].episodes && data[s].episodes.length > 0);
}

/**
 * Lưu hoặc cập nhật link stream cho phim
 * @param {string} slug
 * @param {object} payload
 */
function saveStream(slug, payload = {}) {
    const s = cleanSlug(slug || payload.slug);
    if (!s) throw new Error('Slug phim không hợp lệ');

    const data = getMemoryStreams();
    const existing = data[s] || {};

    let formattedEpisodes = [];

    // Nếu truyền episodes dạng cấu trúc chuẩn
    if (Array.isArray(payload.episodes) && payload.episodes.length > 0) {
        formattedEpisodes = payload.episodes.map((server, idx) => ({
            server_name: server.server_name || (idx === 0 ? 'APhim VIP Server' : `Nguồn Dự Phòng #${idx + 1}`),
            server_data: Array.isArray(server.server_data) ? server.server_data.map((ep, eIdx) => {
                let m3u8Clean = sanitizeStreamUrl(ep.link_m3u8 || '');
                let embedClean = sanitizeStreamUrl(ep.link_embed || '');
                // Nếu admin dán nhầm link trực tiếp .m3u8 / .mp4 vào ô Embed trong khi ô Stream trống -> tự đưa sang link_m3u8
                if (!m3u8Clean && embedClean && /\.(m3u8|mp4|webm|m4v)(\?|#|$)/i.test(embedClean)) {
                    m3u8Clean = embedClean;
                    embedClean = '';
                }
                const entry = {
                    name: ep.name || (server.server_data.length === 1 ? 'Full' : `Tập ${eIdx + 1}`),
                    slug: ep.slug || (server.server_data.length === 1 ? 'tap-full' : `tap-${eIdx + 1}`),
                    link_m3u8: m3u8Clean,
                    link_embed: embedClean
                };
                if (ep.no_mask) entry.no_mask = true;
                if (Array.isArray(ep.subtitles) && ep.subtitles.length > 0) entry.subtitles = ep.subtitles;
                return entry;
            }) : []
        }));
    } else {
        // Nếu truyền trực tiếp link_m3u8 hoặc link_embed dạng đơn giản
        let m3u8 = sanitizeStreamUrl(payload.link_m3u8 || '');
        let embed = sanitizeStreamUrl(payload.link_embed || '');
        if (!m3u8 && embed && /\.(m3u8|mp4|webm|m4v)(\?|#|$)/i.test(embed)) {
            m3u8 = embed;
            embed = '';
        }

        if (m3u8 || embed) {
            formattedEpisodes = [
                {
                    server_name: payload.server_name || 'APhim VIP Server (R2 / CDN Bản Đẹp)',
                    server_data: [
                        {
                            name: payload.episode_name || 'Full',
                            slug: payload.episode_slug || 'tap-full',
                            link_m3u8: m3u8,
                            link_embed: embed
                        }
                    ]
                }
            ];
        }
    }

    const rawCanonical = payload.canonical_slug !== undefined
        ? cleanSlug(payload.canonical_slug)
        : cleanSlug(existing.canonical_slug || '');
    const normalizedCanonical = (rawCanonical && rawCanonical !== s) ? rawCanonical : '';
    const rawPriority = payload.alias_priority !== undefined
        ? String(payload.alias_priority || '').trim().toLowerCase()
        : String(existing.alias_priority || '').trim().toLowerCase();
    const normalizedAliasPriority = rawPriority === 'backup' ? 'backup' : '';
    const mergeWithApi = payload.merge_with_api !== undefined
        ? Boolean(payload.merge_with_api)
        : Boolean(existing.merge_with_api);
    const defaultSource = payload.default_source !== undefined
        ? String(payload.default_source || '').trim().toLowerCase()
        : String(existing.default_source || '').trim().toLowerCase();

    const item = {
        slug: s,
        name: payload.name || existing.name || s,
        origin_name: payload.origin_name || existing.origin_name || '',
        year: payload.year || existing.year || new Date().getFullYear(),
        quality: payload.quality || existing.quality || 'Bản Đẹp Rạp (Full HD)',
        lang: payload.lang || existing.lang || 'Vietsub / Thuyết Minh',
        thumb_url: payload.thumb_url || existing.thumb_url || '',
        poster_url: payload.poster_url || existing.poster_url || payload.thumb_url || existing.thumb_url || '',
        content: payload.content || existing.content || `Phim ${payload.name || s} bản đẹp sắc nét đã được cập nhật luồng phát tốc độ cao.`,
        category: payload.category || existing.category || ['Phim Chiếu Rạp'],
        country: payload.country || existing.country || ['Việt Nam'],
        type: payload.type || existing.type || 'single',
        ...(normalizedCanonical ? { canonical_slug: normalizedCanonical } : {}),
        ...(normalizedCanonical && normalizedAliasPriority === 'backup' ? { alias_priority: 'backup' } : {}),
        ...(mergeWithApi ? { merge_with_api: true } : {}),
        ...(defaultSource && defaultSource !== 'auto' ? { default_source: defaultSource } : {}),
        ...(Array.isArray(existing.migrated_from_slugs) && existing.migrated_from_slugs.length > 0 ? { migrated_from_slugs: existing.migrated_from_slugs } : {}),
        ...(payload.time || existing.time ? { time: payload.time || existing.time } : {}),
        ...(payload.trailer_url || existing.trailer_url ? { trailer_url: payload.trailer_url || existing.trailer_url } : {}),
        episodes: formattedEpisodes,
        created_at: existing.created_at || Date.now(),
        updated_at: Date.now()
    };

    data[s] = item;
    saveData(data);
    return item;
}

/**
 * Xóa custom stream
 */
function deleteStream(slug) {
    const s = cleanSlug(slug);
    if (!s) return false;
    const data = getMemoryStreams();
    if (data[s]) {
        delete data[s];
        saveData(data);
        return true;
    }
    return false;
}

module.exports = {
    getAll,
    getBySlug,
    getCanonicalSlug,
    getAliasEntriesFor,
    isAliasEntry,
    mergeAliasEpisodes,
    applyDefaultSourcePreference,
    migrateAliasStreamsToCanonical,
    detectSourceProvider,
    normalizeStreamUrlKey,
    getRealStreamUrl,
    searchStreams,
    has,
    saveStream,
    deleteStream,
    reloadData: loadData,
    syncWithDatabase,
    flushPersist: () => persistPromise || Promise.resolve()
};

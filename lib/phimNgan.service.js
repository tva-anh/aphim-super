/**
 * lib/phimNgan.service.js
 * 🎬 APhim Short Drama (Phim Ngắn) Service — Zero-Burden Split Store & 100% Real Vietsub/Dub Engine
 *
 * Kiến trúc tách kho (Split Storage v2):
 * - RAM chỉ nạp metadata nhẹ `data/phim_ngan_index.json` (< 2 MB V8 heap)
 * - Danh sách tập nạp async on-demand từ `data/phim_ngan_episodes/<safeId>.json` qua bounded LRU (40 phim)
 * - Hot-reload tức thì qua `fs.watch` (debounce 500ms) + fallback `fsp.stat` 30s
 * - Cổng chất lượng 100% Vietsub/Lồng tiếng thực (`dub_vi` | `hardsub_vi` | `vtt_native`)
 * - Engine phụ đề trung thực: RAM LRU -> local disk -> native `ep.subtitleUrl` (VTT/SRT) -> GitHub CDN
 *   (tắt hoàn toàn AllShorts 403 CF, Gemini bịa lời thoại on-the-fly, và Feifan raw Chinese swapping)
 */

const axios = require('axios');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { validateSafeUpstreamUrl, signProxyUrl, trustUpstreamHost } = require('./securityShield');

const DATA_DIR = path.join(__dirname, '..', 'data');
const INDEX_PATH = path.join(DATA_DIR, 'phim_ngan_index.json');
const EPISODES_DIR = path.join(DATA_DIR, 'phim_ngan_episodes');
const SEEDS_PATH = path.join(DATA_DIR, 'phim_ngan_seeds.json'); // Legacy fallback ONLY if INDEX_PATH does not exist
const BASE_URL = 'https://allshorts.net';
const SAFE_DRAMA_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

function isSafeDramaId(id) {
    return typeof id === 'string' && SAFE_DRAMA_ID_RE.test(id);
}

// =======================================================
// 🛡️ URL UNWRAPPER, COVER NORMALIZER & QUALITY GATES
// =======================================================

const DEAD_OR_EXPIRING_HOST_RE = /(?:resources-oss\.flextv\.cc|app-resources-sgp-auth\.flextv\.cc|shortmax-stream\.narto-drama\.com|tiktokcdn\.com|tiktokcdn-us\.com|moboreels-e1\.narto-drama\.com|dramabox(?:-stream)?\.narto-drama\.com|dramaboxdb\.com|vip\.ffzy-play\d*\.com|awscdn\.netshort\.com|ns-aws-cdn\.netshort\.com|shortical-stream\.narto-drama\.com|fundrama-dramaverse\.narto-drama\.com|v2-akm\.goodreels\.com|video-akm\.foshort\.com|v-a\.idrama\.video|volcengine-forward\.shorttv\.live|zshipricf\.farsunpteltd\.net|cdn-aws2\.playlet\.com|video-aka\.cubetv\.cc|dj0vkl2i4vsbo\.cloudfront\.net)/i;
const EXPIRING_QUERY_RE = /[?&](?:auth_key|Expires|__token__|x-expires|Policy|Signature)=/i;

// Ký tự có dấu ĐẶC TRƯNG tiếng Việt (không xuất hiện trong tiếng Pháp / Tây Ban Nha / Bồ Đào Nha)
const VI_EXCLUSIVE_RE = /[đĐưƯơƠăĂạẠẹẸịỊọỌụỤỵỴảẢẻẺỉỈỏỎủỦỷỶấẤầẦẩẨẫẪậẬắẮằẰẳẲẵẴặẶếẾềỀểỂễỄệỆốỐồỒổỔỗỖộỘứỨừỪửỬữỮựỰỹỸẽẼũŨĩĨ]/;
const VI_ANY_ACCENT_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
const CJK_RE = /[\u4e00-\u9fff]/;
const FOREIGN_MARKER_RE = /[¡¿ñÑçÇœŒ]|(?:\(\s*doubl[eé]\s*\)|\(\s*dubbed\s*\)|\(\s*sub\s*espa[nñ]ol\s*\)|\[(?:hindi|espa[nñ]ol|portugu[eê]s|deutsch|french|english|arabic|thai)\])/i;
const FOREIGN_STARTER_RE = /^(?:me |moi |eu\b|el |los |las |un |une |le |la |l'|d'|c'est |ya |por |o |que |tu ne |amor |ne touche |ma belle)/i;

function safeDecodeURIComponent(str) {
    try {
        return decodeURIComponent(String(str || ''));
    } catch (_) {
        return String(str || '');
    }
}

/**
 * Bóc tách URL trực tiếp từ token base64 `/e/m/<token>` hoặc `/e/s/<token>`
 * Hỗ trợ CẢ `narto-drama.com`, `*.narto-drama.com`, `nartodrama-api.online`, `*.nartodrama-api.online`
 * và cả đường dẫn tương đối `/e/m/...`, `/e/s/...`.
 */
function unwrapNartoMediaUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const raw = url.trim();
    if (!raw) return '';
    try {
        let pathname = '';
        if (raw.startsWith('/e/m/') || raw.startsWith('/e/s/')) {
            pathname = raw;
        } else if (/^https?:\/\//i.test(raw)) {
            const parsed = new URL(raw);
            const host = parsed.hostname.toLowerCase();
            const isNartoHost =
                host === 'narto-drama.com' ||
                host.endsWith('.narto-drama.com') ||
                host === 'nartodrama-api.online' ||
                host.endsWith('.nartodrama-api.online');
            if (!isNartoHost) return raw;
            pathname = parsed.pathname || '';
        } else {
            return raw;
        }

        const tokenMatch = pathname.match(/\/e\/[ms]\/([A-Za-z0-9_-]+)/);
        if (!tokenMatch || !tokenMatch[1]) return raw;

        let b64 = tokenMatch[1].replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4 !== 0) b64 += '=';
        const payload = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
        if (payload && typeof payload.src === 'string' && /^https?:\/\//i.test(payload.src)) {
            const srcParsed = new URL(payload.src.trim());
            if (srcParsed.protocol === 'http:' || srcParsed.protocol === 'https:') {
                return srcParsed.href;
            }
        }
    } catch (_) {}
    return raw;
}

function normalizeCoverUrl(cover) {
    if (!cover || typeof cover !== 'string') return '';
    const c = cover.trim();
    if (!c) return '';
    if (c.startsWith('/assets/poster/')) {
        return `https://narto-drama.com${c}`;
    }
    if (c.startsWith('//')) {
        return `https:${c}`;
    }
    return c;
}

function isValidCoverUrl(cover) {
    const norm = normalizeCoverUrl(cover);
    if (!norm) return false;
    if (norm.includes('unsplash.com') || norm.includes('tiktokcdn.com') || norm.startsWith('/assets/poster/')) {
        return false;
    }
    return norm.startsWith('http://') || norm.startsWith('https://') || norm.startsWith('/images/');
}

function isDeadOrExpiringStreamUrl(rawUrl) {
    const url = unwrapNartoMediaUrl(rawUrl);
    if (!url || !/^https?:\/\//i.test(url)) return true;
    if (DEAD_OR_EXPIRING_HOST_RE.test(url)) return true;
    if (EXPIRING_QUERY_RE.test(url)) return true;
    if (/\/en\//i.test(url) && url.includes('cloudfront.net')) return true;
    return false;
}

function isStrictVietnameseTitle(title, intro = '') {
    if (!title || typeof title !== 'string') return false;
    const t = title.trim();
    if (!t) return false;
    if (CJK_RE.test(t)) return false;
    if (FOREIGN_MARKER_RE.test(t)) return false;
    if (FOREIGN_STARTER_RE.test(t) && !/lồng tiếng|thuyết minh/i.test(t)) return false;
    if (VI_EXCLUSIVE_RE.test(t)) return true;
    // Cho phép tiêu đề tiếng Việt ngắn không có ký tự đặc trưng (VD: "Ông Trùm Tái Sinh") nếu mô tả có dấu đặc trưng tiếng Việt
    if (VI_ANY_ACCENT_RE.test(t) && typeof intro === 'string' && VI_EXCLUSIVE_RE.test(intro)) {
        return true;
    }
    return false;
}

function isStardustViHardsubUrl(rawUrl) {
    const url = unwrapNartoMediaUrl(rawUrl);
    if (!url || !url.includes('stardust-tv.com')) return false;
    const decoded = safeDecodeURIComponent(url);
    return decoded.includes('/越南语/') || /[_/-]VI(?:[_/.-]|$)/i.test(decoded);
}

function resolveEffectiveSubMode(item) {
    if (!item || typeof item !== 'object') return null;
    if (item.source === 'feifan' || item.source === 'chinese_direct_clean') return null;

    if (item.subMode === 'dub_vi' || item.subMode === 'hardsub_vi' || item.subMode === 'vtt_native') {
        return item.subMode;
    }

    // Suy luận an toàn khi chạy trên fallback legacy `phim_ngan_seeds.json`
    const ep1Raw = item.ep1Url || item.episodes?.[0]?.url || item.episodes?.[0]?.streamUrl || item.streamUrl || '';
    const ep1 = unwrapNartoMediaUrl(ep1Raw);
    if (!ep1 || isDeadOrExpiringStreamUrl(ep1)) return null;
    if (!isStrictVietnameseTitle(item.title, item.intro || item.description)) return null;

    const titleLower = String(item.title || '').toLowerCase();
    if (item.isDubbed || item.hasDub || titleLower.includes('lồng tiếng') || titleLower.includes('thuyết minh')) {
        return 'dub_vi';
    }
    if (item.source === 'vietshort' || ep1.includes('cdn.vietshort.com') || isStardustViHardsubUrl(ep1)) {
        return 'hardsub_vi';
    }
    if (
        Number(item.verifiedVttCount || 0) > 0 ||
        (Array.isArray(item.episodes) && item.episodes.some(ep => ep && ep.subtitleUrl && !isDeadOrExpiringStreamUrl(ep.subtitleUrl)))
    ) {
        return 'vtt_native';
    }
    return null;
}

function isStorefrontEligible(item) {
    if (!item || typeof item !== 'object') return false;
    if (item.source === 'feifan' || item.source === 'chinese_direct_clean') return false;
    const subMode = resolveEffectiveSubMode(item);
    if (!subMode) return false;
    if (!isValidCoverUrl(item.cover)) return false;
    if (!isStrictVietnameseTitle(item.title, item.intro || item.description)) return false;
    const ep1 = unwrapNartoMediaUrl(item.ep1Url || item.episodes?.[0]?.url || item.episodes?.[0]?.streamUrl || item.streamUrl || '');
    if (!ep1 || isDeadOrExpiringStreamUrl(ep1)) return false;
    return true;
}

// =======================================================
// 📝 SRT -> WebVTT CONVERTER & VIETSUB VALIDATOR
// =======================================================

function pad2(n) {
    return String(n).padStart(2, '0');
}

function pad3(n) {
    return String(n).padEnd(3, '0').slice(0, 3);
}

/**
 * Chuyển đổi SRT sang chuẩn WebVTT (xử lý BOM, CRLF, dấu phẩy thập phân, thiếu header WEBVTT)
 */
function srtToWebVtt(srtText) {
    if (!srtText || typeof srtText !== 'string') return '';
    let text = srtText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!text) return '';

    const hasHeader = /^WEBVTT\b/i.test(text);
    const lines = text.split('\n');
    const out = hasHeader ? [] : ['WEBVTT', ''];

    const tsFullRe = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})(.*)$/;
    const tsShortRe = /^(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2})[,.](\d{1,3})(.*)$/;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        // Bỏ số thứ tự cue thuần số của SRT ngay trước dòng timestamp
        if (!hasHeader && /^\d+$/.test(trimmed)) {
            const nextTrimmed = (lines[i + 1] || '').trim();
            if (tsFullRe.test(nextTrimmed) || tsShortRe.test(nextTrimmed)) {
                continue;
            }
        }

        const mFull = trimmed.match(tsFullRe);
        if (mFull) {
            out.push(
                `${pad2(mFull[1])}:${mFull[2]}:${mFull[3]}.${pad3(mFull[4])} --> ${pad2(mFull[5])}:${mFull[6]}:${mFull[7]}.${pad3(mFull[8])}${mFull[9] || ''}`
            );
            continue;
        }

        const mShort = trimmed.match(tsShortRe);
        if (mShort) {
            out.push(
                `00:${pad2(mShort[1])}:${mShort[2]}.${pad3(mShort[3])} --> 00:${pad2(mShort[4])}:${mShort[5]}.${pad3(mShort[6])}${mShort[7] || ''}`
            );
            continue;
        }

        out.push(line);
    }

    return out.join('\n').trim() + '\n';
}

function validateVietnameseVtt(vttText, minCues = 3) {
    if (!vttText || typeof vttText !== 'string') return false;
    if (!vttText.includes('WEBVTT')) return false;
    // Chặn các file template giả cũ
    if (vttText.includes('Tần Tam Lang ngày đêm lập nghiệp') || vttText.includes('Phim đã có sẵn Vietsub chuẩn 100%')) {
        return false;
    }
    const cueMatches = vttText.match(/-->/g);
    if (!cueMatches || cueMatches.length < minCues) return false;

    // Lọc bỏ header & dòng timestamp để kiểm tra nội dung thoại tiếng Việt thật
    const bodyText = vttText
        .split(/\r?\n/)
        .filter(l => {
            const t = l.trim();
            return t && !/^WEBVTT/i.test(t) && !/^NOTE\b/i.test(t) && !t.includes('-->') && !/^\d+$/.test(t);
        })
        .join(' ');

    return VI_EXCLUSIVE_RE.test(bodyText) || VI_ANY_ACCENT_RE.test(bodyText);
}

// =======================================================
// 🧠 PARTITIONED BOUNDED CACHES (ZERO RAM BLOAT)
// =======================================================

const CACHE_TTL_MS = 20 * 60 * 1000;
const LIST_SEARCH_TTL_MS = 15 * 60 * 1000;
const DETAIL_CACHE_MAX = 40;
const LIST_SEARCH_CACHE_MAX = 200;

let homeCacheEntry = null;
const detailCache = new Map();
const listSearchCache = new Map();
const detailInFlight = new Map();

function getLruCached(map, key, ttlMs = CACHE_TTL_MS) {
    const item = map.get(key);
    if (!item) return null;
    if (Date.now() - item.time >= ttlMs) {
        map.delete(key);
        return null;
    }
    map.delete(key);
    map.set(key, item);
    return item.data;
}

function setLruCached(map, key, data, maxSize) {
    if (map.has(key)) map.delete(key);
    else if (map.size >= maxSize) {
        const firstKey = map.keys().next().value;
        if (firstKey !== undefined) map.delete(firstKey);
    }
    map.set(key, { data, time: Date.now() });
}

function getCached(key) {
    if (key === 'home_dramas_full_v2') {
        if (homeCacheEntry && Date.now() - homeCacheEntry.time < CACHE_TTL_MS) {
            return homeCacheEntry.data;
        }
        return null;
    }
    if (key.startsWith('detail_')) return getLruCached(detailCache, key, CACHE_TTL_MS);
    return getLruCached(listSearchCache, key, LIST_SEARCH_TTL_MS);
}

function setCache(key, data) {
    if (key === 'home_dramas_full_v2') {
        homeCacheEntry = { data, time: Date.now() };
        return;
    }
    if (key.startsWith('detail_')) {
        setLruCached(detailCache, key, data, DETAIL_CACHE_MAX);
        return;
    }
    setLruCached(listSearchCache, key, data, LIST_SEARCH_CACHE_MAX);
}

// =======================================================
// 📦 SPLIT-STORE INDEX LOADER + FS.WATCH HOT-RELOAD
// =======================================================

let localSeedsCache = null;
let localSeedsMtime = 0;
let activeStorePath = null;
let seedIndexMap = new Map();
let searchIndexEntries = [];
let catalogLightSummaries = null;
let lastStatCheckTime = 0;
let asyncReloadPromise = null;
let _seedsWriteInProgress = false;
let _seedsWritePendingData = null;
let _seedsWritePromise = null;
let _indexWatcher = null;
let _watchDebounceTimer = null;

const STAT_CHECK_INTERVAL = 30000;
const indexReloadListeners = new Set();

function onIndexReloaded(cb) {
    if (typeof cb !== 'function') return () => {};
    indexReloadListeners.add(cb);
    return () => indexReloadListeners.delete(cb);
}

function notifyIndexReloaded() {
    for (const cb of indexReloadListeners) {
        try {
            cb();
        } catch (err) {
            console.warn('[PhimNgan] onIndexReloaded listener error:', err.message);
        }
    }
}

function stripVietnameseTonesFast(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .trim();
}

function normalizeStoreObject(raw) {
    if (!raw || typeof raw !== 'object') {
        return { version: 2, catalog: [], rank: [], rankIds: [], legacyMap: {} };
    }
    if (Array.isArray(raw)) {
        return normalizeStoreObject({ version: 1, catalog: raw, rank: [], legacyMap: {} });
    }
    if (raw.shelves) delete raw.shelves;
    if (raw.hero) delete raw.hero;

    const catalog = Array.isArray(raw.catalog) ? raw.catalog : [];
    const byId = new Map();

    for (let i = 0; i < catalog.length; i++) {
        const d = catalog[i];
        if (!d || typeof d !== 'object') continue;
        if (d.cover) d.cover = normalizeCoverUrl(d.cover);
        if (d.ep1Url) d.ep1Url = unwrapNartoMediaUrl(d.ep1Url);
        if (!d.ep1Url && Array.isArray(d.episodes) && d.episodes.length > 0) {
            d.ep1Url = unwrapNartoMediaUrl(d.episodes[0]?.url || d.episodes[0]?.streamUrl || '');
        }
        // Nếu là legacy fallback v1 có sẵn mảng episodes trong RAM, thu gọn streamUrl trùng lặp
        if (Array.isArray(d.episodes)) {
            for (let j = 0; j < d.episodes.length; j++) {
                const ep = d.episodes[j];
                if (!ep) continue;
                const u = unwrapNartoMediaUrl(ep.url || ep.streamUrl || '');
                ep.url = u;
                if (ep.streamUrl !== undefined) delete ep.streamUrl;
            }
        }
        const idStr = d.id !== undefined && d.id !== null ? String(d.id) : '';
        if (idStr && !byId.has(idStr)) byId.set(idStr, d);
    }

    let rank = [];
    if (Array.isArray(raw.rankIds) && raw.rankIds.length > 0) {
        rank = raw.rankIds.map(id => byId.get(String(id))).filter(Boolean);
    } else if (Array.isArray(raw.rank) && raw.rank.length > 0) {
        rank = raw.rank.map(r => {
            if (!r) return null;
            const idStr = r.id !== undefined && r.id !== null ? String(r.id) : '';
            if (idStr && byId.has(idStr)) return byId.get(idStr);
            if (r.cover) r.cover = normalizeCoverUrl(r.cover);
            if (r.ep1Url) r.ep1Url = unwrapNartoMediaUrl(r.ep1Url);
            return r;
        }).filter(Boolean);
    }

    return {
        version: raw.version || (Array.isArray(raw.rankIds) ? 2 : 1),
        updatedAt: raw.updatedAt || null,
        timestamp: raw.timestamp || Date.now(),
        legacyMap: (raw.legacyMap && typeof raw.legacyMap === 'object') ? raw.legacyMap : {},
        rankIds: Array.isArray(raw.rankIds) ? raw.rankIds : rank.map(r => String(r.id)).filter(Boolean),
        rank,
        catalog
    };
}

const KNOWN_WESTERN_DRAMA_IDS = new Set(['narto_581687']);

const WEST_PROPER_NAME_RE = /\b(?:Alison|Alexander|Cassandra|Hunter|Harper|April|Christopher|Bella|Chloe|Lucas|James|Sophia|Gwen|Grant|Brenda|Charlotte|Lily|Liam|Noah|Oliver|Emma|Olivia|Ava|Mia|Emily|Grace|Victoria|Elena|Evelyn|Isabella|Scarlett|Madison|Claire|Hannah|Natalie|Rachel|Sarah|Jessica|Ashley|Lauren|Megan|Amber|Audrey|Camila|Celine|Clara|Daisy|Diana|Eva|Fiona|Gabriella|Hazel|Iris|Jade|Julia|Kate|Katherine|Kayla|Klara|Laura|Leah|Lila|Lillian|Lola|Lucy|Lydia|Maya|Melissa|Michelle|Molly|Naomi|Nora|Paige|Penelope|Phoebe|Rebecca|Riley|Rose|Ruby|Sadie|Samantha|Savannah|Selena|Serena|Sienna|Stella|Summer|Sydney|Tessa|Valerie|Vanessa|Vera|Violet|Vivian|Vivienne|Zoe|Zoey|Adam|Adrian|Aiden|Andrew|Anthony|Arthur|Austin|Benjamin|Blake|Brandon|Brian|Caleb|Cameron|Carter|Charles|Chris|Christian|Cole|Connor|Damian|Damon|Daniel|David|Derek|Dominic|Dylan|Edward|Elijah|Elliot|Eric|Evan|Felix|Finn|Frank|Gabriel|Gavin|George|Grayson|Harrison|Henry|Hudson|Isaac|Jack|Jackson|Jacob|Jake|Jason|Jasper|Jayden|Jeffrey|Jeremy|Jesse|John|Jonathan|Jordan|Joseph|Joshua|Jude|Julian|Justin|Keith|Kenneth|Kevin|Kyle|Landon|Leo|Leon|Leonardo|Levi|Logan|Louis|Luke|Marcus|Mark|Martin|Mason|Matthew|Max|Maxwell|Michael|Miles|Nathan|Nathaniel|Nicholas|Nolan|Oscar|Owen|Parker|Patrick|Paul|Peter|Philip|Preston|Quinn|Raymond|Richard|Robert|Roman|Rowan|Ryan|Samuel|Scott|Sean|Sebastian|Seth|Shane|Simon|Spencer|Stephen|Steven|Theodore|Thomas|Timothy|Toby|Tristan|Tyler|Victor|Vincent|Walter|Warren|Wesley|William|Wyatt|Xavier|Zachary|Ethan|Raya|Kademon|Rainhart|Dragonnia|Elowen|Edwin|Chandler|Alessia|Hadrian|Rhodes|Freya|Miller|Walker|Ryder|Alaric|Valentina|Lowell|Amelia|Hale|Gloria|Eleanorr|Renata|Broccolina|Strawberina|Hila|Sera|Lina|Emilia|Natasha|New\s*York|London|Paris|Los\s*Angeles|California|Texas|Chicago|Hollywood|USD)\b/;

const WEST_TROPE_RE = /\b(?:mafia|werewolf|lycan|vampire|vua\s*sói|lang\s*vương|vua\s*rồng|dã\s*thú\s*miền\s*tây|ma\s*cà\s*rồng|kỵ\s*sĩ\s*rồng|bóng\s*bầu\s*dục|khúc\s*côn\s*cầu|cao\s*bồi|anh\s*kế|xúc\s*xích|hợp\s*đồng\s*máu|alpha|luna|công\s*tước|nam\s*tước|chúa\s*tể\s*vực\s*thẳm|báo\s*tuyết)\b/i;

const KR_PROPER_RE = /\b(?:Ji\s*Soo|Soo\s*Hyuk|Min\s*Ho|Seo\s*Yeon|Seoul|Oppa|Chaebol)\b/;

const CN_STRONG_PERSON_RE = /(?:Lin\s+Momo|Qiao\s+Yu|Jiang\s+Ning|Nhà\s+[Hh]ọ\s+(?:Lục|Cố|Thẩm|Tô|Lâm|Trần|Giang|Mộ|Diệp|Tiêu|Hứa|Tống|Tần|Chu|Triệu|Lệ|Hoắc|Bạc|Phó|Vân|Kiều|Khương|Ôn|Doãn|Đường|Bùi|Sở|Bạch|Tạ|Ninh|Tư|Mạc|Hàn|Ngụy)|(?:Lục|Cố|Thẩm|Tô|Lâm|Trần|Giang|Mộ|Diệp|Tiêu|Hứa|Tống|Tần|Chu|Triệu|Lệ|Hoắc|Bạc|Kiều|Khương|Ôn|Doãn|Phó|Cảnh|Nguyễn|Vương|Lý|Trương|Dương|Hàn|Thương|Mạc|Sở|Bạch|Ngụy|Bùi|Đường|Ninh|Vân|La|Tang|Quý|Lộc|Sơ|Nam)\s+[A-ZÀ-Ỹ][a-zà-ỹ]+\s+[A-ZÀ-Ỹ][a-zà-ỹ]+|(?:Doãn|Lục|Cố|Thẩm|Tô|Lâm|Diệp|Tiêu|Hứa|Tống|Tần|Lệ|Hoắc|Bạc|Kiều|Khương|Ôn|Phó|Ninh|Vân|Tang|Quý|Lộc|Sơ)\s+[A-ZÀ-Ỹ][a-zà-ỹ]+)/;

const CN_CULTURE_RE = /(?:cổ\s*trang|cung\s*đấu|hoàng\s*thượng|hoàng\s*hậu|thái\s*tử|thái\s*hậu|vương\s*gia|vương\s*phi|quý\s*phi|phi\s*tần|hậu\s*cung|thiên\s*tuế|phò\s*mã|hầu\s*gia|thế\s*tử|quận\s*chúa|phủ\s*tướng\s*quân|đại\s*chu|đế\s*vương|tu\s*tiên|tu\s*chân|lão\s*tổ|tiên\s*hiệp|tông\s*môn|sư\s*phụ|thần\s*y|thôn\s*nữ|ở\s*rể|bạch\s*nguyệt\s*quang|hắc\s*nguyệt\s*quang|trà\s*xanh|tiểu\s*tam|thập\s*niên|niên\s*đại|bắc\s*kinh|thượng\s*hải|giang\s*thành|hải\s*thành|xuyên\s*sách|gia\s*đinh|phúc\s*bảo|bánh\s*bao|bà\s*mập\s*đưa\s*con|lưỡi\s*gươm\s*màu\s*son|trọng\s*sinh|trùng\s*sinh|xuyên\s*không|mẹ\s*chồng|con\s*dâu|hào\s*môn|tổng\s*tài)/i;

function detectDramaOriginAndScore(item) {
    if (!item || typeof item !== 'object') return { origin: 'west', cnScore: 0 };
    if (typeof item.cnScore === 'number' && (item.origin === 'cn' || item.origin === 'west' || item.origin === 'kr')) {
        return { origin: item.origin, cnScore: item.cnScore };
    }
    const idStr = String(item.id || '');
    if (KNOWN_WESTERN_DRAMA_IDS.has(idStr)) return { origin: 'west', cnScore: 0 };

    const text = `${item.title || ''} ${item.intro || item.description || ''}`;
    if (KR_PROPER_RE.test(text)) return { origin: 'kr', cnScore: 0 };

    const epUrl = safeDecodeURIComponent(String(item.ep1Url || item.episodes?.[0]?.url || ''));
    const hasHanEp = /[\u4e00-\u9fff]/.test(epUrl);

    if (WEST_PROPER_NAME_RE.test(text)) return { origin: 'west', cnScore: 0 };
    const isWestTrope = WEST_TROPE_RE.test(text);
    if (isWestTrope && !hasHanEp) return { origin: 'west', cnScore: 0 };

    if (hasHanEp || CN_STRONG_PERSON_RE.test(text)) return { origin: 'cn', cnScore: 2 };
    if (CN_CULTURE_RE.test(text) && !isWestTrope) return { origin: 'cn', cnScore: 1 };
    return { origin: 'west', cnScore: 0 };
}

function buildSeedIndexes(seeds) {
    const map = new Map();
    const entries = [];
    const seen = new Set();
    const catalogList = Array.isArray(seeds.catalog) ? seeds.catalog : [];
    const rankList = Array.isArray(seeds.rank) ? seeds.rank : [];
    const combined = [...catalogList, ...rankList];

    for (let i = 0; i < combined.length; i++) {
        const item = combined[i];
        if (!item) continue;
        const idStr = item.id !== undefined && item.id !== null ? String(item.id) : '';
        const slugStr = item.slug ? String(item.slug) : '';
        if (idStr) {
            if (!map.has(idStr)) map.set(idStr, item);
            const idLower = idStr.toLowerCase();
            if (!map.has(idLower)) map.set(idLower, item);
        }
        if (slugStr && slugStr !== idStr) {
            if (!map.has(slugStr)) map.set(slugStr, item);
            const slugLower = slugStr.toLowerCase();
            if (!map.has(slugLower)) map.set(slugLower, item);
        }

        const dedupeKey = idStr || slugStr;
        if (!dedupeKey || seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        // Cổng storefront 100% Vietsub/Lồng tiếng thực + ảnh hợp lệ + link sống
        if (!isStorefrontEligible(item)) continue;

        const subMode = resolveEffectiveSubMode(item);
        const { origin, cnScore } = detectDramaOriginAndScore(item);
        const titleClean = stripVietnameseTonesFast(item.title);
        const introClean = stripVietnameseTonesFast(item.intro || item.description);
        const genreClean = stripVietnameseTonesFast(item.genre || item.category);
        const tagsStr = [
            Array.isArray(item.tags) ? item.tags.join(' ') : '',
            Array.isArray(item.labels) ? item.labels.join(' ') : ''
        ].join(' ');
        const tagClean = stripVietnameseTonesFast(tagsStr);
        const isDub = subMode === 'dub_vi';
        const hasSubPriority = subMode === 'hardsub_vi' || subMode === 'vtt_native' || isDub;

        entries.push({
            item,
            subMode,
            origin,
            cnScore,
            titleClean,
            haystack: `${titleClean} ${genreClean} ${tagClean} ${introClean}`,
            isDub,
            hasSubPriority
        });
    }

    // Ưu tiên phim ngắn Trung Quốc (cnScore: 2 -> 1 -> 0) lên trước trên toàn bộ storefront
    entries.sort((a, b) => (b.cnScore || 0) - (a.cnScore || 0));

    seedIndexMap = map;
    searchIndexEntries = entries;
    catalogLightSummaries = null;
    return map;
}

function ensureIndexWatcher() {
    if (_indexWatcher) return;
    try {
        if (!fs.existsSync(DATA_DIR)) return;
        _indexWatcher = fs.watch(DATA_DIR, { persistent: false }, (eventType, filename) => {
            if (filename && filename !== 'phim_ngan_index.json') return;
            if (_seedsWriteInProgress) return;
            if (_watchDebounceTimer) clearTimeout(_watchDebounceTimer);
            _watchDebounceTimer = setTimeout(() => {
                _watchDebounceTimer = null;
                triggerAsyncSeedRefreshIfChanged();
            }, 500);
            if (typeof _watchDebounceTimer.unref === 'function') _watchDebounceTimer.unref();
        });
        if (typeof _indexWatcher.unref === 'function') _indexWatcher.unref();
        _indexWatcher.on('error', () => {
            try { _indexWatcher.close(); } catch (_) {}
            _indexWatcher = null;
        });
    } catch (_) {
        _indexWatcher = null;
    }
}

async function resolveActiveStorePathAsync() {
    try {
        await fsp.access(INDEX_PATH);
        return INDEX_PATH;
    } catch (_) {
        return SEEDS_PATH;
    }
}

function resolveActiveStorePathSync() {
    return fs.existsSync(INDEX_PATH) ? INDEX_PATH : SEEDS_PATH;
}

function triggerAsyncSeedRefreshIfChanged() {
    if (asyncReloadPromise || _seedsWriteInProgress) return asyncReloadPromise;
    asyncReloadPromise = (async () => {
        try {
            const targetPath = await resolveActiveStorePathAsync();
            const stat = await fsp.stat(targetPath);
            if (localSeedsCache && activeStorePath === targetPath && stat.mtimeMs === localSeedsMtime) {
                return localSeedsCache;
            }
            const raw = await fsp.readFile(targetPath, 'utf-8');
            const parsed = normalizeStoreObject(JSON.parse(raw));
            const wasLoaded = Boolean(localSeedsCache);
            localSeedsCache = parsed;
            localSeedsMtime = stat.mtimeMs;
            activeStorePath = targetPath;
            buildSeedIndexes(parsed);
            homeCacheEntry = null;
            detailCache.clear();
            listSearchCache.clear();
            ensureIndexWatcher();
            if (wasLoaded) {
                notifyIndexReloaded();
            }
            return localSeedsCache;
        } catch (e) {
            if (e && e.code !== 'ENOENT') {
                console.warn('[PhimNgan] Async index reload failed:', e.message);
            }
            return localSeedsCache || { version: 2, rank: [], rankIds: [], catalog: [], legacyMap: {} };
        } finally {
            lastStatCheckTime = Date.now();
            asyncReloadPromise = null;
        }
    })();
    return asyncReloadPromise;
}

async function ensureSeedsLoadedAsync(forceReload = false) {
    const now = Date.now();
    if (!forceReload && localSeedsCache && (now - lastStatCheckTime < STAT_CHECK_INTERVAL)) {
        return localSeedsCache;
    }
    if (!forceReload && localSeedsCache && _seedsWriteInProgress) {
        return localSeedsCache;
    }
    if (forceReload) {
        localSeedsMtime = 0;
        lastStatCheckTime = 0;
    }
    return await triggerAsyncSeedRefreshIfChanged();
}

function loadLocalSeeds(forceReload = false) {
    try {
        const now = Date.now();
        if (!forceReload && localSeedsCache && (now - lastStatCheckTime < STAT_CHECK_INTERVAL)) {
            return localSeedsCache;
        }
        lastStatCheckTime = now;

        // Đã có cache -> chỉ kiểm tra mtime & reload async ngầm để không chặn Event-Loop
        if (!forceReload && localSeedsCache) {
            triggerAsyncSeedRefreshIfChanged();
            return localSeedsCache;
        }

        const targetPath = resolveActiveStorePathSync();
        if (fs.existsSync(targetPath)) {
            const stat = fs.statSync(targetPath);
            if (!forceReload && localSeedsCache && activeStorePath === targetPath && stat.mtimeMs === localSeedsMtime) {
                return localSeedsCache;
            }
            const raw = fs.readFileSync(targetPath, 'utf-8');
            const parsed = normalizeStoreObject(JSON.parse(raw));
            const wasLoaded = Boolean(localSeedsCache);
            localSeedsCache = parsed;
            localSeedsMtime = stat.mtimeMs;
            activeStorePath = targetPath;
            buildSeedIndexes(parsed);
            ensureIndexWatcher();
            if (wasLoaded) {
                homeCacheEntry = null;
                detailCache.clear();
                listSearchCache.clear();
                notifyIndexReloaded();
            }
            return localSeedsCache;
        }
    } catch (e) {
        console.warn('[PhimNgan] Failed to load local index:', e.message);
    }
    return localSeedsCache || { version: 2, rank: [], rankIds: [], catalog: [], legacyMap: {} };
}

function getCatalogLightSummaries() {
    loadLocalSeeds();
    if (catalogLightSummaries) return catalogLightSummaries;
    const seen = new Set();
    const list = [];
    for (let i = 0; i < searchIndexEntries.length; i++) {
        const c = searchIndexEntries[i].item;
        if (!c || typeof c !== 'object') continue;
        const slugVal = c.slug ? String(c.slug) : '';
        const idVal = c.id !== undefined && c.id !== null ? String(c.id) : '';
        const key = slugVal || idVal;
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        const cover = normalizeCoverUrl(c.cover || c.poster || c.thumb);
        list.push({
            id: idVal || slugVal,
            name: c.title || c.name,
            origin_name: c.originalTitle || c.origin_name || (Array.isArray(c.tags) ? c.tags.join(', ') : 'Phim Ngắn'),
            slug: slugVal || idVal,
            year: '2026',
            poster_url: cover,
            thumb_url: cover,
            category: c.category || c.genre || (Array.isArray(c.tags) ? c.tags.join(', ') : 'Phim Ngắn'),
            rating: c.rating || '9.8',
            content: c.description || c.intro || '',
            sourceType: 'short',
            subMode: searchIndexEntries[i].subMode,
            episodesCount: c.episodesCount || c.totalEpisodes || (Array.isArray(c.episodes) ? c.episodes.length : 0)
        });
    }
    catalogLightSummaries = list;
    return list;
}

function findSeedDrama(idOrSlug) {
    if (!idOrSlug) return null;
    loadLocalSeeds();
    const key = String(idOrSlug).trim();
    if (!key) return null;
    if (seedIndexMap.has(key)) return seedIndexMap.get(key);
    const keyLower = key.toLowerCase();
    if (seedIndexMap.has(keyLower)) return seedIndexMap.get(keyLower);
    if (localSeedsCache && localSeedsCache.legacyMap && localSeedsCache.legacyMap[key]) {
        const mappedId = String(localSeedsCache.legacyMap[key]);
        if (seedIndexMap.has(mappedId)) return seedIndexMap.get(mappedId);
    }
    return null;
}

async function writeJsonAtomic(filePath, dataObj) {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    const serialized = JSON.stringify(dataObj);
    try {
        await fsp.writeFile(tmpPath, serialized, 'utf-8');
        try {
            await fsp.rename(tmpPath, filePath);
        } catch (renameErr) {
            if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EEXIST' || renameErr.code === 'EXDEV')) {
                await fsp.writeFile(filePath, serialized, 'utf-8');
                await fsp.unlink(tmpPath).catch(() => {});
            } else {
                throw renameErr;
            }
        }
    } catch (err) {
        await fsp.unlink(tmpPath).catch(() => {});
        throw err;
    }
}

function toIndexEntry(dramaObj) {
    const episodes = Array.isArray(dramaObj.episodes) ? dramaObj.episodes : [];
    const ep1Url = unwrapNartoMediaUrl(
        dramaObj.ep1Url || episodes[0]?.url || episodes[0]?.streamUrl || dramaObj.streamUrl || ''
    );
    const totalEpisodes = episodes.length || dramaObj.totalEpisodes || dramaObj.episodesCount || 0;
    const verifiedVttCount = Number.isFinite(Number(dramaObj.verifiedVttCount))
        ? Number(dramaObj.verifiedVttCount)
        : episodes.filter(e => e && e.subtitleUrl && !isDeadOrExpiringStreamUrl(e.subtitleUrl)).length;
    const subMode = resolveEffectiveSubMode({ ...dramaObj, ep1Url, verifiedVttCount }) || dramaObj.subMode || 'vtt_native';
    const isDubbed = subMode === 'dub_vi';

    return {
        id: String(dramaObj.id || dramaObj.slug || '').trim(),
        slug: String(dramaObj.slug || dramaObj.id || '').trim(),
        title: String(dramaObj.title || 'Phim Ngắn').trim(),
        originalTitle: String(dramaObj.originalTitle || dramaObj.title || '').trim(),
        cover: normalizeCoverUrl(dramaObj.cover || dramaObj.thumb || ''),
        intro: String(dramaObj.intro || dramaObj.description || '').trim(),
        genre: String(dramaObj.genre || dramaObj.category || '').trim(),
        labels: Array.isArray(dramaObj.labels) ? dramaObj.labels : [],
        tags: Array.isArray(dramaObj.tags) ? dramaObj.tags : [],
        totalEpisodes,
        episodesCount: totalEpisodes,
        finished: typeof dramaObj.finished === 'boolean' ? dramaObj.finished : true,
        ep1Url,
        stats: dramaObj.stats || undefined,
        source: dramaObj.source || 'narto',
        subMode,
        isDubbed,
        hasDub: isDubbed,
        hasSub: subMode === 'hardsub_vi' || subMode === 'vtt_native',
        hasEmbeddedSub: subMode === 'hardsub_vi',
        verifiedVttCount,
        playableVerified: Boolean(dramaObj.playableVerified !== false),
        updatedAt: dramaObj.updatedAt || new Date().toISOString()
    };
}

async function persistIndexAsync(storeObj) {
    if (_seedsWriteInProgress) {
        _seedsWritePendingData = storeObj;
        return _seedsWritePromise;
    }
    _seedsWriteInProgress = true;
    let payloadToWrite = storeObj;
    const runPromise = (async () => {
        try {
            while (payloadToWrite) {
                const current = payloadToWrite;
                _seedsWritePendingData = null;
                const indexPayload = {
                    version: 2,
                    updatedAt: new Date().toISOString(),
                    timestamp: Date.now(),
                    legacyMap: current.legacyMap || {},
                    rankIds: Array.isArray(current.rankIds) ? current.rankIds : (current.rank || []).map(r => String(r.id)).filter(Boolean),
                    catalog: (current.catalog || []).map(item => {
                        if (item && !Array.isArray(item.episodes)) return item;
                        return toIndexEntry(item);
                    })
                };
                await writeJsonAtomic(INDEX_PATH, indexPayload);
                try {
                    const st = await fsp.stat(INDEX_PATH);
                    localSeedsMtime = st.mtimeMs;
                    activeStorePath = INDEX_PATH;
                } catch (_) {}
                localSeedsCache = normalizeStoreObject(indexPayload);
                buildSeedIndexes(localSeedsCache);
                lastStatCheckTime = Date.now();
                payloadToWrite = _seedsWritePendingData;
            }
        } finally {
            _seedsWriteInProgress = false;
            if (_seedsWritePromise === runPromise) {
                _seedsWritePromise = null;
            }
        }
    })();
    _seedsWritePromise = runPromise;
    return runPromise;
}

/**
 * Cập nhật 1 bộ phim ngắn theo chuẩn split-store nguyên tử:
 * 1. Ghi file tập `data/phim_ngan_episodes/<safeId>.json` trước (.tmp -> rename)
 * 2. Cập nhật & ghi file mục lục `data/phim_ngan_index.json` (.tmp -> rename)
 */
async function upsertSeedDrama(dramaObj) {
    if (!dramaObj || typeof dramaObj !== 'object') return;
    await ensureSeedsLoadedAsync();
    const safeId = String(dramaObj.id || dramaObj.slug || '').trim();
    const cleanSlug = String(dramaObj.slug || dramaObj.id || '').trim();
    if (!safeId || !isSafeDramaId(safeId)) return;

    const nowIso = new Date().toISOString();
    const compactEpisodes = Array.isArray(dramaObj.episodes)
        ? dramaObj.episodes
              .map((ep, idx) => {
                  if (!ep) return null;
                  const url = unwrapNartoMediaUrl(ep.url || ep.streamUrl || '');
                  if (!url) return null;
                  const no = Number(ep.no) || (idx + 1);
                  const subUrl = ep.subtitleUrl ? unwrapNartoMediaUrl(ep.subtitleUrl) : '';
                  const out = {
                      no,
                      id: String(ep.id || `${safeId}_${no}`),
                      url,
                      duration: Number(ep.duration) || 90
                  };
                  if (subUrl && /^https?:\/\//i.test(subUrl)) {
                      out.subtitleUrl = subUrl;
                  }
                  return out;
              })
              .filter(Boolean)
        : [];

    // 1. Ghi episode file trước để index không bao giờ trỏ tới drama thiếu tập
    if (compactEpisodes.length > 0) {
        const epFilePath = path.join(EPISODES_DIR, `${safeId}.json`);
        await writeJsonAtomic(epFilePath, {
            id: safeId,
            updatedAt: nowIso,
            episodes: compactEpisodes
        });
    }

    const indexEntry = toIndexEntry({
        ...dramaObj,
        id: safeId,
        slug: cleanSlug,
        episodes: compactEpisodes,
        updatedAt: nowIso
    });

    if (!localSeedsCache || typeof localSeedsCache !== 'object') {
        localSeedsCache = { version: 2, catalog: [], rank: [], rankIds: [], legacyMap: {} };
    }
    if (!Array.isArray(localSeedsCache.catalog)) {
        localSeedsCache.catalog = [];
    }

    const existIdx = localSeedsCache.catalog.findIndex(
        x => x && (String(x.id || '') === safeId || String(x.slug || '') === cleanSlug)
    );
    if (existIdx >= 0) {
        localSeedsCache.catalog[existIdx] = indexEntry;
    } else {
        localSeedsCache.catalog.unshift(indexEntry);
    }

    buildSeedIndexes(localSeedsCache);
    homeCacheEntry = null;
    detailCache.delete(`detail_v3_${safeId}`);
    detailCache.delete(`detail_v3_${cleanSlug}`);
    listSearchCache.clear();
    await persistIndexAsync(localSeedsCache);
    notifyIndexReloaded();
}

// =======================================================
// 🗂️ NORMALIZATION & REAL GENRE-FILTERED SHELVES
// =======================================================

const GENRE_POOL = [
    'Tổng tài & Hào môn', 'Báo thù & Vả mặt', 'Nghịch tập & Vươn lên',
    'Trọng sinh', 'Xuyên không', 'Ngọt sủng, Cưới trước yêu sau',
    'Cổ trang & Cung đấu', 'Tu chân & Huyền huyễn', 'Gia đình & Tình thân',
    'Mafia & Xã hội đen', 'Thanh xuân & Học đường'
];

function hashCode(str) {
    let hash = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
        hash = ((hash << 5) - hash) + s.charCodeAt(i);
        hash |= 0;
    }
    return hash;
}

function buildStreamUrl(seriesId, videoId) {
    if (videoId && String(videoId).startsWith('http')) return videoId;
    return `${BASE_URL}/hgdec?sid=${seriesId}&vid=${videoId}`;
}

/**
 * Wrap non-CORS CDN URLs (e.g. `cdn.vietshort.com`) with signed `/phim-ngan/proxy-hls`
 * so the browser NEVER triggers CORS errors. Keeps CORS-friendly CDNs (`mydramawave.com`, `stardust-tv.com`, etc.) direct.
 */
function formatPlayableStreamUrl(rawUrl) {
    const unwrapped = unwrapNartoMediaUrl(rawUrl);
    if (!unwrapped) return '';
    if (unwrapped.includes('cdn.vietshort.com') && !unwrapped.includes('/phim-ngan/proxy-hls')) {
        trustUpstreamHost(unwrapped);
        const sig = signProxyUrl(unwrapped);
        return `/phim-ngan/proxy-hls?url=${encodeURIComponent(unwrapped)}&sig=${sig}`;
    }
    return unwrapped;
}

function formatDramaStreamUrls(drama) {
    if (!drama || typeof drama !== 'object') return drama;
    const episodes = Array.isArray(drama.episodes)
        ? drama.episodes.map(ep => {
              if (!ep) return ep;
              const formatted = formatPlayableStreamUrl(ep.streamUrl || ep.url || '');
              return {
                  ...ep,
                  url: formatted,
                  streamUrl: formatted
              };
          })
        : drama.episodes;
    const formattedEp1 = (Array.isArray(episodes) && episodes.length > 0)
        ? episodes[0].streamUrl
        : formatPlayableStreamUrl(drama.streamUrl || drama.ep1Url || '');
    return {
        ...drama,
        ep1Url: formattedEp1,
        streamUrl: formattedEp1,
        episodes
    };
}

function normalizeDramaItem(item) {
    if (!item) return null;
    const defaultGenre = GENRE_POOL[Math.abs(hashCode(item.id || item.title || '')) % GENRE_POOL.length];

    let genreText = item.genre || defaultGenre;
    if (!item.genre && Array.isArray(item.labels) && item.labels.length > 0) {
        const viLabels = item.labels.map(l => {
            if (l === '玄幻') return 'Huyền Huyễn';
            if (l === '逆袭') return 'Nghịch Tập';
            if (l === '修真') return 'Tu Chân';
            if (l === '都市') return 'Đô Thị';
            if (l === '甜宠') return 'Ngọt Sủng';
            if (l === '穿越') return 'Xuyên Không';
            if (l === '重生') return 'Trọng Sinh';
            if (l === '豪门') return 'Hào Môn';
            return l;
        });
        genreText = viLabels.slice(0, 2).join(' · ');
    }

    const seedHash = Math.abs(hashCode(item.id || item.title || ''));
    const baseViews = 450 + (seedHash % 980);
    const views = item.stats?.views ? Math.min(item.stats.views, 1500) : baseViews;
    const likes = item.stats?.likes || (25 + ((seedHash >> 2) % 65));
    const stars = 5;

    const rawEp1Url = unwrapNartoMediaUrl(item.ep1Url || item.episodes?.[0]?.url || item.episodes?.[0]?.streamUrl || item.streamUrl || '');
    const ep1Url = formatPlayableStreamUrl(rawEp1Url);
    const subMode = resolveEffectiveSubMode(item) || 'vtt_native';
    const isDubbed = subMode === 'dub_vi';
    const isHardsub = subMode === 'hardsub_vi';
    const totalEpisodes = Number(item.totalEpisodes || item.episodesCount || (Array.isArray(item.episodes) ? item.episodes.length : 0) || 50);
    const verifiedVttCount = Number(item.verifiedVttCount || 0);
    const readySubCount = (isDubbed || isHardsub) ? totalEpisodes : verifiedVttCount;
    const cover = normalizeCoverUrl(item.cover) || 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=500&auto=format&fit=crop';
    const { origin, cnScore } = detectDramaOriginAndScore(item);

    return {
        id: String(item.id || ''),
        slug: String(item.slug || item.id || ''),
        title: item.title || 'Phim Ngắn',
        cover,
        intro: item.intro || item.description || 'Bộ phim ngắn đặc sắc với cốt truyện kịch tính, tình tiết hấp dẫn lôi cuốn khán giả.',
        labels: Array.isArray(item.labels) ? item.labels : [],
        tags: Array.isArray(item.tags) ? item.tags : [],
        genre: genreText,
        origin,
        cnScore,
        totalEpisodes,
        episodesCount: totalEpisodes,
        finished: typeof item.finished === 'boolean' ? item.finished : true,
        stats: { views, likes, stars },
        source: item.source || 'narto',
        ep1Url,
        streamUrl: ep1Url,
        episodes: ep1Url ? [{ no: 1, id: `${item.id}_1`, url: ep1Url, streamUrl: ep1Url }] : [],
        subMode,
        isDubbed,
        hasDub: isDubbed,
        hasSub: isHardsub || subMode === 'vtt_native',
        hasEmbeddedSub: isHardsub,
        verifiedVttCount,
        readySubCount,
        isFlexTv: false,
        updatedAt: item.updatedAt || null
    };
}

function cleanTitleForDedup(t) {
    return String(t || '')
        .toLowerCase()
        .replace(/[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/g, '');
}

const CATEGORY_KEYWORD_MAP = {
    'cn-hot': ['__cn__'],
    'trung-quoc': ['__cn__'],
    'co-trang': ['co trang', 'cung dau', 'vuong gia', 'hoang hau', 'vuong phi', 'hoang de', 'hoang thuong', 'thai tu', 'thai hau', 'phu quan', 'hau cung', 'de vuong', 'tuong quan', 'thon nu', 'thien tue', 'luoi guom', 'ba map', 'gia dinh thien tai', 'co dai', 'xuyen khong', 'xuyen sach'],
    'tong-tai': ['tong tai', 'hao mon', 'chu tich', 'thieu gia', 'dai gia', 'ty phu', 'ceo', 'giam doc', 'thien kim', 'dai tieu thu'],
    'bao-thu': ['bao thu', 'va mat', 'tra thu', 'tra nam', 'phan cong', 'tieu tam', 'tra xanh', 'ly hon', 'lat mat', 'huy hon', 'phan kich'],
    'trong-sinh': ['trong sinh', 'trung sinh', 'hoi sinh', 'song lai', 'tro lai', 'quay ve', 'tai sinh', 'kiep truoc'],
    'gia-dinh': ['gia dinh', 'me chong', 'con dau', 'tinh than', 'bao boi', 'con gai', 'con trai', 'nha chong', 'cha me', 'ba que', 'phuc bao', 'nha ho'],
    'tu-chan': ['tu chan', 'huyen huyen', 'tu tien', 'tien hiep', 'vo dich', 'tien ton', 'linh can', 'ma ton', 'lao to', 'than y', 'he thong', 'o re', 'cham cong'],
    'ngot-sung': ['ngot sung', 'cuoi truoc yeu sau', 'chieu vo', 'sung ai', 'hon nhan', 'cung chieu', 'yeu em', 'tinh yeu', 'vo yeu', 'hop dong'],
    'nghich-tap': ['nghich tap', 'vuon len', 'lat keo', 'phan khang', 'vut sang', 'toa sang', 'phe vat', 'ba dao'],
    'chien-than': ['chien than', 'long vuong', 'do thi', 'than y', 'tong su', 'ong trum', 'sat thu'],
    'xuyen-khong': ['xuyen khong', 'xuyen sach', 'co dai', 'xuyen thu', 'xuyen ve', 'he thong', 'dai chu', 'gia dinh'],
    'vietsub-fresh': ['__vietsub__'],
    'vietsub-native': ['__vietsub__'],
    'vietsub': ['__vietsub__'],
    'narto-dubbed': ['__dubbed__'],
    'long-tieng': ['__dubbed__'],
    'dubbed': ['__dubbed__'],
    'flextv-presubbed': ['__hardsub__'],
    'hardsub': ['__hardsub__']
};

const GENRE_SHELF_DEFS = [
    { id: 'co-trang', title: '👑 Cổ Trang, Cung Đấu & Xuyên Không', genre: 'Cổ trang Trung Hoa, Hoàng hậu, Vương phi, Xuyên không' },
    { id: 'tong-tai', title: '🔥 Tổng Tài & Hào Môn Trung Hoa', genre: 'Tổng tài, Hào môn, Đại tiểu thư, Chủ tịch' },
    { id: 'bao-thu', title: '⚡ Báo Thù, Ly Hôn & Vả Mặt Cực Gắt', genre: 'Báo thù & Vả mặt, Ly hôn, Trà xanh, Lật mặt' },
    { id: 'gia-dinh', title: '👨‍👩‍👧 Mẹ Chồng, Con Dâu & Gia Đình', genre: 'Mẹ chồng con dâu, Gia đình hào môn, Bảo bối' },
    { id: 'tu-chan', title: '⚔️ Tu Tiên, Thần Y & Hệ Thống', genre: 'Tu tiên, Lão tổ, Thần y, Hệ thống, Ở rể' },
    { id: 'ngot-sung', title: '🍬 Ngọt Sủng & Cưới Trước Yêu Sau', genre: 'Ngọt sủng, Cưng chiều, Hôn nhân hợp đồng' },
    { id: 'trong-sinh', title: '🌀 Trọng Sinh & Sống Lại Lật Kèo', genre: 'Trọng sinh, Hồi sinh, Tái sinh, Lật kèo' },
    { id: 'nghich-tap', title: '💪 Nghịch Tập & Vươn Lên', genre: 'Nghịch tập, Vươn lên, Phản kích' },
    { id: 'chien-than', title: '🛡️ Chiến Thần & Đô Thị', genre: 'Chiến thần, Thần y, Đô thị' },
    { id: 'xuyen-khong', title: '🏯 Xuyên Không & Cổ Đại', genre: 'Xuyên không, Xuyên sách, Cổ đại' }
];

function dedupeDramasByTitle(list, limit = 12) {
    const out = [];
    const seenTitles = new Set();
    const seenIds = new Set();
    for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (!d || !d.id) continue;
        const tKey = cleanTitleForDedup(d.title);
        if (seenIds.has(d.id) || (tKey && seenTitles.has(tKey))) continue;
        seenIds.add(d.id);
        if (tKey) seenTitles.add(tKey);
        out.push(d);
        if (out.length >= limit) break;
    }
    return out;
}

function buildFullHomeData() {
    loadLocalSeeds();

    // Chỉ dùng searchIndexEntries (100% đã qua cổng Vietsub/Dub + ảnh hợp lệ + link sống, đã xếp phim Trung Quốc lên đầu)
    const normalizedEntries = [];
    const seenIds = new Set();
    for (let i = 0; i < searchIndexEntries.length; i++) {
        const entry = searchIndexEntries[i];
        if (!entry || !entry.item || !entry.item.id) continue;
        const idStr = String(entry.item.id);
        if (seenIds.has(idStr)) continue;
        seenIds.add(idStr);
        const norm = normalizeDramaItem(entry.item);
        if (norm) {
            normalizedEntries.push({
                drama: norm,
                haystack: entry.haystack,
                subMode: norm.subMode,
                cnScore: norm.cnScore || 0
            });
        }
    }

    const allPool = normalizedEntries.map(e => e.drama);
    const cnOnlyEntries = normalizedEntries.filter(e => e.cnScore >= 1);
    const cnPool = cnOnlyEntries.map(e => e.drama);

    // Helper chọn kệ theo từ khóa (luôn xếp phim Trung Quốc cnScore 2 -> 1 -> 0 trước)
    const buildGenreShelfItems = (shelfId, limit = 12) => {
        const keywords = CATEGORY_KEYWORD_MAP[shelfId] || [];
        if (!keywords.length) return [];
        const matched = [];
        for (let i = 0; i < normalizedEntries.length; i++) {
            const e = normalizedEntries[i];
            if (keywords.some(kw => e.haystack.includes(kw))) {
                matched.push(e.drama);
            }
        }
        matched.sort((a, b) => (b.cnScore || 0) - (a.cnScore || 0));
        return dedupeDramasByTitle(matched, limit);
    };

    // 1. Tuyển chọn 6 phim Hero Spotlight: 100% Phim Ngắn Trung Quốc, đa dạng 6 đề tài Trung Hoa (không trùng mô-típ tiêu đề)
    const heroBuckets = [
        buildGenreShelfItems('co-trang', 8).filter(d => d.cnScore >= 1),
        buildGenreShelfItems('tong-tai', 8).filter(d => d.cnScore >= 1),
        buildGenreShelfItems('tu-chan', 8).filter(d => d.cnScore >= 1),
        buildGenreShelfItems('ngot-sung', 8).filter(d => d.cnScore >= 1),
        buildGenreShelfItems('gia-dinh', 8).filter(d => d.cnScore >= 1),
        cnPool.filter(d => d.subMode === 'dub_vi')
    ];
    const heroCandidates = [];
    const heroUsedIds = new Set();
    const heroUsedTitles = new Set();
    const heroUsedPrefixes = new Set();
    const getTitlePrefix2 = (t) => stripVietnameseTonesFast(t).split(/\s+/).slice(0, 2).join(' ');
    for (const bucket of heroBuckets) {
        const pick = bucket.find(d => {
            if (!d || heroUsedIds.has(d.id)) return false;
            const tk = cleanTitleForDedup(d.title);
            const pref = getTitlePrefix2(d.title);
            return (!tk || !heroUsedTitles.has(tk)) && (!pref || !heroUsedPrefixes.has(pref));
        }) || bucket.find(d => {
            const tk = cleanTitleForDedup(d.title);
            return d && !heroUsedIds.has(d.id) && (!tk || !heroUsedTitles.has(tk));
        });
        if (pick) {
            heroUsedIds.add(pick.id);
            const tk = cleanTitleForDedup(pick.title);
            const pref = getTitlePrefix2(pick.title);
            if (tk) heroUsedTitles.add(tk);
            if (pref) heroUsedPrefixes.add(pref);
            heroCandidates.push(pick);
        }
    }
    const heroItems = dedupeDramasByTitle([...heroCandidates, ...cnPool, ...allPool], 6);

    // 2. Kệ Phim Trung Quốc Hot Nhất (đa dạng thể loại, lồng tiếng + Vietsub chọn lọc)
    const cnHotPool = dedupeDramasByTitle([
        ...heroItems,
        ...cnPool.filter(d => d.subMode === 'dub_vi').slice(0, 6),
        ...cnPool
    ], 12);

    // 3. Phim Vietsub Mới Nhất (ưu tiên Trung Quốc & VietShort trước)
    const vietshortPool = allPool.filter(d => d.source === 'vietshort');
    const vietsubPool = allPool.filter(d => d.subMode === 'vtt_native' || d.subMode === 'hardsub_vi');
    const freshVietsubPool = dedupeDramasByTitle([
        ...vietshortPool,
        ...vietsubPool
    ], 12);

    // 4. Phim Lồng Tiếng Việt 100% (ưu tiên phim Trung Quốc lồng tiếng đứng đầu)
    const dubbedPool = dedupeDramasByTitle(
        allPool.filter(d => d.subMode === 'dub_vi'),
        12
    );

    // 5. Phim Vietsub Chuẩn (Native VTT + Hardsub VI, ưu tiên phim Trung Quốc chưa trùng đầu kệ mới nhất)
    const freshIds = new Set(freshVietsubPool.slice(0, 6).map(d => d.id));
    const nativeVietsubOrdered = [
        ...vietsubPool.filter(d => !freshIds.has(d.id)),
        ...vietsubPool.filter(d => freshIds.has(d.id))
    ];
    const nativeVietsubPool = dedupeDramasByTitle(nativeVietsubOrdered, 12);

    // 6. Top 10 Hot Nhất (ưu tiên mạnh phim ngắn Trung Quốc để đầu trang & "Xem tiếp" 100% là C-Drama hot)
    const scoredCandidates = allPool.map((item, idx) => {
        const v = item.stats?.views || 500;
        const l = item.stats?.likes || 35;
        const s = item.stats?.stars || 5;
        const cnBonus = item.cnScore === 2 ? 3200 : (item.cnScore === 1 ? 2200 : 0);
        const recencyBonus = Math.max(0, 1800 - (idx * 20));
        const dubbedBonus = item.subMode === 'dub_vi' ? 350 : 0;
        const vietshortBonus = item.source === 'vietshort' ? 500 : 0;
        const hotScore = cnBonus + recencyBonus + dubbedBonus + vietshortBonus + (v * 1.8) + (l * 4) + (s * 10);
        return { ...item, _hotScore: hotScore };
    });
    scoredCandidates.sort((a, b) => b._hotScore - a._hotScore);
    const curatedTop10 = dedupeDramasByTitle(scoredCandidates, 10).map(({ _hotScore, ...rest }) => rest);

    // 7. Phim Mới Hôm Nay (ưu tiên Trung Quốc trước)
    const freshReleases = dedupeDramasByTitle([...vietshortPool, ...cnPool, ...allPool], 16);

    // 8. Kệ phim trưng bày: Đưa đề tài Trung Quốc & các kệ C-Drama chủ lực lên ĐẦU TIÊN
    const allShelves = [];
    if (cnHotPool.length >= 4) {
        allShelves.push({
            id: 'cn-hot',
            title: '🐉 Phim Ngắn Trung Quốc Hot Nhất (C-Drama Chọn Lọc)',
            genre: 'Tuyển Tập Phim Ngắn Trung Hoa Kịch Tính Nhất',
            items: cnHotPool
        });
    }

    // 3 kệ đề tài Trung Quốc ăn khách nhất lên ngay top đầu
    const priorityGenreIds = ['co-trang', 'tong-tai', 'bao-thu'];
    for (const gid of priorityGenreIds) {
        const def = GENRE_SHELF_DEFS.find(x => x.id === gid);
        if (!def) continue;
        const distinct = buildGenreShelfItems(def.id, 12);
        if (distinct.length >= 4) {
            allShelves.push({
                id: def.id,
                title: def.title,
                genre: def.genre,
                items: distinct
            });
        }
    }

    if (dubbedPool.length > 0) {
        allShelves.push({
            id: 'narto-dubbed',
            title: '🎙️ Phim Ngắn Trung Quốc Lồng Tiếng (Thuyết Minh Chuẩn)',
            genre: 'Lồng Tiếng Việt 100%, Âm Thanh Sống Động',
            items: dubbedPool
        });
    }
    if (freshVietsubPool.length > 0) {
        allShelves.push({
            id: 'vietsub-fresh',
            title: '✨ Phim Ngắn Vietsub Mới Cập Nhật',
            genre: 'Phim Ngắn Trung Quốc & Vietsub Mới Nhất',
            items: freshVietsubPool
        });
    }

    // Các kệ thể loại Trung Quốc còn lại (Gia đình/Mẹ chồng, Tu tiên/Thần y, Ngọt sủng, Trọng sinh, Nghịch tập...)
    const addedShelfIds = new Set(allShelves.map(s => s.id));
    for (const def of GENRE_SHELF_DEFS) {
        if (addedShelfIds.has(def.id)) continue;
        const distinct = buildGenreShelfItems(def.id, 12);
        if (distinct.length >= 4) {
            allShelves.push({
                id: def.id,
                title: def.title,
                genre: def.genre,
                items: distinct
            });
        }
    }

    if (nativeVietsubPool.length > 0) {
        allShelves.push({
            id: 'vietsub-native',
            title: '⭐ Phim Ngắn Vietsub Chuẩn 100% (Phụ Đề Sẵn)',
            genre: 'Phụ Đề Vietsub Rời & Hardsub Sắc Nét',
            items: nativeVietsubPool
        });
    }

    const popular = dedupeDramasByTitle(
        cnPool.length > 10 ? [...cnPool.slice(6, 26), ...vietsubPool] : allPool.slice(0, 18),
        18
    );

    return {
        hero: heroItems,
        trending: curatedTop10,
        top10: curatedTop10,
        allShelves,
        popular,
        latest: freshReleases,
        totalAvailable: allPool.length
    };
}

/**
 * Get curated home page dramas with lazy shelf slicing support
 */
async function getHomeDramas({ includeAllShelves = false, initialShelfCount = 4 } = {}) {
    const cacheKey = 'home_dramas_full_v3_cn';
    let full = getCached(cacheKey);
    if (!full) {
        full = buildFullHomeData();
        setCache(cacheKey, full);
    }

    const count = includeAllShelves
        ? full.allShelves.length
        : Math.max(0, Number.isFinite(Number(initialShelfCount)) ? Number(initialShelfCount) : 4);

    return {
        hero: full.hero,
        trending: full.trending,
        top10: full.top10,
        shelves: full.allShelves.slice(0, count),
        totalShelves: full.allShelves.length,
        allShelfMeta: full.allShelves.map(s => ({
            id: s.id,
            title: s.title,
            genre: s.genre,
            count: s.items.length
        })),
        popular: full.popular,
        latest: full.latest,
        totalAvailable: full.totalAvailable
    };
}

/**
 * Lazy-load remaining home shelves in paginated chunks
 */
async function getShelves(offset = 0, limit = 4) {
    const full = await getHomeDramas({ includeAllShelves: true });
    const allShelves = full.shelves || [];
    const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
    const safeLimit = Math.min(12, Math.max(1, parseInt(limit, 10) || 4));
    const sliced = allShelves.slice(safeOffset, safeOffset + safeLimit);
    const nextOffset = safeOffset + sliced.length;
    return {
        shelves: sliced,
        total: allShelves.length,
        hasMore: nextOffset < allShelves.length,
        nextOffset
    };
}

/**
 * Get category list (with pagination & strict 100% Vietsub/Dub gate)
 */
async function getCategoryDramas(category = 'rank-hot-drama', page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const catId = (category === 'trending' || category === 'rank' || category === 'all')
        ? 'rank-hot-drama'
        : String(category || 'rank-hot-drama').trim().toLowerCase();
    const cacheKey = `cat_v3_${catId}_p${pageNum}`;
    const cached = getCached(cacheKey);
    if (cached) return cached;

    loadLocalSeeds();
    let matchedItems;
    if (catId === 'rank-hot-drama' || catId === '1' || !catId) {
        matchedItems = searchIndexEntries.map(e => e.item);
    } else {
        const keywords = CATEGORY_KEYWORD_MAP[catId];
        if (keywords && keywords[0] === '__cn__') {
            matchedItems = searchIndexEntries.filter(e => (e.cnScore || 0) >= 1).map(e => e.item);
        } else if (keywords && keywords[0] === '__dubbed__') {
            matchedItems = searchIndexEntries.filter(e => e.subMode === 'dub_vi').map(e => e.item);
        } else if (keywords && keywords[0] === '__vietsub__') {
            matchedItems = searchIndexEntries.filter(e => e.subMode === 'vtt_native' || e.subMode === 'hardsub_vi').map(e => e.item);
        } else if (keywords && keywords[0] === '__hardsub__') {
            matchedItems = searchIndexEntries.filter(e => e.subMode === 'hardsub_vi').map(e => e.item);
        } else if (Array.isArray(keywords) && keywords.length > 0) {
            matchedItems = searchIndexEntries
                .filter(e => keywords.some(kw => e.haystack.includes(kw)))
                .map(e => e.item);
        } else {
            const catClean = stripVietnameseTonesFast(catId.replace(/[-_]+/g, ' '));
            matchedItems = searchIndexEntries
                .filter(e => e.haystack.includes(catClean))
                .map(e => e.item);
        }
    }

    const pageSize = 20;
    const startIdx = (pageNum - 1) * pageSize;
    const pageItems = matchedItems.slice(startIdx, startIdx + pageSize);

    const result = {
        items: pageItems.map(normalizeDramaItem).filter(Boolean),
        page: pageNum,
        total: matchedItems.length,
        hasMore: startIdx + pageSize < matchedItems.length
    };
    setCache(cacheKey, result);
    return result;
}

function stripVietnameseTones(str) {
    return stripVietnameseTonesFast(str);
}

/**
 * Search short dramas by keyword (100% Vietsub/Dub gated)
 */
async function searchDramas(query = '') {
    const rawQ = String(query || '').trim().slice(0, 120);
    const qClean = stripVietnameseTonesFast(rawQ);
    const cacheKey = `search_v5_${qClean}`;
    const cached = getCached(cacheKey);
    if (cached) return cached;

    loadLocalSeeds();

    let filtered = [];
    if (!qClean) {
        filtered = searchIndexEntries.slice(0, 30).map(e => e.item);
    } else {
        const matchedEntries = [];
        for (let i = 0; i < searchIndexEntries.length; i++) {
            const entry = searchIndexEntries[i];
            if (entry.haystack.includes(qClean)) {
                matchedEntries.push(entry);
            }
        }
        matchedEntries.sort((a, b) => {
            const aTitleMatch = a.titleClean.includes(qClean) ? 1 : 0;
            const bTitleMatch = b.titleClean.includes(qClean) ? 1 : 0;
            if (bTitleMatch !== aTitleMatch) return bTitleMatch - aTitleMatch;
            const cnDiff = (b.cnScore || 0) - (a.cnScore || 0);
            if (cnDiff !== 0) return cnDiff;
            const aVs = a.item.source === 'vietshort' ? 1 : 0;
            const bVs = b.item.source === 'vietshort' ? 1 : 0;
            if (bVs !== aVs) return bVs - aVs;
            return (b.hasSubPriority ? 1 : 0) - (a.hasSubPriority ? 1 : 0);
        });
        filtered = matchedEntries.slice(0, 60).map(e => e.item);
    }

    const items = filtered.map(normalizeDramaItem).filter(Boolean);
    setCache(cacheKey, items);
    return items;
}

// =======================================================
// 📂 PER-DRAMA ASYNC EPISODE LOADER (LRU MAX 40)
// =======================================================

const PERMANENT_SUBTITLES_DIR = path.join(DATA_DIR, 'subtitles');
const TMP_SUBTITLES_DIR = path.join(os.tmpdir(), 'aphim-subtitles-cache');
const SUBTITLES_DIR = process.env.SUBTITLES_CACHE_DIR || PERMANENT_SUBTITLES_DIR;

try {
    if (!fs.existsSync(PERMANENT_SUBTITLES_DIR)) fs.mkdirSync(PERMANENT_SUBTITLES_DIR, { recursive: true });
    if (!fs.existsSync(SUBTITLES_DIR)) fs.mkdirSync(SUBTITLES_DIR, { recursive: true });
} catch (_) {}

// Async cached directory index of local data/subtitles/*.vtt (avoids sync fs.readdirSync per request)
let diskSubIndexMap = new Map();
let diskSubIndexTs = 0;
let diskSubIndexInFlight = null;
const DISK_SUB_INDEX_TTL_MS = 30 * 1000;

async function getDiskSubtitleEpisodesSet(dramaId) {
    const now = Date.now();
    if (now - diskSubIndexTs >= DISK_SUB_INDEX_TTL_MS) {
        if (!diskSubIndexInFlight) {
            diskSubIndexInFlight = (async () => {
                const nextMap = new Map();
                try {
                    const files = await fsp.readdir(SUBTITLES_DIR);
                    for (let i = 0; i < files.length; i++) {
                        const f = files[i];
                        if (!f.endsWith('.vtt')) continue;
                        const m = f.match(/^(.+)_(\d+)\.vtt$/);
                        if (!m) continue;
                        const dId = m[1];
                        const epNo = parseInt(m[2], 10);
                        if (!Number.isFinite(epNo) || epNo <= 0) continue;
                        let s = nextMap.get(dId);
                        if (!s) {
                            s = new Set();
                            nextMap.set(dId, s);
                        }
                        s.add(epNo);
                    }
                    diskSubIndexMap = nextMap;
                    diskSubIndexTs = Date.now();
                } catch (_) {}
            })().finally(() => {
                diskSubIndexInFlight = null;
            });
        }
        await diskSubIndexInFlight;
    }
    return diskSubIndexMap.get(dramaId) || new Set();
}

function recordDiskSubtitleEpisode(dramaId, epNo) {
    if (!dramaId || !epNo) return;
    let s = diskSubIndexMap.get(dramaId);
    if (!s) {
        s = new Set();
        diskSubIndexMap.set(dramaId, s);
    }
    s.add(Number(epNo));
}

async function loadDramaEpisodesAsync(safeId, fallbackMeta = null) {
    if (isSafeDramaId(safeId)) {
        const epPath = path.join(EPISODES_DIR, `${safeId}.json`);
        try {
            const raw = await fsp.readFile(epPath, 'utf-8');
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.episodes) && parsed.episodes.length > 0) {
                return parsed.episodes;
            }
        } catch (err) {
            if (err && err.code !== 'ENOENT') {
                console.warn(`[PhimNgan] Failed to read episode file ${safeId}.json:`, err.message);
            }
        }
    }
    if (fallbackMeta && Array.isArray(fallbackMeta.episodes) && fallbackMeta.episodes.length > 0) {
        return fallbackMeta.episodes;
    }
    return [];
}

/**
 * Get detailed drama data hydrated with episode list from split store via bounded LRU (40 dramas).
 * NEVER falls back to Feifan raw Chinese dramas!
 */
async function getDramaDetail(dramaId) {
    if (!dramaId) return null;
    const cleanId = String(dramaId).trim();
    if (!isSafeDramaId(cleanId)) return null;

    const cacheKey = `detail_v3_${cleanId}`;
    const cached = getCached(cacheKey);
    if (cached) return cached;

    if (detailInFlight.has(cleanId)) {
        return detailInFlight.get(cleanId);
    }

    const loadPromise = (async () => {
        await ensureSeedsLoadedAsync();
        const found = findSeedDrama(cleanId);
        if (!found) return null;
        if (found.source === 'feifan' || found.source === 'chinese_direct_clean') return null;

        const safeId = String(found.id || cleanId).trim();
        const rawEpisodes = await loadDramaEpisodesAsync(safeId, found);
        if (!Array.isArray(rawEpisodes) || rawEpisodes.length === 0) return null;

        const episodes = [];
        let nativeSubCount = 0;
        for (let i = 0; i < rawEpisodes.length; i++) {
            const ep = rawEpisodes[i];
            if (!ep) continue;
            const directUrl = unwrapNartoMediaUrl(ep.url || ep.streamUrl || '');
            if (!directUrl) continue;
            const epNo = Number(ep.no) || (i + 1);
            const rawSub = ep.subtitleUrl ? unwrapNartoMediaUrl(ep.subtitleUrl) : '';
            const cleanSub = (rawSub && /^https?:\/\//i.test(rawSub) && !isDeadOrExpiringStreamUrl(rawSub)) ? rawSub : '';
            if (cleanSub) nativeSubCount++;

            const hydratedEp = {
                no: epNo,
                id: String(ep.id || `${safeId}_${epNo}`),
                title: ep.title || `Tập ${epNo}`,
                url: directUrl,
                streamUrl: directUrl,
                duration: Number(ep.duration) || 90
            };
            if (cleanSub) {
                hydratedEp.subtitleUrl = cleanSub;
            }
            episodes.push(hydratedEp);
        }

        if (episodes.length === 0) return null;

        const subMode = resolveEffectiveSubMode({
            ...found,
            ep1Url: episodes[0].url,
            verifiedVttCount: nativeSubCount || found.verifiedVttCount || 0
        });
        if (!subMode) return null;

        const isDubbed = subMode === 'dub_vi';
        const isHardsub = subMode === 'hardsub_vi';
        let readySubCount = episodes.length;
        if (subMode === 'vtt_native') {
            const diskSet = await getDiskSubtitleEpisodesSet(safeId);
            const readySet = new Set(diskSet);
            for (const ep of episodes) {
                if (ep.subtitleUrl) readySet.add(ep.no);
            }
            readySubCount = Math.min(episodes.length, readySet.size);
        }

        const verifiedVttCount = subMode === 'vtt_native'
            ? Math.max(nativeSubCount, Number(found.verifiedVttCount || 0))
            : 0;
        const cover = normalizeCoverUrl(found.cover);

        const detail = formatDramaStreamUrls({
            ...found,
            id: safeId,
            slug: String(found.slug || safeId),
            cover,
            thumb: cover,
            ep1Url: episodes[0].url,
            streamUrl: episodes[0].url,
            totalEpisodes: episodes.length,
            episodesCount: episodes.length,
            subMode,
            isDubbed,
            hasDub: isDubbed,
            hasSub: isHardsub || subMode === 'vtt_native',
            hasEmbeddedSub: isHardsub,
            verifiedVttCount,
            readySubCount,
            isFlexTv: false,
            episodes
        });

        setCache(cacheKey, detail);
        if (safeId !== cleanId) {
            setCache(`detail_v3_${safeId}`, detail);
        }
        return detail;
    })().finally(() => {
        detailInFlight.delete(cleanId);
    });

    detailInFlight.set(cleanId, loadPromise);
    return loadPromise;
}

/**
 * Resolve direct episode stream URL. Returns `null` if unavailable (NEVER swaps with raw Chinese Feifan drama!).
 */
async function getEpisodeStream(sid, vid) {
    if (!sid) return null;
    const cleanId = String(sid).trim();
    if (!isSafeDramaId(cleanId)) return null;
    try {
        const detail = await getDramaDetail(cleanId);
        if (detail && Array.isArray(detail.episodes) && detail.episodes.length > 0) {
            let ep = null;
            if (vid) {
                ep = detail.episodes.find(e => String(e.id) === String(vid) || String(e.no) === String(vid));
                if (!ep) {
                    const m = String(vid).match(/_(\d+)$/);
                    if (m) {
                        const epNo = parseInt(m[1], 10);
                        ep = detail.episodes.find(e => e.no === epNo) || detail.episodes[epNo - 1];
                    }
                }
            }
            if (!ep) ep = detail.episodes[0];
            if (ep && (ep.streamUrl || ep.url)) {
                return ep.streamUrl || ep.url;
            }
        }
    } catch (_) {}
    return null;
}

// =======================================================
// 💬 HONEST NATIVE SUBTITLE ENGINE (NO FAKE BANNERS / NO HALLUCINATION)
// =======================================================

const GITHUB_SUBTITLES_TOKEN = process.env.GITHUB_SUBTITLES_TOKEN || '';
const GITHUB_SUBTITLES_REPO = process.env.GITHUB_SUBTITLES_REPO || 'AlanTran-IT/static-assets';
const GITHUB_CDN_BASE = `https://cdn.jsdelivr.net/gh/${GITHUB_SUBTITLES_REPO}@main/subtitles`;

const subtitlesRamCache = new Map();
const MAX_RAM_CACHE_SIZE = 500;

function getSubtitleFromRam(key) {
    if (subtitlesRamCache.has(key)) {
        const val = subtitlesRamCache.get(key);
        subtitlesRamCache.delete(key);
        subtitlesRamCache.set(key, val);
        return val;
    }
    return null;
}

function setSubtitleToRam(key, vttContent) {
    if (!key || !vttContent) return;
    if (subtitlesRamCache.size >= MAX_RAM_CACHE_SIZE) {
        const oldestKey = subtitlesRamCache.keys().next().value;
        if (oldestKey !== undefined) subtitlesRamCache.delete(oldestKey);
    }
    subtitlesRamCache.set(key, vttContent);
}

async function fetchSubtitleFromGitHubCdn(dramaId, episodeNum) {
    const fileName = `${dramaId}_${episodeNum}.vtt`;
    try {
        const cdnUrl = `${GITHUB_CDN_BASE}/${fileName}`;
        const res = await axios.get(cdnUrl, { timeout: 3000, validateStatus: () => true });
        if (res.status === 200 && typeof res.data === 'string' && validateVietnameseVtt(res.data, 3)) {
            return res.data;
        }
    } catch (_) {}

    try {
        const rawUrl = `https://raw.githubusercontent.com/${GITHUB_SUBTITLES_REPO}/main/subtitles/${fileName}`;
        const res = await axios.get(rawUrl, { timeout: 3000, validateStatus: () => true });
        if (res.status === 200 && typeof res.data === 'string' && validateVietnameseVtt(res.data, 3)) {
            return res.data;
        }
    } catch (_) {}

    return null;
}

async function fetchNativeEpisodeSubtitle(rawSubUrl) {
    const unwrapped = unwrapNartoMediaUrl(rawSubUrl);
    if (!unwrapped || !/^https?:\/\//i.test(unwrapped)) return null;
    if (isDeadOrExpiringStreamUrl(unwrapped)) return null;

    const check = await validateSafeUpstreamUrl(unwrapped);
    if (!check || !check.safe) return null;

    try {
        const res = await axios.get(check.url, {
            timeout: 8000,
            responseType: 'text',
            maxContentLength: 2 * 1024 * 1024,
            maxBodyLength: 2 * 1024 * 1024,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
                'Accept': 'text/vtt, text/plain, */*'
            },
            validateStatus: () => true
        });
        if (res.status !== 200 || typeof res.data !== 'string' || res.data.trim().length < 20) {
            return null;
        }
        const vtt = srtToWebVtt(res.data);
        if (!validateVietnameseVtt(vtt, 3)) {
            return null;
        }
        return vtt;
    } catch (_) {
        return null;
    }
}

async function getEpisodeSubtitle(dramaId, epNo = 1, locale = 'vi_VN') {
    const result = await getEpisodeSubtitleResult(dramaId, epNo, locale);
    return result.success ? result.vtt : null;
}

/**
 * Honest Native Subtitle Resolution:
 * 1. `dub_vi` -> `{ success: true, vtt: null, hasSub: false, subMode: 'dub_vi', isDubbed: true, isEmbedded: true, source: 'dub_vi' }`
 * 2. `hardsub_vi` -> `{ success: true, vtt: null, hasSub: true, subMode: 'hardsub_vi', isDubbed: false, isEmbedded: true, isPreSubbed: true, source: 'hardsub_vi' }`
 * 3. `vtt_native` -> RAM LRU -> local `data/subtitles/<id>_<ep>.vtt` -> native `ep.subtitleUrl` (VTT/SRT) -> GitHub CDN
 *    (AllShorts 403 CF & on-the-fly Gemini hallucination DISABLED!)
 */
async function getEpisodeSubtitleResult(dramaId, epNo = 1, locale = 'vi_VN') {
    if (!dramaId) return { success: false, vtt: null, hasSub: false, reason: 'missing_id' };
    const cleanId = String(dramaId).trim();
    if (!isSafeDramaId(cleanId)) {
        return { success: false, vtt: null, hasSub: false, reason: 'invalid_id' };
    }
    const episodeNum = Math.max(1, parseInt(epNo, 10) || 1);

    await ensureSeedsLoadedAsync();
    const foundMeta = findSeedDrama(cleanId);
    const canonicalId = String(foundMeta?.id || cleanId);
    const subMode = foundMeta ? resolveEffectiveSubMode(foundMeta) : null;

    if (subMode === 'dub_vi') {
        return {
            success: true,
            vtt: null,
            hasSub: false,
            subMode: 'dub_vi',
            isDubbed: true,
            isEmbedded: true,
            isPreSubbed: false,
            source: 'dub_vi'
        };
    }

    if (subMode === 'hardsub_vi') {
        return {
            success: true,
            vtt: null,
            hasSub: true,
            subMode: 'hardsub_vi',
            isDubbed: false,
            isEmbedded: true,
            isPreSubbed: true,
            source: 'hardsub_vi'
        };
    }

    const cacheKey = `sub_${canonicalId}_${episodeNum}_${locale}`;

    // 1. RAM LRU cache (0ms)
    const ramCached = getSubtitleFromRam(cacheKey);
    if (ramCached) {
        return { success: true, vtt: ramCached, hasSub: true, subMode: 'vtt_native', source: 'ram' };
    }

    // 2. Local disk cache `data/subtitles/<id>_<ep>.vtt` (async fsp.readFile)
    const diskPath = path.join(SUBTITLES_DIR, `${canonicalId}_${episodeNum}.vtt`);
    try {
        const diskContent = await fsp.readFile(diskPath, 'utf-8');
        if (validateVietnameseVtt(diskContent, 3)) {
            setSubtitleToRam(cacheKey, diskContent);
            return { success: true, vtt: diskContent, hasSub: true, subMode: 'vtt_native', source: 'disk' };
        }
    } catch (_) {}

    // 3. Episode's native `ep.subtitleUrl` (VTT hoặc SRT -> WebVTT, kiểm tra SSRF & tiếng Việt thật >= 3 cues)
    const detail = await getDramaDetail(canonicalId);
    if (detail && Array.isArray(detail.episodes) && detail.episodes.length > 0) {
        const targetEp = detail.episodes.find(e => e.no === episodeNum) || detail.episodes[episodeNum - 1];
        if (targetEp && targetEp.subtitleUrl) {
            const nativeVtt = await fetchNativeEpisodeSubtitle(targetEp.subtitleUrl);
            if (nativeVtt) {
                setSubtitleToRam(cacheKey, nativeVtt);
                recordDiskSubtitleEpisode(canonicalId, episodeNum);
                fsp.writeFile(diskPath, nativeVtt, 'utf-8').catch(() => {});
                return { success: true, vtt: nativeVtt, hasSub: true, subMode: 'vtt_native', source: 'native_vtt' };
            }
        }
    }

    // 4. GitHub CDN fallback (chỉ nhận file có >= 3 cue tiếng Việt thật)
    const cdnVtt = await fetchSubtitleFromGitHubCdn(canonicalId, episodeNum);
    if (cdnVtt) {
        setSubtitleToRam(cacheKey, cdnVtt);
        recordDiskSubtitleEpisode(canonicalId, episodeNum);
        fsp.writeFile(diskPath, cdnVtt, 'utf-8').catch(() => {});
        return { success: true, vtt: cdnVtt, hasSub: true, subMode: 'vtt_native', source: 'github_cdn' };
    }

    return {
        success: false,
        vtt: null,
        hasSub: false,
        subMode: subMode || 'vtt_native',
        reason: 'not_found',
        message: 'Tập này hiện chưa có file phụ đề rời.'
    };
}

// =======================================================
// 🎯 ON-DEMAND PREFETCH (CHỈ DÀNH CHO VTT_NATIVE + TẬP KẾ TIẾP)
// =======================================================

const MAX_FOCUS_CONCURRENCY = 2;
const focusState = {
    dramaId: null,
    currentEp: 1,
    inFlight: new Set()
};

function focusDrama(dramaId, currentEpNo = 1) {
    if (!dramaId) return false;
    const cleanId = String(dramaId).trim();
    if (!isSafeDramaId(cleanId)) return false;
    const knownDrama = findSeedDrama(cleanId);
    if (!knownDrama) return false;

    const subMode = resolveEffectiveSubMode(knownDrama);
    // Không cần prefetch VTT cho phim lồng tiếng hoặc hardsub sẵn
    if (subMode === 'dub_vi' || subMode === 'hardsub_vi') return false;

    const epNum = Math.max(1, parseInt(currentEpNo, 10) || 1);
    const totalEps = knownDrama.totalEpisodes || knownDrama.episodesCount || 0;
    if (totalEps > 0 && epNum >= totalEps) return false;

    const canonicalId = String(knownDrama.id || cleanId);
    focusState.dramaId = canonicalId;
    focusState.currentEp = epNum;

    const nextEp = epNum + 1;
    const taskKey = `${canonicalId}_${nextEp}`;
    const ramKey = `sub_${canonicalId}_${nextEp}_vi_VN`;

    if (focusState.inFlight.size >= MAX_FOCUS_CONCURRENCY) return false;
    if (!getSubtitleFromRam(ramKey) && !focusState.inFlight.has(taskKey)) {
        focusState.inFlight.add(taskKey);
        (async () => {
            try {
                await getEpisodeSubtitleResult(canonicalId, nextEp, 'vi_VN');
            } catch (_) {
            } finally {
                focusState.inFlight.delete(taskKey);
            }
        })();
        return true;
    }
    return false;
}

/**
 * Honest `getReadySubtitles(dramaId)`:
 * - `dub_vi` / `hardsub_vi`: trả `[1..total]`
 * - `vtt_native`: trả CHÍNH XÁC danh sách số tập có `ep.subtitleUrl` hoặc file `.vtt` trên đĩa!
 */
async function getReadySubtitles(dramaId) {
    if (!dramaId) return [];
    const cleanId = String(dramaId).trim();
    if (!isSafeDramaId(cleanId)) return [];

    await ensureSeedsLoadedAsync();
    const foundDrama = findSeedDrama(cleanId);
    if (!foundDrama) return [];

    const canonicalId = String(foundDrama.id || cleanId);
    const subMode = resolveEffectiveSubMode(foundDrama);
    const total = Math.min(Math.max(Number(foundDrama.totalEpisodes || foundDrama.episodesCount || 0), 0), 500);

    if (subMode === 'dub_vi' || subMode === 'hardsub_vi') {
        return total > 0 ? Array.from({ length: total }, (_, i) => i + 1) : [];
    }

    if (subMode === 'vtt_native') {
        const readySet = new Set(await getDiskSubtitleEpisodesSet(canonicalId));
        const detail = await getDramaDetail(canonicalId);
        if (detail && Array.isArray(detail.episodes)) {
            for (const ep of detail.episodes) {
                if (ep && ep.no && ep.subtitleUrl && !isDeadOrExpiringStreamUrl(ep.subtitleUrl)) {
                    readySet.add(Number(ep.no));
                }
            }
        }
        return Array.from(readySet)
            .filter(n => Number.isFinite(n) && n >= 1 && (total === 0 || n <= total))
            .sort((a, b) => a - b);
    }

    return [];
}

// =======================================================
// 🧹 DEFERRED ASYNC TEMP CLEANUP (ZERO SYNC BOOT BLOCKING)
// =======================================================

async function cleanOldSubtitles() {
    try {
        await fsp.access(TMP_SUBTITLES_DIR);
        const now = Date.now();
        const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
        const files = await fsp.readdir(TMP_SUBTITLES_DIR);
        for (const file of files) {
            if (!file.endsWith('.vtt')) continue;
            const fullPath = path.join(TMP_SUBTITLES_DIR, file);
            try {
                const stat = await fsp.stat(fullPath);
                if (now - stat.mtimeMs > MAX_AGE_MS) {
                    await fsp.unlink(fullPath);
                }
            } catch (_) {}
        }
    } catch (_) {}
}

setTimeout(() => {
    cleanOldSubtitles().catch(() => {});
}, 15000).unref();

// =======================================================
// ⚙️ ADMIN-ONLY / COMPATIBILITY EXPORTS
// =======================================================

let isBatchRunning = false;

async function batchTranslateDrama(dramaId, startEp = 1, endEp = 50, delayMs = 2000) {
    const cleanId = String(dramaId || '').trim();
    if (!isSafeDramaId(cleanId)) {
        return { success: false, message: 'dramaId không hợp lệ.' };
    }
    const safeStart = Math.max(1, parseInt(startEp, 10) || 1);
    const safeEnd = Math.min(safeStart + 200, Math.max(safeStart, parseInt(endEp, 10) || safeStart));
    const safeDelay = Math.max(500, Math.min(60000, parseInt(delayMs, 10) || 2000));

    if (isBatchRunning) {
        return { running: true, message: 'Đang có tiến trình tải phụ đề chạy.' };
    }
    isBatchRunning = true;

    (async () => {
        try {
            for (let ep = safeStart; ep <= safeEnd; ep++) {
                const diskPath = path.join(SUBTITLES_DIR, `${cleanId}_${ep}.vtt`);
                let exists = false;
                try { await fsp.access(diskPath); exists = true; } catch (_) {}
                if (exists) continue;
                await getEpisodeSubtitleResult(cleanId, ep, 'vi_VN');
                await new Promise(r => setTimeout(r, safeDelay));
            }
        } catch (e) {
            console.error('[Batch Native Sub] Error:', e.message);
        } finally {
            isBatchRunning = false;
        }
    })();

    return { success: true, message: `Đã khởi chạy đồng bộ phụ đề gốc từ tập ${safeStart} đến tập ${safeEnd}.` };
}

function refreshSeeds() {
    localSeedsMtime = 0;
    lastStatCheckTime = 0;
    homeCacheEntry = null;
    detailCache.clear();
    listSearchCache.clear();
    catalogLightSummaries = null;
    if (localSeedsCache) {
        triggerAsyncSeedRefreshIfChanged();
    } else {
        loadLocalSeeds(true);
    }
}

function clearAllCaches() {
    homeCacheEntry = null;
    detailCache.clear();
    listSearchCache.clear();
    subtitlesRamCache.clear();
    catalogLightSummaries = null;
    diskSubIndexTs = 0;
    lastStatCheckTime = 0;
    localSeedsMtime = 0;
    triggerAsyncSeedRefreshIfChanged();
}

// Disabled legacy Feifan raw-Chinese stubs (kept exported so no legacy caller crashes)
async function syncFromChinesePrimarySources() {
    return { disabled: true, reason: 'Raw Mandarin Feifan source disabled by 100% Vietsub/Dub policy' };
}
async function getStreamForDramaAndEpisode() {
    return null;
}
async function getPoolStreamForEpisode() {
    return null;
}

module.exports = {
    INDEX_PATH,
    EPISODES_DIR,
    isSafeDramaId,
    unwrapNartoMediaUrl,
    normalizeCoverUrl,
    srtToWebVtt,
    validateVietnameseVtt,
    isStrictVietnameseTitle,
    isDeadOrExpiringStreamUrl,
    resolveEffectiveSubMode,
    onIndexReloaded,
    loadLocalSeeds,
    ensureSeedsLoadedAsync,
    getCatalogLightSummaries,
    findSeedDrama,
    upsertSeedDrama,
    refreshSeeds,
    clearAllCaches,
    getHomeDramas,
    getShelves,
    getCategoryDramas,
    searchDramas,
    getDramaDetail,
    getEpisodeStream,
    getEpisodeSubtitle,
    getEpisodeSubtitleResult,
    focusDrama,
    getReadySubtitles,
    batchTranslateDrama,
    buildStreamUrl,
    formatPlayableStreamUrl,
    formatDramaStreamUrls,
    syncFromChinesePrimarySources,
    getStreamForDramaAndEpisode,
    getPoolStreamForEpisode
};

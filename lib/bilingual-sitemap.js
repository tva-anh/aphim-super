/**
 * lib/bilingual-sitemap.js
 * Nguồn dữ liệu Song Ngữ cho bộ sinh sitemap (CI + runtime).
 * Chỉ đọc file catalog cục bộ, không gọi mạng, không khởi tạo R2.
 */
const fs = require('fs');
const path = require('path');
const { KNOWN_SLUG_ALIASES } = require('./bilingual-aliases');

const CATALOG_PATH = path.join(__dirname, '../data/bilingual_catalog.json');
const MAX_EPISODES = 250;

const BLOCKED_SLUGS = new Set([
    'trai-cam',
    'moi-thu-la-loi-co-ay',
    'michael',
    'dac-vu-xuyen-quoc-gia',
    'xac-song-thanh-pho-chet-phan-2'
]);

let catalogCache = null;
let catalogMtimeMs = 0;

function getBlockedSet() {
    const blocked = new Set(BLOCKED_SLUGS);
    try {
        const moviesControl = require('./moviesControl');
        const all = moviesControl.getAll();
        if (all) {
            (all.dmca || []).forEach(s => blocked.add(String(s).toLowerCase().trim()));
            (all.hidden || []).forEach(s => blocked.add(String(s).toLowerCase().trim()));
        }
    } catch (_) {}
    return blocked;
}

function loadCatalog() {
    try {
        const stat = fs.statSync(CATALOG_PATH);
        if (catalogCache && stat.mtimeMs === catalogMtimeMs) {
            return catalogCache;
        }
        const raw = fs.readFileSync(CATALOG_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        catalogCache = Array.isArray(parsed) ? parsed : [];
        catalogMtimeMs = stat.mtimeMs;
    } catch (_) {
        if (!catalogCache) catalogCache = [];
    }
    return catalogCache;
}

function invalidateBilingualSitemapCache() {
    catalogCache = null;
    catalogMtimeMs = 0;
}

function normalizeSlug(slug) {
    const clean = String(slug || '').trim().toLowerCase().replace(/^\/+|\/+$/g, '');
    return KNOWN_SLUG_ALIASES[clean] || clean;
}

/**
 * Chuẩn hoá URL ảnh catalog về absolute để sitemap image hợp lệ.
 * - /img/...  → oncdn.vip (kho ảnh Tophim/ChoPhim)
 * - upload/uploads/ → phimimg.com (tránh lỗi /uploads/movies/upload/vod/)
 */
function resolveImageUrl(raw) {
    const url = String(raw || '').trim();
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) {
        return url
            .replace('phimimg.com/uploads/movies/upload/vod/', 'phimimg.com/upload/vod/')
            .replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/')
            .replace('img.phimapi.com', 'phimimg.com')
            .replace('img.ophimimg.com', 'phimimg.com');
    }
    const clean = url.replace(/^\/+/, '');
    if (clean.startsWith('img/')) return `https://oncdn.vip/${clean}`;
    if (clean.startsWith('uploads/movies/upload/vod/')) {
        return `https://phimimg.com/${clean.replace('uploads/movies/', '')}`;
    }
    if (clean.startsWith('uploads/') || clean.startsWith('upload/')) return `https://phimimg.com/${clean}`;
    if (/^\d{8}-\d+\//.test(clean)) return `https://phimimg.com/upload/vod/${clean}`;
    return '';
}

function isBilingualEntry(entry) {
    if (!entry) return false;
    if (entry.is_songngu === true) return true;
    return String(entry.lang || '').toLowerCase().includes('song');
}

function isSingleEntry(entry) {
    const type = String(entry?.type || '').toLowerCase();
    if (type === 'single' || type === 'movie' || type === 'phim-le' || type === 'phim_lẻ') return true;
    if (type === 'series' || type === 'tvshows' || type === 'hoathinh') return false;
    const epCur = String(entry?.episode_current || '').toLowerCase();
    if (/full|\(1\/1\)/i.test(epCur) && !/tập\s*\d+/i.test(epCur)) return true;
    if (Array.isArray(entry?.available_languages) && entry.available_languages.some(l => /:full$/i.test(String(l).trim()))) {
        return true;
    }
    return false;
}

function safeDateString(raw) {
    if (!raw) return '';
    const str = String(raw).trim();
    const ymdMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (ymdMatch) {
        const d = new Date(ymdMatch[1]);
        if (!isNaN(d.getTime()) && d.getFullYear() >= 2000 && d.getFullYear() <= 2100) {
            return ymdMatch[1];
        }
    }
    const d = new Date(str);
    if (!isNaN(d.getTime()) && d.getFullYear() >= 2000 && d.getFullYear() <= 2100) {
        return d.toISOString().slice(0, 10);
    }
    return '';
}

/**
 * Suy ra số tập đã phát từ metadata catalog.
 * Không sinh khống tập chưa chiếu (vd: "Tập 2 / 12" -> 2, không lấy 12; không lấy năm 2026).
 */
function extractEpisodeCount(entry) {
    const tokens = [];
    const current = String(entry.episode_current || '').trim();
    const curLower = current.toLowerCase();
    const isCompleted = curLower.includes('hoàn tất') || curLower.includes('full') || curLower.includes('trọn bộ') || curLower.includes('đủ tập') || curLower === 'completed';

    const fraction = current.match(/(\d+)\s*\/\s*(\d+)/);
    if (fraction) {
        const aired = parseInt(fraction[1], 10);
        const total = parseInt(fraction[2], 10);
        if (aired > 0 && aired <= MAX_EPISODES) tokens.push(aired);
        if (isCompleted && total > 0 && total <= MAX_EPISODES) tokens.push(total);
    } else {
        const tapMatch = current.match(/tập\s*(\d+)/i) || current.match(/tap\s*(\d+)/i);
        if (tapMatch) {
            const ep = parseInt(tapMatch[1], 10);
            if (ep > 0 && ep <= MAX_EPISODES) tokens.push(ep);
        } else {
            const numbers = current.match(/\d+/g);
            if (numbers) {
                for (const rawNum of numbers) {
                    const n = parseInt(rawNum, 10);
                    if (n > 0 && n <= MAX_EPISODES && !(n >= 1900 && n <= 2100)) {
                        tokens.push(n);
                    }
                }
            }
        }
    }

    if (isCompleted) {
        const totalMatch = String(entry.episode_total || '').match(/\d+/g);
        if (totalMatch) {
            for (const rawNum of totalMatch) {
                const n = parseInt(rawNum, 10);
                if (n > 0 && n <= MAX_EPISODES && !(n >= 1900 && n <= 2100)) {
                    tokens.push(n);
                }
            }
        }
    }

    if (Array.isArray(entry.available_languages)) {
        for (const lang of entry.available_languages) {
            const match = String(lang).match(/:\s*(\d+)\s*$/);
            if (match) {
                const n = parseInt(match[1], 10);
                if (n > 0 && n <= MAX_EPISODES) tokens.push(n);
            }
        }
    }

    const valid = tokens.filter(n => Number.isFinite(n) && n > 0);
    if (valid.length === 0) return 0;
    return Math.min(Math.max(...valid), MAX_EPISODES);
}

/**
 * Trả về danh sách phim Song Ngữ đã chuẩn hoá, dedupe theo canonical slug.
 */
function getBilingualSitemapEntries() {
    const map = new Map();
    const blockedSet = getBlockedSet();

    for (const entry of loadCatalog()) {
        if (!isBilingualEntry(entry)) continue;

        const slug = normalizeSlug(entry.slug);
        if (!slug || blockedSet.has(slug)) continue;

        const episodeCount = extractEpisodeCount(entry);
        const isSingle = isSingleEntry(entry);
        const updatedAt = safeDateString(entry.updated_at);
        const normalized = {
            slug,
            name: entry.name || entry.origin_name || slug,
            origin_name: entry.origin_name || '',
            type: entry.type || (isSingle ? 'single' : 'series'),
            isSingle,
            episodeCount,
            poster_url: resolveImageUrl(entry.poster_url),
            thumb_url: resolveImageUrl(entry.thumb_url),
            episode_current: entry.episode_current || '',
            episode_total: entry.episode_total || '',
            updated_at: updatedAt
        };

        const existing = map.get(slug);
        if (!existing) {
            map.set(slug, normalized);
            continue;
        }

        existing.isSingle = existing.isSingle && normalized.isSingle;
        existing.episodeCount = Math.max(existing.episodeCount, normalized.episodeCount);
        if (!existing.poster_url && normalized.poster_url) existing.poster_url = normalized.poster_url;
        if (!existing.thumb_url && normalized.thumb_url) existing.thumb_url = normalized.thumb_url;
        if (!existing.episode_current && normalized.episode_current) existing.episode_current = normalized.episode_current;
        if (updatedAt && (!existing.updated_at || updatedAt > existing.updated_at)) {
            existing.updated_at = updatedAt;
        }
    }

    return Array.from(map.values());
}

module.exports = {
    getBilingualSitemapEntries,
    extractEpisodeCount,
    normalizeSlug,
    isSingleEntry,
    resolveImageUrl,
    invalidateBilingualSitemapCache,
    MAX_EPISODES
};
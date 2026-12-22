/**
 * routes/seo.routes.js
 * Hệ thống SEO Tối Thượng — Kiến trúc Sitemap Đa Tầng Sharded (<= 2,500 URLs/shard),
 * Clean Directory Taxonomy URLs, Robots.txt chuẩn duy nhất & Cloudflare Edge Cache Headers.
 */

const express = require('express');
const router = express.Router();
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getBilingualSitemapEntries, normalizeSlug } = require('../lib/bilingual-sitemap');

const BASE_URL = (process.env.BASE_URL || 'https://aphim.store').replace(/\/+$/, '');
const SITEMAP_CACHE_FILE = path.join(__dirname, '../data/sitemaps_cache.json');
const SITEMAP_CATALOG_FILE = path.join(__dirname, '../data/sitemap-catalog.json');
const BILINGUAL_CATALOG_FILE = path.join(__dirname, '../data/bilingual_catalog.json');
const SITEMAP_REFRESH_INTERVAL = 2 * 60 * 60 * 1000; // 2 tiếng làm mới cache ngầm (Stale-While-Revalidate)
const MAX_URLS_PER_SITEMAP = 2500;
const SITEMAP_SCHEMA_VERSION = 6; // v5: Sharded 2,500 URLs/file + embedded thumb images + deduplicated index + hash-stable lastmod + live phim-ngan

// Bộ nhớ đệm Sitemaps Đa Tầng (RAM + Disk Cache)
function createEmptySitemapCache() {
    return {
        schemaVersion: 0,
        index: null,
        main: null,
        categories: null,
        topics: null,
        movies: null,
        moviesSingleShards: [],
        moviesSeriesShards: [],
        episodesSeriesShards: [],
        imagesShards: [],
        reels: null,
        phimNgan: null,
        phimNganLastmod: null,
        rssMovies: [],
        stats: null,
        sectionHashes: {},
        sectionLastmods: {},
        lastFetched: 0,
        lastFetchedPhimNgan: 0
    };
}

let sitemapCache = createEmptySitemapCache();
let isRefreshingSitemaps = false;
let inFlightBuildPromise = null;

// Chỉ nạp disk cache nếu khớp đúng SITEMAP_SCHEMA_VERSION (bỏ qua trên TV-API node để tiết kiệm RAM)
if (process.env.TV_NODE_ROLE !== 'tv-api') {
try {
    if (fs.existsSync(SITEMAP_CACHE_FILE)) {
        const diskData = JSON.parse(fs.readFileSync(SITEMAP_CACHE_FILE, 'utf8'));
        if (
            diskData &&
            diskData.schemaVersion === SITEMAP_SCHEMA_VERSION &&
            diskData.index &&
            diskData.main &&
            diskData.categories &&
            diskData.topics &&
            Array.isArray(diskData.moviesSingleShards) &&
            diskData.moviesSingleShards.length > 0 &&
            Array.isArray(diskData.moviesSeriesShards) &&
            diskData.moviesSeriesShards.length > 0
        ) {
            sitemapCache = Object.assign(createEmptySitemapCache(), diskData);
            console.log(`✅ [SEO Cache] Đã nạp thành công Sitemap Cache v${SITEMAP_SCHEMA_VERSION} từ đĩa (SWR Ready)`);
        } else {
            console.log(`🔄 [SEO Cache] Bỏ qua disk cache cũ (khác schema v${SITEMAP_SCHEMA_VERSION}), sẽ khởi tạo mới từ local catalog.`);
        }
    }
} catch (e) {
    console.warn('[SEO Cache] Chưa có cache đĩa hoặc file cache bị hỏng:', e.message);
}
}

// Danh sách phim bị chặn (DMCA/Vi phạm) — đồng bộ thêm từ moviesControl
const STATIC_BLOCKED_SLUGS = ['trai-cam', 'moi-thu-la-loi-co-ay', 'michael', 'dac-vu-xuyen-quoc-gia', 'xac-song-thanh-pho-chet-phan-2'];

function getBlockedSlugsSet() {
    const blocked = new Set(STATIC_BLOCKED_SLUGS);
    try {
        const moviesControl = require('../lib/moviesControl');
        const all = moviesControl.getAll();
        (all.dmca || []).forEach(s => blocked.add(String(s).toLowerCase().trim()));
        (all.hidden || []).forEach(s => blocked.add(String(s).toLowerCase().trim()));
    } catch (_) {}
    return blocked;
}

const CATEGORIES = [
    'am-nhac', 'bi-an', 'chien-tranh', 'chinh-kich', 'tv-shows', 'co-trang',
    'gay-can', 'gia-dinh', 'gia-tuong', 'hai-huoc', 'hanh-dong', 'hinh-su',
    'hoat-hinh', 'hoc-duong', 'khoa-hoc', 'vien-tuong', 'khoa-hoc-vien-tuong',
    'kinh-di', 'kinh-dien', 'lang-man', 'lich-su', 'mien-tay', 'phieu-luu',
    'phim-hai', 'phim-ngan', 'phim-nhac', 'short-drama', 'tai-lieu', 'tam-ly',
    'than-thoai', 'the-thao', 'tinh-cam', 'tre-em', 'vo-thuat'
];

const COUNTRIES = [
    'viet-nam', 'trung-quoc', 'han-quoc', 'nhat-ban', 'thai-lan',
    'au-my', 'dai-loan', 'hong-kong', 'an-do', 'anh', 'phap', 'canada',
    'duc', 'tay-ban-nha', 'tho-nhi-ky', 'indonesia', 'ba-lan', 'thuy-si',
    'estonia', 'uc', 'nga'
];

// Năm phát hành chuẩn SEO: 2027 giảm dần tới 2010
const RELEASE_YEARS = Array.from({ length: 2027 - 2010 + 1 }, (_, i) => 2027 - i);

// 12 Viral Topic Hubs chuẩn đồng bộ 100% với server.js (/chu-de/:slug)
const VIRAL_TOPICS = [
    'hot-ran-ran',
    'chua-lanh-tam-hon',
    'thanh-xuan-vuon-truong',
    'cay-hoai-khong-chan',
    'chuyen-the-tu-van-hoc',
    'co-trang-huyen-huyen',
    'dam-my-bl',
    'bach-hop-gl',
    'phim-4k-sieu-net',
    'kinh-di-am-anh',
    'chieu-rap-bom-tan',
    'xuyen-khong-trong-sinh'
];

/**
 * Thiết lập Cloudflare Edge & Browser Cache Headers chuẩn cho toàn bộ Sitemaps, Robots & RSS
 * (Tuyệt đối không gửi Set-Cookie để Cloudflare Edge HIT 100%)
 */
function setSeoEdgeCacheHeaders(res, contentType = 'application/xml; charset=utf-8') {
    if (contentType) {
        res.setHeader('Content-Type', contentType);
    }
    res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600, stale-while-revalidate=86400');
    res.setHeader('CDN-Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    res.setHeader('Vary', 'Accept-Encoding');
}

function decodeCommonEntities(str) {
    if (!str) return '';
    return String(str)
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

// Escape text (giải mã entity sẵn để chống double-escaping &amp;amp;)
function escapeXml(str) {
    if (!str) return '';
    return decodeCommonEntities(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

// Escape nguyên văn URL/ID cho XML <loc>
function escapeXmlRaw(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function escapeCdata(str) {
    if (!str) return '';
    return decodeCommonEntities(str).replace(/\]\]>/g, ']]&gt;');
}

function getVietnamIsoNow() {
    return (typeof global.getLatestSeoFreshnessData === 'function' && global.getLatestSeoFreshnessData()?.updatedAtIso)
        || new Date(Date.now() + 7 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, '+07:00');
}

function safeIsoDate(raw, fallbackDate) {
    if (!raw) return fallbackDate;
    const str = String(raw).trim();
    const ymd = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (ymd) {
        const d = new Date(ymd[1]);
        if (!isNaN(d.getTime()) && d.getFullYear() >= 2000 && d.getFullYear() <= 2100) {
            return ymd[1];
        }
    }
    const d = new Date(str);
    if (!isNaN(d.getTime()) && d.getFullYear() >= 2000 && d.getFullYear() <= 2100) {
        return d.toISOString().split('T')[0];
    }
    return fallbackDate;
}

function getFileMtimeIsoDate(filePath, fallback = '2026-10-16') {
    try {
        if (fs.existsSync(filePath)) {
            const stat = fs.statSync(filePath);
            if (stat && stat.mtime) {
                return stat.mtime.toISOString().split('T')[0];
            }
        }
    } catch (_) {}
    return fallback;
}

function hashContent(content) {
    return crypto.createHash('sha1').update(String(content || '')).digest('hex');
}

function resolveStableLastmod(sectionKey, fingerprint, initialDate, prevCache, changedDate) {
    const hash = hashContent(fingerprint);
    const prevHash = prevCache?.sectionHashes?.[sectionKey];
    const prevDate = prevCache?.sectionLastmods?.[sectionKey];
    if (prevHash && prevHash === hash && prevDate) {
        return { hash, lastmod: prevDate };
    }
    if (prevHash && prevHash !== hash) {
        return { hash, lastmod: changedDate };
    }
    return { hash, lastmod: initialDate };
}

let _phimNganDateCache = { mtimeMs: 0, path: '', date: '' };
function getPhimNganLatestDate(fallbackDate) {
    const indexPath = path.join(__dirname, '../data/phim_ngan_index.json');
    const seedsPath = path.join(__dirname, '../data/phim_ngan_seeds.json');
    const activeDataPath = fs.existsSync(indexPath) ? indexPath : (fs.existsSync(seedsPath) ? seedsPath : '');
    if (!activeDataPath) {
        return getFileMtimeIsoDate(path.join(__dirname, '../public/sitemap-phim-ngan.xml'), fallbackDate);
    }
    try {
        const stat = fs.statSync(activeDataPath);
        if (_phimNganDateCache.path === activeDataPath && _phimNganDateCache.mtimeMs === stat.mtimeMs && _phimNganDateCache.date) {
            return _phimNganDateCache.date;
        }
        let date = stat.mtime ? stat.mtime.toISOString().split('T')[0] : fallbackDate;
        if (activeDataPath === indexPath) {
            try {
                const raw = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
                let maxDate = safeIsoDate(raw?.updatedAt || raw?.updated_at, '');
                if (Array.isArray(raw?.catalog)) {
                    for (const item of raw.catalog) {
                        const d = safeIsoDate(item?.updatedAt || item?.updated_at, '');
                        if (d && d > maxDate) maxDate = d;
                    }
                }
                if (maxDate) date = maxDate;
            } catch (_) {}
        }
        _phimNganDateCache = { mtimeMs: stat.mtimeMs, path: activeDataPath, date };
        return date;
    } catch (_) {
        return fallbackDate;
    }
}

function resolveSitemapImageUrl(rawUrl) {
    if (!rawUrl) return '';
    const trimmed = String(rawUrl).trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed
            .replace('phimimg.com/uploads/movies/upload/vod/', 'phimimg.com/upload/vod/')
            .replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/')
            .replace('img.phimapi.com', 'phimimg.com')
            .replace('img.ophimimg.com', 'phimimg.com');
    }
    const clean = trimmed.replace(/^\/+/, '');
    if (clean.startsWith('img/')) return `https://oncdn.vip/${clean}`;
    if (clean.startsWith('uploads/movies/upload/vod/')) {
        return `https://phimimg.com/${clean.replace('uploads/movies/', '')}`;
    }
    if (clean.startsWith('uploads/') || clean.startsWith('upload/')) {
        return `https://phimimg.com/${clean}`;
    }
    if (/^\d{8}-\d+\//.test(clean)) {
        return `https://phimimg.com/upload/vod/${clean}`;
    }
    return `https://phimimg.com/uploads/movies/${clean}`;
}

/**
 * Trích xuất con số tập THỰC TẾ ĐÃ PHÁT SÓNG của một bộ phim dài tập
 * TUYỆT ĐỐI CHỐNG BẪY SINH KHỐNG TẬP CHƯA CHIẾU
 */
function parseAiredEpisodes(epCurrent, epTotal) {
    const curStr = String(epCurrent || '').toLowerCase().trim();
    const totStr = String(epTotal || '').toLowerCase().trim();

    const isCompleted = curStr.includes('full') || curStr.includes('hoàn tất') || curStr.includes('trọn bộ') || curStr.includes('đủ tập');

    // 1. Phân số: 12/40, (12/40), Hoàn tất (40/40), Full 36/36
    const fracMatch = curStr.match(/(\d+)\s*\/\s*(\d+)/);
    if (fracMatch) {
        const curNum = parseInt(fracMatch[1], 10);
        const totNum = parseInt(fracMatch[2], 10);
        if (isCompleted) {
            const best = Math.max(curNum, totNum);
            return (best > 0 && best <= 250) ? best : 1;
        }
        return (curNum > 0 && curNum <= 250) ? curNum : 1;
    }

    // 2. Có từ khóa Tập: 'Tập 24', 'Tập 1', 'Tập 08'
    const tapMatch = curStr.match(/tập\s*(\d+)/i) || curStr.match(/tap\s*(\d+)/i);
    if (tapMatch) {
        const n = parseInt(tapMatch[1], 10);
        if (!isNaN(n) && n > 0 && n <= 250) {
            if (isCompleted) {
                const totalMatch = totStr.match(/(\d+)/);
                if (totalMatch) {
                    const totN = parseInt(totalMatch[1], 10);
                    if (!isNaN(totN) && totN > n && totN <= 250) return totN;
                }
            }
            return n;
        }
    }

    // 3. Nếu là phim đã Hoàn tất / Trọn bộ nhưng curStr không chứa số tập cụ thể
    if (isCompleted) {
        const totalMatch = totStr.match(/(\d+)/);
        if (totalMatch) {
            const totN = parseInt(totalMatch[1], 10);
            if (!isNaN(totN) && totN > 1 && totN <= 250) return totN;
        }
    }

    return 1;
}

const parseMaxEpisodes = parseAiredEpisodes;

/**
 * Thuật toán phân loại Phim Lẻ vs Phim Bộ siêu chuẩn
 */
function evaluateMovieType(m, forcedType = null) {
    const rawType = String(forcedType || m.type || '').trim().toLowerCase();
    const epTotal = String(m.episode_total || '').trim().toLowerCase();
    const epCurrent = String(m.episode_current || '').trim().toLowerCase();
    const catList = Array.isArray(m.category)
        ? m.category.map(c => (typeof c === 'string' ? c : (c.name || c.slug || '')).toLowerCase())
        : [];

    const parsedTotal = parseInt(epTotal.replace(/[^0-9]/g, ''), 10);
    const isMultiTotal = !isNaN(parsedTotal) && parsedTotal > 1;
    const hasSeriesCategory = catList.some(c => c.includes('phim bộ') || c.includes('phim-bo') || c.includes('tv series') || c.includes('tv-series'));
    const isExplicitSeriesType = rawType === 'series' || rawType === 'tvshows';
    const isOngoingSeriesEpisode = /tập\s*\d+/i.test(epCurrent) && !epCurrent.includes('full') && !epCurrent.includes('trọn bộ') && !epCurrent.includes('hoàn tất');

    const isDefinitelySeries = isExplicitSeriesType || isMultiTotal || isOngoingSeriesEpisode || hasSeriesCategory;

    const isSingle = !isDefinitelySeries && Boolean(
        rawType === 'single' ||
        rawType === 'movie' ||
        m.chieu_rap === true ||
        m.is_cinema === true ||
        epTotal === '1' ||
        epTotal === '01' ||
        epCurrent.includes('full') ||
        epCurrent.includes('chiếu rạp') ||
        catList.some(c => c.includes('chiếu rạp') || c.includes('phim lẻ'))
    );

    return {
        isSingle,
        type: isSingle ? 'single' : 'series'
    };
}

function sortMoviesByFreshness(movies) {
    return movies.sort((a, b) => {
        const modA = a.modified || '';
        const modB = b.modified || '';
        if (modB !== modA) return modB.localeCompare(modA);
        return (a.slug || '').localeCompare(b.slug || '');
    });
}

/**
 * Nạp tức thì toàn bộ kho phim tích lũy cục bộ (data/sitemap-catalog.json + bilingual_catalog.json)
 * Giữ nguyên 100% timestamp cập nhật thực tế của từng bộ phim (không fake thành Date.now())
 */
function loadLocalCatalogMovies() {
    const blockedSet = getBlockedSlugsSet();
    const movieBySlug = new Map();
    const catalogFallbackDate = getFileMtimeIsoDate(SITEMAP_CATALOG_FILE, '2026-10-16');
    const bilingualFallbackDate = getFileMtimeIsoDate(BILINGUAL_CATALOG_FILE, catalogFallbackDate);

    // 1. Đọc data/sitemap-catalog.json (read-only, ~27,600+ phim với updated_at thực tế)
    try {
        if (fs.existsSync(SITEMAP_CATALOG_FILE)) {
            const list = JSON.parse(fs.readFileSync(SITEMAP_CATALOG_FILE, 'utf8'));
            if (Array.isArray(list)) {
                for (const m of list) {
                    if (!m || !m.slug) continue;
                    const slug = normalizeSlug(m.slug);
                    if (!slug || blockedSet.has(slug) || movieBySlug.has(slug)) continue;

                    const isSingleVal = typeof m.isSingle === 'boolean' ? m.isSingle : undefined;
                    movieBySlug.set(slug, {
                        slug,
                        name: decodeCommonEntities(m.name || slug),
                        origin_name: decodeCommonEntities(m.origin_name || ''),
                        year: m.year || null,
                        thumb_url: resolveSitemapImageUrl(m.thumb_url || ''),
                        poster_url: resolveSitemapImageUrl(m.poster_url || ''),
                        episode_current: m.episode_current || '',
                        episode_total: m.episode_total || '',
                        isSingle: isSingleVal,
                        type: isSingleVal === true ? 'single' : (isSingleVal === false ? 'series' : 'unknown'),
                        isBilingual: Boolean(m.isBilingual),
                        hasThuyetMinh: false,
                        episodeCount: Number(m.episodeCount || 0),
                        modified: safeIsoDate(m.updated_at || m.modified, catalogFallbackDate)
                    });
                }
            }
        }
    } catch (e) {
        console.warn('[SEO Catalog] Không thể đọc sitemap-catalog.json:', e.message);
    }

    // 2. Hợp nhất kho phim Song Ngữ cục bộ (bilingual_catalog.json)
    try {
        for (const item of getBilingualSitemapEntries()) {
            if (!item || !item.slug || blockedSet.has(item.slug)) continue;
            const existing = movieBySlug.get(item.slug);
            const itemMod = safeIsoDate(item.updated_at, '');

            if (existing) {
                existing.isBilingual = true;
                existing.isSingle = item.isSingle;
                existing.type = item.isSingle ? 'single' : 'series';
                existing.episodeCount = Math.max(existing.episodeCount || 0, item.episodeCount || 0);
                if (!existing.episode_current && item.episode_current) existing.episode_current = item.episode_current;
                if (!existing.episode_total && item.episode_total) existing.episode_total = item.episode_total;
                if (!existing.poster_url && item.poster_url) existing.poster_url = resolveSitemapImageUrl(item.poster_url);
                if (!existing.thumb_url && item.thumb_url) existing.thumb_url = resolveSitemapImageUrl(item.thumb_url);
                if (!existing.origin_name && item.origin_name) existing.origin_name = decodeCommonEntities(item.origin_name);
                if (itemMod && (!existing.modified || itemMod > existing.modified)) {
                    existing.modified = itemMod;
                }
            } else {
                movieBySlug.set(item.slug, {
                    slug: item.slug,
                    name: decodeCommonEntities(item.name || item.slug),
                    origin_name: decodeCommonEntities(item.origin_name || ''),
                    year: null,
                    thumb_url: resolveSitemapImageUrl(item.thumb_url || ''),
                    poster_url: resolveSitemapImageUrl(item.poster_url || ''),
                    episode_current: item.episode_current || '',
                    episode_total: item.episode_total || '',
                    isSingle: item.isSingle,
                    type: item.isSingle ? 'single' : 'series',
                    isBilingual: true,
                    hasThuyetMinh: false,
                    episodeCount: item.episodeCount || 0,
                    modified: itemMod || bilingualFallbackDate
                });
            }
        }
    } catch (e) {
        console.warn('[SEO Catalog] Không thể nạp bilingual sitemap entries:', e.message);
    }

    return sortMoviesByFreshness(Array.from(movieBySlug.values()));
}

/**
 * Thu thập danh sách phim đầy đủ: Local Catalog (27,600+ phim với timestamp thật)
 * + Cập nhật nóng từ PhimAPI (phim mới nhất & số tập thực tế đã phát sóng)
 */
async function fetchMoviesForSitemap(options = {}) {
    const { includeLiveApi = true } = options;
    const localMovies = loadLocalCatalogMovies();

    if (!includeLiveApi) {
        return localMovies;
    }

    const blockedSet = getBlockedSlugsSet();
    const todayDateStr = new Date().toISOString().split('T')[0];
    const movieBySlug = new Map(localMovies.map(m => [m.slug, m]));

    const upsertLiveMovie = (m, forcedType = null) => {
        if (!m || !m.slug) return;
        const slug = normalizeSlug(m.slug);
        if (!slug || blockedSet.has(slug)) return;

        const thumb = resolveSitemapImageUrl(m.thumb_url || '');
        const poster = resolveSitemapImageUrl(m.poster_url || '');
        const classification = evaluateMovieType(m, forcedType);
        const liveMod = safeIsoDate(m.modified?.time, '');
        const langStr = String(m.lang || '').toLowerCase();
        const hasThuyetMinh = langStr.includes('thuyết minh') || langStr.includes('thuyet minh');

        const existing = movieBySlug.get(slug);
        if (existing) {
            if (!existing.isBilingual) {
                existing.isSingle = classification.isSingle;
                existing.type = classification.type;
            }
            if (m.episode_current) existing.episode_current = m.episode_current;
            if (m.episode_total) existing.episode_total = m.episode_total;
            if (hasThuyetMinh) existing.hasThuyetMinh = true;
            if (!existing.poster_url && poster) existing.poster_url = poster;
            if (!existing.thumb_url && thumb) existing.thumb_url = thumb;
            if (!existing.origin_name && m.origin_name) existing.origin_name = decodeCommonEntities(m.origin_name);
            if (!existing.year && m.year) existing.year = m.year;
            if (liveMod && (!existing.modified || liveMod > existing.modified)) {
                existing.modified = liveMod;
            }
            return;
        }

        movieBySlug.set(slug, {
            slug,
            name: decodeCommonEntities(m.name || m.origin_name || slug),
            origin_name: decodeCommonEntities(m.origin_name || ''),
            year: m.year || null,
            thumb_url: thumb,
            poster_url: poster,
            episode_current: m.episode_current || '',
            episode_total: m.episode_total || '',
            isSingle: classification.isSingle,
            type: classification.type,
            isBilingual: false,
            hasThuyetMinh,
            episodeCount: 0,
            modified: liveMod || todayDateStr
        });
    };

    const apiHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) APhim-SEO-Crawler/4.0' };

    // 1. Phim mới cập nhật (40 trang)
    const newPageNumbers = Array.from({ length: 40 }, (_, i) => i + 1);
    await Promise.allSettled(
        newPageNumbers.map(async (page) => {
            try {
                const res = await axios.get(`https://phimapi.com/danh-sach/phim-moi-cap-nhat?page=${page}`, {
                    timeout: 6000,
                    headers: apiHeaders
                });
                (res.data?.items || []).forEach(m => upsertLiveMovie(m));
            } catch (_) {}
        })
    );

    // 2. Phim Lẻ chuyên biệt (15 trang)
    const singlePages = Array.from({ length: 15 }, (_, i) => i + 1);
    await Promise.allSettled(
        singlePages.map(async (page) => {
            try {
                const res = await axios.get(`https://phimapi.com/v1/api/danh-sach/phim-le?page=${page}&limit=24`, {
                    timeout: 6000,
                    headers: apiHeaders
                });
                (res.data?.data?.items || []).forEach(m => upsertLiveMovie(m, 'single'));
            } catch (_) {}
        })
    );

    // 3. Phim Bộ chuyên biệt (15 trang)
    const seriesPages = Array.from({ length: 15 }, (_, i) => i + 1);
    await Promise.allSettled(
        seriesPages.map(async (page) => {
            try {
                const res = await axios.get(`https://phimapi.com/v1/api/danh-sach/phim-bo?page=${page}&limit=24`, {
                    timeout: 6000,
                    headers: apiHeaders
                });
                (res.data?.data?.items || []).forEach(m => upsertLiveMovie(m, 'series'));
            } catch (_) {}
        })
    );

    // 4. Hoạt Hình Anime (10 trang)
    const animePages = Array.from({ length: 10 }, (_, i) => i + 1);
    await Promise.allSettled(
        animePages.map(async (page) => {
            try {
                const res = await axios.get(`https://phimapi.com/v1/api/danh-sach/hoat-hinh?page=${page}&limit=24`, {
                    timeout: 6000,
                    headers: apiHeaders
                });
                (res.data?.data?.items || []).forEach(m => upsertLiveMovie(m));
            } catch (_) {}
        })
    );

    // 5. TV Shows (8 trang)
    const tvPages = Array.from({ length: 8 }, (_, i) => i + 1);
    await Promise.allSettled(
        tvPages.map(async (page) => {
            try {
                const res = await axios.get(`https://phimapi.com/v1/api/danh-sach/tv-shows?page=${page}&limit=24`, {
                    timeout: 6000,
                    headers: apiHeaders
                });
                (res.data?.data?.items || []).forEach(m => upsertLiveMovie(m, 'series'));
            } catch (_) {}
        })
    );

    return sortMoviesByFreshness(Array.from(movieBySlug.values()));
}

/**
 * Chia nhỏ danh sách URL entries thành các shard XML <= MAX_URLS_PER_SITEMAP (2,500 URLs/shard)
 * Mỗi shard lưu đúng <lastmod> mới nhất trong nhóm của nó (tối ưu Googlebot Crawl Budget)
 */
function buildShardedUrlsetXml(entries, options = {}) {
    const {
        includeImageNs = false,
        maxUrlsPerShard = MAX_URLS_PER_SITEMAP,
        defaultLastmod = new Date().toISOString().split('T')[0]
    } = options;

    const nsAttr = includeImageNs
        ? 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'
        : 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

    const shards = [];
    const meta = [];

    if (!entries || entries.length === 0) {
        shards.push(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${nsAttr}>\n</urlset>`);
        meta.push({ page: 1, urlCount: 0, lastmod: defaultLastmod });
        return { shards, meta };
    }

    for (let i = 0; i < entries.length; i += maxUrlsPerShard) {
        const slice = entries.slice(i, i + maxUrlsPerShard);
        let maxDate = '';
        const parts = [`<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${nsAttr}>\n`];

        for (const item of slice) {
            parts.push(item.xml);
            if (item.lastmod && item.lastmod > maxDate) {
                maxDate = item.lastmod;
            }
        }
        parts.push('</urlset>');

        shards.push(parts.join(''));
        meta.push({
            page: shards.length,
            urlCount: slice.length,
            lastmod: maxDate || defaultLastmod
        });
    }

    return { shards, meta };
}

/**
 * Xây dựng toàn bộ bộ Sitemaps Sharded từ danh sách phim
 */
function buildSitemapsFromMovies(movies, options = {}) {
    const todayIso = getVietnamIsoNow();
    const todayDate = safeIsoDate(todayIso, new Date().toISOString().split('T')[0]);
    const catalogDate = getFileMtimeIsoDate(SITEMAP_CATALOG_FILE, todayDate);
    const prevCache = options.prevCache || sitemapCache || null;
    const sectionHashes = {};
    const sectionLastmods = {};

    let latestMovieDate = catalogDate;
    for (const m of movies) {
        const d = safeIsoDate(m?.modified, '');
        if (d && d > latestMovieDate) latestMovieDate = d;
    }

    const singleMovies = movies.filter(m => m.isSingle === true);
    const seriesAndOtherMovies = movies.filter(m => m.isSingle !== true);
    const confirmedSeriesMovies = movies.filter(m => m.isSingle === false);

    // 1. MAIN STATIC & CLEAN LIST HUBS SITEMAP (/sitemap-main.xml)
    // 100% Clean Directory URLs — ZERO query-string URLs, ZERO 301 routes, ZERO duplicate /tat-ca
    const staticRoutes = [
        { loc: `${BASE_URL}/`, priority: '1.0', changefreq: 'always' },
        { loc: `${BASE_URL}/phim-moi-cap-nhat`, priority: '0.95', changefreq: 'always' },
        { loc: `${BASE_URL}/phim-bo`, priority: '0.95', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-le`, priority: '0.95', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-chieu-rap`, priority: '0.95', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-hot`, priority: '0.90', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-vietsub`, priority: '0.90', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-thuyet-minh`, priority: '0.90', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-long-tieng`, priority: '0.90', changefreq: 'daily' },
        { loc: `${BASE_URL}/hoat-hinh`, priority: '0.90', changefreq: 'daily' },
        { loc: `${BASE_URL}/tv-shows`, priority: '0.85', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-song-ngu`, priority: '0.90', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-bo-dang-chieu`, priority: '0.85', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-bo-da-xong`, priority: '0.85', changefreq: 'daily' },
        { loc: `${BASE_URL}/phim-sap-chieu`, priority: '0.85', changefreq: 'daily' },
        { loc: `${BASE_URL}/az-list`, priority: '0.85', changefreq: 'daily' },
        { loc: `${BASE_URL}/danh-sach`, priority: '0.85', changefreq: 'daily' },
        { loc: `${BASE_URL}/xem-tv`, priority: '0.92', changefreq: 'always' },
        { loc: `${BASE_URL}/tai-app`, priority: '0.85', changefreq: 'weekly' },
        { loc: `${BASE_URL}/hoi-dap`, priority: '0.5', changefreq: 'weekly' },
        { loc: `${BASE_URL}/gioi-thieu`, priority: '0.4', changefreq: 'monthly' },
        { loc: `${BASE_URL}/lien-he`, priority: '0.4', changefreq: 'monthly' },
        { loc: `${BASE_URL}/chinh-sach-bao-mat`, priority: '0.3', changefreq: 'monthly' },
        { loc: `${BASE_URL}/dieu-khoan-su-dung`, priority: '0.3', changefreq: 'monthly' }
    ];

    let liveTvRoutes = [];
    try {
        const liveTvService = require('../lib/liveTv.service');
        const liveChannels = liveTvService.getEnabledChannels();
        for (const ch of liveChannels) {
            if (!ch || !ch.slug) continue;
            liveTvRoutes.push({
                loc: `${BASE_URL}/xem-tv/${encodeURIComponent(ch.slug)}`,
                priority: ch.featured ? '0.88' : '0.82',
                changefreq: 'daily'
            });
        }
    } catch (_) {}

    const allMainRoutes = [...staticRoutes, ...liveTvRoutes];
    const mainMeta = resolveStableLastmod('main', JSON.stringify(allMainRoutes), latestMovieDate, prevCache, todayDate);
    sectionHashes.main = mainMeta.hash;
    sectionLastmods.main = mainMeta.lastmod;

    const mainParts = [
        '<?xml version="1.0" encoding="UTF-8"?>\n',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    ];
    for (const r of allMainRoutes) {
        mainParts.push(
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(r.loc)}</loc>\n` +
            `    <lastmod>${mainMeta.lastmod}</lastmod>\n` +
            `    <changefreq>${r.changefreq}</changefreq>\n` +
            `    <priority>${r.priority}</priority>\n` +
            `  </url>\n`
        );
    }
    mainParts.push('</urlset>');
    const mainXml = mainParts.join('');

    // 2. CLEAN TAXONOMY SITEMAP (/sitemap-categories.xml):
    // /the-loai + /the-loai/:slug, /quoc-gia + /quoc-gia/:slug, /nam-phat-hanh + /nam-phat-hanh/2027..2010
    const catMeta = resolveStableLastmod(
        'categories',
        JSON.stringify({ CATEGORIES, COUNTRIES, RELEASE_YEARS }),
        catalogDate,
        prevCache,
        todayDate
    );
    sectionHashes.categories = catMeta.hash;
    sectionLastmods.categories = catMeta.lastmod;

    const catParts = [
        '<?xml version="1.0" encoding="UTF-8"?>\n',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    ];
    const pushTaxonomyUrl = (urlPath, priority, changefreq) => {
        catParts.push(
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(`${BASE_URL}${urlPath}`)}</loc>\n` +
            `    <lastmod>${catMeta.lastmod}</lastmod>\n` +
            `    <changefreq>${changefreq}</changefreq>\n` +
            `    <priority>${priority}</priority>\n` +
            `  </url>\n`
        );
    };

    pushTaxonomyUrl('/the-loai', '0.90', 'daily');
    for (const c of CATEGORIES) {
        pushTaxonomyUrl(`/the-loai/${encodeURIComponent(c)}`, '0.85', 'daily');
    }

    pushTaxonomyUrl('/quoc-gia', '0.90', 'daily');
    for (const c of COUNTRIES) {
        pushTaxonomyUrl(`/quoc-gia/${encodeURIComponent(c)}`, '0.85', 'daily');
    }

    pushTaxonomyUrl('/nam-phat-hanh', '0.90', 'daily');
    for (const year of RELEASE_YEARS) {
        const isRecent = year >= 2025;
        pushTaxonomyUrl(`/nam-phat-hanh/${year}`, isRecent ? '0.88' : '0.80', isRecent ? 'daily' : 'weekly');
    }

    catParts.push('</urlset>');
    const catXml = catParts.join('');

    // 3. VIRAL TOPIC HUBS SITEMAP (/sitemap-topics.xml): /chu-de + exact 12 /chu-de/:slug
    const topicsMeta = resolveStableLastmod('topics', JSON.stringify(VIRAL_TOPICS), catalogDate, prevCache, todayDate);
    sectionHashes.topics = topicsMeta.hash;
    sectionLastmods.topics = topicsMeta.lastmod;

    const topicParts = [
        '<?xml version="1.0" encoding="UTF-8"?>\n',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n',
        `  <url>\n` +
        `    <loc>${escapeXmlRaw(`${BASE_URL}/chu-de`)}</loc>\n` +
        `    <lastmod>${topicsMeta.lastmod}</lastmod>\n` +
        `    <changefreq>daily</changefreq>\n` +
        `    <priority>0.90</priority>\n` +
        `  </url>\n`
    ];
    for (const topicSlug of VIRAL_TOPICS) {
        topicParts.push(
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(`${BASE_URL}/chu-de/${encodeURIComponent(topicSlug)}`)}</loc>\n` +
            `    <lastmod>${topicsMeta.lastmod}</lastmod>\n` +
            `    <changefreq>daily</changefreq>\n` +
            `    <priority>0.88</priority>\n` +
            `  </url>\n`
        );
    }
    topicParts.push('</urlset>');
    const topicsXml = topicParts.join('');

    // 4. SHARDED SINGLE MOVIES SITEMAPS (/sitemap-movies-single-:page.xml)
    const singleEntries = [];
    for (const m of singleMovies) {
        const encSlug = encodeURIComponent(m.slug);
        const modDate = safeIsoDate(m.modified, catalogDate);
        const imgUrl = m.poster_url || m.thumb_url;

        let detailXml =
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(`${BASE_URL}/phim/${encSlug}`)}</loc>\n` +
            `    <lastmod>${modDate}</lastmod>\n` +
            `    <changefreq>weekly</changefreq>\n` +
            `    <priority>0.85</priority>\n`;
        if (imgUrl) {
            detailXml +=
                `    <image:image>\n` +
                `      <image:loc>${escapeXmlRaw(imgUrl)}</image:loc>\n` +
                `      <image:title>Phim Lẻ ${escapeXml(m.name)} Full HD Vietsub - APhim</image:title>\n` +
                `    </image:image>\n`;
        }
        if (m.thumb_url && m.thumb_url !== imgUrl) {
            detailXml +=
                `    <image:image>\n` +
                `      <image:loc>${escapeXmlRaw(m.thumb_url)}</image:loc>\n` +
                `      <image:title>Ảnh thumbnail phim ${escapeXml(m.name)} - APhim</image:title>\n` +
                `    </image:image>\n`;
        }
        detailXml += `  </url>\n`;
        singleEntries.push({ xml: detailXml, lastmod: modDate });

        singleEntries.push({
            xml:
                `  <url>\n` +
                `    <loc>${escapeXmlRaw(`${BASE_URL}/xem-phim/${encSlug}/full`)}</loc>\n` +
                `    <lastmod>${modDate}</lastmod>\n` +
                `    <changefreq>weekly</changefreq>\n` +
                `    <priority>0.92</priority>\n` +
                `  </url>\n`,
            lastmod: modDate
        });

        if (m.hasThuyetMinh) {
            singleEntries.push({
                xml:
                    `  <url>\n` +
                    `    <loc>${escapeXmlRaw(`${BASE_URL}/xem-phim/${encSlug}/full-thuyet-minh`)}</loc>\n` +
                    `    <lastmod>${modDate}</lastmod>\n` +
                    `    <changefreq>weekly</changefreq>\n` +
                    `    <priority>0.85</priority>\n` +
                    `  </url>\n`,
                lastmod: modDate
            });
        }

        if (m.isBilingual) {
            singleEntries.push({
                xml:
                    `  <url>\n` +
                    `    <loc>${escapeXmlRaw(`${BASE_URL}/xem-phim/${encSlug}/full-song-ngu`)}</loc>\n` +
                    `    <lastmod>${modDate}</lastmod>\n` +
                    `    <changefreq>weekly</changefreq>\n` +
                    `    <priority>0.85</priority>\n` +
                    `  </url>\n`,
                lastmod: modDate
            });
        }
    }
    const singleSharded = buildShardedUrlsetXml(singleEntries, {
        includeImageNs: true,
        maxUrlsPerShard: MAX_URLS_PER_SITEMAP,
        defaultLastmod: catalogDate
    });

    // 5. SHARDED SERIES MOVIES SITEMAPS (/sitemap-movies-series-:page.xml)
    const seriesEntries = [];
    for (const m of seriesAndOtherMovies) {
        const encSlug = encodeURIComponent(m.slug);
        const modDate = safeIsoDate(m.modified, catalogDate);
        const imgUrl = m.poster_url || m.thumb_url;

        let detailXml =
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(`${BASE_URL}/phim/${encSlug}`)}</loc>\n` +
            `    <lastmod>${modDate}</lastmod>\n` +
            `    <changefreq>daily</changefreq>\n` +
            `    <priority>0.90</priority>\n`;
        if (imgUrl) {
            detailXml +=
                `    <image:image>\n` +
                `      <image:loc>${escapeXmlRaw(imgUrl)}</image:loc>\n` +
                `      <image:title>Phim Bộ ${escapeXml(m.name)} Trọn Bộ Full HD - APhim</image:title>\n` +
                `    </image:image>\n`;
        }
        if (m.thumb_url && m.thumb_url !== imgUrl) {
            detailXml +=
                `    <image:image>\n` +
                `      <image:loc>${escapeXmlRaw(m.thumb_url)}</image:loc>\n` +
                `      <image:title>Ảnh thumbnail phim ${escapeXml(m.name)} - APhim</image:title>\n` +
                `    </image:image>\n`;
        }
        detailXml += `  </url>\n`;
        seriesEntries.push({ xml: detailXml, lastmod: modDate });

        if (m.isSingle === false) {
            seriesEntries.push({
                xml:
                    `  <url>\n` +
                    `    <loc>${escapeXmlRaw(`${BASE_URL}/xem-phim/${encSlug}/tap-1`)}</loc>\n` +
                    `    <lastmod>${modDate}</lastmod>\n` +
                    `    <changefreq>daily</changefreq>\n` +
                    `    <priority>0.90</priority>\n` +
                    `  </url>\n`,
                lastmod: modDate
            });

            if (m.isBilingual) {
                seriesEntries.push({
                    xml:
                        `  <url>\n` +
                        `    <loc>${escapeXmlRaw(`${BASE_URL}/xem-phim/${encSlug}/tap-1-song-ngu`)}</loc>\n` +
                        `    <lastmod>${modDate}</lastmod>\n` +
                        `    <changefreq>daily</changefreq>\n` +
                        `    <priority>0.88</priority>\n` +
                        `  </url>\n`,
                    lastmod: modDate
                });
            }
        }
    }
    const seriesSharded = buildShardedUrlsetXml(seriesEntries, {
        includeImageNs: true,
        maxUrlsPerShard: MAX_URLS_PER_SITEMAP,
        defaultLastmod: catalogDate
    });

    // 6. SHARDED SERIES EPISODES SITEMAPS (/sitemap-episodes-series-:page.xml)
    // Chỉ sinh các tập ĐÃ PHÁT SÓNG thực tế (không trùng tap-1 đã nằm ở sitemap-movies-series)
    const episodeEntries = [];
    for (const m of confirmedSeriesMovies) {
        const parsedEp = (m.episode_current || m.episode_total)
            ? parseAiredEpisodes(m.episode_current, m.episode_total)
            : 0;
        const maxEp = Math.min(Math.max(parsedEp, m.episodeCount || 0), 250);
        if (maxEp < 2 && !m.hasThuyetMinh) continue;

        const encSlug = encodeURIComponent(m.slug);
        const modDate = safeIsoDate(m.modified, catalogDate);

        if (m.hasThuyetMinh) {
            episodeEntries.push({
                xml:
                    `  <url>\n` +
                    `    <loc>${escapeXmlRaw(`${BASE_URL}/xem-phim/${encSlug}/tap-1-thuyet-minh`)}</loc>\n` +
                    `    <lastmod>${modDate}</lastmod>\n` +
                    `    <changefreq>daily</changefreq>\n` +
                    `    <priority>0.80</priority>\n` +
                    `  </url>\n`,
                lastmod: modDate
            });
        }

        for (let ep = 2; ep <= maxEp; ep++) {
            episodeEntries.push({
                xml:
                    `  <url>\n` +
                    `    <loc>${escapeXmlRaw(`${BASE_URL}/xem-phim/${encSlug}/tap-${ep}`)}</loc>\n` +
                    `    <lastmod>${modDate}</lastmod>\n` +
                    `    <changefreq>weekly</changefreq>\n` +
                    `    <priority>0.80</priority>\n` +
                    `  </url>\n`,
                lastmod: modDate
            });

            if (m.hasThuyetMinh && (ep <= 3 || ep === maxEp)) {
                episodeEntries.push({
                    xml:
                        `  <url>\n` +
                        `    <loc>${escapeXmlRaw(`${BASE_URL}/xem-phim/${encSlug}/tap-${ep}-thuyet-minh`)}</loc>\n` +
                        `    <lastmod>${modDate}</lastmod>\n` +
                        `    <changefreq>weekly</changefreq>\n` +
                        `    <priority>0.75</priority>\n` +
                        `  </url>\n`,
                    lastmod: modDate
                });
            }

            if (m.isBilingual) {
                episodeEntries.push({
                    xml:
                        `  <url>\n` +
                        `    <loc>${escapeXmlRaw(`${BASE_URL}/xem-phim/${encSlug}/tap-${ep}-song-ngu`)}</loc>\n` +
                        `    <lastmod>${modDate}</lastmod>\n` +
                        `    <changefreq>weekly</changefreq>\n` +
                        `    <priority>0.75</priority>\n` +
                        `  </url>\n`,
                    lastmod: modDate
                });
            }
        }
    }
    const episodesSharded = buildShardedUrlsetXml(episodeEntries, {
        includeImageNs: false,
        maxUrlsPerShard: MAX_URLS_PER_SITEMAP,
        defaultLastmod: catalogDate
    });

    // 7. SHARDED IMAGES SITEMAPS (/sitemap-images-:page.xml)
    const imageEntries = [];
    for (const m of movies) {
        const imgUrl = m.poster_url || m.thumb_url;
        if (!imgUrl) continue;
        const modDate = safeIsoDate(m.modified, catalogDate);
        let xml =
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(`${BASE_URL}/phim/${encodeURIComponent(m.slug)}`)}</loc>\n` +
            `    <image:image>\n` +
            `      <image:loc>${escapeXmlRaw(imgUrl)}</image:loc>\n` +
            `      <image:title>Poster phim ${escapeXml(m.name)} Full HD - APhim</image:title>\n` +
            `    </image:image>\n`;
        if (m.thumb_url && m.thumb_url !== imgUrl) {
            xml +=
                `    <image:image>\n` +
                `      <image:loc>${escapeXmlRaw(m.thumb_url)}</image:loc>\n` +
                `      <image:title>Ảnh thumbnail phim ${escapeXml(m.name)} - APhim</image:title>\n` +
                `    </image:image>\n`;
        }
        xml += `  </url>\n`;
        imageEntries.push({ xml, lastmod: modDate });
    }
    const imagesSharded = buildShardedUrlsetXml(imageEntries, {
        includeImageNs: true,
        maxUrlsPerShard: MAX_URLS_PER_SITEMAP,
        defaultLastmod: catalogDate
    });

    // 8. LEGACY COMPAT /sitemap-movies.xml (Top 2,500 URLs mới nhất, ~550 KB — tránh 404/file 9MB)
    const legacyMovieEntries = [];
    for (const m of movies) {
        if (legacyMovieEntries.length >= MAX_URLS_PER_SITEMAP) break;
        const encSlug = encodeURIComponent(m.slug);
        const modDate = safeIsoDate(m.modified, catalogDate);
        const imgUrl = m.poster_url || m.thumb_url;

        let xml =
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(`${BASE_URL}/phim/${encSlug}`)}</loc>\n` +
            `    <lastmod>${modDate}</lastmod>\n` +
            `    <changefreq>daily</changefreq>\n` +
            `    <priority>0.85</priority>\n`;
        if (imgUrl) {
            xml +=
                `    <image:image>\n` +
                `      <image:loc>${escapeXmlRaw(imgUrl)}</image:loc>\n` +
                `      <image:title>Xem phim ${escapeXml(m.name)} Full HD Vietsub - APhim</image:title>\n` +
                `    </image:image>\n`;
        }
        xml += `  </url>\n`;
        legacyMovieEntries.push({ xml, lastmod: modDate });

        if (legacyMovieEntries.length < MAX_URLS_PER_SITEMAP && typeof m.isSingle === 'boolean') {
            const watchPath = m.isSingle ? `/xem-phim/${encSlug}/full` : `/xem-phim/${encSlug}/tap-1`;
            legacyMovieEntries.push({
                xml:
                    `  <url>\n` +
                    `    <loc>${escapeXmlRaw(`${BASE_URL}${watchPath}`)}</loc>\n` +
                    `    <lastmod>${modDate}</lastmod>\n` +
                    `    <changefreq>daily</changefreq>\n` +
                    `    <priority>0.90</priority>\n` +
                    `  </url>\n`,
                lastmod: modDate
            });
        }
    }
    const legacyMoviesXml = buildShardedUrlsetXml(legacyMovieEntries, {
        includeImageNs: true,
        maxUrlsPerShard: MAX_URLS_PER_SITEMAP,
        defaultLastmod: catalogDate
    }).shards[0];

    // 9. REELS & REVIEW VIDEO SITEMAP (/sitemap-reels.xml) — Chuẩn Google Video XML
    const REELS_GENRES = ['hanh-dong', 'tinh-cam', 'co-trang', 'kinh-di', 'hai-huoc', 'vien-tuong', 'tam-ly', 'vo-thuat', 'hoat-hinh'];
    const REELS_COUNTRIES = ['viet-nam', 'han-quoc', 'trung-quoc', 'au-my', 'thai-lan', 'nhat-ban'];
    const reelsSeedsDate = getFileMtimeIsoDate(path.join(__dirname, '../lib/reels.seeds.js'), catalogDate);
    const reelItems = [];
    let maxReelSeedDate = reelsSeedsDate;

    try {
        const { CURATED_REVIEWS, CURATED_REELS } = require('../lib/reels.seeds');
        const allReelSeeds = [...(CURATED_REVIEWS || []), ...(CURATED_REELS || [])];
        const seenReelSlugs = new Set();

        for (const seed of allReelSeeds) {
            const slug = String(seed.slug || seed.yt || '').trim();
            if (!slug || seenReelSlugs.has(slug)) continue;
            seenReelSlugs.add(slug);

            const rawTitle = decodeCommonEntities(seed.title || seed.movieTitle || 'Review Phim');
            const desc = seed.desc || `Xem video review phim ${rawTitle} tóm tắt trọn bộ Full HD Vietsub tại APhim.`;
            let thumb = seed.poster || seed.thumb || (seed.yt ? `https://i.ytimg.com/vi/${seed.yt}/hqdefault.jpg` : `${BASE_URL}/android-chrome-512x512.png`);
            if (thumb && !thumb.startsWith('http')) {
                thumb = `${BASE_URL}${thumb.startsWith('/') ? '' : '/'}${thumb}`;
            }
            const duration = seed.tab === 'reel' ? '60' : '900';
            const viewCount = parseInt(String(seed.views || '120000').replace(/[^0-9]/g, ''), 10) || 120000;
            const pubDate = safeIsoDate(seed.updated_at || seed.publishedAt, reelsSeedsDate);
            if (pubDate && pubDate > maxReelSeedDate) maxReelSeedDate = pubDate;

            reelItems.push({ slug, rawTitle, desc, thumb, duration, viewCount, pubDate, yt: seed.yt || '', year: seed.year || '2026' });
        }
    } catch (e) {
        console.warn('[SEO Sitemap] Không thể nạp reels.seeds:', e.message);
    }

    const reelsMeta = resolveStableLastmod(
        'reels',
        JSON.stringify({ REELS_GENRES, REELS_COUNTRIES, items: reelItems }),
        maxReelSeedDate,
        prevCache,
        todayDate
    );
    sectionHashes.reels = reelsMeta.hash;
    sectionLastmods.reels = reelsMeta.lastmod;
    const reelsIndexLastmod = reelsMeta.lastmod > maxReelSeedDate ? reelsMeta.lastmod : maxReelSeedDate;

    const reelsParts = [
        '<?xml version="1.0" encoding="UTF-8"?>\n',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">\n',
        `  <url>\n` +
        `    <loc>${escapeXmlRaw(`${BASE_URL}/reels`)}</loc>\n` +
        `    <lastmod>${reelsMeta.lastmod}</lastmod>\n` +
        `    <changefreq>always</changefreq>\n` +
        `    <priority>0.95</priority>\n` +
        `  </url>\n`
    ];

    for (const g of REELS_GENRES) {
        reelsParts.push(
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(`${BASE_URL}/reels/chu-de/${encodeURIComponent(g)}`)}</loc>\n` +
            `    <lastmod>${reelsMeta.lastmod}</lastmod>\n` +
            `    <changefreq>daily</changefreq>\n` +
            `    <priority>0.85</priority>\n` +
            `  </url>\n`
        );
    }

    for (const c of REELS_COUNTRIES) {
        reelsParts.push(
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(`${BASE_URL}/reels/quoc-gia/${encodeURIComponent(c)}`)}</loc>\n` +
            `    <lastmod>${reelsMeta.lastmod}</lastmod>\n` +
            `    <changefreq>daily</changefreq>\n` +
            `    <priority>0.85</priority>\n` +
            `  </url>\n`
        );
    }

    for (const item of reelItems) {
        const title = escapeXml(item.rawTitle);
        const desc = escapeXml(item.desc);
        let urlXml =
            `  <url>\n` +
            `    <loc>${escapeXmlRaw(`${BASE_URL}/reels/review/${encodeURIComponent(item.slug)}`)}</loc>\n` +
            `    <lastmod>${item.pubDate}</lastmod>\n` +
            `    <changefreq>weekly</changefreq>\n` +
            `    <priority>0.9</priority>\n`;
        if (item.yt) {
            urlXml +=
                `    <video:video>\n` +
                `      <video:thumbnail_loc>${escapeXmlRaw(item.thumb)}</video:thumbnail_loc>\n` +
                `      <video:title>Review Phim ${title} (${escapeXml(item.year)}) - Tóm Tắt Trọn Bộ</video:title>\n` +
                `      <video:description>${desc}</video:description>\n` +
                `      <video:player_loc allow_embed="yes" autoplay="ap=1">${escapeXmlRaw(`https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.yt)}`)}</video:player_loc>\n` +
                `      <video:duration>${item.duration}</video:duration>\n` +
                `      <video:publication_date>${item.pubDate}</video:publication_date>\n` +
                `      <video:view_count>${item.viewCount}</video:view_count>\n` +
                `      <video:family_friendly>yes</video:family_friendly>\n` +
                `      <video:live>no</video:live>\n` +
                `      <video:uploader info="${escapeXmlRaw(`${BASE_URL}/`)}">APhim</video:uploader>\n` +
                `    </video:video>\n`;
        }
        urlXml += `  </url>\n`;
        reelsParts.push(urlXml);
    }
    reelsParts.push('</urlset>');
    const reelsXml = reelsParts.join('');

    // 10. MASTER SITEMAP INDEX (/sitemap.xml & /sitemap-index.xml)
    // Duplicate sitemap-images-*.xml omitted from index because all /phim/:slug URLs + all <image:image> tags (poster & thumb)
    // are embedded in sitemap-movies-single-*.xml and sitemap-movies-series-*.xml. Legacy routes still serve 200 OK.
    const indexEntries = [
        { loc: `${BASE_URL}/sitemap-main.xml`, lastmod: mainMeta.lastmod },
        { loc: `${BASE_URL}/sitemap-categories.xml`, lastmod: catMeta.lastmod },
        { loc: `${BASE_URL}/sitemap-topics.xml`, lastmod: topicsMeta.lastmod }
    ];

    for (const m of singleSharded.meta) {
        indexEntries.push({
            loc: `${BASE_URL}/sitemap-movies-single-${m.page}.xml`,
            lastmod: safeIsoDate(m.lastmod, latestMovieDate)
        });
    }

    for (const m of seriesSharded.meta) {
        indexEntries.push({
            loc: `${BASE_URL}/sitemap-movies-series-${m.page}.xml`,
            lastmod: safeIsoDate(m.lastmod, latestMovieDate)
        });
    }

    for (const m of episodesSharded.meta) {
        if (m.urlCount > 0 || episodesSharded.meta.length === 1) {
            indexEntries.push({
                loc: `${BASE_URL}/sitemap-episodes-series-${m.page}.xml`,
                lastmod: safeIsoDate(m.lastmod, latestMovieDate)
            });
        }
    }

    const phimNganIndexLastmod = safeIsoDate(prevCache?.phimNganLastmod || getPhimNganLatestDate(catalogDate), catalogDate);
    indexEntries.push(
        { loc: `${BASE_URL}/sitemap-reels.xml`, lastmod: reelsIndexLastmod },
        { loc: `${BASE_URL}/sitemap-phim-ngan.xml`, lastmod: phimNganIndexLastmod }
    );

    const indexParts = [
        '<?xml version="1.0" encoding="UTF-8"?>\n',
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    ];
    for (const sm of indexEntries) {
        indexParts.push(
            `  <sitemap>\n` +
            `    <loc>${escapeXmlRaw(sm.loc)}</loc>\n` +
            `    <lastmod>${sm.lastmod}</lastmod>\n` +
            `  </sitemap>\n`
        );
    }
    indexParts.push('</sitemapindex>');
    const indexXml = indexParts.join('');

    const stats = {
        totalMovies: movies.length,
        singleMovies: singleMovies.length,
        seriesMovies: seriesAndOtherMovies.length,
        singleShards: singleSharded.shards.length,
        seriesShards: seriesSharded.shards.length,
        episodeShards: episodesSharded.shards.length,
        imageShards: imagesSharded.shards.length,
        totalChildSitemaps: indexEntries.length,
        maxUrlsPerShard: MAX_URLS_PER_SITEMAP
    };

    return {
        schemaVersion: SITEMAP_SCHEMA_VERSION,
        index: indexXml,
        main: mainXml,
        categories: catXml,
        topics: topicsXml,
        movies: legacyMoviesXml,
        moviesSingleShards: singleSharded.shards,
        moviesSeriesShards: seriesSharded.shards,
        episodesSeriesShards: episodesSharded.shards,
        imagesShards: imagesSharded.shards,
        reels: reelsXml,
        rssMovies: movies.slice(0, 100).map(m => ({
            slug: m.slug,
            name: m.name,
            origin_name: m.origin_name,
            year: m.year,
            modified: m.modified
        })),
        stats,
        sectionHashes,
        sectionLastmods,
        lastFetched: options.isLocalSeed ? 0 : Date.now()
    };
}

/**
 * Xây dựng nội dung toàn bộ XML Sitemaps (Local Catalog + Live API)
 */
async function buildSitemapsXml(options = {}) {
    const movies = await fetchMoviesForSitemap(options);
    const data = buildSitemapsFromMovies(movies, options);
    console.log(
        `🚀 [SEO Sitemap v${SITEMAP_SCHEMA_VERSION}] Built ${data.stats.totalChildSitemaps} child sitemaps ` +
        `(${data.stats.totalMovies} movies | single=${data.stats.singleShards} shards, series=${data.stats.seriesShards} shards, ` +
        `episodes=${data.stats.episodeShards} shards, images=${data.stats.imageShards} shards, <= ${MAX_URLS_PER_SITEMAP} URLs/shard)`
    );
    return data;
}

/**
 * Đảm bảo bộ Sitemap sẵn sàng NGAY LẬP TỨC từ local catalog (<250ms, 0 network blocking)
 */
function ensureLocalSitemapReady() {
    if (
        sitemapCache &&
        sitemapCache.schemaVersion === SITEMAP_SCHEMA_VERSION &&
        sitemapCache.index &&
        Array.isArray(sitemapCache.moviesSingleShards) &&
        sitemapCache.moviesSingleShards.length > 0
    ) {
        return;
    }

    const localMovies = loadLocalCatalogMovies();
    const seedData = buildSitemapsFromMovies(localMovies, { isLocalSeed: true, prevCache: sitemapCache });
    sitemapCache = Object.assign(createEmptySitemapCache(), sitemapCache, seedData);
    console.log(
        `⚡ [SEO Sitemap Instant] Khởi tạo tức thì ${seedData.stats.totalChildSitemaps} child sitemaps từ local catalog ` +
        `(${seedData.stats.totalMovies} phim, <= ${MAX_URLS_PER_SITEMAP} URLs/shard)`
    );
}

/**
 * Kích hoạt tiến trình cập nhật sitemap chạy ngầm (Stale-While-Revalidate)
 */
function triggerBackgroundSitemapRefresh() {
    if (isRefreshingSitemaps || inFlightBuildPromise) return;
    isRefreshingSitemaps = true;

    setImmediate(async () => {
        try {
            console.log('🔄 [SEO SWR] Bắt đầu tiến trình ngầm cập nhật bộ Sitemaps từ PhimAPI...');
            inFlightBuildPromise = buildSitemapsXml({ includeLiveApi: true, prevCache: sitemapCache });
            const newCache = await inFlightBuildPromise;
            sitemapCache = Object.assign(createEmptySitemapCache(), sitemapCache, newCache);

            try {
                const tmpCacheFile = `${SITEMAP_CACHE_FILE}.tmp`;
                fs.writeFileSync(tmpCacheFile, JSON.stringify(sitemapCache), 'utf8');
                fs.renameSync(tmpCacheFile, SITEMAP_CACHE_FILE);
                console.log(`💾 [SEO SWR] Đã ghi đĩa nguyên tử thành công bộ cache Sitemaps v${SITEMAP_SCHEMA_VERSION}!`);
            } catch (errDisk) {
                console.warn('[SEO SWR] Không thể ghi disk cache:', errDisk.message);
            }
        } catch (err) {
            console.error('[SEO SWR Refresh Failed]:', err.message);
        } finally {
            inFlightBuildPromise = null;
            isRefreshingSitemaps = false;
        }
    });
}

function buildMinimalSitemapFallback(key) {
    if (key === 'index') {
        return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <sitemap>\n    <loc>${escapeXmlRaw(`${BASE_URL}/sitemap-main.xml`)}</loc>\n  </sitemap>\n</sitemapindex>`;
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${escapeXmlRaw(`${BASE_URL}/`)}</loc>\n  </url>\n</urlset>`;
}

/**
 * Trả về dữ liệu Sitemap ngay lập tức (<20ms) từ RAM, kích hoạt SWR chạy ngầm khi quá hạn
 */
async function getCachedSitemap(key) {
    ensureLocalSitemapReady();

    if (Date.now() - (sitemapCache.lastFetched || 0) > SITEMAP_REFRESH_INTERVAL && !isRefreshingSitemaps) {
        triggerBackgroundSitemapRefresh();
    }

    return sitemapCache[key] || buildMinimalSitemapFallback(key);
}

/**
 * Trả về 1 shard cụ thể (1-indexed). Trả về null nếu page vượt phạm vi shard hợp lệ.
 */
async function getCachedSitemapShard(shardArrayKey, pageNumber) {
    ensureLocalSitemapReady();

    if (Date.now() - (sitemapCache.lastFetched || 0) > SITEMAP_REFRESH_INTERVAL && !isRefreshingSitemaps) {
        triggerBackgroundSitemapRefresh();
    }

    const shards = sitemapCache[shardArrayKey];
    if (!Array.isArray(shards) || shards.length === 0) return null;
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > shards.length) return null;
    return shards[pageNumber - 1];
}

// ── GET /sitemap.xml, /sitemap-index.xml & /sitemap_index.xml (Master Sitemap Index Gọn Nhẹ ~6KB) ──
router.get(['/sitemap.xml', '/sitemap_index.xml', '/sitemap-index.xml'], async (req, res) => {
    try {
        const xml = await getCachedSitemap('index');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        console.error('[SEO Master Sitemap Index Error]:', err.message);
        res.status(500).send('Error generating master sitemap index');
    }
});

// ── GET /sitemap-main.xml ────────────────────────────────────────────────────
router.get('/sitemap-main.xml', async (req, res) => {
    try {
        const xml = await getCachedSitemap('main');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating main sitemap');
    }
});

// ── GET /sitemap-categories.xml (Thể loại + Quốc gia + Năm phát hành Clean Paths) ──
router.get('/sitemap-categories.xml', async (req, res) => {
    try {
        const xml = await getCachedSitemap('categories');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating categories sitemap');
    }
});

// ── GET /sitemap-topics.xml (12 Viral Topic Hubs /chu-de & /chu-de/:slug) ────
router.get('/sitemap-topics.xml', async (req, res) => {
    try {
        const xml = await getCachedSitemap('topics');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating topics sitemap');
    }
});

// ── GET /sitemap-movies.xml (Legacy compat — top 2,500 URLs mới nhất) ────────
router.get('/sitemap-movies.xml', async (req, res) => {
    try {
        const xml = await getCachedSitemap('movies');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating movies sitemap');
    }
});

// ── GET /sitemap-movies-single-:page(\d+).xml & legacy /sitemap-movies-single.xml ──
router.get(/^\/sitemap-movies-single-(\d+)\.xml$/, async (req, res) => {
    try {
        const page = parseInt(req.params[0], 10);
        const xml = await getCachedSitemapShard('moviesSingleShards', page);
        if (!xml) {
            res.setHeader('X-Robots-Tag', 'noindex');
            res.setHeader('Cache-Control', 'public, max-age=300');
            return res.status(404).type('text/plain; charset=utf-8').send('Sitemap shard not found');
        }
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating single movies sitemap shard');
    }
});

router.get('/sitemap-movies-single.xml', async (req, res) => {
    try {
        const xml = await getCachedSitemapShard('moviesSingleShards', 1) || buildMinimalSitemapFallback('single');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating single movies sitemap');
    }
});

// ── GET /sitemap-movies-series-:page(\d+).xml & legacy /sitemap-movies-series.xml ──
router.get(/^\/sitemap-movies-series-(\d+)\.xml$/, async (req, res) => {
    try {
        const page = parseInt(req.params[0], 10);
        const xml = await getCachedSitemapShard('moviesSeriesShards', page);
        if (!xml) {
            res.setHeader('X-Robots-Tag', 'noindex');
            res.setHeader('Cache-Control', 'public, max-age=300');
            return res.status(404).type('text/plain; charset=utf-8').send('Sitemap shard not found');
        }
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating series movies sitemap shard');
    }
});

router.get('/sitemap-movies-series.xml', async (req, res) => {
    try {
        const xml = await getCachedSitemapShard('moviesSeriesShards', 1) || buildMinimalSitemapFallback('series');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating series movies sitemap');
    }
});

// ── GET /sitemap-episodes-series-:page(\d+).xml & legacy /sitemap-episodes-series.xml ──
router.get(/^\/sitemap-episodes-series-(\d+)\.xml$/, async (req, res) => {
    try {
        const page = parseInt(req.params[0], 10);
        const xml = await getCachedSitemapShard('episodesSeriesShards', page);
        if (!xml) {
            res.setHeader('X-Robots-Tag', 'noindex');
            res.setHeader('Cache-Control', 'public, max-age=300');
            return res.status(404).type('text/plain; charset=utf-8').send('Sitemap shard not found');
        }
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating episodes sitemap shard');
    }
});

router.get('/sitemap-episodes-series.xml', async (req, res) => {
    try {
        const xml = await getCachedSitemapShard('episodesSeriesShards', 1) || buildMinimalSitemapFallback('episodes');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating episodes sitemap');
    }
});

// ── GET /sitemap-images-:page(\d+).xml & legacy /sitemap-images.xml ──────────
router.get(/^\/sitemap-images-(\d+)\.xml$/, async (req, res) => {
    try {
        const page = parseInt(req.params[0], 10);
        const xml = await getCachedSitemapShard('imagesShards', page);
        if (!xml) {
            res.setHeader('X-Robots-Tag', 'noindex');
            res.setHeader('Cache-Control', 'public, max-age=300');
            return res.status(404).type('text/plain; charset=utf-8').send('Sitemap shard not found');
        }
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating images sitemap shard');
    }
});

router.get('/sitemap-images.xml', async (req, res) => {
    try {
        const xml = await getCachedSitemapShard('imagesShards', 1) || buildMinimalSitemapFallback('images');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        res.status(500).send('Error generating images sitemap');
    }
});

// ── GET /sitemap-reels.xml (Google Video XML Sitemap) ────────────────────────
router.get('/sitemap-reels.xml', async (req, res) => {
    try {
        const xml = await getCachedSitemap('reels');
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        console.error('[SEO Sitemap Reels Error]:', err.message);
        res.status(500).send('Error generating reels video sitemap');
    }
});

// ── GET /sitemap-phim-ngan.xml (Kho Phim Ngắn / Short Drama Chuẩn W3C XML) ───
function generatePhimNganSitemap() {
    if (sitemapCache.phimNgan && (Date.now() - sitemapCache.lastFetchedPhimNgan < SITEMAP_REFRESH_INTERVAL)) {
        return sitemapCache.phimNgan;
    }

    const indexPath = path.join(__dirname, '../data/phim_ngan_index.json');
    const seedsPath = path.join(__dirname, '../data/phim_ngan_seeds.json');
    const publicFile = path.resolve(__dirname, '../public/sitemap-phim-ngan.xml');
    const catalogFallbackDate = getFileMtimeIsoDate(SITEMAP_CATALOG_FILE, '2026-10-16');

    try {
        const activeDataPath = fs.existsSync(indexPath) ? indexPath : seedsPath;
        const seedsDate = getFileMtimeIsoDate(activeDataPath, catalogFallbackDate);
        let catalog = [];

        try {
            const phimNganService = require('../lib/phimNgan.service');
            const seeds = phimNganService.loadLocalSeeds();
            catalog = (seeds && Array.isArray(seeds.catalog)) ? seeds.catalog : [];
        } catch (_) {}

        if (catalog.length === 0) {
            for (const candidatePath of [indexPath, seedsPath]) {
                if (!fs.existsSync(candidatePath)) continue;
                try {
                    const seedsData = JSON.parse(fs.readFileSync(candidatePath, 'utf8'));
                    if (Array.isArray(seedsData?.catalog) && seedsData.catalog.length > 0) {
                        catalog = seedsData.catalog;
                        break;
                    }
                } catch (_) {}
            }
        }

        const seenDramaIds = new Set();
        const dramaBlocks = [];
        let phimNganUrlCount = 2;
        let dramaUrlCount = 0;
        let maxModDate = getPhimNganLatestDate(seedsDate);

        for (const item of catalog) {
            if (phimNganUrlCount >= MAX_URLS_PER_SITEMAP) break;
            const dramaId = String(item?.id || item?.slug || '').trim();
            if (!dramaId || seenDramaIds.has(dramaId)) continue;
            seenDramaIds.add(dramaId);

            const title = escapeXml(item.title || item.originalTitle || 'Phim Ngắn');
            let poster = item.cover || item.coverVertical || '';
            if (poster && !poster.startsWith('http')) {
                poster = `${BASE_URL}${poster.startsWith('/') ? '' : '/'}${poster}`;
            }
            const encId = encodeURIComponent(dramaId);
            const modDate = safeIsoDate(item.updatedAt || item.updated_at, seedsDate);
            if (modDate && modDate > maxModDate) maxModDate = modDate;

            let infoXml =
                `  <url>\n` +
                `    <loc>${escapeXmlRaw(`${BASE_URL}/phim-ngan/thong-tin/${encId}`)}</loc>\n` +
                `    <lastmod>${modDate}</lastmod>\n` +
                `    <changefreq>weekly</changefreq>\n` +
                `    <priority>0.85</priority>\n`;
            if (poster) {
                infoXml +=
                    `    <image:image>\n` +
                    `      <image:loc>${escapeXmlRaw(poster)}</image:loc>\n` +
                    `      <image:title>Xem trọn bộ phim ngắn ${title} Full HD Vietsub - APhim</image:title>\n` +
                    `    </image:image>\n`;
            }
            infoXml += `  </url>\n`;
            dramaBlocks.push(infoXml);
            phimNganUrlCount++;
            dramaUrlCount++;

            if (phimNganUrlCount < MAX_URLS_PER_SITEMAP) {
                let watchXml =
                    `  <url>\n` +
                    `    <loc>${escapeXmlRaw(`${BASE_URL}/phim-ngan/xem/${encId}`)}</loc>\n` +
                    `    <lastmod>${modDate}</lastmod>\n` +
                    `    <changefreq>weekly</changefreq>\n` +
                    `    <priority>0.85</priority>\n`;
                if (poster) {
                    watchXml +=
                        `    <image:image>\n` +
                        `      <image:loc>${escapeXmlRaw(poster)}</image:loc>\n` +
                        `      <image:title>Xem phim ngắn ${title} tập 1 Vietsub Thuyết Minh - APhim</image:title>\n` +
                        `    </image:image>\n`;
                }
                watchXml += `  </url>\n`;
                dramaBlocks.push(watchXml);
                phimNganUrlCount++;
                dramaUrlCount++;
            }
        }

        if (dramaUrlCount > 0) {
            const parts = [
                '<?xml version="1.0" encoding="UTF-8"?>\n',
                '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n',
                `  <url>\n    <loc>${escapeXmlRaw(`${BASE_URL}/phim-ngan`)}</loc>\n    <lastmod>${maxModDate}</lastmod>\n    <changefreq>always</changefreq>\n    <priority>1.0</priority>\n  </url>\n`,
                `  <url>\n    <loc>${escapeXmlRaw(`${BASE_URL}/phim-ngan/de-xuat`)}</loc>\n    <lastmod>${maxModDate}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.9</priority>\n  </url>\n`,
                ...dramaBlocks,
                '</urlset>'
            ];
            const xml = parts.join('');
            sitemapCache.phimNgan = xml;
            sitemapCache.phimNganLastmod = maxModDate;
            sitemapCache.lastFetchedPhimNgan = Date.now();
            if (typeof sitemapCache.index === 'string' && sitemapCache.index.includes('/sitemap-phim-ngan.xml</loc>')) {
                sitemapCache.index = sitemapCache.index.replace(
                    /(<loc>[^<]*\/sitemap-phim-ngan\.xml<\/loc>\s*<lastmod>)[^<]*(<\/lastmod>)/,
                    `$1${maxModDate}$2`
                );
            }
            return xml;
        }
    } catch (err) {
        console.warn('[SEO Sitemap Phim Ngan] Dynamic generation failed, trying static fallback:', err.message);
    }

    // Last-resort fallback: static public/sitemap-phim-ngan.xml only if dynamic produced 0 URLs or threw
    if (fs.existsSync(publicFile)) {
        try {
            const raw = fs.readFileSync(publicFile, 'utf8');
            if (raw && raw.includes('<urlset')) {
                sitemapCache.phimNgan = raw;
                sitemapCache.phimNganLastmod = getFileMtimeIsoDate(publicFile, catalogFallbackDate);
                sitemapCache.lastFetchedPhimNgan = Date.now();
                return raw;
            }
        } catch (_) {}
    }

    const emptyXml =
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        `  <url>\n    <loc>${escapeXmlRaw(`${BASE_URL}/phim-ngan`)}</loc>\n    <lastmod>${catalogFallbackDate}</lastmod>\n    <changefreq>always</changefreq>\n    <priority>1.0</priority>\n  </url>\n` +
        `  <url>\n    <loc>${escapeXmlRaw(`${BASE_URL}/phim-ngan/de-xuat`)}</loc>\n    <lastmod>${catalogFallbackDate}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.9</priority>\n  </url>\n` +
        '</urlset>';
    sitemapCache.phimNgan = emptyXml;
    sitemapCache.phimNganLastmod = catalogFallbackDate;
    sitemapCache.lastFetchedPhimNgan = Date.now();
    return emptyXml;
}

router.get('/sitemap-phim-ngan.xml', async (req, res) => {
    try {
        const xml = generatePhimNganSitemap();
        setSeoEdgeCacheHeaders(res, 'application/xml; charset=utf-8');
        res.send(xml);
    } catch (err) {
        console.error('[SEO Sitemap Phim Ngan Error]:', err.message);
        res.status(500).send('Error generating phim ngan sitemap');
    }
});

// ── GET /robots.txt (Crawl Budget Optimization & Single Master Sitemap Index) ──
router.get('/robots.txt', (req, res) => {
    setSeoEdgeCacheHeaders(res, 'text/plain; charset=utf-8');
    res.send(`User-agent: *
Allow: /
Allow: /css/
Allow: /js/
Allow: /images/
Allow: /favicon.ico
Allow: /*.png$
Allow: /*.webp$
Allow: /*.css$
Allow: /*.js$
Allow: /phim/
Allow: /xem-phim/
Allow: /the-loai/
Allow: /quoc-gia/
Allow: /nam-phat-hanh/
Allow: /chu-de/
Allow: /az-list
Allow: /phim-bo
Allow: /phim-le
Allow: /phim-chieu-rap
Allow: /phim-moi-cap-nhat
Allow: /phim-hot
Allow: /phim-vietsub
Allow: /phim-thuyet-minh
Allow: /phim-long-tieng
Allow: /hoat-hinh
Allow: /tv-shows
Allow: /phim-song-ngu
Allow: /phim-ngan
Allow: /phim-ngan/
Allow: /reels
Allow: /reels/
Allow: /xem-tv
Allow: /xem-tv/

# Disallow private user, admin, API & duplicate search/query crawl traps
Disallow: /api/
Disallow: /admin
Disallow: /admin/
Disallow: /profile
Disallow: /tai-khoan
Disallow: /reset-password
Disallow: /thu-vien
Disallow: /tv-activate
Disallow: /tai-app/aphim-ios.mobileconfig
Disallow: /phim-ngan/thu-vien
Disallow: /phim-ngan/tim-kiem
Disallow: /search
Disallow: /tim-kiem
Disallow: /*/movie-detail.html
Disallow: /*?*keyword=
Disallow: /*?*q=
Disallow: /*?*server=
Disallow: /*?*notice=
Disallow: /*?*return=
Disallow: /*?*ref=
Disallow: /*?*fbclid=
Disallow: /*?*gclid=
Disallow: /*?*utm_

# Master Sitemap Index (sharded <= 2,500 URLs per child sitemap)
Sitemap: ${BASE_URL}/sitemap.xml
`);
});

// ── GET /rss.xml & /feed.xml (Google News & Movie RSS Aggregator) ─────────────
router.get(['/rss.xml', '/rss', '/feed.xml', '/feed'], async (req, res) => {
    try {
        ensureLocalSitemapReady();
        if (Date.now() - (sitemapCache.lastFetched || 0) > SITEMAP_REFRESH_INTERVAL && !isRefreshingSitemaps) {
            triggerBackgroundSitemapRefresh();
        }
        const movies = Array.isArray(sitemapCache.rssMovies) && sitemapCache.rssMovies.length > 0
            ? sitemapCache.rssMovies
            : loadLocalCatalogMovies().slice(0, 100);
        const pubDate = new Date().toUTCString();

        const parts = [
            '<?xml version="1.0" encoding="UTF-8"?>\n',
            '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n',
            '  <channel>\n',
            '    <title>APhim - Kho Phim Mới Cập Nhật Full HD Vietsub</title>\n',
            `    <link>${escapeXmlRaw(`${BASE_URL}/`)}</link>\n`,
            '    <description>Kênh RSS cập nhật liên tục phim lẻ mới, phim bộ hot, phim Vietsub Thuyết Minh mới nhất trên APhim</description>\n',
            '    <language>vi</language>\n',
            `    <lastBuildDate>${pubDate}</lastBuildDate>\n`,
            `    <atom:link href="${escapeXmlRaw(`${BASE_URL}/rss.xml`)}" rel="self" type="application/rss+xml" />\n`
        ];

        for (const m of movies.slice(0, 100)) {
            const safeName = escapeCdata(m.name || m.slug);
            const safeOrig = escapeCdata(m.origin_name || '');
            const origParen = safeOrig && safeOrig.toLowerCase() !== safeName.toLowerCase()
                ? ` (${safeOrig})`
                : (m.year ? ` (${m.year})` : '');
            const itemUrl = escapeXmlRaw(`${BASE_URL}/phim/${encodeURIComponent(m.slug)}`);
            const parsedMod = m.modified ? new Date(m.modified) : new Date();
            const itemPubDate = !isNaN(parsedMod.getTime()) ? parsedMod.toUTCString() : pubDate;

            parts.push(
                '    <item>\n' +
                `      <title><![CDATA[Phim ${safeName}${origParen} Full HD Vietsub]]></title>\n` +
                `      <link>${itemUrl}</link>\n` +
                `      <guid isPermaLink="true">${itemUrl}</guid>\n` +
                `      <description><![CDATA[Xem phim ${safeName}${origParen} Full HD Vietsub Thuyết Minh mới nhất trên APhim.]]></description>\n` +
                `      <pubDate>${itemPubDate}</pubDate>\n` +
                '    </item>\n'
            );
        }

        parts.push('  </channel>\n</rss>');
        setSeoEdgeCacheHeaders(res, 'application/rss+xml; charset=utf-8');
        res.send(parts.join(''));
    } catch (err) {
        res.status(500).send('Error generating RSS feed');
    }
});

// ── GET IndexNow Verification Key Route ──────────────────────────────────────
const { INDEXNOW_KEY, submitUrlsToIndexNow, autoSubmitRecentMovies } = require('../lib/indexnow.service');

router.get([`/${INDEXNOW_KEY}.txt`, '/indexnow-key.txt'], (req, res) => {
    setSeoEdgeCacheHeaders(res, 'text/plain; charset=utf-8');
    res.send(INDEXNOW_KEY);
});

// ── POST /api/seo/indexnow/submit (Admin manual trigger or webhook) ──────────
router.post('/api/seo/indexnow/submit', express.json(), async (req, res) => {
    try {
        const { urls } = req.body || {};
        if (Array.isArray(urls) && urls.length > 0) {
            const result = await submitUrlsToIndexNow(urls);
            return res.json(result);
        }
        const autoResult = await autoSubmitRecentMovies();
        res.json(autoResult || { success: true, message: 'Đã hoàn tất kích hoạt IndexNow' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

function clearSitemapCache(forceHard = false) {
    if (forceHard || !sitemapCache || !sitemapCache.index) {
        sitemapCache = createEmptySitemapCache();
        return;
    }
    // SWR-safe invalidation: giữ nguyên shard hợp lệ hiện có trong RAM để không bao giờ gây 404 thoáng qua
    sitemapCache.lastFetched = 0;
    sitemapCache.lastFetchedPhimNgan = 0;
    triggerBackgroundSitemapRefresh();
}

function invalidatePhimNganSitemap() {
    sitemapCache.phimNgan = null;
    sitemapCache.phimNganLastmod = null;
    sitemapCache.lastFetchedPhimNgan = 0;
}

// ── POST /api/seo/clear-cache (Admin only) ───────────────────────────────────
router.post('/api/seo/clear-cache', (req, res) => {
    clearSitemapCache();
    res.json({ success: true, message: 'Đã làm mới bộ nhớ cache SEO & Sitemaps!' });
});

module.exports = router;
module.exports.buildSitemapsXml = buildSitemapsXml;
module.exports.fetchMoviesForSitemap = fetchMoviesForSitemap;
module.exports.clearSitemapCache = clearSitemapCache;
module.exports.invalidatePhimNganSitemap = invalidatePhimNganSitemap;
module.exports.escapeXml = escapeXml;
module.exports.escapeXmlRaw = escapeXmlRaw;
module.exports.resolveSitemapImageUrl = resolveSitemapImageUrl;
module.exports.MAX_URLS_PER_SITEMAP = MAX_URLS_PER_SITEMAP;
module.exports.VIRAL_TOPICS = VIRAL_TOPICS;
module.exports.RELEASE_YEARS = RELEASE_YEARS;

/**
 * lib/communityHub.service.js
 * Real-Data Community Hub Analytics Engine
 *
 * Aggregates 100% real data from the exact same sources used by the Admin panel & site:
 *  - MongoDB: Comment (approved/non-hidden comments, replies, likes/reactions),
 *             WatchHistory (watch views & user favorites), Playlist (user saves),
 *             MovieOverride (hidden movie exclusions)
 *  - Supabase: profiles (user avatars, roles, VIP/Admin status, total users count)
 *  - Local Admin controls & catalogs: moviesControl (DMCA/hidden filter),
 *             trendsControl (Admin Google Trends 24h), customStreams (Admin R2 streams),
 *             data/bilingual_catalog.json, data/sitemap-catalog.json
 *  - Live PhimAPI (phimapi.com): real per-movie `view` counts, TMDB/IMDb ratings & votes,
 *             official genre taxonomy & movie posters/metadata
 *
 * Caching: 60s fresh / 10m stale-while-revalidate / single-flight dedup (< 5ms warm).
 */
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { connectMongoDB, mongoose } = require('./mongodb');
const { supabaseAdmin } = require('./supabase');
const Comment = require('../models/Comment');
const Gamification = require('../models/Gamification');
const WatchHistory = require('../models/WatchHistory');
const Playlist = require('../models/Playlist');
const MovieOverride = require('../models/MovieOverride');
const moviesControl = require('./moviesControl');
const customStreams = require('./customStreams');
const trendsControl = require('./trendsControl');
const { pickDefaultAnimeAvatar, isLegacyDicebearUrl } = require('./defaultAvatars');

const FRESH_TTL_MS = 60 * 1000;          // 60 seconds fresh cache
const STALE_TTL_MS = 10 * 60 * 1000;     // 10 minutes stale-while-revalidate window
const DETAIL_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes per-slug PhimAPI detail cache
const PHIMAPI_LIST_TTL_MS = 5 * 60 * 1000;  // 5 minutes PhimAPI top-list cache
const GENRE_TOTAL_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours live PhimAPI genre library totals cache
const MAX_DETAIL_CACHE_SIZE = 500;

const EXCLUDED_TEST_SLUGS = new Set([
    'test-realtime-movie',
    'general',
    'test',
    'demo',
    'undefined',
    'null'
]);

const KNOWN_MOVIE_NAMES = {
    'vu-be-boi-thoi-joseon-be-boi-trieu-dai': 'Vụ Bê Bối Thời Joseon: Bê Bối Triều Đại',
    'tai-phiet-va-canh-sat-phan-2': 'Tài Phiệt Và Cảnh Sát (Phần 2)',
    'mui-pho': 'Mùi Phở',
    'con-ke-ba-nghe': 'Con Kể Ba Nghe',
    'hen-em-ngay-nhat-thuc': 'Hẹn Em Ngày Nhật Thực',
    'tet-o-lang-dia-nguc': 'Tết Ở Làng Địa Ngục',
    'lat-mat-7-mot-dieu-uoc': 'Lật Mặt 7: Một Điều Ước',
    'lat-mat-7': 'Lật Mặt 7: Một Điều Ước',
    'ninh-an-nhu-mong': 'Ninh An Như Mộng',
    'du-phuong-hanh': 'Dữ Phượng Hành',
    'mai': 'Mai',
    'dao-hai-tac': 'Đảo Hải Tặc',
    'te-cong-hang-long-tru-yeu': 'Tế Công: Hàng Long Trừ Yêu'
};

// Official PhimAPI / /categories?category=<slug> genre taxonomy (family-safe homepage list, excludes phim-18)
const OFFICIAL_GENRES = {
    'chinh-kich': { name: 'Chính Kịch', color: '#6366f1' },
    'hanh-dong':  { name: 'Hành Động',  color: '#ef4444' },
    'hai-huoc':   { name: 'Hài Hước',   color: '#f59e0b' },
    'tinh-cam':   { name: 'Tình Cảm',   color: '#ec4899' },
    'tam-ly':     { name: 'Tâm Lý',     color: '#8b5cf6' },
    'bi-an':      { name: 'Bí Ẩn',      color: '#06b6d4' },
    'co-trang':   { name: 'Cổ Trang',   color: '#d97706' },
    'phieu-luu':  { name: 'Phiêu Lưu',  color: '#10b981' },
    'hinh-su':    { name: 'Hình Sự',    color: '#3b82f6' },
    'kinh-di':    { name: 'Kinh Dị',    color: '#dc2626' },
    'vien-tuong': { name: 'Viễn Tưởng', color: '#0ea5e9' },
    'khoa-hoc':   { name: 'Khoa Học',   color: '#14b8a6' },
    'gia-dinh':   { name: 'Gia Đình',   color: '#22c55e' },
    'hoc-duong':  { name: 'Học Đường',  color: '#a855f7' },
    'vo-thuat':   { name: 'Võ Thuật',   color: '#f97316' },
    'lich-su':    { name: 'Lịch Sử',    color: '#b45309' },
    'chien-tranh':{ name: 'Chiến Tranh',color: '#64748b' },
    'than-thoai': { name: 'Thần Thoại', color: '#7c3aed' },
    'am-nhac':    { name: 'Âm Nhạc',    color: '#db2777' },
    'the-thao':   { name: 'Thể Thao',   color: '#059669' },
    'tai-lieu':   { name: 'Tài Liệu',   color: '#0284c7' },
    'kinh-dien':  { name: 'Kinh Điển',  color: '#ca8a04' },
    'tre-em':     { name: 'Trẻ Em',     color: '#84cc16' },
    'mien-tay':   { name: 'Miền Tây',   color: '#ea580c' }
};

const GENRE_NAME_TO_SLUG = {};
for (const [slug, info] of Object.entries(OFFICIAL_GENRES)) {
    GENRE_NAME_TO_SLUG[normalizeKey(info.name)] = slug;
    GENRE_NAME_TO_SLUG[slug] = slug;
}
// Extra common aliases
GENRE_NAME_TO_SLUG['hai'] = 'hai-huoc';
GENRE_NAME_TO_SLUG['phim hai'] = 'hai-huoc';
GENRE_NAME_TO_SLUG['lang man'] = 'tinh-cam';
GENRE_NAME_TO_SLUG['gia tuong'] = 'vien-tuong';
GENRE_NAME_TO_SLUG['khoa hoc vien tuong'] = 'vien-tuong';
GENRE_NAME_TO_SLUG['phim nhac'] = 'am-nhac';
GENRE_NAME_TO_SLUG['gay can'] = 'hinh-su';

const POSITIVE_REACTIONS = new Set(['like', 'love', 'haha', 'wow', 'care', 'upvote']);
const NEGATIVE_REACTIONS = new Set(['dislike', 'angry', 'downvote']);

const LOCAL_ASSET_PREFIXES = ['/android-chrome-', '/images/', '/favicon', '/assets/', '/poster/'];

// Canonical CSS avatar frame class map matching public/js/user-ui.js:60-77
const CSS_FRAME_CLASS_MAP = {
    vien_don: 'av-frame-simple',
    dut_doan: 'av-frame-dash',
    vien_kep: 'av-frame-double',
    hao_quang: 'av-frame-glow',
    neon: 'av-frame-neon',
    film: 'av-frame-film',
    vhs: 'av-frame-vhs',
    gradient: 'av-frame-gradient',
    trai_tim: 'av-frame-heart',
    tai_tho: 'av-frame-bunny',
    canh_than: 'av-frame-angel-wings',
    sung_quy: 'av-frame-devil',
    ech_xanh: 'av-frame-frog',
    meo_hong: 'av-frame-cat_pink',
    cao_cam: 'av-frame-fox_orange',
    meo_lam: 'av-frame-cat_blue',
    rotate: 'av-frame-rotate',
    sam_chop: 'av-frame-lightning',
    lap_lanh: 'av-frame-sparkle',
    hologram: 'av-frame-hologram-v2',
    hoang_gia: 'av-frame-royal-v2',
    vang_oscar: 'av-frame-oscar-v2',
    cau_vong: 'av-frame-rainbow-v2',
    rong_bay: 'av-frame-dragon',
    meo_den: 'av-frame-purple_glow',
    meo_canh: 'av-frame-rose',
    phu_thuy: 'av-frame-witch-v2',
    thien_than: 'av-frame-angel-v2',
    fire: 'av-frame-fire-mythic',
    ice: 'av-frame-ice-v2',
    lightning2: 'av-frame-lightning-mythic',
    gold_oscar: 'av-frame-oscar-v2',
    sakura: 'av-frame-sakura',
    matrix: 'av-frame-matrix',
    cyber: 'av-frame-cyber',
    galaxy: 'av-frame-galaxy-v2',
    phoenix: 'av-frame-phoenix',
    diamond: 'av-frame-diamond-v2',
    winter: 'av-frame-snow',
    dragon_v2: 'av-frame-dragon-v2',
    king_crown: 'av-frame-king',
    storm_v2: 'av-frame-storm'
};

// ── In-memory caches & single-flight state ───────────────────────────────────
let hubCache = null; // { snapshot, cachedAt, trendsStamp }
let hubInFlight = null; // { epoch, promise }
let hubCacheEpoch = 0;

const movieDetailCache = new Map(); // slug -> { movie, cachedAt }
const genreTotalCache = new Map();  // genreSlug -> { totalMovies, cachedAt }
let genreRefreshInFlight = null;
let phimApiListCache = null;        // { items, cachedAt }
let phimApiListInFlight = null;

// Verified live PhimAPI catalog baseline (auto-refreshed gently every 6h in background to avoid 429 bursts)
const VERIFIED_GENRE_LIBRARY_TOTALS = {
    'chinh-kich': 14396,
    'tam-ly': 11834,
    'hanh-dong': 7755,
    'hai-huoc': 7474,
    'tinh-cam': 6441,
    'phieu-luu': 5620,
    'vien-tuong': 4487,
    'hinh-su': 3944,
    'bi-an': 3494,
    'khoa-hoc': 3244,
    'kinh-di': 2723,
    'gia-dinh': 2386,
    'tai-lieu': 1613,
    'co-trang': 1161,
    'chien-tranh': 718,
    'am-nhac': 546,
    'lich-su': 476,
    'tre-em': 331,
    'vo-thuat': 266,
    'hoc-duong': 146,
    'mien-tay': 145,
    'the-thao': 111,
    'than-thoai': 37,
    'kinh-dien': 22
};

function scheduleGenreTotalsBackgroundRefresh(slugs) {
    if (genreRefreshInFlight) return;
    const now = Date.now();
    const stale = slugs.filter((s) => {
        const entry = genreTotalCache.get(s);
        return !entry || (now - entry.cachedAt) >= GENRE_TOTAL_TTL_MS;
    });
    if (stale.length === 0) return;

    genreRefreshInFlight = (async () => {
        // Polite delay after cold-start detail burst so PhimAPI never returns HTTP 429
        await new Promise((r) => setTimeout(r, 6000));
        for (const slug of stale) {
            try {
                const resp = await axios.get(
                    `https://phimapi.com/v1/api/the-loai/${encodeURIComponent(slug)}?page=1&limit=1`,
                    { timeout: 4000, headers: { 'User-Agent': 'Mozilla/5.0 APhim-CommunityHub/2.0' } }
                );
                const total = Math.max(0, parseInt(resp?.data?.data?.params?.pagination?.totalItems, 10) || 0);
                if (total > 0) {
                    genreTotalCache.set(slug, { totalMovies: total, cachedAt: Date.now() });
                }
            } catch (_) {
                // Non-fatal: keep verified baseline or previous cached total
            }
            await new Promise((r) => setTimeout(r, 450));
        }
    })().finally(() => {
        genreRefreshInFlight = null;
    });
}

function getGenreCatalogTotals(slugs) {
    const cleanSlugs = Array.from(new Set((Array.isArray(slugs) ? slugs : []).map(cleanSlug).filter(Boolean)));
    scheduleGenreTotalsBackgroundRefresh(cleanSlugs);

    const result = new Map();
    for (const s of cleanSlugs) {
        const entry = genreTotalCache.get(s);
        if (entry && entry.totalMovies > 0) {
            result.set(s, entry.totalMovies);
        } else if (VERIFIED_GENRE_LIBRARY_TOTALS[s] > 0) {
            result.set(s, VERIFIED_GENRE_LIBRARY_TOTALS[s]);
        }
    }
    return result;
}

let localCatalogCache = null; // { bySlug: Map, catalogMovies: number }
let framesCatalogCache = null; // { discordFramesMap: Object, adminFrameNames: Object, urlToFrameId: Object }

// ── Utility helpers ──────────────────────────────────────────────────────────
function normalizeKey(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function cleanSlug(slug) {
    return String(slug || '').trim().toLowerCase();
}

function titleizeSlug(slug) {
    const clean = cleanSlug(slug);
    if (!clean) return 'Phim Hay';
    if (KNOWN_MOVIE_NAMES[clean]) return KNOWN_MOVIE_NAMES[clean];
    return clean
        .split('-')
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
}

function isSafeHttpOrLocalUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (!trimmed) return false;
    if (/[\s"'<>\\]/.test(trimmed)) return false;
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:')) {
        return false;
    }
    if (trimmed.startsWith('/')) {
        return !trimmed.startsWith('//');
    }
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch (_) {
        return false;
    }
}

/**
 * Sanitize & normalize OPhim / PhimAPI / OnCDN / TMDB / MoMo poster & backdrop URLs
 * matching the canonical URL rules used across server.js & views/categories.ejs.
 */
function sanitizeImageUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    let url = rawUrl.trim();
    if (!url) return '';

    const lower = url.toLowerCase();
    if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:')) {
        return '';
    }

    // Remove accidental duplicate uploads/movies/upload/vod/ prefix
    url = url.replace(/(?:https?:\/\/[^/]+)?\/?(?:uploads\/movies\/)+(upload\/vod\/)/i, '$1');
    url = url.replace(/^(?:uploads\/movies\/)+(upload\/vod\/)/i, '$1');

    if (/^https?:\/\//i.test(url)) {
        if (url.includes('phimimg.com/uploads/movies/img/')) {
            url = url.replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/');
        }
        url = url
            .replace(/phimimg\.com\/uploads\/movies\/upload\/vod\//gi, 'phimimg.com/upload/vod/')
            .replace(/img\.ophimimg\.com/gi, 'phimimg.com')
            .replace(/img\.phimapi\.com/gi, 'phimimg.com')
            .replace(/ophim1\.com\/uploads/gi, 'phimimg.com/uploads')
            .replace(/phimapi\.com\/uploads/gi, 'phimimg.com/uploads');

        // Upgrade http -> https on known HTTPS CDNs
        url = url.replace(/^http:\/\/(phimimg\.com|oncdn\.vip|image\.tmdb\.org|cinema\.momocdn\.net|img\.phim\.nguonc\.com)/i, 'https://$1');
        return isSafeHttpOrLocalUrl(url) ? url : '';
    }

    // Keep legitimate local public asset paths as site-relative URLs
    if (url.startsWith('/') && LOCAL_ASSET_PREFIXES.some((prefix) => url.startsWith(prefix))) {
        return isSafeHttpOrLocalUrl(url) ? url : '';
    }

    const clean = url.replace(/^\/+/, '');
    if (!clean) return '';

    let resolved = '';
    if (clean.startsWith('img/')) {
        resolved = `https://oncdn.vip/${clean}`;
    } else if (clean.startsWith('upload/') || clean.startsWith('uploads/')) {
        resolved = `https://phimimg.com/${clean}`;
    } else if (/^\d{8}-\d+\//.test(clean)) {
        resolved = `https://phimimg.com/upload/vod/${clean}`;
    } else if (clean.includes('.com/') || clean.includes('.vn/') || clean.includes('.net/') || clean.includes('.org/')) {
        resolved = `https://${clean}`;
    } else {
        resolved = `https://phimimg.com/uploads/movies/${clean}`;
    }

    return isSafeHttpOrLocalUrl(resolved) ? resolved : '';
}

function sanitizeAvatarUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    // Never ship inline base64 blobs or unsafe schemes in the hub payload
    if (lower.startsWith('data:') || lower.startsWith('javascript:') || lower.startsWith('vbscript:')) {
        return '';
    }
    if (trimmed.startsWith('/')) {
        return isSafeHttpOrLocalUrl(trimmed) ? trimmed : '';
    }
    if (/^https?:\/\//i.test(trimmed)) {
        return isSafeHttpOrLocalUrl(trimmed) ? trimmed : '';
    }
    return '';
}

/**
 * Sanitize & rewrite blocked Discord / legacy frame CDN URLs to jsDelivr static-assets
 * matching public/js/user-ui.js:7-16.
 */
function sanitizeFrameUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('data:') || lower.startsWith('javascript:') || lower.startsWith('vbscript:')) {
        return '';
    }
    if (
        lower.includes('cdn.discordapp.com') ||
        lower.includes('aphim-super@cdn-frames') ||
        lower.includes('/images/frames/')
    ) {
        const m = trimmed.match(/a_[a-f0-9]{32}/i);
        if (m) {
            return `https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/${m[0].toLowerCase()}.png`;
        }
        // Never leak raw cdn.discordapp.com URLs that get 403/blocked in browsers
        if (lower.includes('cdn.discordapp.com')) {
            return '';
        }
    }
    if (trimmed.startsWith('/')) {
        return isSafeHttpOrLocalUrl(trimmed) ? trimmed : '';
    }
    if (/^https?:\/\//i.test(trimmed)) {
        return isSafeHttpOrLocalUrl(trimmed) ? trimmed : '';
    }
    return '';
}

function getFramesCatalog() {
    if (framesCatalogCache) return framesCatalogCache;

    const discordFramesMap = {};
    const adminFrameNames = {};
    const urlToFrameId = {};

    try {
        const discordMapPath = path.join(__dirname, '..', 'public', 'js', 'discord-frames-map.json');
        if (fs.existsSync(discordMapPath)) {
            const parsed = JSON.parse(fs.readFileSync(discordMapPath, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                for (const [id, rawUrl] of Object.entries(parsed)) {
                    const cleanUrl = sanitizeFrameUrl(rawUrl);
                    if (id && cleanUrl) {
                        discordFramesMap[id] = cleanUrl;
                        if (!urlToFrameId[cleanUrl]) urlToFrameId[cleanUrl] = id;
                    }
                }
            }
        }
    } catch (err) {
        console.warn('[CommunityHub] discord-frames-map load warning:', err.message);
    }

    try {
        const adminMapPath = path.join(__dirname, '..', 'public', 'js', 'admin', 'frames-map.json');
        if (fs.existsSync(adminMapPath)) {
            const parsed = JSON.parse(fs.readFileSync(adminMapPath, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                for (const [id, val] of Object.entries(parsed)) {
                    if (!id || typeof val !== 'string') continue;
                    adminFrameNames[id] = val;
                    if (!discordFramesMap[id] && /^https?:\/\//i.test(val.trim())) {
                        const cleanUrl = sanitizeFrameUrl(val);
                        if (cleanUrl) {
                            discordFramesMap[id] = cleanUrl;
                            if (!urlToFrameId[cleanUrl]) urlToFrameId[cleanUrl] = id;
                        }
                    }
                }
            }
        }
    } catch (err) {
        console.warn('[CommunityHub] admin frames-map load warning:', err.message);
    }

    framesCatalogCache = { discordFramesMap, adminFrameNames, urlToFrameId };
    return framesCatalogCache;
}

function isActiveFrameId(val) {
    if (typeof val !== 'string') return false;
    const clean = val.trim().toLowerCase();
    return Boolean(clean && clean !== 'frame_none' && clean !== 'none' && clean !== 'default');
}

function resolveCssFrameClass(rawVal) {
    if (typeof rawVal !== 'string') return '';
    const clean = rawVal.trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    if (lower === 'none' || lower === 'frame_none' || lower === 'default') return '';
    if (CSS_FRAME_CLASS_MAP[clean]) return CSS_FRAME_CLASS_MAP[clean];
    if (CSS_FRAME_CLASS_MAP[lower]) return CSS_FRAME_CLASS_MAP[lower];
    if (/^av-frame-[a-z0-9_-]+$/i.test(clean)) return clean;
    return '';
}

function isExplicitNoFrame(val) {
    if (typeof val !== 'string') return false;
    const clean = val.trim().toLowerCase();
    return clean === 'frame_none' || clean === 'none' || clean === 'default';
}

function resolveUserFrame(supaProfile, userObj, authMeta) {
    const { discordFramesMap, urlToFrameId } = getFramesCatalog();

    // 1. Live DB frame ID (Supabase profiles.equipped_frame -> Gamification.equipped_frame -> authMeta.equippedFrame)
    const rawLiveCandidates = [
        supaProfile?.equipped_frame,
        authMeta?.gamifEquippedFrame,
        authMeta?.equippedFrame
    ];
    let liveFrameId = '';
    for (const cand of rawLiveCandidates) {
        if (typeof cand === 'string' && cand.trim()) {
            liveFrameId = cand.trim();
            break;
        }
    }

    // Explicit unequip in live DB MUST clear the frame instead of falling through to old Comment.user
    if (liveFrameId && isExplicitNoFrame(liveFrameId)) {
        return {
            equippedFrame: 'frame_none',
            equippedFrameUrl: '',
            equippedFrameClass: ''
        };
    }

    if (liveFrameId && isActiveFrameId(liveFrameId)) {
        if (discordFramesMap[liveFrameId]) {
            return {
                equippedFrame: liveFrameId,
                equippedFrameUrl: sanitizeFrameUrl(discordFramesMap[liveFrameId]),
                equippedFrameClass: ''
            };
        }
        if (/^https?:\/\//i.test(liveFrameId)) {
            return {
                equippedFrame: liveFrameId,
                equippedFrameUrl: sanitizeFrameUrl(liveFrameId),
                equippedFrameClass: ''
            };
        }
        const mappedClass = resolveCssFrameClass(liveFrameId);
        if (mappedClass) {
            return {
                equippedFrame: liveFrameId,
                equippedFrameUrl: '',
                equippedFrameClass: mappedClass
            };
        }
        const fallbackUrl = sanitizeFrameUrl(
            authMeta?.gamifEquippedFrameUrl || authMeta?.equippedFrameUrl || userObj?.equippedFrameUrl
        );
        const fallbackClass = resolveCssFrameClass(
            authMeta?.gamifEquippedFrameClass || authMeta?.equippedFrameClass || userObj?.equippedFrameClass
        );
        return {
            equippedFrame: liveFrameId,
            equippedFrameUrl: fallbackUrl,
            equippedFrameClass: fallbackUrl ? '' : fallbackClass
        };
    }

    // 1b. Live Gamification / authMeta direct URL or CSS class (when equipped_frame ID is empty)
    const liveDirectUrl = sanitizeFrameUrl(authMeta?.gamifEquippedFrameUrl || authMeta?.equippedFrameUrl);
    if (liveDirectUrl) {
        return {
            equippedFrame: urlToFrameId[liveDirectUrl] || '',
            equippedFrameUrl: liveDirectUrl,
            equippedFrameClass: ''
        };
    }
    const liveDirectClass = resolveCssFrameClass(authMeta?.gamifEquippedFrameClass || authMeta?.equippedFrameClass);
    if (liveDirectClass) {
        return {
            equippedFrame: '',
            equippedFrameUrl: '',
            equippedFrameClass: liveDirectClass
        };
    }

    // 2. Fallback to Comment.user.equippedFrameUrl / equippedFrameClass / equippedFrame
    if (isExplicitNoFrame(userObj?.equippedFrame)) {
        return {
            equippedFrame: 'frame_none',
            equippedFrameUrl: '',
            equippedFrameClass: ''
        };
    }

    const rawUserFrame = isActiveFrameId(userObj?.equippedFrame)
        ? String(userObj.equippedFrame).trim()
        : '';
    let fallbackUrl = sanitizeFrameUrl(userObj?.equippedFrameUrl);
    let fallbackClass = resolveCssFrameClass(userObj?.equippedFrameClass);
    let resolvedFrameId = rawUserFrame;

    if (!fallbackUrl && rawUserFrame) {
        if (discordFramesMap[rawUserFrame]) {
            fallbackUrl = sanitizeFrameUrl(discordFramesMap[rawUserFrame]);
        } else if (/^https?:\/\//i.test(rawUserFrame)) {
            fallbackUrl = sanitizeFrameUrl(rawUserFrame);
        }
    }
    if (!fallbackUrl && !fallbackClass && rawUserFrame) {
        fallbackClass = resolveCssFrameClass(rawUserFrame);
    }
    if (!resolvedFrameId && fallbackUrl && urlToFrameId[fallbackUrl]) {
        resolvedFrameId = urlToFrameId[fallbackUrl];
    }

    return {
        equippedFrame: resolvedFrameId,
        equippedFrameUrl: fallbackUrl,
        equippedFrameClass: fallbackUrl ? '' : fallbackClass
    };
}

function sanitizeNameColorId(rawColor) {
    if (typeof rawColor !== 'string') return '';
    const clean = rawColor.trim();
    if (!clean) return '';
    return /^[a-z0-9_-]{1,48}$/i.test(clean) ? clean : '';
}

function extractCommentTextAndGif(rawContent) {
    const raw = String(rawContent || '').trim();
    if (!raw) return { content: '', gifUrl: '' };

    let gifUrl = '';
    const gifRegex = /\[gif:(https?:\/\/[^\]\s]+)\]/gi;
    const match = gifRegex.exec(raw);
    if (match && match[1] && isSafeHttpOrLocalUrl(match[1])) {
        gifUrl = match[1].trim();
    }

    const cleaned = raw
        .replace(/\[gif:[^\]]*\]/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

    return {
        content: cleaned || (gifUrl ? 'Đã gửi một ảnh GIF' : ''),
        gifUrl
    };
}

function resolveGenreSlug(rawCategory) {
    if (!rawCategory) return null;
    if (typeof rawCategory === 'object') {
        const s = cleanSlug(rawCategory.slug);
        if (s && OFFICIAL_GENRES[s]) return s;
        const byName = GENRE_NAME_TO_SLUG[normalizeKey(rawCategory.name)];
        if (byName && OFFICIAL_GENRES[byName]) return byName;
        return null;
    }
    const s = cleanSlug(rawCategory);
    if (s && OFFICIAL_GENRES[s]) return s;
    const byName = GENRE_NAME_TO_SLUG[normalizeKey(rawCategory)];
    if (byName && OFFICIAL_GENRES[byName]) return byName;
    return null;
}

function extractCategories(rawCats) {
    const out = [];
    const seen = new Set();
    const arr = Array.isArray(rawCats) ? rawCats : (rawCats ? [rawCats] : []);
    for (const c of arr) {
        const slug = resolveGenreSlug(c);
        if (slug && !seen.has(slug)) {
            seen.add(slug);
            out.push({ slug, name: OFFICIAL_GENRES[slug].name });
        }
    }
    return out;
}

function parseSafeYear(rawYear) {
    const match = String(rawYear || '').match(/\b(19\d{2}|20\d{2})\b/);
    if (match) {
        const y = parseInt(match[1], 10);
        if (y >= 1950 && y <= 2030) return y;
    }
    return null;
}

// ── Local static catalog loader (lazy once into RAM) ─────────────────────────
function getLocalCatalog() {
    if (localCatalogCache) return localCatalogCache;

    const bySlug = new Map();
    let catalogMovies = 0;

    // 1. sitemap-catalog.json (27,000+ indexed site movies)
    try {
        const sitemapPath = path.join(__dirname, '..', 'data', 'sitemap-catalog.json');
        if (fs.existsSync(sitemapPath)) {
            const list = JSON.parse(fs.readFileSync(sitemapPath, 'utf8'));
            if (Array.isArray(list)) {
                catalogMovies = list.length;
                for (const item of list) {
                    const slug = cleanSlug(item && item.slug);
                    if (!slug) continue;
                    const poster = sanitizeImageUrl(item.poster_url || item.thumb_url);
                    const thumb = sanitizeImageUrl(item.thumb_url || item.poster_url);
                    bySlug.set(slug, {
                        slug,
                        name: item.name || '',
                        originName: item.origin_name || '',
                        poster: poster || thumb,
                        thumb: thumb || poster,
                        year: parseSafeYear(item.year),
                        quality: item.quality || '',
                        episodeCurrent: item.episode_current || '',
                        categories: extractCategories(item.category)
                    });
                }
            }
        }
    } catch (err) {
        console.warn('[CommunityHub] sitemap-catalog load warning:', err.message);
    }

    // 2. bilingual_catalog.json (1,400+ bilingual movies with rich metadata)
    try {
        const bilingPath = path.join(__dirname, '..', 'data', 'bilingual_catalog.json');
        if (fs.existsSync(bilingPath)) {
            const list = JSON.parse(fs.readFileSync(bilingPath, 'utf8'));
            if (Array.isArray(list)) {
                for (const item of list) {
                    const slug = cleanSlug(item && item.slug);
                    if (!slug) continue;
                    const existing = bySlug.get(slug) || {};
                    const poster = sanitizeImageUrl(item.poster_url || item.thumb_url) || existing.poster || '';
                    const thumb = sanitizeImageUrl(item.thumb_url || item.poster_url) || existing.thumb || '';
                    bySlug.set(slug, {
                        slug,
                        name: item.name || existing.name || '',
                        originName: item.origin_name || existing.originName || '',
                        poster: poster || thumb,
                        thumb: thumb || poster,
                        year: parseSafeYear(item.year) || existing.year || null,
                        quality: item.quality || existing.quality || '',
                        episodeCurrent: item.episode_current && item.episode_current !== 'completed'
                            ? item.episode_current
                            : (existing.episodeCurrent || (item.episode_current === 'completed' ? 'Hoàn Tất' : '')),
                        categories: existing.categories?.length ? existing.categories : extractCategories(item.category)
                    });
                }
            }
        }
    } catch (err) {
        console.warn('[CommunityHub] bilingual_catalog load warning:', err.message);
    }

    localCatalogCache = { bySlug, catalogMovies: catalogMovies || bySlug.size };
    return localCatalogCache;
}

// ── Concurrency helper ───────────────────────────────────────────────────────
async function mapWithConcurrency(items, concurrency, mapper) {
    const results = new Array(items.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (cursor < items.length) {
            const idx = cursor++;
            results[idx] = await mapper(items[idx], idx);
        }
    });
    await Promise.all(workers);
    return results;
}

// ── Live PhimAPI list + per-movie detail fetchers (cached & throttled) ───────
async function fetchPhimApiTopLists() {
    const now = Date.now();
    if (phimApiListCache && (now - phimApiListCache.cachedAt) < PHIMAPI_LIST_TTL_MS) {
        return phimApiListCache.items;
    }
    if (phimApiListInFlight) return phimApiListInFlight;

    phimApiListInFlight = (async () => {
        const endpoints = [
            { url: 'https://phimapi.com/danh-sach/phim-moi-cap-nhat?page=1', isHotFeed: true },
            { url: 'https://phimapi.com/v1/api/danh-sach/phim-bo?page=1&limit=20&sort_field=view&sort_type=desc', isHotFeed: false },
            { url: 'https://phimapi.com/v1/api/danh-sach/phim-le?page=1&limit=20&sort_field=view&sort_type=desc', isHotFeed: false },
            { url: 'https://phimapi.com/v1/api/danh-sach/hoat-hinh?page=1&limit=16&sort_field=view&sort_type=desc', isHotFeed: false },
            { url: 'https://phimapi.com/v1/api/danh-sach/phim-chieu-rap?page=1&limit=16&sort_field=view&sort_type=desc', isHotFeed: false }
        ];

        const settled = await Promise.allSettled(
            endpoints.map((ep) =>
                axios.get(ep.url, {
                    timeout: 4500,
                    headers: { 'User-Agent': 'Mozilla/5.0 APhim-CommunityHub/2.0' }
                }).then((resp) => ({ resp, isHotFeed: ep.isHotFeed }))
            )
        );

        const items = [];
        const bySlug = new Map();
        for (const res of settled) {
            if (res.status !== 'fulfilled') continue;
            const { resp, isHotFeed } = res.value;
            const list = resp?.data?.data?.items || resp?.data?.items || [];
            for (let idx = 0; idx < list.length; idx++) {
                const raw = list[idx];
                const slug = cleanSlug(raw && raw.slug);
                if (!slug) continue;
                const existing = bySlug.get(slug);
                if (existing) {
                    if (isHotFeed) {
                        existing._isLiveHotFeed = true;
                        existing._hotFeedRank = Math.min(existing._hotFeedRank ?? 999, idx + 1);
                    }
                    if (!existing.category?.length && raw.category?.length) existing.category = raw.category;
                    if (!existing.tmdb?.vote_average && raw.tmdb?.vote_average) existing.tmdb = raw.tmdb;
                    if (!existing.view && raw.view) existing.view = raw.view;
                    continue;
                }
                const enriched = {
                    ...raw,
                    _fromLiveApi: true,
                    _isLiveHotFeed: isHotFeed,
                    _hotFeedRank: isHotFeed ? (idx + 1) : 999
                };
                bySlug.set(slug, enriched);
                items.push(enriched);
            }
        }

        if (items.length > 0) {
            phimApiListCache = { items, cachedAt: Date.now() };
            return items;
        }
        return phimApiListCache ? phimApiListCache.items : [];
    })().finally(() => {
        phimApiListInFlight = null;
    });

    return phimApiListInFlight;
}

async function fetchPhimApiMovieDetail(slug) {
    const clean = cleanSlug(slug);
    if (!clean) return null;

    const cached = movieDetailCache.get(clean);
    if (cached && (Date.now() - cached.cachedAt) < DETAIL_CACHE_TTL_MS) {
        return cached.movie;
    }

    try {
        const res = await axios.get(`https://phimapi.com/phim/${encodeURIComponent(clean)}`, {
            timeout: 2800,
            headers: { 'User-Agent': 'Mozilla/5.0 APhim-CommunityHub/2.0' }
        });
        const m = (res.data && res.data.status && res.data.movie) ? res.data.movie : null;
        if (movieDetailCache.size >= MAX_DETAIL_CACHE_SIZE) {
            const oldestKey = movieDetailCache.keys().next().value;
            if (oldestKey !== undefined) movieDetailCache.delete(oldestKey);
        }
        movieDetailCache.set(clean, { movie: m, cachedAt: Date.now() });
        return m;
    } catch (_) {
        return cached ? cached.movie : null;
    }
}

// ── Rating & reaction calculators ────────────────────────────────────────────
function computeRealRating(tmdb, imdb) {
    const tAvg = Number(tmdb?.vote_average) || 0;
    const tCnt = Math.max(0, Number(tmdb?.vote_count) || 0);
    const iAvg = Number(imdb?.vote_average) || 0;
    const iCnt = Math.max(0, Number(imdb?.vote_count) || 0);

    let weightedSum = 0;
    let totalWeight = 0;

    if (tAvg > 0) {
        const w = tCnt > 0 ? Math.min(tCnt, 5000) : 1;
        weightedSum += tAvg * w;
        totalWeight += w;
    }
    if (iAvg > 0) {
        const w = iCnt > 0 ? Math.min(iCnt, 5000) : 1;
        weightedSum += iAvg * w;
        totalWeight += w;
    }

    const rawAvg = totalWeight > 0 ? (weightedSum / totalWeight) : 0;
    const ratingCount = tCnt + iCnt;
    // Only trust averages with >= 2 votes or sane range (avoids 1-vote troll 1.0 skewing display)
    const ratingAvg = rawAvg > 0 && (ratingCount >= 2 || rawAvg >= 5)
        ? Math.round(rawAvg * 10) / 10
        : 0;

    // Bayesian smoothed rating (prior = 6.8 over m = 15 votes) for fair ranking
    const priorMean = 6.8;
    const priorWeight = 15;
    const bayesian = ratingAvg > 0
        ? ((ratingCount / (ratingCount + priorWeight)) * ratingAvg) + ((priorWeight / (ratingCount + priorWeight)) * priorMean)
        : 0;

    return { ratingAvg, ratingCount, bayesian };
}

function countCommentReactions(commentDoc) {
    let likes = Array.isArray(commentDoc.likes) ? commentDoc.likes.length : 0;
    let dislikes = 0;
    let total = likes;

    const reactions = commentDoc.reactions;
    if (reactions && typeof reactions === 'object') {
        const entries = reactions instanceof Map
            ? Array.from(reactions.entries())
            : Object.entries(reactions);
        for (const [type, users] of entries) {
            const cnt = Array.isArray(users) ? users.length : 0;
            if (cnt <= 0) continue;
            total += cnt;
            const lowerType = String(type || '').toLowerCase();
            if (NEGATIVE_REACTIONS.has(lowerType)) {
                dislikes += cnt;
            } else if (POSITIVE_REACTIONS.has(lowerType)) {
                likes += cnt;
            } else {
                // Other neutral emoji reactions (e.g., sad) still count in reactionsTotal
            }
        }
    }

    return { likes, dislikes, reactionsTotal: total };
}

// ── Core Snapshot Computation Engine ─────────────────────────────────────────
async function buildCommunityHubSnapshot() {
    // Ensure MongoDB connection is alive
    try {
        if (mongoose && mongoose.connection.readyState !== 1) {
            await connectMongoDB();
        }
    } catch (err) {
        console.warn('[CommunityHub] MongoDB connect warning:', err.message);
    }

    const nowMs = Date.now();
    const sevenDaysAgo = new Date(nowMs - 7 * 24 * 60 * 60 * 1000);
    const fourteenDaysAgo = new Date(nowMs - 14 * 24 * 60 * 60 * 1000);

    // Build initial blocked/hidden slugs from Admin's moviesControl (0ms RAM)
    const blockedSlugs = new Set(EXCLUDED_TEST_SLUGS);
    try {
        const ctrl = moviesControl.getAll();
        (ctrl.dmca || []).forEach((s) => blockedSlugs.add(cleanSlug(s)));
        (ctrl.hidden || []).forEach((s) => blockedSlugs.add(cleanSlug(s)));
    } catch (_) {}

    const safePromise = (p, fallback) => Promise.resolve(p).catch(() => fallback);

    // Parallel RTT #1: MongoDB (Comment, WatchHistory, Playlist, MovieOverride) + Supabase + PhimAPI top lists
    const [
        hiddenOverrides,
        totalCommentsCount,
        recentCommentDocs,
        allCommentStatsDocs,
        repliesAgg,
        watchHistAgg,
        watchFavAgg,
        playlistAgg,
        totalUsersRes,
        phimApiLists
    ] = await Promise.all([
        safePromise(
            MovieOverride.find({ is_hidden: true }).select('slug -_id').maxTimeMS(2500).lean(),
            []
        ),
        safePromise(
            Comment.countDocuments({ status: { $ne: 'hidden' } }).maxTimeMS(2500),
            0
        ),
        safePromise(
            Comment.find({ status: { $ne: 'hidden' } })
                .select('_id movieSlug movieId user content isSpoiler parentId episodeInfo reactions likes status createdAt')
                .sort({ createdAt: -1 })
                .limit(60)
                .maxTimeMS(3000)
                .lean(),
            []
        ),
        safePromise(
            Comment.find({ status: { $ne: 'hidden' } })
                .select('movieSlug createdAt likes reactions')
                .sort({ createdAt: -1 })
                .limit(2000)
                .maxTimeMS(3000)
                .lean(),
            []
        ),
        safePromise(
            Comment.aggregate([
                { $match: { status: { $ne: 'hidden' }, parentId: { $nin: [null, ''] } } },
                { $group: { _id: '$parentId', count: { $sum: 1 } } }
            ]).option({ maxTimeMS: 2500 }),
            []
        ),
        safePromise(
            WatchHistory.aggregate([
                { $unwind: '$history' },
                {
                    $group: {
                        _id: '$history.slug',
                        name: { $first: '$history.name' },
                        thumb: { $first: '$history.thumb_url' },
                        watches: { $sum: 1 },
                        recentWatches7d: {
                            $sum: { $cond: [{ $gte: ['$history.watched_at', sevenDaysAgo] }, 1, 0] }
                        },
                        prevWatches7d: {
                            $sum: {
                                $cond: [
                                    {
                                        $and: [
                                            { $gte: ['$history.watched_at', fourteenDaysAgo] },
                                            { $lt: ['$history.watched_at', sevenDaysAgo] }
                                        ]
                                    },
                                    1,
                                    0
                                ]
                            }
                        },
                        lastWatched: { $max: '$history.watched_at' }
                    }
                },
                { $sort: { watches: -1 } },
                { $limit: 100 }
            ]).option({ maxTimeMS: 2500 }),
            []
        ),
        safePromise(
            WatchHistory.aggregate([
                { $unwind: '$favorites' },
                { $group: { _id: '$favorites', count: { $sum: 1 } } },
                { $sort: { count: -1 } },
                { $limit: 100 }
            ]).option({ maxTimeMS: 2500 }),
            []
        ),
        safePromise(
            Playlist.aggregate([
                { $unwind: '$playlists' },
                { $unwind: '$playlists.movies' },
                { $group: { _id: '$playlists.movies', count: { $sum: 1 } } },
                { $sort: { count: -1 } },
                { $limit: 100 }
            ]).option({ maxTimeMS: 2500 }),
            []
        ),
        safePromise(
            supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true }),
            { count: 0 }
        ),
        safePromise(fetchPhimApiTopLists(), [])
    ]);

    for (const ov of hiddenOverrides || []) {
        if (ov && ov.slug) blockedSlugs.add(cleanSlug(ov.slug));
    }

    // 1. Lookup Supabase profiles for recent comment authors (1 batch RTT by id + email fallback)
    const commentUserIds = Array.from(
        new Set(
            (recentCommentDocs || [])
                .map((c) => (typeof c?.user?.id === 'string' ? c.user.id.trim() : ''))
                .filter(Boolean)
        )
    );
    const profilesById = new Map();
    const profilesByEmail = new Map();
    // Verified live Supabase `profiles` columns (note: equipped_name_color is in auth user_metadata, not profiles)
    const PROFILE_SELECT_COLS = 'id, name, email, avatar_url, role, level, equipped_frame';

    const indexProfileRow = (p) => {
        if (!p) return;
        if (p.id) profilesById.set(String(p.id).trim(), p);
        if (typeof p.email === 'string' && p.email.trim()) {
            profilesByEmail.set(p.email.trim().toLowerCase(), p);
        }
    };

    if (commentUserIds.length > 0) {
        try {
            const { data: profRows, error: profErr } = await supabaseAdmin
                .from('profiles')
                .select(PROFILE_SELECT_COLS)
                .in('id', commentUserIds);
            if (profErr) {
                console.warn('[CommunityHub] Supabase profiles by id warning:', profErr.message);
            } else {
                for (const p of profRows || []) indexProfileRow(p);
            }
        } catch (err) {
            console.warn('[CommunityHub] Supabase profiles enrichment warning:', err.message);
        }
    }

    // Fallback lookup by email for any author whose id was empty or did not match profilesById
    const unmatchedEmailSet = new Set();
    for (const c of recentCommentDocs || []) {
        const uid = typeof c?.user?.id === 'string' ? c.user.id.trim() : '';
        if (uid && profilesById.has(uid)) continue;
        const rawEmail = typeof c?.user?.email === 'string' ? c.user.email.trim() : '';
        if (!rawEmail) continue;
        const lowerEmail = rawEmail.toLowerCase();
        if (profilesByEmail.has(lowerEmail)) continue;
        unmatchedEmailSet.add(rawEmail);
        unmatchedEmailSet.add(lowerEmail);
    }
    const unmatchedEmails = Array.from(unmatchedEmailSet);
    if (unmatchedEmails.length > 0) {
        try {
            const { data: emailRows, error: emailErr } = await supabaseAdmin
                .from('profiles')
                .select(PROFILE_SELECT_COLS)
                .in('email', unmatchedEmails);
            if (emailErr) {
                console.warn('[CommunityHub] Supabase profiles by email warning:', emailErr.message);
            } else {
                for (const p of emailRows || []) indexProfileRow(p);
            }
        } catch (err) {
            console.warn('[CommunityHub] Supabase profiles email fallback warning:', err.message);
        }
    }

    // Kick off non-blocking auth user_metadata + MongoDB Gamification fetch for ALL recent comment authors (max 20)
    // Runs concurrently with PhimAPI movie detail fetches below so it adds 0ms to snapshot build time.
    const authMetaIds = Array.from(
        new Set([
            ...Array.from(profilesById.values()).filter((p) => p && p.id).map((p) => String(p.id).trim()),
            ...commentUserIds
        ])
    ).slice(0, 20);

    const authMetaPromise = (async () => {
        const map = new Map();
        const gamifById = new Map();
        if (!authMetaIds.length) return map;

        const [gamifDocs, settled] = await Promise.all([
            safePromise(
                Gamification.find({ user_id: { $in: authMetaIds } })
                    .select('user_id gender name_icon equipped_color equipped_badge equipped_frame equipped_frame_url equipped_frame_class level -_id')
                    .maxTimeMS(1800)
                    .lean(),
                []
            ),
            typeof supabaseAdmin?.auth?.admin?.getUserById === 'function'
                ? Promise.allSettled(
                    authMetaIds.map((uid) =>
                        Promise.race([
                            supabaseAdmin.auth.admin.getUserById(uid),
                            new Promise((resolve) => {
                                const t = setTimeout(() => resolve(null), 1800);
                                if (typeof t.unref === 'function') t.unref();
                            })
                        ])
                    )
                )
                : Promise.resolve([])
        ]);

        for (const g of gamifDocs || []) {
            if (g && g.user_id) gamifById.set(String(g.user_id).trim(), g);
        }

        authMetaIds.forEach((uid, idx) => {
            const res = settled[idx];
            const hasAuthMeta = Boolean(res && res.status === 'fulfilled' && res.value?.data?.user?.user_metadata);
            const meta = hasAuthMeta ? res.value.data.user.user_metadata : {};
            const g = gamifById.get(uid) || {};

            const hasLiveNameIcon = typeof g.name_icon === 'string'
                || (hasAuthMeta && (typeof meta.nameIcon === 'string' || typeof meta.name_icon === 'string'));
            const resolvedIcon = typeof g.name_icon === 'string'
                ? g.name_icon
                : (typeof meta.nameIcon === 'string' ? meta.nameIcon : (typeof meta.name_icon === 'string' ? meta.name_icon : ''));

            const hasLiveGender = typeof g.gender === 'string'
                || (hasAuthMeta && typeof meta.gender === 'string');
            const resolvedGender = typeof g.gender === 'string'
                ? g.gender
                : (typeof meta.gender === 'string' ? meta.gender : '');

            const rawGamifColor = typeof g.equipped_color === 'string' ? sanitizeNameColorId(g.equipped_color) : '';
            const rawMetaColor = sanitizeNameColorId(meta.equipped_color || meta.equippedColor || meta.equipped_name_color);
            const resolvedColor = rawGamifColor || rawMetaColor;
            const hasExplicitDefaultColor = (rawGamifColor === 'color_default') || (!rawGamifColor && rawMetaColor === 'color_default');

            const hasLiveBadge = typeof g.equipped_badge === 'string'
                || (hasAuthMeta && (typeof meta.equipped_badge === 'string' || typeof meta.equippedBadge === 'string'));
            const resolvedBadge = typeof g.equipped_badge === 'string'
                ? g.equipped_badge
                : (typeof meta.equipped_badge === 'string'
                    ? meta.equipped_badge
                    : (typeof meta.equippedBadge === 'string' ? meta.equippedBadge : (meta.badge || '')));

            const gamifFrame = typeof g.equipped_frame === 'string' ? g.equipped_frame.trim() : '';
            const metaFrame = typeof (meta.equipped_frame ?? meta.equippedFrame) === 'string'
                ? String(meta.equipped_frame ?? meta.equippedFrame).trim()
                : '';
            const gamifFrameUrl = typeof g.equipped_frame_url === 'string' ? g.equipped_frame_url.trim() : '';
            const metaFrameUrl = typeof (meta.equipped_frame_url ?? meta.equippedFrameUrl) === 'string'
                ? String(meta.equipped_frame_url ?? meta.equippedFrameUrl).trim()
                : '';
            const gamifFrameClass = typeof g.equipped_frame_class === 'string' ? g.equipped_frame_class.trim() : '';
            const metaFrameClass = typeof (meta.equipped_frame_class ?? meta.equippedFrameClass) === 'string'
                ? String(meta.equipped_frame_class ?? meta.equippedFrameClass).trim()
                : '';

            map.set(uid, {
                equippedColor: resolvedColor,
                hasExplicitDefaultColor,
                equippedBadge: String(resolvedBadge || '').trim().slice(0, 40),
                hasLiveBadge,
                gender: String(resolvedGender || '').trim().slice(0, 24),
                hasLiveGender,
                nameIcon: String(resolvedIcon || '').trim().slice(0, 12),
                hasLiveNameIcon,
                level: Math.max(0, Number(g.level) || 0),
                avatarUrl: meta.avatar_url || meta.avatar || '',
                gamifEquippedFrame: gamifFrame,
                gamifEquippedFrameUrl: gamifFrameUrl,
                gamifEquippedFrameClass: gamifFrameClass,
                equippedFrame: gamifFrame || metaFrame,
                equippedFrameUrl: gamifFrameUrl || metaFrameUrl,
                equippedFrameClass: gamifFrameClass || metaFrameClass
            });
        });
        return map;
    })().catch(() => new Map());

    // 2. Build replies count map by parentId
    const repliesMap = new Map();
    for (const r of repliesAgg || []) {
        if (r && r._id) repliesMap.set(String(r._id), Number(r.count) || 0);
    }

    // 3. Aggregate per-movie comment stats & reactions
    const commentStatsBySlug = new Map();
    let totalCommentPositiveReactions = 0;

    for (const c of allCommentStatsDocs || []) {
        const slug = cleanSlug(c.movieSlug);
        if (!slug || blockedSlugs.has(slug)) continue;
        const createdMs = c.createdAt ? new Date(c.createdAt).getTime() : 0;
        const { likes, dislikes, reactionsTotal } = countCommentReactions(c);
        totalCommentPositiveReactions += likes;

        let entry = commentStatsBySlug.get(slug);
        if (!entry) {
            entry = {
                commentsCount: 0,
                recent7d: 0,
                prev7d: 0,
                commentLikes: 0,
                commentDislikes: 0,
                reactionsTotal: 0,
                latestAt: 0
            };
            commentStatsBySlug.set(slug, entry);
        }
        entry.commentsCount += 1;
        entry.commentLikes += likes;
        entry.commentDislikes += dislikes;
        entry.reactionsTotal += reactionsTotal;
        if (createdMs >= sevenDaysAgo.getTime()) entry.recent7d += 1;
        else if (createdMs >= fourteenDaysAgo.getTime()) entry.prev7d += 1;
        if (createdMs > entry.latestAt) entry.latestAt = createdMs;
    }

    // 4. Aggregate WatchHistory & Playlist maps
    const watchBySlug = new Map();
    let totalWatchHistoryViews = 0;
    for (const w of watchHistAgg || []) {
        const slug = cleanSlug(w._id);
        if (!slug || blockedSlugs.has(slug)) continue;
        const cnt = Number(w.watches) || 0;
        totalWatchHistoryViews += cnt;
        watchBySlug.set(slug, {
            watches: cnt,
            recentWatches7d: Number(w.recentWatches7d) || 0,
            prevWatches7d: Number(w.prevWatches7d) || 0,
            name: w.name || '',
            thumb: sanitizeImageUrl(w.thumb)
        });
    }

    const dbFavBySlug = new Map();
    let totalDbFavorites = 0;
    for (const f of watchFavAgg || []) {
        const slug = cleanSlug(f._id);
        if (!slug || blockedSlugs.has(slug)) continue;
        const cnt = Number(f.count) || 0;
        totalDbFavorites += cnt;
        dbFavBySlug.set(slug, cnt);
    }

    const playlistBySlug = new Map();
    let totalPlaylistSaves = 0;
    for (const pl of playlistAgg || []) {
        const slug = cleanSlug(pl._id);
        if (!slug || blockedSlugs.has(slug)) continue;
        const cnt = Number(pl.count) || 0;
        totalPlaylistSaves += cnt;
        playlistBySlug.set(slug, cnt);
    }

    // 5. Load local catalogs, Admin customStreams, and Admin Google Trends (0ms RAM)
    const localCatalog = getLocalCatalog();
    const customStreamMap = new Map();
    try {
        const allCustom = customStreams.getAll(true) || [];
        for (const cs of allCustom) {
            const slug = cleanSlug(cs && cs.slug);
            if (!slug || blockedSlugs.has(slug)) continue;
            customStreamMap.set(slug, cs);
        }
    } catch (_) {}

    const trendsBySlug = new Map();
    const trendOrderBySlug = new Map();
    let trendsUpdatedAtMs = 0;
    try {
        const meta = typeof trendsControl.getTrendsFreshnessMetadata === 'function'
            ? trendsControl.getTrendsFreshnessMetadata()
            : null;
        trendsUpdatedAtMs = Number(meta?.updatedAtMs) || 0;
        const storedTrends = trendsControl.getStoredTrends() || [];
        let orderIdx = 0;
        for (const t of storedTrends) {
            const slug = cleanSlug(t && (t.movie_slug || t.slug));
            if (!slug || blockedSlugs.has(slug)) continue;
            if (!trendsBySlug.has(slug)) {
                orderIdx += 1;
                trendsBySlug.set(slug, t);
                trendOrderBySlug.set(slug, orderIdx);
            }
        }
    } catch (_) {}

    // 6. Build PhimAPI list index & collect priority candidate slugs for PhimAPI detail enrichment
    const phimListBySlug = new Map();
    for (const item of phimApiLists || []) {
        const slug = cleanSlug(item && item.slug);
        if (!slug || blockedSlugs.has(slug)) continue;
        if (!phimListBySlug.has(slug)) phimListBySlug.set(slug, item);
    }

    const candidateSlugs = [];
    const candidateSet = new Set();
    const addCandidate = (slug) => {
        const s = cleanSlug(slug);
        if (!s || blockedSlugs.has(s) || candidateSet.has(s)) return;
        candidateSet.add(s);
        candidateSlugs.push(s);
    };

    // Priority order for detail fetching:
    // (a) All distinct movie slugs with real user comments (crisp posters/backdrops on comment cards)
    for (const c of recentCommentDocs || []) addCandidate(c.movieSlug);
    // (b) ALL Google Trends 24h movies (real-time Vietnam trending feed synced with Admin/MongoDB)
    for (const slug of trendsBySlug.keys()) addCandidate(slug);
    // (c) Live PhimAPI CDN feeds (supplemental views, ratings, and genre coverage)
    for (const slug of phimListBySlug.keys()) {
        if (candidateSlugs.length >= 115) break;
        addCandidate(slug);
    }

    // Batch fetch PhimAPI movie details (cached 30m in RAM -> fast cold build, 0ms warm)
    // in parallel with optional auth user_metadata color enrichment
    const [detailResults, authMetaById] = await Promise.all([
        mapWithConcurrency(candidateSlugs, 10, async (slug) => {
            // Custom streams without PhimAPI entry can still check PhimAPI quickly once and cache
            const movie = await fetchPhimApiMovieDetail(slug);
            return [slug, movie];
        }),
        authMetaPromise
    ]);
    const detailBySlug = new Map();
    for (const [slug, movie] of detailResults) {
        if (movie) detailBySlug.set(slug, movie);
    }

    // 7. Helper to assemble unified real movie record for any slug
    const movieRecords = new Map();
    const resolveMovieRecord = (rawSlug) => {
        const slug = cleanSlug(rawSlug);
        if (!slug || blockedSlugs.has(slug)) return null;
        if (movieRecords.has(slug)) return movieRecords.get(slug);

        const detail = detailBySlug.get(slug) || null;
        const listItem = phimListBySlug.get(slug) || null;
        const cs = customStreamMap.get(slug) || null;
        const trendItem = trendsBySlug.get(slug) || null;
        const catalogItem = localCatalog.bySlug.get(slug) || null;
        const watchItem = watchBySlug.get(slug) || null;
        const cmtStat = commentStatsBySlug.get(slug) || null;

        const name = (
            cs?.name ||
            detail?.name ||
            listItem?.name ||
            trendItem?.movie_name ||
            catalogItem?.name ||
            watchItem?.name ||
            titleizeSlug(slug)
        ).trim();

        const originName = (
            cs?.origin_name ||
            detail?.origin_name ||
            listItem?.origin_name ||
            trendItem?.origin_name ||
            catalogItem?.originName ||
            ''
        ).trim();

        const poster = (
            sanitizeImageUrl(cs?.poster_url) ||
            sanitizeImageUrl(detail?.poster_url) ||
            sanitizeImageUrl(listItem?.poster_url) ||
            sanitizeImageUrl(trendItem?.poster_url) ||
            catalogItem?.poster ||
            sanitizeImageUrl(detail?.thumb_url) ||
            sanitizeImageUrl(listItem?.thumb_url) ||
            watchItem?.thumb ||
            ''
        );

        const thumb = (
            sanitizeImageUrl(cs?.backdrop_url) ||
            sanitizeImageUrl(detail?.backdrop_url) ||
            sanitizeImageUrl(trendItem?.backdrop_url) ||
            sanitizeImageUrl(cs?.thumb_url) ||
            sanitizeImageUrl(detail?.thumb_url) ||
            sanitizeImageUrl(listItem?.thumb_url) ||
            sanitizeImageUrl(trendItem?.thumb_url) ||
            catalogItem?.thumb ||
            watchItem?.thumb ||
            poster
        );

        const episodeCurrent = (
            detail?.episode_current ||
            listItem?.episode_current ||
            catalogItem?.episodeCurrent ||
            (cs ? 'Full' : '') ||
            ''
        ).trim();

        const quality = (
            cs?.quality ||
            detail?.quality ||
            listItem?.quality ||
            trendItem?.quality ||
            catalogItem?.quality ||
            'HD'
        ).trim();

        const year = (
            parseSafeYear(cs?.year) ||
            parseSafeYear(detail?.year) ||
            parseSafeYear(listItem?.year) ||
            parseSafeYear(trendItem?.year) ||
            catalogItem?.year ||
            null
        );

        const categories = extractCategories(
            detail?.category || listItem?.category || cs?.category || catalogItem?.categories || []
        );

        const phimView = Math.max(0, Number(detail?.view) || Number(listItem?.view) || 0);
        const watchCount = watchItem?.watches || 0;
        const commentsCount = cmtStat?.commentsCount || 0;
        const commentLikes = cmtStat?.commentLikes || 0;
        const dbFavorites = dbFavBySlug.get(slug) || 0;
        const playlistSaves = playlistBySlug.get(slug) || 0;

        const views = phimView + watchCount;
        const favoritesCount = dbFavorites + playlistSaves + commentLikes;

        const { ratingAvg, ratingCount, bayesian } = computeRealRating(
            detail?.tmdb || listItem?.tmdb || cs?.tmdb,
            detail?.imdb || listItem?.imdb
        );

        const modifiedTimeStr = detail?.modified?.time || listItem?.modified?.time || '';
        const modifiedMs = modifiedTimeStr ? new Date(modifiedTimeStr).getTime() : 0;
        const modifiedAgeDays = modifiedMs > 0 ? Math.max(0, (nowMs - modifiedMs) / (1000 * 60 * 60 * 24)) : 999;

        const recentWindow7d = (cmtStat?.recent7d || 0) + (watchItem?.recentWatches7d || 0);
        const prevWindow7d = (cmtStat?.prev7d || 0) + (watchItem?.prevWatches7d || 0);
        const isGoogleTrend = Boolean(trendItem);
        const rawTraffic = String(trendItem?.traffic || '').trim();
        let trendTrafficScore = 0;
        let trendTrafficLabel = '';
        let trendDirection = 'same';
        if (isGoogleTrend) {
            if (/đột\s*biến|breakout/i.test(rawTraffic)) {
                trendTrafficScore = 1000;
                trendTrafficLabel = 'Đột biến';
                trendDirection = 'up';
            } else {
                const mPct = rawTraffic.match(/([+-]?\d+)\s*%/);
                if (mPct) {
                    const num = parseInt(mPct[1], 10);
                    trendTrafficScore = num;
                    trendTrafficLabel = (num > 0 ? '+' : '') + num + '%';
                    trendDirection = num >= 30 ? 'up' : (num < 0 ? 'down' : 'same');
                } else if (rawTraffic) {
                    trendTrafficScore = 50;
                    trendTrafficLabel = rawTraffic.slice(0, 14);
                    trendDirection = 'up';
                }
            }
        }

        const rec = {
            slug,
            name,
            originName,
            poster: poster || thumb,
            thumb: thumb || poster,
            views,
            phimView,
            watchCount,
            commentsCount,
            commentLikes,
            dbFavorites,
            playlistSaves,
            favoritesCount,
            ratingAvg,
            ratingCount,
            bayesianRating: bayesian,
            episodeCurrent,
            quality,
            year,
            categories,
            isGoogleTrend,
            trendOrder: trendOrderBySlug.get(slug) || 999,
            trendTrafficScore,
            trendTrafficLabel,
            trendDirection,
            fromLiveApi: Boolean(listItem && listItem._fromLiveApi),
            isLiveHotFeed: Boolean(listItem && listItem._isLiveHotFeed),
            hotFeedRank: Number(listItem?._hotFeedRank) || 999,
            modifiedMs,
            recentWindow7d,
            prevWindow7d,
            modifiedAgeDays
        };

        movieRecords.set(slug, rec);
        return rec;
    };

    // Resolve all candidate movies (plus remaining list items so hotGenres covers full live pool)
    for (const slug of candidateSlugs) resolveMovieRecord(slug);
    for (const slug of phimListBySlug.keys()) resolveMovieRecord(slug);

    const allMovies = Array.from(movieRecords.values()).filter((m) => m && m.name && m.poster);

    // Median view baseline for deterministic trend classification
    const sortedViews = allMovies.map((m) => m.views).filter((v) => v > 0).sort((a, b) => a - b);
    const medianViews = sortedViews.length > 0 ? sortedViews[Math.floor(sortedViews.length / 2)] : 500;

    function computeMovieTrend(m) {
        if (m.recentWindow7d > m.prevWindow7d) return 'up';
        if (m.recentWindow7d < m.prevWindow7d) return 'down';
        if (m.isGoogleTrend || m.modifiedAgeDays <= 5 || m.commentsCount >= 2) return 'up';
        if (m.modifiedAgeDays > 60 && m.commentsCount === 0 && m.views < medianViews) return 'down';
        return 'same';
    }

    // ── A. recentComments (100% REAL MongoDB comments enriched with Supabase profiles + Movie metadata) ──
    // Resolve parent comment author & hidden status so reply cards show context ("↩ @maihoa")
    // and replies to hidden parent comments never leak onto the homepage.
    const parentInfoMap = new Map();
    for (const doc of recentCommentDocs || []) {
        if (!doc || !doc._id) continue;
        const pu = doc.user || {};
        parentInfoMap.set(String(doc._id), {
            name: String(pu.displayName || pu.name || '').trim(),
            hidden: doc.status === 'hidden'
        });
    }
    const missingParentIds = [];
    for (const doc of recentCommentDocs || []) {
        const pid = doc && doc.parentId ? String(doc.parentId).trim() : '';
        if (!pid || parentInfoMap.has(pid)) continue;
        if (mongoose && mongoose.Types && mongoose.Types.ObjectId.isValid(pid)) {
            missingParentIds.push(pid);
        }
    }
    if (missingParentIds.length > 0) {
        const uniqueMissing = Array.from(new Set(missingParentIds)).slice(0, 30);
        const parentDocs = await safePromise(
            Comment.find({ _id: { $in: uniqueMissing } })
                .select('_id user.displayName user.name status')
                .maxTimeMS(1800)
                .lean(),
            []
        );
        for (const pdoc of parentDocs || []) {
            if (!pdoc || !pdoc._id) continue;
            const pu = pdoc.user || {};
            parentInfoMap.set(String(pdoc._id), {
                name: String(pu.displayName || pu.name || '').trim(),
                hidden: pdoc.status === 'hidden'
            });
        }
    }

    const allFormattedComments = [];
    for (const c of recentCommentDocs || []) {
        const slug = cleanSlug(c.movieSlug || c.movieId);
        if (!slug || blockedSlugs.has(slug)) continue;

        const rawParentId = c.parentId ? String(c.parentId).trim() : '';
        const parentInfo = rawParentId ? parentInfoMap.get(rawParentId) : null;
        if (parentInfo && parentInfo.hidden) continue;

        const userObj = c.user || {};
        const uid = typeof userObj.id === 'string' ? userObj.id.trim() : '';
        const uEmail = typeof userObj.email === 'string' ? userObj.email.trim().toLowerCase() : '';
        const supaProfile =
            (uid ? profilesById.get(uid) : null) ||
            (uEmail ? profilesByEmail.get(uEmail) : null) ||
            null;
        const resolvedUid = supaProfile?.id ? String(supaProfile.id).trim() : uid;
        const authMeta = resolvedUid ? authMetaById.get(resolvedUid) : null;

        const userName = (
            supaProfile?.name ||
            userObj.displayName ||
            userObj.name ||
            'Thành viên'
        ).trim();

        // Live gender & flair icon resolution (MongoDB Gamification / Supabase authMeta -> Comment.user fallback)
        const rawGender = (authMeta && authMeta.hasLiveGender)
            ? String(authMeta.gender || '').trim().toLowerCase()
            : String(userObj.gender || '').trim().toLowerCase();
        const userGender = (rawGender === 'male' || rawGender === 'nam' || rawGender === 'm')
            ? 'male'
            : ((rawGender === 'female' || rawGender === 'nữ' || rawGender === 'nu' || rawGender === 'f')
                ? 'female'
                : (rawGender ? 'other' : ''));
        const userNameIcon = (authMeta && authMeta.hasLiveNameIcon)
            ? String(authMeta.nameIcon || '').trim().slice(0, 12)
            : String(userObj.nameIcon || '').trim().slice(0, 12);

        // Prefer real custom avatar (rejecting legacy DiceBear URLs) and fall back to gender-tailored Anime portrait
        const rawCandidateAvatar = (
            sanitizeAvatarUrl(supaProfile?.avatar_url) ||
            sanitizeAvatarUrl(authMeta?.avatarUrl) ||
            sanitizeAvatarUrl(userObj.avatarUrl) ||
            sanitizeAvatarUrl(userObj.avatar) ||
            ''
        );
        const userAvatar = (rawCandidateAvatar && !isLegacyDicebearUrl(rawCandidateAvatar))
            ? rawCandidateAvatar
            : pickDefaultAnimeAvatar(resolvedUid || userName, userGender);

        const rawRole = String(supaProfile?.role || userObj.role || 'user').toLowerCase();
        const isAdmin = (
            rawRole === 'admin' ||
            userName.toLowerCase() === 'super admin' ||
            (uEmail && uEmail.includes('admin@aphim'))
        );
        const isVip = !isAdmin && (
            rawRole === 'vip' ||
            Boolean(userObj.isVip) ||
            (userObj.badge && String(userObj.badge).toLowerCase().includes('vip'))
        );
        const userRole = isAdmin ? 'admin' : (isVip ? 'vip' : 'user');
        const userLevel = Math.max(1, Number(authMeta?.level || supaProfile?.level || userObj.level || (isAdmin ? 99 : 1)));
        const liveBadgeRaw = (authMeta && authMeta.hasLiveBadge)
            ? String(authMeta.equippedBadge || '').trim().slice(0, 40)
            : String(userObj.equippedBadge || userObj.badge || '').trim().slice(0, 40);
        const userBadge = liveBadgeRaw || (isAdmin ? 'ADMIN TOP 1' : (isVip ? 'VIP PRO' : `LV.${userLevel}`));

        // Live avatar frame resolution: Supabase profiles.equipped_frame / Gamification -> discord-frames-map / CSS class -> Comment fallback
        const { equippedFrame, equippedFrameUrl, equippedFrameClass } = resolveUserFrame(
            supaProfile,
            userObj,
            authMeta
        );

        // Live name color resolution: MongoDB Gamification / Supabase auth metadata -> Comment.user.equippedColor
        const liveColor = sanitizeNameColorId(authMeta?.equippedColor);
        const commentColor = sanitizeNameColorId(userObj.equippedColor);
        let equippedColor = '';
        if (authMeta?.hasExplicitDefaultColor) {
            equippedColor = 'color_default';
        } else if (liveColor) {
            equippedColor = liveColor;
        } else if (commentColor && commentColor !== 'color_default') {
            equippedColor = commentColor;
        } else if (isAdmin) {
            equippedColor = 'color_gold';
        } else {
            equippedColor = commentColor || '';
        }

        const { content, gifUrl } = extractCommentTextAndGif(c.content);
        if (!content && !gifUrl) continue;

        const { likes, dislikes, reactionsTotal } = countCommentReactions(c);
        const repliesCount = repliesMap.get(String(c._id)) || 0;

        const movieMeta = resolveMovieRecord(slug);
        const movieName = movieMeta?.name || titleizeSlug(slug);
        const moviePoster = (
            movieMeta?.poster ||
            sanitizeImageUrl(c.moviePoster || c.poster_url) ||
            movieMeta?.thumb ||
            ''
        );
        const movieBackdrop = (
            movieMeta?.thumb ||
            sanitizeImageUrl(c.movieBackdrop || c.backdrop_url || c.thumb_url) ||
            moviePoster ||
            ''
        );

        allFormattedComments.push({
            item: {
                id: String(c._id),
                userId: resolvedUid || '',
                userName,
                userAvatar,
                userRole,
                isAdmin,
                isVip,
                userLevel,
                userBadge,
                equippedBadge: userBadge,
                gender: userGender,
                nameIcon: userNameIcon,
                equippedFrame,
                equippedFrameUrl,
                equippedFrameClass,
                equippedColor,
                content,
                gifUrl,
                isSpoiler: Boolean(c.isSpoiler),
                isReply: Boolean(rawParentId),
                parentId: rawParentId || null,
                replyToName: parentInfo && parentInfo.name ? parentInfo.name : '',
                likes,
                dislikes,
                repliesCount,
                reactionsTotal,
                movieSlug: slug,
                movieName,
                moviePoster,
                movieBackdrop,
                episodeName: String(c.episodeInfo || '').trim(),
                createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : new Date().toISOString(),
                isReal: true
            },
            isReply: Boolean(rawParentId)
        });
    }

    // Recency-first per-movie round-robin so adjacent carousel cards showcase diverse real movies.
    // Inside each movie bucket, keep strictly newest-first (replies included!) so a brand-new reply
    // immediately surfaces at #1 instead of being buried behind older top-level comments.
    const movieBuckets = new Map();
    for (const entry of allFormattedComments) {
        const slug = entry.item.movieSlug;
        if (!movieBuckets.has(slug)) movieBuckets.set(slug, []);
        movieBuckets.get(slug).push(entry);
    }
    for (const bucket of movieBuckets.values()) {
        bucket.sort((a, b) => new Date(b.item.createdAt).getTime() - new Date(a.item.createdAt).getTime());
    }
    const recentComments = [];
    const bucketList = Array.from(movieBuckets.values());
    let round = 0;
    while (recentComments.length < 15) {
        let addedInRound = false;
        for (const bucket of bucketList) {
            if (round < bucket.length) {
                recentComments.push(bucket[round].item);
                addedInRound = true;
                if (recentComments.length >= 15) break;
            }
        }
        if (!addedInRound) break;
        round++;
    }

    // ── B. mostActive ("SÔI NỔI NHẤT"): Real-time Google Trends 24h Vietnam + PhimAPI live views ──
    const trendMoviesPool = allMovies.filter((m) => m.isGoogleTrend);
    const liveApiMovies = allMovies.filter((m) => m.fromLiveApi);
    const rankingPool = liveApiMovies.length >= 10 ? liveApiMovies : allMovies;

    const computeApiTrend = (m) => {
        if (m.isGoogleTrend) return m.trendDirection;
        if (m.isLiveHotFeed || m.modifiedAgeDays <= 3) return 'up';
        if (m.modifiedAgeDays <= 14 && m.phimView >= medianViews) return 'up';
        if (m.modifiedAgeDays > 90 && m.phimView < medianViews) return 'down';
        return 'same';
    };

    const sortedTrendActive = [...trendMoviesPool].sort((a, b) => {
        if (b.trendTrafficScore !== a.trendTrafficScore) return b.trendTrafficScore - a.trendTrafficScore;
        if (b.phimView !== a.phimView) return b.phimView - a.phimView;
        if (a.trendOrder !== b.trendOrder) return a.trendOrder - b.trendOrder;
        return a.slug.localeCompare(b.slug);
    });

    const fallbackActive = rankingPool
        .filter((m) => !m.isGoogleTrend && (m.phimView > 0 || m.isLiveHotFeed))
        .sort((a, b) => {
            if (b.phimView !== a.phimView) return b.phimView - a.phimView;
            if (a.hotFeedRank !== b.hotFeedRank) return a.hotFeedRank - b.hotFeedRank;
            return a.slug.localeCompare(b.slug);
        });

    const activeCandidates = [...sortedTrendActive, ...fallbackActive];

    const mostActive = activeCandidates.slice(0, 15).map((m, idx) => ({
        rank: idx + 1,
        trend: computeApiTrend(m),
        trafficLabel: m.isGoogleTrend ? m.trendTrafficLabel : '',
        source: m.isGoogleTrend ? 'google-trends-24h' : 'phimapi',
        slug: m.slug,
        name: m.name,
        originName: m.originName,
        poster: m.poster,
        thumb: m.thumb,
        views: m.phimView,
        commentsCount: 0,
        watchCount: 0,
        episodeCurrent: m.episodeCurrent,
        quality: m.quality,
        year: m.year
    }));

    // ── C. mostFavorited ("YÊU THÍCH NHẤT"): Highest-rated Google Trends 24h hits + Live TMDB/IMDb ratings ──
    const topActiveTop5Slugs = new Set(mostActive.slice(0, 5).map((m) => m.slug));
    const favSourcePool = Array.from(
        new Map([...trendMoviesPool, ...rankingPool].map((m) => [m.slug, m])).values()
    );

    const scoreFav = (m) => {
        const hasReliableRating = m.ratingAvg > 0 && m.ratingCount >= 5;
        const trendBoost = m.isGoogleTrend ? 520 : 0;
        const ratingPart = hasReliableRating
            ? (m.bayesianRating * 150) + (Math.log10(m.ratingCount + 1) * 125)
            : (m.ratingAvg > 0 ? m.ratingAvg * 45 : 0);
        const viewPart = Math.log10(m.phimView + 1) * 35;
        return trendBoost + ratingPart + viewPart;
    };

    const favCandidates = favSourcePool
        .filter((m) => (m.ratingAvg > 0 && m.ratingCount >= 5) || m.phimView > 0 || m.isGoogleTrend)
        .map((m) => ({ ...m, favScore: scoreFav(m) }))
        .sort((a, b) => {
            if (b.favScore !== a.favScore) return b.favScore - a.favScore;
            if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
            if (b.ratingAvg !== a.ratingAvg) return b.ratingAvg - a.ratingAvg;
            return a.slug.localeCompare(b.slug);
        });

    // Keep Top 5 of mostFavorited cleanly distinct from Top 5 of mostActive & prioritize strong real ratings
    const distinctRatedTrendFav = favCandidates.filter(
        (m) => !topActiveTop5Slugs.has(m.slug) && m.ratingAvg >= 6.5 && m.ratingCount >= 5
    );
    const distinctAnyFav = favCandidates.filter((m) => !topActiveTop5Slugs.has(m.slug));
    const top5Fav = (distinctRatedTrendFav.length >= 5 ? distinctRatedTrendFav : distinctAnyFav).slice(0, 5);
    const top5FavSlugs = new Set(top5Fav.map((m) => m.slug));
    const orderedFav = [
        ...top5Fav,
        ...favCandidates.filter((m) => !top5FavSlugs.has(m.slug))
    ].slice(0, 15);

    const mostFavorited = orderedFav.map((m, idx) => ({
        rank: idx + 1,
        trend: computeApiTrend(m),
        trafficLabel: m.isGoogleTrend ? m.trendTrafficLabel : '',
        source: m.isGoogleTrend ? 'google-trends-24h' : 'phimapi',
        slug: m.slug,
        name: m.name,
        originName: m.originName,
        poster: m.poster,
        thumb: m.thumb,
        favoritesCount: 0,
        ratingAvg: m.ratingAvg,
        ratingCount: m.ratingCount,
        views: m.phimView,
        commentsCount: 0,
        episodeCurrent: m.episodeCurrent,
        quality: m.quality,
        year: m.year
    }));

    // ── D. hotGenres ("THỂ LOẠI HOT"): Real-time Genre Heat from Google Trends 24h Vietnam ──
    const genrePool = trendMoviesPool.length >= 8 ? trendMoviesPool : rankingPool;
    const genreAggMap = new Map();
    for (const m of genrePool) {
        const movieTrend = computeApiTrend(m);
        const surgeWeight = m.isGoogleTrend ? Math.max(10, m.trendTrafficScore + 100) : 20;
        for (const cat of m.categories || []) {
            const def = OFFICIAL_GENRES[cat.slug];
            if (!def) continue;
            let g = genreAggMap.get(cat.slug);
            if (!g) {
                g = {
                    slug: cat.slug,
                    name: def.name,
                    color: def.color,
                    views: 0,
                    movieCount: 0,
                    trendingMovies: 0,
                    heatScore: 0
                };
                genreAggMap.set(cat.slug, g);
            }
            g.views += m.phimView;
            g.movieCount += 1;
            g.heatScore += surgeWeight + Math.round(m.phimView / 50);
            if (movieTrend === 'up') g.trendingMovies += 1;
        }
    }

    const sortedHotGenres = Array.from(genreAggMap.values())
        .filter((g) => g.movieCount > 0)
        .sort((a, b) => {
            if (b.movieCount !== a.movieCount) return b.movieCount - a.movieCount;
            if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
            if (b.views !== a.views) return b.views - a.views;
            return a.slug.localeCompare(b.slug);
        })
        .slice(0, 15);

    // Enrich hot genres with real live total movie counts in the site's library (PhimAPI)
    const genreTotalsMap = getGenreCatalogTotals(sortedHotGenres.map((g) => g.slug));

    const hotGenres = sortedHotGenres.map((g, idx) => {
        const trendRatio = g.movieCount > 0 ? (g.trendingMovies / g.movieCount) : 0;
        let trend = 'same';
        if (trendRatio >= 0.45) trend = 'up';
        else if (trendRatio < 0.15) trend = 'down';
        const totalMovies = genreTotalsMap.get(g.slug) || g.movieCount;
        return {
            rank: idx + 1,
            slug: g.slug,
            name: g.name,
            color: g.color,
            views: g.views,
            movieCount: g.movieCount,
            totalMovies,
            trend
        };
    });

    // ── E. statsSummary (Google Trends 24h + Live API views + Real Community Comments) ──
    const totalViews = favSourcePool.reduce((sum, m) => sum + (m.phimView || 0), 0);
    const totalFavorites = totalDbFavorites + totalPlaylistSaves + totalCommentPositiveReactions;

    const statsSummary = {
        totalComments: Number(totalCommentsCount) || recentComments.length,
        totalViews,
        totalFavorites,
        activeMovies: allMovies.length,
        totalUsers: Number(totalUsersRes?.count) || 0,
        catalogMovies: localCatalog.catalogMovies || allMovies.length
    };

    return {
        generatedAt: new Date().toISOString(),
        trendsUpdatedAtMs,
        data: {
            recentComments,
            mostActive,
            mostFavorited,
            hotGenres,
            statsSummary
        }
    };
}

// ── Single-flight SWR Orchestrator (epoch-guarded against write races) ─────
const PREFER_FRESH_COOLDOWN_MS = 2500;

async function refreshHubSnapshot() {
    const startEpoch = hubCacheEpoch;
    if (hubInFlight && hubInFlight.epoch === startEpoch) {
        return hubInFlight.promise;
    }
    const entry = { epoch: startEpoch, promise: null };
    entry.promise = buildCommunityHubSnapshot()
        .then((snapshot) => {
            // Only cache if no comment/admin invalidation occurred while this snapshot was building
            if (hubCacheEpoch === startEpoch) {
                hubCache = { snapshot, cachedAt: Date.now(), trendsStamp: snapshot.trendsUpdatedAtMs || 0 };
            }
            return snapshot;
        })
        .finally(() => {
            if (hubInFlight === entry) {
                hubInFlight = null;
            }
        });
    hubInFlight = entry;
    return entry.promise;
}

function sliceSnapshot(snapshot, expanded) {
    const commentLimit = expanded ? 15 : 12;
    const rankLimit = expanded ? 15 : 5;
    const d = snapshot.data;
    return {
        recentComments: (d.recentComments || []).slice(0, commentLimit),
        mostActive: (d.mostActive || []).slice(0, rankLimit),
        mostFavorited: (d.mostFavorited || []).slice(0, rankLimit),
        hotGenres: (d.hotGenres || []).slice(0, rankLimit),
        statsSummary: d.statsSummary
    };
}

async function getCommunityHubData(options = {}) {
    const expanded = Boolean(options.expanded);
    const forceRefresh = Boolean(options.forceRefresh);
    const preferFresh = Boolean(options.preferFresh);
    const now = Date.now();
    let currentTrendsStamp = 0;
    try {
        currentTrendsStamp = Number(trendsControl.getTrendsFreshnessMetadata?.()?.updatedAtMs) || 0;
    } catch (_) {}

    const trendsChanged = Boolean(hubCache && currentTrendsStamp && currentTrendsStamp !== (hubCache.trendsStamp || 0));
    const freshBypass = Boolean(
        preferFresh && (!hubCache || (now - hubCache.cachedAt) >= PREFER_FRESH_COOLDOWN_MS)
    );

    if (!forceRefresh && !freshBypass && !trendsChanged && hubCache && hubCache.snapshot) {
        const ageMs = now - hubCache.cachedAt;
        if (ageMs < FRESH_TTL_MS) {
            return {
                success: true,
                expanded,
                generatedAt: hubCache.snapshot.generatedAt,
                cacheStatus: 'HIT',
                data: sliceSnapshot(hubCache.snapshot, expanded)
            };
        }
        if (ageMs < STALE_TTL_MS) {
            refreshHubSnapshot().catch((err) => {
                console.warn('[CommunityHub] Background SWR refresh warning:', err.message);
            });
            return {
                success: true,
                expanded,
                generatedAt: hubCache.snapshot.generatedAt,
                cacheStatus: 'STALE',
                data: sliceSnapshot(hubCache.snapshot, expanded)
            };
        }
    }

    try {
        const snapshot = await refreshHubSnapshot();
        return {
            success: true,
            expanded,
            generatedAt: snapshot.generatedAt,
            cacheStatus: (forceRefresh || freshBypass) ? 'REFRESH' : 'MISS',
            data: sliceSnapshot(snapshot, expanded)
        };
    } catch (err) {
        if (hubCache && hubCache.snapshot) {
            return {
                success: true,
                expanded,
                generatedAt: hubCache.snapshot.generatedAt,
                cacheStatus: 'STALE',
                data: sliceSnapshot(hubCache.snapshot, expanded)
            };
        }
        throw err;
    }
}

function invalidateCommunityHubCache() {
    hubCacheEpoch += 1;
    hubCache = null;
}

function warmCommunityHubCache() {
    refreshHubSnapshot().catch(() => {});
}

global.invalidateCommunityHubCache = invalidateCommunityHubCache;

module.exports = {
    getCommunityHubData,
    getCommunityHubPayload: getCommunityHubData,
    invalidateCommunityHubCache,
    warmCommunityHubCache,
    // Export helpers for deterministic unit testing
    _internal: {
        sanitizeImageUrl,
        sanitizeAvatarUrl,
        sanitizeFrameUrl,
        resolveUserFrame,
        getFramesCatalog,
        CSS_FRAME_CLASS_MAP,
        extractCommentTextAndGif,
        computeRealRating,
        OFFICIAL_GENRES
    }
};

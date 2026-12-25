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
const MIN_BG_REFRESH_GAP_MS = 3000;      // min 3s gap between background rebuilds
const COUNTERS_TTL_MS = 15 * 60 * 1000;  // 15 minutes cached lightweight DB counters
const DETAIL_CACHE_TTL_MS = 30 * 60 * 1000;          // 30 minutes per-slug PhimAPI detail cache
const DETAIL_NEGATIVE_CACHE_TTL_MS = 12 * 60 * 1000; // 12 minutes negative cache for 404/failed slugs
const AUTH_USER_FALLBACK_TTL_MS = 10 * 60 * 1000;    // 10 minutes per-user getUserById fallback cache
const MAX_AUTH_FALLBACK_CACHE_SIZE = 500;
const PHIMAPI_LIST_TTL_MS = 5 * 60 * 1000;  // 5 minutes PhimAPI top-list cache
const GENRE_TOTAL_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours live PhimAPI genre library totals cache
const MAX_DETAIL_CACHE_SIZE = 500;
const COMMENT_VISIBLE_STATUS = { $in: ['approved', 'pending'] };
const POSITIVE_REACTION_LIST = ['like', 'love', 'haha', 'wow', 'care', 'upvote'];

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
let hubCache = null; // { snapshot, cachedAt, trendsStamp, dirty }
let hubInFlight = null; // { epoch, promise }
let hubCacheEpoch = 0;
let lastHubRefreshStartAt = 0;
let hubDeferredRefreshTimer = null;

let communityCountersCache = null; // { totalDbFavorites, totalPlaylistSaves, totalCommentPositiveReactions, totalUsers, cachedAt }
let communityCountersInFlight = null;

const movieDetailCache = new Map();     // slug -> { movie, cachedAt, isNegative }
const authUserFallbackCache = new Map(); // uid -> { meta, cachedAt }
const genreTotalCache = new Map();      // genreSlug -> { totalMovies, cachedAt }
let genreRefreshInFlight = null;
let phimApiListCache = null;            // { items, cachedAt }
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
let localCatalogPromise = null;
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

// ── Local static catalog loader (async, non-blocking, cached once in RAM) ───
function applyCatalogItems(bySlug, list, isBilingual) {
    if (!Array.isArray(list)) return 0;
    for (const item of list) {
        const slug = cleanSlug(item && item.slug);
        if (!slug) continue;
        if (isBilingual) {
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
        } else {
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
    return list.length;
}

async function readJsonFileAsync(filePath) {
    try {
        const raw = await fs.promises.readFile(filePath, 'utf8');
        return JSON.parse(raw);
    } catch (err) {
        if (err && err.code !== 'ENOENT') {
            console.warn(`[CommunityHub] catalog load warning (${path.basename(filePath)}):`, err.message);
        }
        return null;
    }
}

async function loadLocalCatalogAsync() {
    if (localCatalogCache) return localCatalogCache;
    if (localCatalogPromise) return localCatalogPromise;

    localCatalogPromise = (async () => {
        const sitemapPath = path.join(__dirname, '..', 'data', 'sitemap-catalog.json');
        const bilingPath = path.join(__dirname, '..', 'data', 'bilingual_catalog.json');

        const [sitemapList, bilingList] = await Promise.all([
            readJsonFileAsync(sitemapPath),
            readJsonFileAsync(bilingPath)
        ]);

        const bySlug = new Map();
        const catalogMovies = applyCatalogItems(bySlug, sitemapList, false);
        applyCatalogItems(bySlug, bilingList, true);

        localCatalogCache = { bySlug, catalogMovies: catalogMovies || bySlug.size };
        return localCatalogCache;
    })().finally(() => {
        localCatalogPromise = null;
    });

    return localCatalogPromise;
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

function setDetailCacheEntry(slug, movie, isNegative) {
    if (movieDetailCache.has(slug)) {
        movieDetailCache.delete(slug);
    } else if (movieDetailCache.size >= MAX_DETAIL_CACHE_SIZE) {
        const oldestKey = movieDetailCache.keys().next().value;
        if (oldestKey !== undefined) movieDetailCache.delete(oldestKey);
    }
    movieDetailCache.set(slug, { movie, cachedAt: Date.now(), isNegative: Boolean(isNegative) });
}

function setAuthFallbackCache(uid, meta) {
    if (authUserFallbackCache.has(uid)) {
        authUserFallbackCache.delete(uid);
    } else if (authUserFallbackCache.size >= MAX_AUTH_FALLBACK_CACHE_SIZE) {
        const oldestKey = authUserFallbackCache.keys().next().value;
        if (oldestKey !== undefined) authUserFallbackCache.delete(oldestKey);
    }
    authUserFallbackCache.set(uid, { meta: meta || null, cachedAt: Date.now() });
}

async function fetchPhimApiMovieDetail(slug) {
    const clean = cleanSlug(slug);
    if (!clean) return null;

    const cached = movieDetailCache.get(clean);
    if (cached) {
        const ttl = cached.isNegative ? DETAIL_NEGATIVE_CACHE_TTL_MS : DETAIL_CACHE_TTL_MS;
        if ((Date.now() - cached.cachedAt) < ttl) {
            return cached.movie;
        }
    }

    try {
        const res = await axios.get(`https://phimapi.com/phim/${encodeURIComponent(clean)}`, {
            timeout: 1600,
            headers: { 'User-Agent': 'Mozilla/5.0 APhim-CommunityHub/2.0' }
        });
        const m = (res.data && res.data.status && res.data.movie) ? res.data.movie : null;
        setDetailCacheEntry(clean, m, !m);
        return m;
    } catch (err) {
        const status = err && err.response ? err.response.status : 0;
        if (status === 404 || !cached || !cached.movie) {
            setDetailCacheEntry(clean, null, true);
            return null;
        }
        return cached.movie;
    }
}

function hasCompleteLocalOrListMeta(slug, localCatalog, phimListBySlug, customStreamMap) {
    const cs = customStreamMap.get(slug);
    const cat = localCatalog && localCatalog.bySlug ? localCatalog.bySlug.get(slug) : null;
    const li = phimListBySlug.get(slug);
    const hasTitle = Boolean((cs?.name || li?.name || cat?.name || '').trim());
    const hasPoster = Boolean(
        sanitizeImageUrl(cs?.poster_url) ||
        sanitizeImageUrl(li?.poster_url) ||
        cat?.poster ||
        sanitizeImageUrl(li?.thumb_url)
    );
    const hasYear = Boolean(parseSafeYear(cs?.year) || parseSafeYear(li?.year) || cat?.year);
    const hasQuality = Boolean((cs?.quality || li?.quality || cat?.quality || '').trim());
    return hasTitle && hasPoster && hasYear && hasQuality;
}

// ── Lightweight cached community counters (15-minute TTL, zero $unwind) ──────
async function getCommunityCountersCached() {
    const now = Date.now();
    if (communityCountersCache && (now - communityCountersCache.cachedAt) < COUNTERS_TTL_MS) {
        return communityCountersCache;
    }
    if (communityCountersInFlight) return communityCountersInFlight;

    const safePromise = (p, fallback) => Promise.resolve(p).catch(() => fallback);
    communityCountersInFlight = (async () => {
        const [favTotalAgg, playlistTotalAgg, positiveReactionsAgg, totalUsersRes] = await Promise.all([
            safePromise(
                WatchHistory.aggregate([
                    { $project: { n: { $size: { $ifNull: ['$favorites', []] } } } },
                    { $group: { _id: null, total: { $sum: '$n' } } }
                ]).option({ maxTimeMS: 2500 }),
                []
            ),
            safePromise(
                Playlist.aggregate([
                    {
                        $project: {
                            n: {
                                $reduce: {
                                    input: { $ifNull: ['$playlists', []] },
                                    initialValue: 0,
                                    in: { $add: ['$$value', { $size: { $ifNull: ['$$this.movies', []] } }] }
                                }
                            }
                        }
                    },
                    { $group: { _id: null, total: { $sum: '$n' } } }
                ]).option({ maxTimeMS: 2500 }),
                []
            ),
            safePromise(
                Comment.aggregate([
                    { $match: { status: COMMENT_VISIBLE_STATUS } },
                    {
                        $project: {
                            likesCount: { $size: { $ifNull: ['$likes', []] } },
                            posReactions: {
                                $reduce: {
                                    input: {
                                        $objectToArray: {
                                            $cond: [
                                                { $eq: [{ $type: '$reactions' }, 'object'] },
                                                '$reactions',
                                                {}
                                            ]
                                        }
                                    },
                                    initialValue: 0,
                                    in: {
                                        $add: [
                                            '$$value',
                                            {
                                                $cond: [
                                                    {
                                                        $and: [
                                                            { $in: [{ $toLower: { $ifNull: ['$$this.k', ''] } }, POSITIVE_REACTION_LIST] },
                                                            { $isArray: '$$this.v' }
                                                        ]
                                                    },
                                                    { $size: '$$this.v' },
                                                    0
                                                ]
                                            }
                                        ]
                                    }
                                }
                            }
                        }
                    },
                    { $group: { _id: null, total: { $sum: { $add: ['$likesCount', '$posReactions'] } } } }
                ]).option({ maxTimeMS: 3000 }),
                []
            ),
            safePromise(
                supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true }),
                { count: communityCountersCache?.totalUsers || 0 }
            )
        ]);

        const next = {
            totalDbFavorites: Number(favTotalAgg?.[0]?.total) || 0,
            totalPlaylistSaves: Number(playlistTotalAgg?.[0]?.total) || 0,
            totalCommentPositiveReactions: Number(positiveReactionsAgg?.[0]?.total) || 0,
            totalUsers: Number(totalUsersRes?.count) || (communityCountersCache?.totalUsers || 0),
            cachedAt: Date.now()
        };
        communityCountersCache = next;
        return next;
    })().finally(() => {
        communityCountersInFlight = null;
    });

    return communityCountersInFlight;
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

    // Parallel RTT #1: MongoDB (MovieOverride, Comment count + 60 newest) + 15m cached counters + async local catalog + PhimAPI top lists
    const [
        hiddenOverrides,
        totalCommentsCount,
        recentCommentDocs,
        counters,
        localCatalog,
        phimApiLists
    ] = await Promise.all([
        safePromise(
            MovieOverride.find({ is_hidden: true }).select('slug -_id').maxTimeMS(2500).lean(),
            []
        ),
        safePromise(
            Comment.countDocuments({ status: COMMENT_VISIBLE_STATUS }).maxTimeMS(2500),
            0
        ),
        safePromise(
            Comment.find({ status: COMMENT_VISIBLE_STATUS })
                .select('_id movieSlug movieId user content isSpoiler parentId episodeInfo reactions likes status createdAt')
                .sort({ createdAt: -1 })
                .limit(60)
                .maxTimeMS(3000)
                .lean(),
            []
        ),
        safePromise(
            getCommunityCountersCached(),
            { totalDbFavorites: 0, totalPlaylistSaves: 0, totalCommentPositiveReactions: 0, totalUsers: 0 }
        ),
        safePromise(loadLocalCatalogAsync(), { bySlug: new Map(), catalogMovies: 0 }),
        safePromise(fetchPhimApiTopLists(), [])
    ]);

    for (const ov of hiddenOverrides || []) {
        if (ov && ov.slug) blockedSlugs.add(cleanSlug(ov.slug));
    }

    // Prepare author IDs, parent lookup IDs, and recent comment IDs before RTT #2
    const commentUserIds = Array.from(
        new Set(
            (recentCommentDocs || [])
                .map((c) => (typeof c?.user?.id === 'string' ? c.user.id.trim() : ''))
                .filter(Boolean)
        )
    );
    const recentCommentIds = (recentCommentDocs || [])
        .map((c) => (c && c._id ? String(c._id) : ''))
        .filter(Boolean);

    const parentInfoMap = new Map();
    for (const doc of recentCommentDocs || []) {
        if (!doc || !doc._id) continue;
        const pu = doc.user || {};
        parentInfoMap.set(String(doc._id), {
            name: String(pu.displayName || pu.name || '').trim(),
            hidden: doc.status === 'hidden'
        });
    }
    const missingParentSet = new Set();
    for (const doc of recentCommentDocs || []) {
        const pid = doc && doc.parentId ? String(doc.parentId).trim() : '';
        if (!pid || parentInfoMap.has(pid)) continue;
        if (mongoose && mongoose.Types && mongoose.Types.ObjectId.isValid(pid)) {
            missingParentSet.add(pid);
        }
    }
    const uniqueMissingParents = Array.from(missingParentSet).slice(0, 30);

    // Load Admin customStreams & Admin Google Trends (0ms RAM) before scheduling PhimAPI detail fetches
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

    // Build PhimAPI list index & collect priority candidate slugs (skipping /phim/:slug when local/list metadata is complete)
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

    for (const c of recentCommentDocs || []) addCandidate(c.movieSlug);
    for (const slug of trendsBySlug.keys()) addCandidate(slug);
    for (const slug of phimListBySlug.keys()) {
        if (candidateSlugs.length >= 115) break;
        addCandidate(slug);
    }

    const detailFetchSlugs = candidateSlugs.filter((slug) => {
        if (hasCompleteLocalOrListMeta(slug, localCatalog, phimListBySlug, customStreamMap)) {
            return false;
        }
        return true;
    });

    // Lookup Supabase profiles (by id + email fallback), MongoDB Gamification, missingParentIds, repliesAgg & PhimAPI details ALL IN PARALLEL (RTT #2)
    const profilesById = new Map();
    const profilesByEmail = new Map();
    const PROFILE_SELECT_COLS = 'id, name, email, avatar_url, role, level, equipped_frame';

    const indexProfileRow = (p) => {
        if (!p) return;
        if (p.id) profilesById.set(String(p.id).trim(), p);
        if (typeof p.email === 'string' && p.email.trim()) {
            profilesByEmail.set(p.email.trim().toLowerCase(), p);
        }
    };

    const profilesLookupPromise = (async () => {
        let profilesOk = false;
        if (commentUserIds.length > 0) {
            try {
                const { data: profRows, error: profErr } = await supabaseAdmin
                    .from('profiles')
                    .select(PROFILE_SELECT_COLS)
                    .in('id', commentUserIds);
                if (profErr) {
                    console.warn('[CommunityHub] Supabase profiles by id warning:', profErr.message);
                } else {
                    profilesOk = true;
                    for (const p of profRows || []) indexProfileRow(p);
                }
            } catch (err) {
                console.warn('[CommunityHub] Supabase profiles enrichment warning:', err.message);
            }
        }

        // Email fallback for any author whose id was empty or did not match profilesById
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
        return profilesOk;
    })();

    const authMetaIds = commentUserIds.slice(0, 60);
    const gamifDocsPromise = authMetaIds.length > 0
        ? safePromise(
            Gamification.find({ user_id: { $in: authMetaIds } })
                .select('user_id gender name_icon equipped_color equipped_badge equipped_frame equipped_frame_url equipped_frame_class level -_id')
                .maxTimeMS(1800)
                .lean(),
            []
        )
        : Promise.resolve([]);

    const missingParentsPromise = uniqueMissingParents.length > 0
        ? safePromise(
            Comment.find({ _id: { $in: uniqueMissingParents } })
                .select('_id user.displayName user.name status')
                .maxTimeMS(1800)
                .lean(),
            []
        )
        : Promise.resolve([]);

    const repliesAggPromise = recentCommentIds.length > 0
        ? safePromise(
            Comment.aggregate([
                { $match: { parentId: { $in: recentCommentIds }, status: COMMENT_VISIBLE_STATUS } },
                { $group: { _id: '$parentId', count: { $sum: 1 } } }
            ]).option({ maxTimeMS: 2000 }),
            []
        )
        : Promise.resolve([]);

    const [profilesFetchOk, gamifDocs, parentDocs, repliesAgg, detailResults] = await Promise.all([
        profilesLookupPromise,
        gamifDocsPromise,
        missingParentsPromise,
        repliesAggPromise,
        mapWithConcurrency(detailFetchSlugs, 10, async (slug) => {
            const movie = await fetchPhimApiMovieDetail(slug);
            return [slug, movie];
        })
    ]);

    for (const pdoc of parentDocs || []) {
        if (!pdoc || !pdoc._id) continue;
        const pu = pdoc.user || {};
        parentInfoMap.set(String(pdoc._id), {
            name: String(pu.displayName || pu.name || '').trim(),
            hidden: pdoc.status === 'hidden'
        });
    }

    const gamifById = new Map();
    for (const g of gamifDocs || []) {
        if (g && g.user_id) gamifById.set(String(g.user_id).trim(), g);
    }

    // Also include profile IDs resolved via email fallback in metadata lookup map
    const resolvedMetaIds = Array.from(
        new Set([
            ...Array.from(profilesById.values()).filter((p) => p && p.id).map((p) => String(p.id).trim()),
            ...commentUserIds
        ])
    ).slice(0, 60);

    // Fallback to supabaseAdmin.auth.admin.getUserById ONLY when a profiles row is genuinely missing
    // (max concurrency 4, cached 10 min per user)
    const fallbackAuthMetaById = new Map();
    if (profilesFetchOk && typeof supabaseAdmin?.auth?.admin?.getUserById === 'function') {
        const nowAuthMs = Date.now();
        const uncachedMissingProfileIds = [];
        for (const uid of resolvedMetaIds) {
            if (profilesById.has(uid)) continue;
            // Skip if matched via email fallback in profilesByEmail
            const matchedByEmail = (recentCommentDocs || []).some((c) => {
                const cuid = typeof c?.user?.id === 'string' ? c.user.id.trim() : '';
                if (cuid !== uid) return false;
                const em = typeof c?.user?.email === 'string' ? c.user.email.trim().toLowerCase() : '';
                return Boolean(em && profilesByEmail.has(em));
            });
            if (matchedByEmail) continue;

            const cachedFallback = authUserFallbackCache.get(uid);
            if (cachedFallback && (nowAuthMs - cachedFallback.cachedAt) < AUTH_USER_FALLBACK_TTL_MS) {
                if (cachedFallback.meta) fallbackAuthMetaById.set(uid, cachedFallback.meta);
            } else {
                uncachedMissingProfileIds.push(uid);
            }
        }

        if (uncachedMissingProfileIds.length > 0) {
            await mapWithConcurrency(uncachedMissingProfileIds, 4, async (uid) => {
                try {
                    const authRes = await Promise.race([
                        supabaseAdmin.auth.admin.getUserById(uid),
                        new Promise((resolve) => {
                            const t = setTimeout(() => resolve(null), 1600);
                            if (typeof t.unref === 'function') t.unref();
                        })
                    ]);
                    const userMeta = authRes?.data?.user?.user_metadata || null;
                    if (userMeta || authRes?.error?.status === 404) {
                        setAuthFallbackCache(uid, userMeta);
                    } else if (authRes && !authRes.error) {
                        setAuthFallbackCache(uid, null);
                    }
                    if (userMeta) fallbackAuthMetaById.set(uid, userMeta);
                } catch (_) {
                    // Non-fatal fallback
                }
            });
        }
    }

    const authMetaById = new Map();
    for (const uid of resolvedMetaIds) {
        const g = gamifById.get(uid) || {};
        const hasAuthMeta = fallbackAuthMetaById.has(uid);
        const meta = hasAuthMeta ? (fallbackAuthMetaById.get(uid) || {}) : {};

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

        authMetaById.set(uid, {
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
    }

    // 2. Build replies count map by parentId
    const repliesMap = new Map();
    for (const r of repliesAgg || []) {
        if (r && r._id) repliesMap.set(String(r._id), Number(r.count) || 0);
    }

    // 3. Lightweight per-movie recent comment stats derived from the already-fetched 60 newest comments
    const commentStatsBySlug = new Map();
    for (const c of recentCommentDocs || []) {
        const slug = cleanSlug(c.movieSlug);
        if (!slug || blockedSlugs.has(slug)) continue;
        const createdMs = c.createdAt ? new Date(c.createdAt).getTime() : 0;
        const { likes, dislikes, reactionsTotal } = countCommentReactions(c);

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

    const totalDbFavorites = Number(counters?.totalDbFavorites) || 0;
    const totalPlaylistSaves = Number(counters?.totalPlaylistSaves) || 0;
    const totalCommentPositiveReactions = Number(counters?.totalCommentPositiveReactions) || 0;
    const totalUsersCount = Number(counters?.totalUsers) || 0;

    // Seed detailBySlug with fetched results + any fresh positive cache entries for skipped slugs
    const detailBySlug = new Map();
    for (const [slug, movie] of detailResults) {
        if (movie) detailBySlug.set(slug, movie);
    }
    for (const slug of candidateSlugs) {
        if (detailBySlug.has(slug)) continue;
        const cachedDetail = movieDetailCache.get(slug);
        if (cachedDetail && cachedDetail.movie && !cachedDetail.isNegative) {
            detailBySlug.set(slug, cachedDetail.movie);
        }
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
        const cmtStat = commentStatsBySlug.get(slug) || null;

        const name = (
            cs?.name ||
            detail?.name ||
            listItem?.name ||
            trendItem?.movie_name ||
            catalogItem?.name ||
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
        const commentsCount = cmtStat?.commentsCount || 0;
        const commentLikes = cmtStat?.commentLikes || 0;

        const views = phimView;
        const favoritesCount = commentLikes;

        const { ratingAvg, ratingCount, bayesian } = computeRealRating(
            detail?.tmdb || listItem?.tmdb || cs?.tmdb,
            detail?.imdb || listItem?.imdb
        );

        const modifiedTimeStr = detail?.modified?.time || listItem?.modified?.time || '';
        const modifiedMs = modifiedTimeStr ? new Date(modifiedTimeStr).getTime() : 0;
        const modifiedAgeDays = modifiedMs > 0 ? Math.max(0, (nowMs - modifiedMs) / (1000 * 60 * 60 * 24)) : 999;

        const recentWindow7d = cmtStat?.recent7d || 0;
        const prevWindow7d = cmtStat?.prev7d || 0;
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
            watchCount: 0,
            commentsCount,
            commentLikes,
            dbFavorites: 0,
            playlistSaves: 0,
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
    // Parent author & hidden status were already resolved in parallel with profiles (RTT #2).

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
        totalUsers: totalUsersCount,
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
    if (hubInFlight) {
        return hubInFlight.promise;
    }
    lastHubRefreshStartAt = Date.now();
    if (hubDeferredRefreshTimer) {
        clearTimeout(hubDeferredRefreshTimer);
        hubDeferredRefreshTimer = null;
    }
    const entry = { epoch: startEpoch, promise: null };
    entry.promise = buildCommunityHubSnapshot()
        .then((snapshot) => {
            if (hubCacheEpoch === startEpoch) {
                hubCache = {
                    snapshot,
                    cachedAt: Date.now(),
                    trendsStamp: snapshot.trendsUpdatedAtMs || 0,
                    dirty: false
                };
            } else if (!hubCache || !hubCache.snapshot) {
                // Keep first snapshot available while scheduling one trailing rebuild
                hubCache = {
                    snapshot,
                    cachedAt: 0,
                    trendsStamp: snapshot.trendsUpdatedAtMs || 0,
                    dirty: true
                };
            }
            return snapshot;
        })
        .finally(() => {
            if (hubInFlight === entry) {
                hubInFlight = null;
            }
            if (hubCache && hubCache.dirty) {
                scheduleBackgroundRefresh();
            }
        });
    hubInFlight = entry;
    return entry.promise;
}

function scheduleBackgroundRefresh() {
    if (hubInFlight || hubDeferredRefreshTimer) return;
    const elapsed = Date.now() - lastHubRefreshStartAt;
    const delay = Math.max(0, MIN_BG_REFRESH_GAP_MS - elapsed);
    if (delay === 0) {
        refreshHubSnapshot().catch((err) => {
            console.warn('[CommunityHub] Background SWR refresh warning:', err.message);
        });
        return;
    }
    hubDeferredRefreshTimer = setTimeout(() => {
        hubDeferredRefreshTimer = null;
        if (hubInFlight) return;
        refreshHubSnapshot().catch((err) => {
            console.warn('[CommunityHub] Deferred SWR refresh warning:', err.message);
        });
    }, delay);
    if (typeof hubDeferredRefreshTimer.unref === 'function') {
        hubDeferredRefreshTimer.unref();
    }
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

    // Always serve cached snapshot instantly to normal visitors (SWR stale-mark, zero cache-wipe stampede)
    if (!forceRefresh && !freshBypass && hubCache && hubCache.snapshot) {
        const ageMs = now - hubCache.cachedAt;
        if (!hubCache.dirty && !trendsChanged && ageMs < FRESH_TTL_MS) {
            return {
                success: true,
                expanded,
                generatedAt: hubCache.snapshot.generatedAt,
                cacheStatus: 'HIT',
                data: sliceSnapshot(hubCache.snapshot, expanded)
            };
        }
        scheduleBackgroundRefresh();
        return {
            success: true,
            expanded,
            generatedAt: hubCache.snapshot.generatedAt,
            cacheStatus: 'STALE',
            data: sliceSnapshot(hubCache.snapshot, expanded)
        };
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
    // SWR stale-mark: keep snapshot intact so visitors get instant data while background refresh rebuilds
    if (hubCache && hubCache.snapshot) {
        hubCache.cachedAt = 0;
        hubCache.dirty = true;
        scheduleBackgroundRefresh();
    }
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

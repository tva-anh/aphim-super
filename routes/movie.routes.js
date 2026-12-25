/**
 * routes/movie.routes.js
 * Quản lý danh sách phim ẩn — MongoDB (thay thế BLOCKED_SLUGS trong RAM)
 */
const dns = require('dns');
try { dns.setDefaultResultOrder('ipv4first'); } catch (e) {}
const express = require('express');
const router  = express.Router();
const { requireAdmin } = require('../middleware/adminAuth.middleware');
const { validateSafeUpstreamUrl, signProxyUrl } = require('../lib/securityShield');
const customStreams = require('../lib/customStreams');
const moviesControl = require('../lib/moviesControl');
const MovieOverride = require('../models/MovieOverride');
const AdminLog      = require('../models/AdminLog');
const trendsControl = require('../lib/trendsControl');

// ── GET /api/movies/hidden/list — Public, dùng cho client filter (5m SWR RAM Cache + Single-Flight) ──
const HIDDEN_LIST_CACHE_TTL = 5 * 60 * 1000;        // 5 phút RAM cache tươi
const HIDDEN_LIST_STALE_TTL = 30 * 60 * 1000;       // 30 phút phục vụ stale tức thì khi refresh nền
let hiddenListCache = null; // { data: string[], time: number }
let hiddenListInFlight = null;

function invalidateHiddenListCache() {
    hiddenListCache = null;
}
global.invalidateHiddenListCache = invalidateHiddenListCache;

async function refreshHiddenListCache() {
    if (hiddenListInFlight) return hiddenListInFlight;
    hiddenListInFlight = (async () => {
        const hidden = await MovieOverride.find({ is_hidden: true })
            .select('slug -_id')
            .maxTimeMS(2500)
            .lean();
        const slugs = (hidden || []).map(h => h.slug).filter(Boolean);
        hiddenListCache = { data: slugs, time: Date.now() };
        return slugs;
    })().finally(() => {
        hiddenListInFlight = null;
    });
    return hiddenListInFlight;
}

router.get('/hidden/list', async (req, res) => {
    try {
        const now = Date.now();
        if (hiddenListCache) {
            const age = now - hiddenListCache.time;
            if (age < HIDDEN_LIST_CACHE_TTL) {
                res.setHeader('X-API-Cache', 'HIT');
                res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
                return res.json({ success: true, data: hiddenListCache.data });
            }
            if (age < HIDDEN_LIST_STALE_TTL) {
                refreshHiddenListCache().catch(() => {});
                res.setHeader('X-API-Cache', 'STALE');
                res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
                return res.json({ success: true, data: hiddenListCache.data });
            }
        }

        const slugs = await refreshHiddenListCache();
        res.setHeader('X-API-Cache', 'MISS');
        res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        return res.json({
            success: true,
            data: slugs
        });
    } catch (err) {
        if (hiddenListCache && Array.isArray(hiddenListCache.data)) {
            res.setHeader('X-API-Cache', 'STALE');
            res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
            return res.json({ success: true, data: hiddenListCache.data });
        }
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({ success: false, data: [] });
    }
});

// ── GET /api/movies/ping-server — Đo độ trễ HTTP máy chủ video (Hỗ trợ cả link trực tiếp & link Proxy Song Ngữ, cache 15s + hủy body chống leak socket) ─────────────
const PING_SERVER_CACHE_TTL_MS = 15 * 1000;
const MAX_PING_SERVER_CACHE = 300;
const pingServerCache = new Map();    // targetUrl -> { payload, time }
const pingServerInFlight = new Map(); // targetUrl -> Promise<payload>

router.get('/ping-server', async (req, res) => {
    let targetUrl = req.query.url;
    if (!targetUrl || typeof targetUrl !== 'string') {
        return res.status(400).json({ success: false, message: 'Thiếu url' });
    }

    // 1. Tự động trích xuất URL gốc nếu URL là link proxy nội bộ của APhim (e.g. /api/proxy/m3u8?url=...)
    if (targetUrl.includes('url=')) {
        try {
            const extracted = decodeURIComponent(targetUrl.split('url=')[1].split('&')[0]);
            if (extracted.startsWith('http://') || extracted.startsWith('https://')) {
                targetUrl = extracted;
            }
        } catch (_) {}
    }

    // 1b. Giải mã nội bộ cho custom stream /api/stream/:slug(/:epSlug)(?sv=N) để đo ping thật mà không lộ URL gốc & không vướng CORS redirect
    let isCustomStreamResolved = false;
    let internalStreamPath = '';
    if (targetUrl.startsWith('/api/stream/')) {
        internalStreamPath = targetUrl;
    } else if (/^https?:\/\/(?:(?:www|tv)\.)?(?:aphim\.(?:store|io\.vn)|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?)\/api\/stream\//i.test(targetUrl)) {
        try {
            const parsedSelf = new URL(targetUrl);
            internalStreamPath = parsedSelf.pathname + parsedSelf.search;
        } catch (_) {}
    }
    if (internalStreamPath) {
        try {
            const fakeParsed = new URL(internalStreamPath, 'https://aphim.store');
            const segments = fakeParsed.pathname.replace(/^\/api\/stream\/+/, '').split('/').filter(Boolean);
            const rawSlug = decodeURIComponent(segments[0] || '');
            const rawEpSlug = segments[1] ? decodeURIComponent(segments[1]) : '';
            const cleanSlug = rawSlug.replace(/\.(mp4|m3u8|webm|ts)$/i, '').toLowerCase().trim();
            const cleanEpSlug = rawEpSlug.replace(/\.(mp4|m3u8|webm|ts)$/i, '').toLowerCase().trim();
            const rawSv = fakeParsed.searchParams.get('sv');
            const serverIdx = (rawSv !== null && /^\d+$/.test(rawSv)) ? parseInt(rawSv, 10) : null;
            if (!cleanSlug || cleanSlug === '_hls') {
                return res.status(400).json({ success: false, message: 'URL không hợp lệ' });
            }
            if (moviesControl.isBlockedDMCA(cleanSlug) || moviesControl.isHidden(cleanSlug)) {
                return res.status(404).json({ success: false, latency: -1, message: 'Không tìm thấy nguồn phát' });
            }
            const realStreamUrl = customStreams.getRealStreamUrl(cleanSlug, cleanEpSlug, serverIdx);
            if (!realStreamUrl || (!realStreamUrl.startsWith('http://') && !realStreamUrl.startsWith('https://'))) {
                return res.status(404).json({ success: false, latency: -1, message: 'Không tìm thấy nguồn phát' });
            }
            targetUrl = realStreamUrl;
            isCustomStreamResolved = true;
        } catch (_) {
            return res.status(400).json({ success: false, message: 'URL không hợp lệ' });
        }
    }

    if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
        return res.status(400).json({ success: false, message: 'URL không hợp lệ' });
    }

    const urlCheck = isCustomStreamResolved
        ? await validateSafeUpstreamUrl(targetUrl, { sig: signProxyUrl(targetUrl) })
        : await validateSafeUpstreamUrl(targetUrl);
    if (!urlCheck.safe) {
        return res.status(403).json({ success: false, latency: -1, message: 'Nguồn đích không nằm trong danh sách CDN hợp lệ' });
    }
    targetUrl = urlCheck.url;

    const cachedPing = pingServerCache.get(targetUrl);
    if (cachedPing && (Date.now() - cachedPing.time < PING_SERVER_CACHE_TTL_MS)) {
        res.setHeader('X-Ping-Cache', 'HIT');
        res.setHeader('Cache-Control', 'public, max-age=15');
        return res.json(cachedPing.payload);
    }

    if (pingServerInFlight.has(targetUrl)) {
        const sharedPayload = await pingServerInFlight.get(targetUrl);
        res.setHeader('X-Ping-Cache', 'COALESCED');
        res.setHeader('Cache-Control', 'public, max-age=15');
        return res.json(sharedPayload);
    }

    const pingPromise = (async () => {
        const startTime = Date.now();
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3500);
        if (typeof timeout.unref === 'function') timeout.unref();
        try {
            // 2. Tự động đính kèm Referer Anti-Leech theo từng nhà cung cấp CDN
            const reqHeaders = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                'Accept': '*/*'
            };

            if (targetUrl.includes('oncdn.vip') || targetUrl.includes('tophim.vip')) {
                reqHeaders['Referer'] = 'https://tophim.vip/';
                reqHeaders['Origin'] = 'https://tophim.vip';
            } else if (targetUrl.includes('vicdn.cc')) {
                reqHeaders['Referer'] = 'https://vicdn.cc/';
                reqHeaders['Origin'] = 'https://vicdn.cc';
            } else if (targetUrl.includes('streamvsmov.com') || targetUrl.includes('vsmov.com')) {
                reqHeaders['Referer'] = 'https://v9.streamvsmov.com/';
                reqHeaders['Origin'] = 'https://v9.streamvsmov.com';
            } else if (targetUrl.includes('sofaflix.') || targetUrl.includes('onflixcdn.com') || targetUrl.includes('edgecontent.site')) {
                let sfOrigin = 'https://sofaflix.beauty';
                try {
                    const { getSofaflixOrigin } = require('../lib/bilingual.service');
                    if (typeof getSofaflixOrigin === 'function') sfOrigin = getSofaflixOrigin() || sfOrigin;
                } catch (_) {}
                reqHeaders['Referer'] = `${sfOrigin}/`;
                reqHeaders['Origin'] = sfOrigin;
            }

            let response = await fetch(targetUrl, {
                method: 'HEAD',
                redirect: 'manual',
                signal: controller.signal,
                headers: reqHeaders
            });

            // 3. Nếu HEAD bị 403 hoặc 405 (một số CDN chặn method HEAD), hủy body cũ và thử lại bằng GET với Range byte nhỏ
            if (response.status === 403 || response.status === 405) {
                try { await response.body?.cancel?.(); } catch (_) {}
                reqHeaders['Range'] = 'bytes=0-10';
                response = await fetch(targetUrl, {
                    method: 'GET',
                    redirect: 'manual',
                    signal: controller.signal,
                    headers: reqHeaders
                });
            }

            const status = response.status;
            // Giải phóng ngay body Undici để trả socket về pool (chống rò rỉ socket)
            try { await response.body?.cancel?.(); } catch (_) {}

            const latency = Date.now() - startTime;
            const payload = {
                success: true,
                status,
                latency,
                ok: status < 400
            };
            if (pingServerCache.size >= MAX_PING_SERVER_CACHE) {
                const oldestKey = pingServerCache.keys().next().value;
                if (oldestKey !== undefined) pingServerCache.delete(oldestKey);
            }
            pingServerCache.set(targetUrl, { payload, time: Date.now() });
            return payload;
        } catch (err) {
            const failPayload = {
                success: false,
                latency: -1,
                error: err.name === 'AbortError' ? 'timeout' : err.message
            };
            if (pingServerCache.size >= MAX_PING_SERVER_CACHE) {
                const oldestKey = pingServerCache.keys().next().value;
                if (oldestKey !== undefined) pingServerCache.delete(oldestKey);
            }
            pingServerCache.set(targetUrl, { payload: failPayload, time: Date.now() });
            return failPayload;
        } finally {
            clearTimeout(timeout);
        }
    })().finally(() => {
        pingServerInFlight.delete(targetUrl);
    });

    pingServerInFlight.set(targetUrl, pingPromise);
    const resultPayload = await pingPromise;
    res.setHeader('X-Ping-Cache', 'MISS');
    res.setHeader('Cache-Control', 'public, max-age=15');
    return res.json(resultPayload);
});

// ── POST /api/movies/hide — Admin ────────────────────────────────────────────
router.post('/hide', requireAdmin, async (req, res) => {
    try {
        const { slug, reason = '' } = req.body;
        if (!slug) return res.status(400).json({ success: false, message: 'Thiếu slug phim.' });

        await MovieOverride.findOneAndUpdate(
            { slug },
            { slug, is_hidden: true, hide_reason: reason, hidden_by: req.admin.id, hidden_at: new Date() },
            { upsert: true, returnDocument: 'after' }
        );
        invalidateHiddenListCache();
        if (typeof global.invalidateSsrListingCache === 'function') global.invalidateSsrListingCache();

        await AdminLog.create({
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'hide_movie', target_type: 'movie', target_id: slug, target_name: slug,
            after: { is_hidden: true, reason }, note: reason,
            ip: req.ip
        });

        return res.json({ success: true, message: `Đã ẩn phim: ${slug}` });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── POST /api/movies/show — Admin ────────────────────────────────────────────
router.post('/show', requireAdmin, async (req, res) => {
    try {
        const { slug } = req.body;
        if (!slug) return res.status(400).json({ success: false, message: 'Thiếu slug phim.' });

        await MovieOverride.findOneAndUpdate({ slug }, { is_hidden: false, hidden_at: null });
        invalidateHiddenListCache();
        if (typeof global.invalidateSsrListingCache === 'function') global.invalidateSsrListingCache();

        await AdminLog.create({
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'show_movie', target_type: 'movie', target_id: slug, target_name: slug,
            after: { is_hidden: false }, ip: req.ip
        });

        return res.json({ success: true, message: `Đã hiện phim: ${slug}` });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/movies/overrides — Admin, danh sách overrides ───────────────────
router.get('/overrides', requireAdmin, async (req, res) => {
    try {
        const overrides = await MovieOverride.find().sort({ hidden_at: -1 }).lean();
        return res.json({ success: true, data: overrides });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/movies/phimapi-proxy — Server-side proxy an toàn tránh CORS & 429 (Throttled Queue + SWR + Single-Flight) ───
const apiProxyCache = new Map();
const apiProxyInFlight = new Map();
const PROXY_CACHE_TTL = 10 * 60 * 1000;    // 10 phút RAM cache tươi
const PROXY_STALE_TTL = 12 * 60 * 60 * 1000; // 12 giờ phục vụ stale tức thì khi refresh nền

const _upstreamQueue = [];
let _upstreamActive = 0;
let _lastUpstreamAt = 0;
let _drainUpstreamTimer = null;
const MAX_UPSTREAM_CONCURRENT = 6;
const MAX_UPSTREAM_QUEUE_SIZE = 40;
const MIN_UPSTREAM_GAP_MS = 80;

function enqueuePhimApiFetch(taskFn) {
    if (_upstreamQueue.length >= MAX_UPSTREAM_QUEUE_SIZE) {
        const err = new Error('PhimAPI upstream queue overloaded');
        err.code = 'UPSTREAM_QUEUE_FULL';
        return Promise.reject(err);
    }
    return new Promise((resolve, reject) => {
        _upstreamQueue.push({ taskFn, resolve, reject });
        drainUpstreamQueue();
    });
}

function drainUpstreamQueue() {
    while (_upstreamActive < MAX_UPSTREAM_CONCURRENT && _upstreamQueue.length > 0) {
        const now = Date.now();
        const waitMs = Math.max(0, (_lastUpstreamAt + MIN_UPSTREAM_GAP_MS) - now);
        if (waitMs > 0) {
            if (!_drainUpstreamTimer) {
                _drainUpstreamTimer = setTimeout(() => {
                    _drainUpstreamTimer = null;
                    drainUpstreamQueue();
                }, waitMs);
            }
            return;
        }
        const job = _upstreamQueue.shift();
        if (!job) return;
        _upstreamActive++;
        _lastUpstreamAt = Date.now();
        Promise.resolve()
            .then(job.taskFn)
            .then(job.resolve, job.reject)
            .finally(() => {
                _upstreamActive--;
                setTimeout(drainUpstreamQueue, 30);
            });
    }
}

async function refreshPhimApiProxy(cleanPath) {
    if (apiProxyInFlight.has(cleanPath)) return apiProxyInFlight.get(cleanPath);
    const p = enqueuePhimApiFetch(async () => {
        const targetUrl = 'https://phimapi.com' + cleanPath;
        let lastStatus = 502;
        for (let attempt = 0; attempt < 4; attempt++) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 8000);
            try {
                const response = await fetch(targetUrl, {
                    signal: controller.signal,
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
                    }
                });
                clearTimeout(timeoutId);
                lastStatus = response.status;
                if (response.ok) {
                    const data = await response.json();
                    apiProxyCache.set(cleanPath, { data, time: Date.now() });
                    if (apiProxyCache.size > 400) {
                        const oldestKey = apiProxyCache.keys().next().value;
                        apiProxyCache.delete(oldestKey);
                    }
                    return { data };
                }
                if (response.status === 429 && attempt < 3) {
                    const retryAfter = parseInt(response.headers.get('retry-after') || '0', 10);
                    try { await response.body?.cancel?.(); } catch (_) {}
                    const waitMs = Math.max(900 * (attempt + 1), (isNaN(retryAfter) ? 0 : retryAfter * 1000));
                    await new Promise(r => setTimeout(r, Math.min(waitMs, 3000)));
                    continue;
                }
                try { await response.body?.cancel?.(); } catch (_) {}
                return { errorStatus: response.status };
            } catch (err) {
                clearTimeout(timeoutId);
                if (attempt < 2) {
                    await new Promise(r => setTimeout(r, 400));
                    continue;
                }
                throw err;
            }
        }
        return { errorStatus: lastStatus };
    }).finally(() => { apiProxyInFlight.delete(cleanPath); });
    apiProxyInFlight.set(cleanPath, p);
    return p;
}

router.get('/phimapi-proxy', async (req, res) => {
    try {
        const rawPath = String(req.query.path || '').trim();
        if (!rawPath || rawPath.includes('..') || rawPath.includes('//') || rawPath.includes('@') || rawPath.includes('\\')) {
            return res.status(400).json({ status: false, message: 'Thiếu hoặc sai định dạng tham số path' });
        }
        const cleanPath = rawPath.startsWith('/') ? rawPath : '/' + rawPath;

        // 🌟 Intercept phim-song-ngu (Nguồn nội bộ song ngữ từ ChoPhim + R2)
        if (cleanPath.includes('phim-song-ngu')) {
            const pageMatch = cleanPath.match(/page=(\d+)/);
            const pageNum = pageMatch ? parseInt(pageMatch[1]) : 1;
            const { fetchBilingualMoviesPage } = require('../lib/bilingual.service');
            const result = await fetchBilingualMoviesPage(pageNum);
            const respData = {
                status: 'success',
                data: {
                    items: result.items || [],
                    titlePage: 'Phim Song Ngữ Chất Lượng Cao',
                    params: {
                        pagination: result.pagination || { currentPage: pageNum, totalPages: 25, totalItems: 600 }
                    }
                }
            };
            res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=300, stale-while-revalidate=600');
            return res.json(respData);
        }

        const cached = apiProxyCache.get(cleanPath);
        const age = cached ? (Date.now() - cached.time) : Infinity;
        if (cached && age < PROXY_CACHE_TTL) {
            res.setHeader('X-Proxy-Cache', 'HIT');
            res.setHeader('Cache-Control', 'public, max-age=180, s-maxage=300, stale-while-revalidate=900');
            res.setHeader('CDN-Cache-Control', 'public, max-age=300, stale-while-revalidate=900');
            res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=300, stale-while-revalidate=900');
            return res.json(cached.data);
        }
        if (cached && age < PROXY_STALE_TTL) {
            refreshPhimApiProxy(cleanPath).catch(() => {});
            res.setHeader('X-Proxy-Cache', 'STALE');
            res.setHeader('Cache-Control', 'public, max-age=180, s-maxage=300, stale-while-revalidate=900');
            res.setHeader('CDN-Cache-Control', 'public, max-age=300, stale-while-revalidate=900');
            res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=300, stale-while-revalidate=900');
            return res.json(cached.data);
        }

        const fresh = await refreshPhimApiProxy(cleanPath);
        if (fresh && fresh.data) {
            res.setHeader('X-Proxy-Cache', 'MISS');
            res.setHeader('Cache-Control', 'public, max-age=180, s-maxage=300, stale-while-revalidate=900');
            res.setHeader('CDN-Cache-Control', 'public, max-age=300, stale-while-revalidate=900');
            res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=300, stale-while-revalidate=900');
            return res.json(fresh.data);
        }
        return res.status(fresh?.errorStatus || 502).json({ status: false, message: 'Nguồn phimapi trả về mã lỗi' });
    } catch (err) {
        if (err && err.code === 'UPSTREAM_QUEUE_FULL') {
            const rawPath = String(req.query.path || '').trim();
            const cleanPath = rawPath.startsWith('/') ? rawPath : '/' + rawPath;
            const stale = apiProxyCache.get(cleanPath);
            if (stale && stale.data) {
                res.setHeader('X-Proxy-Cache', 'STALE-OVERLOAD');
                return res.json(stale.data);
            }
            res.setHeader('Retry-After', '3');
            return res.status(503).json({ status: false, message: 'Hệ thống đang quá tải nhẹ, vui lòng thử lại sau vài giây' });
        }
        return res.status(502).json({ status: false, message: 'Proxy lỗi kết nối', error: err.message });
    }
});

// ── GET /api/movies/cinema-hot — Luồng tự động kéo phim rạp trực tiếp từ MoMo Cinema (Đang chiếu & Sắp chiếu) ───
const axios = require('axios');
const TMDB_BASE_URL = 'https://api.tmdb.org/3';
const TMDB_API_KEY = process.env.TMDB_API_KEY || '5fb3c8d9ad2ca4cd2029836befcc3ab5';

let cinemaHotCache = null;
let cinemaHotCacheTime = 0;
let momoCinemaCache = null;
let momoCinemaCacheTime = 0;
let momoCinemaInFlight = null;
const CINEMA_HOT_TTL = 20 * 60 * 1000; // 20 phút RAM cache tươi
const CINEMA_HOT_STALE_TTL = 6 * 60 * 60 * 1000; // 6 giờ phục vụ stale-while-revalidate tức thì

function toSlug(str) {
    return (str || '').toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .replace(/[^a-z0-9\s-]/g, '')
        .trim().replace(/\s+/g, '-');
}

function formatDuration(mins) {
    if (!mins || mins <= 0) return 'Chiếu Rạp';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h > 0) return `${h} giờ${m > 0 ? ' ' + m + ' phút' : ''}`;
    return `${m} phút`;
}

function formatDateVN(dateStr) {
    if (!dateStr) return '';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        return `${day}/${month}/${year}`;
    } catch {
        return '';
    }
}

const GENRE_MAP = {
    28: 'Hành Động', 12: 'Phiêu Lưu', 16: 'Hoạt Hình', 35: 'Hài', 80: 'Hình Sự',
    99: 'Tài Liệu', 18: 'Chính Kịch', 10751: 'Gia Đình', 14: 'Giả Tưởng', 36: 'Lịch Sử',
    27: 'Kinh Dị', 10402: 'Âm Nhạc', 9648: 'Bí Ẩn', 10749: 'Lãng Mạn', 878: 'Viễn Tưởng',
};

function cleanMoMoImg(url) {
    if (!url) return '';
    // MoMo CDN attaches /convert-webp and ?size=SM / ?size=M for low quality thumbnails.
    // Stripping these parameters retrieves the crystal-clear, uncompressed studio poster/backdrop.
    return url.replace('/convert-webp', '').split('?')[0];
}

async function fetchFromMoMoCinemaLive() {
    try {
        const res = await axios.get('https://momo.vn/cinema', {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
            },
            timeout: 6500
        });

        const html = res.data;
        const startTag = '<script id="__NEXT_DATA__" type="application/json">';
        const endTag = '</script>';
        const startIdx = html.indexOf(startTag);
        if (startIdx === -1) return null;
        const endIdx = html.indexOf(endTag, startIdx);
        if (endIdx === -1) return null;

        const jsonStr = html.substring(startIdx + startTag.length, endIdx);
        const data = JSON.parse(jsonStr);
        const props = data.props?.pageProps || {};

        const nowItems = props.dataMoviesNow?.Data?.Items || [];
        const soonItems = props.dataMoviesSoon?.Data?.Items || [];

        if (!nowItems.length && !soonItems.length) return null;

        const list = [];
        const seen = new Set();

        // 1. Phim đang chiếu tại rạp (Now Playing trên MoMo)
        for (const m of nowItems) {
            if (!m.Title) continue;
            const slug = toSlug(m.Title);
            if (seen.has(slug)) continue;
            seen.add(slug);

            const poster = cleanMoMoImg(m.GraphicUrl || m.BannerUrl);
            const fallbackPoster = cleanMoMoImg(m.BannerUrl || m.GraphicUrl);

            const rawAge = (m.ApiRatingFormat || (m.ApiRating === 'C18' ? '18+' : m.ApiRating === 'C16' ? '16+' : m.ApiRating === 'C13' ? '13+' : (m.ApiRating === 'P' ? 'P' : '16+'))).trim();
            const rating = m.ApiRatingPoint ? Number(m.ApiRatingPoint).toFixed(1) : null;
            const ratingCount = m.ApiRatingTotalFormat || (m.ApiRatingTotal ? String(m.ApiRatingTotal) : '');

            let statusNote = 'Đang chiếu tại rạp';
            if (m.ApiSneakShowDate) {
                const fd = formatDateVN(m.ApiSneakShowDate);
                if (fd) statusNote = `Suất chiếu đặc biệt ${fd}`;
            } else if (m.OpeningDate) {
                const fd = formatDateVN(m.OpeningDate);
                if (fd) statusNote = `Khởi chiếu ${fd}`;
            }

            list.push({
                name: m.Title,
                origin_name: m.TitleEn || m.Title,
                slug: slug,
                age: rawAge || '16+',
                rating: rating,
                rating_count: ratingCount,
                status_note: statusNote,
                genres: (m.ApiGenreName || 'Chiếu Rạp').split(',').slice(0, 2).map(g => g.trim()).join(', '),
                duration: formatDuration(m.Duration),
                release_date: m.OpeningDate ? m.OpeningDate.slice(0, 10) : '',
                poster: poster,
                fallback_poster: fallbackPoster,
                trailer: m.TrailerUrl || m.ApiAutoplayTrailer || '',
                synopsis: m.Synopsis || ''
            });
        }

        // 2. Phim sắp chiếu tại rạp (Coming Soon trên MoMo)
        for (const m of soonItems) {
            if (!m.Title) continue;
            const slug = toSlug(m.Title);
            if (seen.has(slug)) continue;
            seen.add(slug);

            const poster = cleanMoMoImg(m.GraphicUrl || m.BannerUrl);
            const fallbackPoster = cleanMoMoImg(m.BannerUrl || m.GraphicUrl);

            const rawAge = (m.ApiRatingFormat || (m.ApiRating === 'C18' ? '18+' : m.ApiRating === 'C16' ? '16+' : m.ApiRating === 'C13' ? '13+' : (m.ApiRating === 'P' ? 'P' : '16+'))).trim();

            let statusNote = 'Sắp chiếu tại rạp';
            if (m.OpeningDate) {
                const fd = formatDateVN(m.OpeningDate);
                if (fd) statusNote = `Dự kiến tại rạp ${fd}`;
            }

            list.push({
                name: m.Title,
                origin_name: m.TitleEn || m.Title,
                slug: slug,
                age: rawAge || '16+',
                rating: null,
                rating_count: '',
                status_note: statusNote,
                genres: (m.ApiGenreName || 'Chiếu Rạp').split(',').slice(0, 2).map(g => g.trim()).join(', '),
                duration: formatDuration(m.Duration),
                release_date: m.OpeningDate ? m.OpeningDate.slice(0, 10) : '',
                poster: poster,
                fallback_poster: fallbackPoster,
                trailer: m.TrailerUrl || m.ApiAutoplayTrailer || '',
                synopsis: m.Synopsis || ''
            });
        }

        return list;
    } catch (err) {
        console.warn('⚠️ Lỗi kết nối MoMo Cinema API:', err.message);
        return null;
    }
}

function triggerMoMoCinemaRefresh() {
    if (momoCinemaInFlight) return momoCinemaInFlight;
    momoCinemaInFlight = fetchFromMoMoCinemaLive()
        .then((list) => {
            if (Array.isArray(list) && list.length > 0) {
                const now = Date.now();
                momoCinemaCache = list;
                momoCinemaCacheTime = now;
                cinemaHotCache = list;
                cinemaHotCacheTime = now;
            }
            return list;
        })
        .catch(() => null)
        .finally(() => {
            momoCinemaInFlight = null;
        });
    return momoCinemaInFlight;
}

// ⚡ Single-flight 20-minute SWR RAM cache nội bộ cho MoMo Cinema
async function fetchFromMoMoCinema(force = false) {
    const now = Date.now();
    if (!force && Array.isArray(momoCinemaCache) && momoCinemaCache.length > 0) {
        const age = now - momoCinemaCacheTime;
        if (age < CINEMA_HOT_TTL) {
            return momoCinemaCache;
        }
        if (age < CINEMA_HOT_STALE_TTL) {
            triggerMoMoCinemaRefresh().catch(() => {});
            return momoCinemaCache;
        }
    }
    const fresh = await triggerMoMoCinemaRefresh();
    if (Array.isArray(fresh) && fresh.length > 0) {
        return fresh;
    }
    return momoCinemaCache;
}

async function fetchPhimApiCached(cleanPath) {
    if (!cleanPath || typeof cleanPath !== 'string') return null;
    const normalized = cleanPath.startsWith('/') ? cleanPath : '/' + cleanPath;
    const cached = apiProxyCache.get(normalized);
    const age = cached ? (Date.now() - cached.time) : Infinity;
    if (cached && age < PROXY_CACHE_TTL) {
        return cached.data;
    }
    if (cached && age < PROXY_STALE_TTL) {
        refreshPhimApiProxy(normalized).catch(() => {});
        return cached.data;
    }
    const fresh = await refreshPhimApiProxy(normalized);
    return (fresh && fresh.data) ? fresh.data : null;
}

// ⚡ Tra cứu tức thì 0ms phim rạp từ bộ nhớ đệm MoMo Cinema (giúp /phim/:slug cho phim rạp phản hồi < 30ms thay vì dò 4 tầng API mất 2-3s)
global.getCinemaHotMovieBySlug = function (rawSlug) {
    if (!rawSlug || !Array.isArray(cinemaHotCache) || cinemaHotCache.length === 0) return null;
    const clean = String(rawSlug).trim().toLowerCase();
    const found = cinemaHotCache.find(m => m && m.slug === clean);
    if (!found) return null;
    const releaseYear = Number((found.release_date || '').split('-')[0]) || new Date().getFullYear();
    const genres = found.genres
        ? String(found.genres).split(',').map(g => g.trim()).filter(Boolean)
        : ['Phim Chiếu Rạp'];
    return {
        slug: clean,
        name: found.name || clean,
        origin_name: found.origin_name || found.name || '',
        year: releaseYear,
        quality: 'Chiếu Rạp',
        lang: 'Vietsub',
        episode_current: 'Chiếu Rạp',
        episode_total: '1',
        status: 'trailer',
        time: found.duration || 'Đang chiếu rạp',
        content: found.synopsis || `Phim điện ảnh ${found.name} hiện đang được công chiếu tại các cụm rạp trên toàn quốc. Trang sẽ sớm cập nhật bản đẹp cho bạn thưởng thức.`,
        thumb_url: found.fallback_poster || found.poster || '',
        poster_url: found.poster || found.fallback_poster || '',
        actor: [],
        director: [],
        category: genres.length ? genres : ['Phim Chiếu Rạp'],
        country: ['Chiếu Rạp'],
        type: 'single',
        trailer_url: found.trailer || '',
        tmdb: found.rating ? { vote_average: Number(found.rating) || 9.2 } : null,
        episodes: []
    };
};

setTimeout(() => {
    fetchFromMoMoCinema().then(list => {
        if (list && list.length > 0 && !cinemaHotCache) {
            cinemaHotCache = list;
            cinemaHotCacheTime = Date.now();
        }
    }).catch(() => {});
}, 1800);

router.get('/cinema-hot', async (req, res) => {
    try {
        if (cinemaHotCache && (Date.now() - cinemaHotCacheTime < CINEMA_HOT_TTL)) {
            res.setHeader('X-Cinema-Cache', 'HIT');
            res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1200, stale-while-revalidate=1800');
            res.setHeader('CDN-Cache-Control', 'public, max-age=1200, stale-while-revalidate=1800');
            res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=1200, stale-while-revalidate=1800');
            return res.json({ success: true, source: 'momo_live', items: cinemaHotCache });
        }

        // 🌟 1. ƯU TIÊN SỐ 1: Tự động kéo trực tiếp dữ liệu vé rạp từ MoMo Cinema
        const momoList = await fetchFromMoMoCinema();
        if (momoList && momoList.length > 0) {
            cinemaHotCache = momoList;
            cinemaHotCacheTime = Date.now();
            res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1200, stale-while-revalidate=1800');
            res.setHeader('CDN-Cache-Control', 'public, max-age=1200, stale-while-revalidate=1800');
            res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=1200, stale-while-revalidate=1800');
            return res.json({ success: true, source: 'momo_live', items: momoList });
        }

        // 🌟 2. NGUỒN DỰ PHÒNG: Tự động kéo song song phim rạp từ TMDB VN + OPhim nếu MoMo timeout
        const [nowRes, upRes, ophimRes] = await Promise.allSettled([
            axios.get(`${TMDB_BASE_URL}/movie/now_playing`, {
                params: { api_key: TMDB_API_KEY, region: 'VN', language: 'vi-VN' },
                timeout: 5000
            }),
            axios.get(`${TMDB_BASE_URL}/movie/upcoming`, {
                params: { api_key: TMDB_API_KEY, region: 'VN', language: 'vi-VN' },
                timeout: 5000
            }),
            axios.get('https://phimapi.com/v1/api/danh-sach/phim-chieu-rap?page=1&limit=24', {
                timeout: 5000
            })
        ]);

        const tmdbNow = (nowRes.status === 'fulfilled' && nowRes.value.data?.results) ? nowRes.value.data.results : [];
        const tmdbUp = (upRes.status === 'fulfilled' && upRes.value.data?.results) ? upRes.value.data.results : [];
        const ophimItems = (ophimRes.status === 'fulfilled' && ophimRes.value.data?.data?.items) ? ophimRes.value.data.data.items : [];

        const combined = [...tmdbNow, ...tmdbUp];
        const seen = new Set();
        const fallbackList = [];

        for (const m of combined) {
            if (!m.title || !m.poster_path) continue;
            const slug = toSlug(m.title);
            if (seen.has(slug)) continue;
            seen.add(slug);

            const genres = (m.genre_ids || []).map(id => GENRE_MAP[id]).filter(Boolean).slice(0, 2).join(', ') || 'Chiếu Rạp';
            const voteAvg = m.vote_average ? Number(m.vote_average).toFixed(1) : null;
            const voteCount = m.vote_count ? (m.vote_count >= 1000 ? (m.vote_count / 1000).toFixed(1) + 'K' : String(m.vote_count)) : null;

            let statusNote = 'Đang chiếu tại rạp';
            if (m.release_date) {
                const parts = m.release_date.split('-');
                if (parts.length === 3) {
                    statusNote = `Khởi chiếu ${parts[2]}/${parts[1]}/${parts[0]}`;
                }
            }

            const age = m.adult ? '18+' : ((m.genre_ids || []).includes(27) ? '18+' : ((m.genre_ids || []).includes(16) ? 'P' : '16+'));

            fallbackList.push({
                name: m.title,
                origin_name: m.original_title || '',
                slug: slug,
                age: age,
                rating: (voteAvg && Number(voteAvg) > 0) ? voteAvg : null,
                rating_count: voteCount,
                status_note: statusNote,
                genres: genres,
                duration: 'Chiếu Rạp',
                release_date: m.release_date || '',
                poster: `https://image.tmdb.org/t/p/w500${m.poster_path}`,
                fallback_poster: m.backdrop_path ? `https://image.tmdb.org/t/p/w780${m.backdrop_path}` : `https://image.tmdb.org/t/p/w500${m.poster_path}`
            });
        }

        for (const op of ophimItems) {
            if (!op.name || !op.slug) continue;
            if (seen.has(op.slug)) continue;
            seen.add(op.slug);

            const posterImg = op.poster_url ? (op.poster_url.startsWith('http') ? op.poster_url : `https://phimimg.com/${op.poster_url}`) : '';
            const thumbImg = op.thumb_url ? (op.thumb_url.startsWith('http') ? op.thumb_url : `https://phimimg.com/${op.thumb_url}`) : posterImg;

            fallbackList.push({
                name: op.name,
                origin_name: op.origin_name || '',
                slug: op.slug,
                age: '16+',
                rating: '8.8',
                rating_count: 'Rạp',
                status_note: op.year ? `Năm ${op.year}` : 'Chiếu Rạp',
                genres: (op.category && op.category[0] && op.category[0].name) || 'Chiếu Rạp',
                duration: op.time || op.episode_current || 'Full',
                release_date: String(op.year || ''),
                poster: posterImg || thumbImg,
                fallback_poster: thumbImg || posterImg
            });
        }

        if (fallbackList.length > 0) {
            cinemaHotCache = fallbackList;
            cinemaHotCacheTime = Date.now();
        }

        res.setHeader('Cache-Control', 'public, max-age=1200');
        return res.json({ success: true, source: 'fallback', items: fallbackList });
    } catch (err) {
        if (cinemaHotCache) {
            return res.json({ success: true, source: 'cached', items: cinemaHotCache });
        }
        return res.status(500).json({ success: false, items: [], message: err.message });
    }
});

// ── GET /api/movies/search & /api/movies/search-admin — API tìm kiếm phim tổng hợp siêu tốc (LRU RAM + SWR + Single-Flight + Retry + Local Catalog Fallback) ──
const https = require('https');
const fs = require('fs');
const path = require('path');
const searchHttpsAgent = new https.Agent({
    keepAlive: true,
    keepAliveMsecs: 15000,
    maxSockets: 40,
    maxFreeSockets: 6,
    timeout: 15000
});
const UNIFIED_SEARCH_FRESH_TTL = 3 * 60 * 1000;   // 3 phút cache tươi cho kết quả có phim
const UNIFIED_SEARCH_EMPTY_TTL = 15 * 1000;       // 15 giây cho kết quả thực sự rỗng (upstream OK)
const UNIFIED_SEARCH_STALE_TTL = 15 * 60 * 1000;  // 15 phút phục vụ stale tức thì + refresh nền
const UNIFIED_SEARCH_MAX_ENTRIES = 600;
const unifiedSearchCache = new Map();             // normK -> { items, time }
const unifiedSearchInFlight = new Map();          // normK -> Promise<{ items, upstreamOk }>

// Dự phòng siêu tốc từ catalog 27.500+ phim đã nạp sẵn trong RAM (global.seoCatalogMovies — 0ms fs.readFileSync block!)
let localCatalogIndex = null;
function buildNormalizedCatalogIndex(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return [];
    const out = [];
    for (let i = 0; i < arr.length; i++) {
        const m = arr[i];
        if (!m || !m.slug || !m.name) continue;
        out.push({
            slug: m.slug,
            name: m.name,
            normName: normalizeSearchVN(m.name),
            normSlug: normalizeSearchVN(String(m.slug).replace(/-/g, ' ')),
            poster_url: m.poster_url || m.thumb_url || '',
            thumb_url: m.thumb_url || m.poster_url || '',
            year: m.year ? String(m.year) : (m.updated_at ? String(m.updated_at).slice(0, 4) : '')
        });
    }
    return out;
}

function getLocalCatalogIndex() {
    if (localCatalogIndex && localCatalogIndex.length > 0) return localCatalogIndex;
    try {
        if (Array.isArray(global.seoCatalogMovies) && global.seoCatalogMovies.length > 0) {
            localCatalogIndex = buildNormalizedCatalogIndex(global.seoCatalogMovies);
            return localCatalogIndex;
        }
        const filePath = path.join(__dirname, '..', 'data', 'sitemap-catalog.json');
        if (!fs.existsSync(filePath)) {
            localCatalogIndex = [];
            return localCatalogIndex;
        }
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const arr = Array.isArray(raw) ? raw : (raw.movies || raw.items || []);
        localCatalogIndex = buildNormalizedCatalogIndex(arr);
    } catch (e) {
        console.warn('[Search] Local catalog fallback load warning:', e.message);
        localCatalogIndex = [];
    }
    return localCatalogIndex;
}

// Làm ấm chỉ mục RAM không chặn startup (2.5s sau khi server đã nạp global.seoCatalogMovies)
const _catalogIndexWarmTimer = setTimeout(() => {
    try {
        if (Array.isArray(global.seoCatalogMovies) && global.seoCatalogMovies.length > 0) {
            getLocalCatalogIndex();
        }
    } catch (_) {}
}, 2500);
if (typeof _catalogIndexWarmTimer.unref === 'function') _catalogIndexWarmTimer.unref();

function searchLocalCatalogFallback(normK, maxItems = 12) {
    if (!normK || normK.length < 2) return [];
    const idx = getLocalCatalogIndex();
    if (!idx || !idx.length) return [];
    const tokens = normK.split(' ').filter(Boolean);
    const exactPrefix = [];
    const partial = [];
    for (let i = 0; i < idx.length; i++) {
        const m = idx[i];
        if (m.normName === normK || m.normName.startsWith(normK + ' ') || m.normName.startsWith(normK)) {
            exactPrefix.push(m);
            if (exactPrefix.length >= maxItems) break;
        } else if (m.normName.includes(normK) || m.normSlug.includes(normK) || (tokens.length >= 2 && tokens.every(t => m.normName.includes(t)))) {
            if (partial.length < maxItems) partial.push(m);
        }
    }
    return [...exactPrefix, ...partial].slice(0, maxItems).map(m => ({
        _id: m.slug,
        name: m.name,
        origin_name: '',
        slug: m.slug,
        poster_url: m.poster_url,
        thumb_url: m.thumb_url,
        year: m.year,
        quality: 'FHD',
        episode_current: 'Full'
    }));
}

function invalidateUnifiedSearchCache() {
    unifiedSearchCache.clear();
}
global.invalidateUnifiedSearchCache = invalidateUnifiedSearchCache;

function normalizeSearchVN(str) {
    return String(str || '').toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function setUnifiedSearchCache(key, items) {
    if (!key) return;
    if (unifiedSearchCache.has(key)) unifiedSearchCache.delete(key);
    else if (unifiedSearchCache.size >= UNIFIED_SEARCH_MAX_ENTRIES) {
        const oldestKey = unifiedSearchCache.keys().next().value;
        if (oldestKey !== undefined) unifiedSearchCache.delete(oldestKey);
    }
    unifiedSearchCache.set(key, { items, time: Date.now() });
}

function getUnifiedSearchCacheEntry(key) {
    if (!key || !unifiedSearchCache.has(key)) return null;
    const entry = unifiedSearchCache.get(key);
    // Touch LRU order
    unifiedSearchCache.delete(key);
    unifiedSearchCache.set(key, entry);
    return entry;
}

function matchesSearchField(fieldNorm, normK) {
    if (!fieldNorm || !normK) return false;
    return fieldNorm.includes(normK) || (fieldNorm.length >= 2 && normK.includes(fieldNorm));
}

async function fetchPhimApiSearchWithRetry(keyword, { isSuggestMode = false } = {}) {
    const url = `https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(keyword)}&limit=15&page=1`;
    if (isSuggestMode) {
        // Autocomplete suggest: timeout chặt 900ms (không đợi 5.4s retry kép), fallback tức thì sang kho 28k phim RAM nếu chậm
        try {
            return await axios.get(url, {
                timeout: 900,
                httpsAgent: searchHttpsAgent,
                headers: { 'Accept': 'application/json' }
            });
        } catch (suggestErr) {
            return null;
        }
    }
    try {
        return await axios.get(url, {
            timeout: 2600,
            httpsAgent: searchHttpsAgent,
            headers: { 'Accept': 'application/json' }
        });
    } catch (firstErr) {
        // Tự động thử lại 1 lần bằng kết nối mới khi gặp socket keep-alive cũ bị đóng (ECONNRESET / EPIPE / timeout)
        try {
            return await axios.get(url, {
                timeout: 2800,
                headers: { 'Accept': 'application/json', 'Connection': 'close' }
            });
        } catch (secondErr) {
            console.warn(`[Search] PhimAPI fallback failed for "${keyword}":`, secondErr.message || firstErr.message);
            return null;
        }
    }
}

function buildUnifiedSearchResults(keyword, normK, { isSuggestMode = false } = {}) {
    const inflightKey = isSuggestMode ? `suggest:${normK}` : normK;
    if (unifiedSearchInFlight.has(inflightKey)) {
        return unifiedSearchInFlight.get(inflightKey);
    }

    const promise = (async () => {
        const list = [];
        const seenSlugs = new Set();

        // 0. ƯU TIÊN SỐ 1: Kho phim tùy biến (Custom Streams / R2 / Bản Đẹp Rạp) — 0ms từ RAM
        try {
            const customStreams = require('../lib/customStreams');
            const allCustom = customStreams.getAll(true) || [];
            allCustom.forEach(c => {
                if (!c || !c.slug) return;
                const normName = normalizeSearchVN(c.name);
                const normOrigin = normalizeSearchVN(c.origin_name);
                const normSlug = normalizeSearchVN(c.slug);
                if (matchesSearchField(normName, normK) || matchesSearchField(normOrigin, normK) || matchesSearchField(normSlug, normK)) {
                    if (!seenSlugs.has(c.slug)) {
                        seenSlugs.add(c.slug);
                        list.push({
                            _id: c.slug,
                            name: c.name,
                            origin_name: c.origin_name || c.name,
                            slug: c.slug,
                            poster_url: c.poster_url || c.thumb_url,
                            thumb_url: c.thumb_url || c.poster_url,
                            year: String(c.year || new Date().getFullYear()),
                            quality: c.quality || 'Bản Đẹp Rạp (Full HD)',
                            lang: c.lang || 'Thuyết Minh / Vietsub',
                            rating: '9.8',
                            content: c.content || '',
                            is_custom: true,
                            is_cinema: true,
                            type: c.type || 'single'
                        });
                    }
                }
            });
        } catch (e) {
            console.error('[Search] Lỗi nạp customStreams:', e.message);
        }

        // 1 & 2. Chạy SONG SONG MoMo Cinema (nếu cold thì giới hạn chờ tối đa 400ms, không bao giờ block 2s) + PhimAPI (Keep-Alive + Auto-Retry)
        const momoPromise = (Array.isArray(cinemaHotCache) && cinemaHotCache.length > 0)
            ? Promise.resolve(cinemaHotCache)
            : Promise.race([
                fetchFromMoMoCinema().then(items => {
                    if (items && items.length) {
                        cinemaHotCache = items;
                        cinemaHotCacheTime = Date.now();
                    }
                    return items || [];
                }).catch(() => []),
                new Promise(resolve => {
                    const t = setTimeout(() => resolve([]), 400);
                    if (typeof t.unref === 'function') t.unref();
                })
            ]);

        const phimApiPromise = fetchPhimApiSearchWithRetry(keyword, { isSuggestMode });

        const [momoItems, phimRes] = await Promise.all([momoPromise, phimApiPromise]);

        if (Array.isArray(momoItems) && momoItems.length > 0) {
            for (const m of momoItems) {
                if (!m || !m.slug || seenSlugs.has(m.slug)) continue;
                const normName = normalizeSearchVN(m.name);
                const normOrigin = normalizeSearchVN(m.origin_name);
                const normSlug = normalizeSearchVN(m.slug);
                if (matchesSearchField(normName, normK) || matchesSearchField(normOrigin, normK) || matchesSearchField(normSlug, normK)) {
                    seenSlugs.add(m.slug);
                    list.push({
                        _id: m.slug,
                        name: m.name,
                        origin_name: m.origin_name || m.name,
                        slug: m.slug,
                        poster_url: cleanMoMoImg(m.poster || m.fallback_poster),
                        thumb_url: cleanMoMoImg(m.fallback_poster || m.poster),
                        year: String((m.release_date || '').split('-')[0] || new Date().getFullYear()),
                        quality: 'Chiếu Rạp',
                        lang: 'Vietsub Full',
                        rating: m.rating || '9.6',
                        content: m.synopsis || '',
                        is_momo: true,
                        is_cinema: true
                    });
                }
            }
        }

        const upstreamOk = Boolean(phimRes && phimRes.status === 200 && phimRes.data?.status === 'success');
        const phimItems = (upstreamOk && Array.isArray(phimRes.data.data?.items))
            ? phimRes.data.data.items
            : [];
        for (const it of phimItems) {
            if (it && it.slug && !seenSlugs.has(it.slug)) {
                seenSlugs.add(it.slug);
                list.push(it);
            }
        }

        // 3. Dự phòng từ kho 27.500+ phim trong RAM nếu PhimAPI tạm thời bị lỗi / quá tải / trả rỗng
        if (!upstreamOk || list.length === 0) {
            const localMatches = searchLocalCatalogFallback(normK, 12);
            for (const lm of localMatches) {
                if (lm && lm.slug && !seenSlugs.has(lm.slug)) {
                    seenSlugs.add(lm.slug);
                    list.push(lm);
                }
            }
        }

        // CHỈ lưu cache RAM khi upstream PhimAPI phản hồi chuẩn (tuyệt đối không cache lỗi mạng / 429)
        if (upstreamOk) {
            setUnifiedSearchCache(normK, list);
        }
        return { items: list, upstreamOk };
    })().finally(() => {
        unifiedSearchInFlight.delete(inflightKey);
    });

    unifiedSearchInFlight.set(inflightKey, promise);
    return promise;
}

function projectSuggestItems(items, limit) {
    return (items || []).slice(0, limit).map(it => ({
        name: it.name || it.title || '',
        origin_name: it.origin_name || '',
        slug: it.slug || '',
        poster_url: it.poster_url || '',
        thumb_url: it.thumb_url || '',
        year: it.year || '',
        quality: it.quality || 'FHD',
        episode_current: it.episode_current || '',
        ...(it.is_custom ? { is_custom: true } : {}),
        ...(it.is_momo ? { is_momo: true } : {}),
        ...(it.is_cinema ? { is_cinema: true } : {})
    }));
}

async function handleUnifiedMovieSearch(req, res) {
    try {
        const keyword = (req.query.keyword || req.query.q || '').trim();
        if (!keyword) {
            res.setHeader('Cache-Control', 'public, max-age=60');
            return res.json({
                status: 'success',
                success: true,
                count: 0,
                items: [],
                data: { items: [], params: { pagination: { totalItems: 0, totalPages: 1, currentPage: 1 } } }
            });
        }

        const normK = normalizeSearchVN(keyword);
        const isSuggestMode = String(req.query.mode || '').toLowerCase() === 'suggest';
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.max(1, Math.min(48, parseInt(req.query.limit, 10) || (isSuggestMode ? 6 : 24)));

        let list = null;
        let upstreamOk = true;
        let cacheState = 'MISS';
        const cached = normK ? getUnifiedSearchCacheEntry(normK) : null;
        if (cached) {
            const age = Date.now() - cached.time;
            const freshTtl = (cached.items && cached.items.length > 0) ? UNIFIED_SEARCH_FRESH_TTL : UNIFIED_SEARCH_EMPTY_TTL;
            if (age < freshTtl) {
                list = cached.items;
                cacheState = 'HIT';
            } else if (cached.items && cached.items.length > 0 && age < UNIFIED_SEARCH_STALE_TTL) {
                list = cached.items;
                cacheState = 'STALE';
                buildUnifiedSearchResults(keyword, normK).catch(() => {});
            }
        }

        if (!list) {
            const fresh = await buildUnifiedSearchResults(keyword, normK || keyword.toLowerCase(), { isSuggestMode });
            list = fresh.items;
            upstreamOk = fresh.upstreamOk;
            if (!upstreamOk) cacheState = 'DEGRADED';
        }

        res.setHeader('X-API-Cache', cacheState);
        if (!upstreamOk) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            res.setHeader('CDN-Cache-Control', 'no-store');
            res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
        } else if (list.length === 0) {
            res.setHeader('Cache-Control', 'public, max-age=5, s-maxage=15');
            res.setHeader('CDN-Cache-Control', 'public, max-age=15');
            res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=15');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=120, stale-while-revalidate=300');
            res.setHeader('CDN-Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
            res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
        }

        if (isSuggestMode) {
            const compactItems = projectSuggestItems(list, limit);
            return res.json({
                status: 'success',
                success: true,
                ...(upstreamOk ? {} : { upstreamDegraded: true }),
                count: compactItems.length,
                items: compactItems
            });
        }

        return res.json({
            status: 'success',
            success: true,
            ...(upstreamOk ? {} : { upstreamDegraded: true }),
            count: list.length,
            items: list,
            data: {
                items: list,
                params: {
                    pagination: {
                        totalItems: list.length,
                        totalItemsPerPage: limit,
                        currentPage: page,
                        totalPages: Math.ceil(list.length / limit) || 1
                    }
                }
            }
        });
    } catch (err) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            status: 'error',
            success: false,
            items: [],
            data: { items: [] },
            message: err.message
        });
    }
}

router.get('/search', handleUnifiedMovieSearch);
router.get('/search-admin', handleUnifiedMovieSearch);

// ── GET /api/movies/trending-24h — Lấy phim xu hướng 24h chuẩn Google Trends (Khám phá "xem phim" 24h qua) ───
let trending24hCache = null;
let trending24hCacheTime = 0;
let isRefreshingTrending = false;
const TRENDING_24H_TTL = 15 * 1000; // 15 giây RAM cache để đồng bộ tức thì với thay đổi từ Admin

function extractMovieTitle(rawQuery) {
    let q = (rawQuery || '').toLowerCase().trim();
    q = q.replace(/^(xem phim|vé xem phim|đặt vé xem phim|phim hay|phim mới|phim)\s+/g, '')
         .replace(/\s+(xem phim|xem|phim|full hd|thuyết minh.*|vietsub.*|2026|2025)$/g, '')
         .replace(/\s+tập\s+\d+.*$/g, '')
         .trim();

    const genericWords = [
        'việt nam', 'chiếu rạp', 'mới', 'hay', 'online', 'motchill', 'miễn phí', 
        'web', 'tổng tài', 'hoạt hình', 'hàn quốc', 'thái lan', 'trung quốc', 'rạp', 'moi'
    ];
    if (genericWords.includes(q) || q.length < 3) return null;
    return q;
}

// 1. Trực tiếp lấy cụm từ tìm kiếm tăng (Rising) & hàng đầu (Top) từ Google Trends Khám Phá "xem phim" (Việt Nam 24h qua)
async function fetchGoogleTrendsExploreVN() {
    try {
        const jar = axios.create({
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                'Accept-Language': 'vi,en;q=0.9',
                'Referer': 'https://trends.google.com.vn/trends/explore?date=now%201-d&geo=VN&q=xem%20phim'
            },
            timeout: 5000
        });

        const initRes = await jar.get('https://trends.google.com.vn/');
        const cookies = initRes.headers['set-cookie'] || [];
        const cookieHeader = cookies.map(c => c.split(';')[0]).join('; ');

        const reqObj = {
            comparisonItem: [{ keyword: 'xem phim', geo: 'VN', time: 'now 1-d' }],
            category: 0,
            property: ''
        };
        const exploreRes = await jar.get('https://trends.google.com.vn/trends/api/explore', {
            params: { hl: 'vi', tz: -420, req: JSON.stringify(reqObj) },
            headers: { 'Cookie': cookieHeader }
        });

        const raw = typeof exploreRes.data === 'string' ? exploreRes.data.replace(/^\)]\}',?\n?/, '') : JSON.stringify(exploreRes.data);
        const data = JSON.parse(raw);
        const relWidget = data.widgets && data.widgets.find(w => w.id === 'RELATED_QUERIES');
        if (!relWidget) return [];

        const widgetRes = await jar.get('https://trends.google.com.vn/trends/api/widgetdata/relatedsearches', {
            params: {
                hl: 'vi',
                tz: -420,
                req: JSON.stringify(relWidget.request),
                token: relWidget.token
            },
            headers: { 'Cookie': cookieHeader }
        });

        const wRaw = typeof widgetRes.data === 'string' ? widgetRes.data.replace(/^\)]\}',?\n?/, '') : JSON.stringify(widgetRes.data);
        const wData = JSON.parse(wRaw);
        const top = wData.default?.rankedList?.[0]?.rankedKeyword || [];
        const rising = wData.default?.rankedList?.[1]?.rankedKeyword || [];

        const combined = [...rising, ...top];
        return combined.map(item => ({
            query: item.query,
            traffic: item.formattedValue || 'Thịnh hành'
        }));
    } catch (err) {
        return [];
    }
}

// 2. Dự phòng & Bổ sung từ khóa gợi ý Google Search thời gian thực
async function fetchGoogleSuggestionsVN() {
    try {
        const queries = ['xem phim ', 'phim '];
        const list = [];
        const results = await Promise.allSettled(queries.map(q => 
            axios.get('https://suggestqueries.google.com/complete/search', {
                params: { client: 'chrome', q, hl: 'vi', gl: 'vn', ie: 'utf-8', oe: 'utf-8' },
                timeout: 2500
            })
        ));

        for (const res of results) {
            if (res.status === 'fulfilled' && res.value?.data && Array.isArray(res.value.data[1])) {
                res.value.data[1].forEach(text => {
                    list.push({ query: text, traffic: 'Tìm kiếm nhiều' });
                });
            }
        }
        return list;
    } catch {
        return [];
    }
}

// Nạp nhanh danh sách phim mới cập nhật (dưới 200ms) để phản hồi tức thì
async function fetchFastLatestMovies() {
    try {
        const hotRes = await axios.get('https://phimapi.com/v1/api/danh-sach/phim-moi-cap-nhat?page=1', { timeout: 3000 });
        const items = hotRes.data?.data?.items || hotRes.data?.items || [];
        return items.filter(m => m && m.slug).map(m => ({ ...m, is_google_trend: false }));
    } catch {
        return [];
    }
}

// Hàm làm mới Google Trends ngầm trong background (sử dụng trendsControl làm chuẩn xác)
async function refreshTrending24hInBackground(force = false) {
    if (isRefreshingTrending && !force) return;
    isRefreshingTrending = true;

    try {
        let matchedMovies = [];
        // 1. Nguồn ưu tiên cao nhất: Dữ liệu Google Trends chuẩn xác từ data/google_trends.json
        try {
            const storedTrends = trendsControl.getStoredTrends();
            if (storedTrends && storedTrends.length > 0) {
                matchedMovies = await trendsControl.matchTrendsWithMovies(storedTrends);
            }
        } catch (e) {
            console.warn('⚠️ Lỗi matchTrendsWithMovies:', e.message);
        }

        // 2. Dự phòng: Nếu trendsControl chưa có phim, mới thử các nguồn trực tuyến
        if (!matchedMovies.length) {
            const [trendItemsRes, suggestsRes] = await Promise.allSettled([
                fetchGoogleTrendsExploreVN(),
                fetchGoogleSuggestionsVN()
            ]);

            const trendItems = [
                ...(trendItemsRes.status === 'fulfilled' ? trendItemsRes.value : []),
                ...(suggestsRes.status === 'fulfilled' ? suggestsRes.value : [])
            ];

            const candidateMap = new Map();
            for (const item of trendItems) {
                const title = extractMovieTitle(item.query);
                if (title && !candidateMap.has(title)) {
                    candidateMap.set(title, item);
                }
                if (candidateMap.size >= 14) break;
            }

            const candidates = Array.from(candidateMap.entries());
            const seen = new Set();
            for (const [title, item] of candidates) {
                try {
                    const searchRes = await axios.get(`https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(title)}&limit=4`, { timeout: 2500 });
                    const items = searchRes.data?.data?.items || [];
                    const titleSlug = toSlug(title);
                    const found = items.find(m => {
                        const mSlug = toSlug(m.name || '');
                        const oSlug = toSlug(m.origin_name || '');
                        const slug = m.slug || '';
                        return mSlug.includes(titleSlug) || titleSlug.includes(mSlug) ||
                               oSlug.includes(titleSlug) || titleSlug.includes(oSlug) ||
                               slug.includes(titleSlug);
                    });
                    if (found && !seen.has(found.slug)) {
                        seen.add(found.slug);
                        matchedMovies.push({
                            ...found,
                            is_google_trend: true,
                            trend_keyword: item.query,
                            trend_traffic: item.traffic
                        });
                    }
                } catch (_) {}
            }
        }

        // 3. Bổ sung phim mới cập nhật để slider đủ 24 phim
        const seenSlugs = new Set(matchedMovies.map(m => m.slug));
        const latest = await fetchFastLatestMovies();
        for (const m of latest) {
            if (!seenSlugs.has(m.slug) && matchedMovies.length < 24) {
                seenSlugs.add(m.slug);
                matchedMovies.push(m);
            }
        }

        if (matchedMovies.length > 0) {
            try {
                const { getCanonicalSlug } = require('../lib/bilingual.service');
                const deduped = [];
                const seenCanonical = new Set();
                for (const item of matchedMovies) {
                    if (!item || !item.slug) continue;
                    const cSlug = getCanonicalSlug(item.slug) || item.slug;
                    if (seenCanonical.has(cSlug)) continue;
                    seenCanonical.add(cSlug);
                    deduped.push({ ...item, slug: cSlug });
                }
                matchedMovies = deduped;
            } catch (_) {}

            const prevTopSlugs = Array.isArray(trending24hCache) ? trending24hCache.slice(0, 6).map(m => m.slug).join(',') : '';
            const nextTopSlugs = matchedMovies.slice(0, 6).map(m => m.slug).join(',');
            trending24hCache = matchedMovies;
            trending24hCacheTime = Date.now();

            if (prevTopSlugs !== nextTopSlugs && typeof global.invalidateHomepageCache === 'function') {
                global.invalidateHomepageCache();
            }

            if (typeof global.warmMovieMetadataSlugs === 'function') {
                global.warmMovieMetadataSlugs(matchedMovies.slice(0, 12).map(m => m.slug));
            }
        }
    } catch (err) {
        console.warn('⚠️ Lỗi nền refresh Google Trends 24h:', err.message);
    } finally {
        isRefreshingTrending = false;
    }
}

function formatVietnamIsoString(ms = Date.now()) {
    const vnDate = new Date(ms + 7 * 3600 * 1000);
    return vnDate.toISOString().replace(/\.\d{3}Z$/, '+07:00');
}

// ⚡ Cung cấp tín hiệu SEO Freshness (dateModified ISO +07:00, Last-Modified HTTP & danh sách phim mới SSR) từ RAM (0ms)
global.getLatestSeoFreshnessData = function () {
    const baseMs = trending24hCacheTime || cinemaHotCacheTime || Date.now();
    let latestMovies = [];
    if (Array.isArray(trending24hCache) && trending24hCache.length > 0) {
        latestMovies = trending24hCache.slice(0, 18);
    } else {
        try {
            const stored = trendsControl.getStoredTrends();
            if (Array.isArray(stored) && stored.length > 0) {
                latestMovies = stored.slice(0, 18);
            }
        } catch (_) {}
    }
    return {
        updatedAtMs: baseMs,
        updatedAtIso: formatVietnamIsoString(baseMs),
        updatedAtHttp: new Date(baseMs).toUTCString(),
        latestMovies
    };
};

// Khởi động làm mới cache Google Trends ngay khi server chạy (tắt trên TV-API node chuyên dụng)
if (process.env.TV_NODE_ROLE !== 'tv-api') {
    const _trendBootTimer = setTimeout(() => { refreshTrending24hInBackground(); }, 1500);
    if (typeof _trendBootTimer.unref === 'function') _trendBootTimer.unref();
}

router.get('/trending-24h', async (req, res) => {
    try {
        const force = req.query.force === '1' || req.query.refresh === '1';
        if (force) {
            await refreshTrending24hInBackground(true);
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            return res.json({ success: true, source: 'forced_refreshed', items: trending24hCache || [] });
        }

        const isFresh = trending24hCache && (Date.now() - trending24hCacheTime < TRENDING_24H_TTL);

        // 1. Nếu cache còn hạn: Phản hồi tức thì < 5ms
        if (isFresh) {
            res.setHeader('X-Trends-Cache', 'HIT');
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
            return res.json({ success: true, source: 'cached', items: trending24hCache });
        }

        // 2. Nếu cache đã hết hạn nhưng từng có dữ liệu (Stale-While-Revalidate):
        if (trending24hCache && trending24hCache.length > 0) {
            refreshTrending24hInBackground(); // Kích hoạt chạy ngầm
            res.setHeader('X-Trends-Cache', 'STALE');
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
            return res.json({ success: true, source: 'stale_cached', items: trending24hCache });
        }

        // 3. Nếu server vừa khởi động chưa có cache:
        await refreshTrending24hInBackground();
        if (trending24hCache && trending24hCache.length > 0) {
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
            return res.json({ success: true, source: 'live', items: trending24hCache });
        }

        const fastMovies = await fetchFastLatestMovies();
        res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        return res.json({ success: true, source: 'fast_fallback', items: fastMovies || [] });
    } catch (err) {
        if (trending24hCache) {
            return res.json({ success: true, source: 'cached_fallback', items: trending24hCache });
        }
        return res.status(500).json({ success: false, items: [], message: err.message });
    }
});

function invalidateTrendingCache() {
    trending24hCacheTime = 0;
}

router.invalidateHiddenListCache = invalidateHiddenListCache;
router.invalidateTrendingCache = invalidateTrendingCache;
router.refreshTrending24hInBackground = refreshTrending24hInBackground;
router.fetchFromMoMoCinema = fetchFromMoMoCinema;
router.fetchPhimApiCached = fetchPhimApiCached;
module.exports = router;


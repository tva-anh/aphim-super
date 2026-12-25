require('dotenv').config();
const dns = require('dns');
try { dns.setDefaultResultOrder('ipv4first'); } catch (e) {}
const fs = require('fs');
const zlib = require('zlib');
const { Transform, Readable } = require('stream');
const { monitorEventLoopDelay } = require('perf_hooks');
const v8 = require('v8');
const express = require('express');
const compression = require('compression');
const path = require('path');
const cors = require('cors');
const axios = require('axios');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const logger = require('./lib/logger');

// ==========================================
// DATABASE CONNECTIONS
// ==========================================
const { connectMongoDB } = require('./lib/mongodb');
connectMongoDB(); // Kết nối MongoDB Atlas ngay khi server khởi động

// ==========================================
// API ROUTES (thực tế — Supabase + MongoDB)
// ==========================================
const { supabaseAdmin } = require('./lib/supabase');
const authRoutes = require('./routes/auth.routes');
const gamificationRoutes = require('./routes/gamification.routes');
const historyRoutes = require('./routes/history.routes');
const playlistsRoutes = require('./routes/playlists.routes');
const movieRoutes = require('./routes/movie.routes');
const paymentRoutes = require('./routes/payment.routes');
const settingsRoutes = require('./routes/settings.routes');
const adminRoutes = require('./routes/admin.routes');
const feedbackRoutes = require('./routes/feedback.routes');
const seoRoutes = require('./routes/seo.routes');
const reelsRoutes = require('./routes/reels.routes');
const notificationRoutes = require('./routes/notification.routes');
const phimNganRoutes = require('./routes/phimNgan.routes');
const phimNganService = require('./lib/phimNgan.service');
const streamRoutes = require('./routes/stream.routes');
const communityRoutes = require('./routes/community.routes');
const liveTvRoutes = require('./routes/liveTv.routes');
const iosAppRoutes = require('./routes/iosApp.routes');
const liveTvService = require('./lib/liveTv.service');
const { submitUrlsToIndexNow, queueUrlsForIndexNow, autoSubmitRecentMovies } = require('./lib/indexnow.service');
const trendsControl = require('./lib/trendsControl');
const { requireAdmin, verifyAdminSessionToken, extractCookieValue } = require('./middleware/adminAuth.middleware');
const tvFleet = require('./lib/tvFleet.service');
const {
    signProxyUrl,
    trustUpstreamHost,
    validateSafeUpstreamUrl,
    originIpShieldMiddleware
} = require('./lib/securityShield');
const upstreamBreaker = require('./lib/upstreamBreaker');
const streamRanker = require('./lib/streamRanker');
const vsmovSubtitleService = require('./lib/vsmovSubtitle.service');

// ==========================================
// 🩺 EVENT-LOOP & MEMORY HEALTH MONITOR (P1-5)
// ==========================================
const SERVER_BOOT_TS = Date.now();
const HEALTH_COLD_BOOT_GRACE_MS = 15000;
let _eventLoopHistogram = null;
try {
    _eventLoopHistogram = monitorEventLoopDelay({ resolution: 20 });
    _eventLoopHistogram.enable();
} catch (_) {
    _eventLoopHistogram = null;
}

let _serverHealthState = {
    p99Ms: 0,
    heapUsedMb: 0,
    heapLimitMb: 0,
    heapRatio: 0,
    rssMb: 0,
    overloaded: false
};

function refreshServerHealthState() {
    try {
        let p99Ms = 0;
        if (_eventLoopHistogram) {
            const p99Ns = Number(_eventLoopHistogram.percentile(99)) || 0;
            if (Number.isFinite(p99Ns) && p99Ns > 0) {
                p99Ms = Math.round((p99Ns / 1e6) * 100) / 100;
            }
            _eventLoopHistogram.reset();
        }
        const mem = process.memoryUsage();
        const heapStats = v8.getHeapStatistics();
        const heapLimitBytes = Number(heapStats && heapStats.heap_size_limit) || (512 * 1024 * 1024);
        const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 100) / 100;
        const heapLimitMb = Math.round((heapLimitBytes / (1024 * 1024)) * 100) / 100;
        const rssMb = Math.round((mem.rss / (1024 * 1024)) * 100) / 100;
        const heapRatio = heapLimitBytes > 0 ? Math.round((mem.heapUsed / heapLimitBytes) * 10000) / 10000 : 0;
        const inColdBoot = (Date.now() - SERVER_BOOT_TS) < HEALTH_COLD_BOOT_GRACE_MS;
        const overloaded = !inColdBoot && (p99Ms > 150 || heapRatio > 0.80);

        _serverHealthState = {
            p99Ms,
            heapUsedMb,
            heapLimitMb,
            heapRatio,
            rssMb,
            overloaded
        };
    } catch (_) {}
}

refreshServerHealthState();
const _serverHealthMonitorTimer = setInterval(refreshServerHealthState, 2000);
if (typeof _serverHealthMonitorTimer.unref === 'function') {
    _serverHealthMonitorTimer.unref();
}
global.getServerHealthState = () => ({ ..._serverHealthState });

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3005;

// 🛡️ LÁ CHẮN CHỐNG QUÉT TRỰC TIẾP IP VPS (Shodan / Censys / FOFA / Bot DDoS)
app.use(originIpShieldMiddleware);

// Socket.IO Setup
const http = require('http');
const https = require('https');

// 🚀 CDN Connection Pool: Tái sử dụng socket TCP/TLS giúp tải phân đoạn video siêu tốc (<15ms TTFB)
const cdnHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 150, maxFreeSockets: 40, timeout: 60000 });
const cdnHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 150, maxFreeSockets: 40, timeout: 60000 });
const m3u8Cache = new Map();
const MAX_M3U8_CACHE_ITEMS = 600;

// 🛡️ Bounded LRU Map Helpers (chống rò rỉ RAM cho các Map cache trên VPS #1)
function boundedMapSet(map, key, value, maxSize) {
    if (map.has(key)) {
        map.delete(key);
    } else if (map.size >= maxSize) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, value);
}

function boundedMapTouch(map, key) {
    if (!map.has(key)) return undefined;
    const val = map.get(key);
    map.delete(key);
    map.set(key, val);
    return val;
}

// ⚡ Shared Circuit Breakers cho upstream chết/chặn IP VPS (ophim 30m, nguonc hard-block 6m / transient 3x -> 105s, tophim 15m)
const OPHIM_CIRCUIT_COOLDOWN_MS = 30 * 60 * 1000;
const NGUONC_BLOCK_COOLDOWN_MS = 6 * 60 * 1000;      // 6 phút cho lỗi chặn cứng (403/410/451/CF HTML)
const NGUONC_TRANSIENT_COOLDOWN_MS = 105 * 1000;     // 105s chỉ sau >= 3 lỗi timeout/5xx liên tiếp
const NGUONC_TRANSIENT_FAILURE_THRESHOLD = 3;

function isOphimCircuitOpen() {
    return upstreamBreaker.isOpen('ophim');
}

function tripOphimCircuit(reason = '') {
    upstreamBreaker.trip('ophim', reason || '404/stopped', OPHIM_CIRCUIT_COOLDOWN_MS);
}

function isNguoncCircuitOpen() {
    return upstreamBreaker.isOpen('nguonc');
}

function tripNguoncCircuit(reason = '', ttlMs = NGUONC_BLOCK_COOLDOWN_MS) {
    upstreamBreaker.trip('nguonc', reason || '403/blocked', ttlMs);
}

function recordNguoncTransientFailure(reason = '') {
    return upstreamBreaker.recordFailure('nguonc', reason || 'timeout/5xx', {
        threshold: NGUONC_TRANSIENT_FAILURE_THRESHOLD,
        ttlMs: NGUONC_TRANSIENT_COOLDOWN_MS,
        windowMs: 60 * 1000
    });
}

function isTophimCircuitOpen() {
    return upstreamBreaker.isOpen('tophim');
}

function tripTophimCircuit(reason = '') {
    upstreamBreaker.trip('tophim', reason || '403/timeout');
}

function isOphimDeadResponse(status, data) {
    if (upstreamBreaker.shouldTripStatus(status) || status === 451) return true;
    if (typeof data === 'string') {
        const lower = data.toLowerCase();
        if (lower.includes('website has been stopped') || lower.includes('404 not found') || lower.includes('<html')) {
            return true;
        }
    }
    return false;
}

function isNguoncBlockedResponse(status, data) {
    const s = Number(status) || 0;
    // Chỉ coi là chặn cứng với 403/410/451 hoặc trang HTML Cloudflare challenge — KHÔNG gộp 5xx thoáng qua vào chặn cứng
    if (s === 403 || s === 410 || s === 451) return true;
    if (typeof data === 'string') {
        const lower = data.toLowerCase();
        if (lower.includes('<html') || lower.includes('just a moment') || lower.includes('cloudflare') || lower.includes('access denied')) {
            return true;
        }
    }
    return false;
}

function isNguoncTransientServerError(status) {
    const s = Number(status) || 0;
    return s === 429 || s >= 500;
}

function isTransientNetworkError(err) {
    if (!err) return false;
    const code = String(err.code || '').toUpperCase();
    const msg = String(err.message || '').toLowerCase();
    return (
        code === 'ECONNABORTED' ||
        code === 'ETIMEDOUT' ||
        code === 'ENOTFOUND' ||
        code === 'ECONNREFUSED' ||
        code === 'ECONNRESET' ||
        msg.includes('timeout') ||
        msg.includes('socket hang up')
    );
}
const { Server } = require('socket.io');
const server = http.createServer({ maxHeaderSize: 65536 }, app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST", "PUT", "DELETE"]
    }
});
app.set('io', io);

// Cross-worker / cross-VPS Socket.IO relay cho Web Announcements (nhận từ tvFleet Redis Pub/Sub)
global.relayWebSystemNotificationFromRedis = function relayWebSystemNotificationFromRedis(msg = {}) {
    try {
        if (!io || !msg || typeof msg !== 'object') return false;
        const eventName = String(msg.eventName || 'SYSTEM_NOTIFICATION').trim();
        const payload = (msg.payload && typeof msg.payload === 'object') ? msg.payload : {};
        if (eventName === 'NEW_NOTIFICATION' && Array.isArray(msg.targetUserIds) && msg.targetUserIds.length > 0) {
            for (const rawUid of msg.targetUserIds) {
                const uid = String(rawUid || '').trim();
                if (!uid) continue;
                io.to(`user:${uid}`).to(`user_${uid}`).emit('NEW_NOTIFICATION', payload);
            }
            return true;
        }
        if (eventName === 'SYSTEM_NOTIFICATION') {
            io.emit('SYSTEM_NOTIFICATION', payload);
            return true;
        }
        return false;
    } catch (err) {
        console.warn('[Socket.io] relayWebSystemNotificationFromRedis warning:', err.message);
        return false;
    }
};

async function verifySocketJwt(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const token = rawToken.replace(/^Bearer\s+/i, '').trim();
    if (!token || token.startsWith('demo_') || token.startsWith('mock-') || token.length < 20) {
        return null;
    }
    try {
        if (!supabaseAdmin || !supabaseAdmin.auth || typeof supabaseAdmin.auth.getUser !== 'function') {
            return null;
        }
        const authRes = await Promise.race([
            Promise.resolve(supabaseAdmin.auth.getUser(token)).catch(() => null),
            new Promise((resolve) => {
                const t = setTimeout(() => resolve(null), 2500);
                if (typeof t.unref === 'function') t.unref();
            })
        ]);
        if (authRes && !authRes.error && authRes.data && authRes.data.user && authRes.data.user.id) {
            return String(authRes.data.user.id);
        }
    } catch (_) {}
    return null;
}

// Authenticate Socket.IO handshake JWT if provided
io.use(async (socket, next) => {
    try {
        const authToken =
            (socket.handshake && socket.handshake.auth && socket.handshake.auth.token) ||
            (socket.handshake && socket.handshake.headers && socket.handshake.headers.authorization) ||
            (socket.handshake && socket.handshake.query && socket.handshake.query.token) ||
            '';

        if (!authToken) {
            // Allow anonymous connection (e.g., SYSTEM_NOTIFICATION or deferred join_user_room({ token }))
            return next();
        }

        const verifiedUid = await verifySocketJwt(String(authToken));
        if (!verifiedUid) {
            return next(new Error('AUTH_TOKEN_INVALID'));
        }
        socket.userId = verifiedUid;
        return next();
    } catch (_) {
        return next(new Error('AUTH_ERROR'));
    }
});

io.on('connection', (socket) => {
    if (socket.userId) {
        socket.join(`user:${socket.userId}`);
        socket.join(`user_${socket.userId}`);
        socket.emit('auth_ok', { userId: socket.userId });
    }

    socket.on('join_user_room', async (payload, ack) => {
        const respond = typeof ack === 'function' ? ack : () => {};
        try {
            let requestedUserId = '';
            let providedToken = '';
            if (typeof payload === 'string') {
                requestedUserId = payload.trim();
            } else if (payload && typeof payload === 'object') {
                requestedUserId = String(payload.userId || payload.id || '').trim();
                providedToken = String(payload.token || '').trim();
            }

            if (providedToken) {
                const verifiedUid = await verifySocketJwt(providedToken);
                if (!verifiedUid) {
                    socket.emit('room_error', { code: 'UNAUTHORIZED', message: 'Invalid or expired token' });
                    return respond({ ok: false, error: 'UNAUTHORIZED' });
                }
                if (socket.userId && socket.userId !== verifiedUid) {
                    socket.leave(`user:${socket.userId}`);
                    socket.leave(`user_${socket.userId}`);
                }
                socket.userId = verifiedUid;
            }

            if (!socket.userId) {
                socket.emit('room_error', { code: 'UNAUTHORIZED', message: 'Authentication required' });
                return respond({ ok: false, error: 'UNAUTHORIZED' });
            }

            // Strictly block joining another user's private room
            if (requestedUserId && requestedUserId !== socket.userId) {
                socket.emit('room_error', { code: 'FORBIDDEN', message: 'Cannot join another user room' });
                return respond({ ok: false, error: 'FORBIDDEN' });
            }

            socket.join(`user:${socket.userId}`);
            socket.join(`user_${socket.userId}`);
            return respond({ ok: true, userId: socket.userId });
        } catch (_) {
            return respond({ ok: false, error: 'INTERNAL_ERROR' });
        }
    });
});

// Secure private-room realtime user update emitter (NO global PII broadcast!)
function emitUserRealtimeUpdate(userId, payload = {}) {
    if (!userId) return false;
    const uid = String(userId).trim();
    if (!uid) return false;
    try {
        const safePayload = (payload && typeof payload === 'object') ? { ...payload } : {};
        safePayload.userId = uid;
        safePayload.ts = Date.now();
        io.to(`user:${uid}`).emit('USER_UPDATE', safePayload);
        return true;
    } catch (err) {
        console.warn('[Socket.io] emitUserRealtimeUpdate warning:', err.message);
        return false;
    }
}
global.emitUserRealtimeUpdate = emitUserRealtimeUpdate;

// Safe, optional cross-instance Supabase Realtime listener for public.profiles UPDATEs
let crossInstanceProfileChannel = null;
let crossInstanceRealtimeWarned = false;

function initCrossInstanceProfileRealtime() {
    try {
        if (crossInstanceProfileChannel) return;
        if (!supabaseAdmin || typeof supabaseAdmin.channel !== 'function') {
            if (!crossInstanceRealtimeWarned) {
                crossInstanceRealtimeWarned = true;
                console.warn('[RealtimeBridge] supabaseAdmin.channel unavailable — cross-instance profile sync disabled.');
            }
            return;
        }

        const channel = supabaseAdmin
            .channel('aphim-profiles-sync')
            .on(
                'postgres_changes',
                { event: 'UPDATE', schema: 'public', table: 'profiles' },
                (payload) => {
                    try {
                        const row = (payload && payload.new) || (payload && payload.old) || null;
                        const uid = row && row.id ? String(row.id).trim() : '';
                        if (!uid) return;

                        if (typeof global.clearUserProfileCache === 'function') {
                            global.clearUserProfileCache(uid);
                        }
                        if (typeof global.invalidateAuthTokenCache === 'function') {
                            global.invalidateAuthTokenCache(uid);
                        }
                        if (typeof global.clearCommentProfileCache === 'function') {
                            global.clearCommentProfileCache(uid);
                        }
                        if (typeof global.invalidateCommunityHubCache === 'function') {
                            global.invalidateCommunityHubCache();
                        }
                        if (typeof global.invalidateHomeShowcaseCommentsCache === 'function') {
                            global.invalidateHomeShowcaseCommentsCache();
                        }
                        if (typeof global.clearLeaderboardMetaCache === 'function') {
                            global.clearLeaderboardMetaCache();
                        }

                        emitUserRealtimeUpdate(uid, {
                            type: 'profile_updated',
                            source: 'postgres_changes',
                            name: row.name,
                            avatar: row.avatar_url,
                            equippedFrame: row.equipped_frame,
                            equippedBanner: row.equipped_banner,
                            profileCover: row.profile_cover,
                            role: row.role,
                            xu: row.xu,
                            coins: row.xu,
                            xp: row.xp,
                            level: row.level
                        });
                    } catch (_) {}
                }
            );

        crossInstanceProfileChannel = channel;
        channel.subscribe((status, err) => {
            if (status === 'SUBSCRIBED') {
                console.log('⚡ [RealtimeBridge] Subscribed to Supabase public.profiles postgres_changes.');
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                if (!crossInstanceRealtimeWarned) {
                    crossInstanceRealtimeWarned = true;
                    console.warn(
                        `[RealtimeBridge] Supabase profiles realtime inactive (${status})${err && err.message ? ': ' + err.message : ''}. Falling back to API/Socket sync.`
                    );
                }
            }
        });
    } catch (err) {
        if (!crossInstanceRealtimeWarned) {
            crossInstanceRealtimeWarned = true;
            console.warn('[RealtimeBridge] Failed to initialize cross-instance profiles realtime:', err.message);
        }
    }
}

// Middleware
// 0. Ghi Log mọi Request (Bỏ qua static files, assets và các endpoint polling nhẹ để không spam log)
const REQUEST_LOG_SENSITIVE_QUERY_RE = /([?&](?:token|access_token|refresh_token|sig|s|code|key|pin|password)=)[^&\s#]*/gi;
function scrubRequestUrlForLog(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return '';
    if (!rawUrl.includes('?')) return rawUrl;
    return rawUrl.replace(REQUEST_LOG_SENSITIVE_QUERY_RE, '$1[REDACTED]');
}

app.use((req, res, next) => {
    const reqPath = req.path || '';
    const isStaticAsset = /\.(css|js|woff2|woff|ttf|png|jpg|jpeg|webp|svg|ico|json|map|ts|m4s|m3u8|vtt)$/i.test(reqPath) ||
        reqPath.startsWith('/css/') ||
        reqPath.startsWith('/js/') ||
        reqPath.startsWith('/images/') ||
        reqPath.startsWith('/assets/') ||
        reqPath.startsWith('/api/notifications') ||
        reqPath.startsWith('/api/health') ||
        reqPath.startsWith('/api/proxy/media') ||
        reqPath.startsWith('/api/proxy/m3u8') ||
        reqPath.startsWith('/api/bilingual/media') ||
        reqPath.startsWith('/api/bilingual/m3u8') ||
        reqPath.startsWith('/api/stream/') ||
        reqPath.startsWith('/api/proxy/vtt') ||
        reqPath.startsWith('/api/bilingual/vtt') ||
        reqPath.startsWith('/api/vidsrc/hls') ||
        reqPath.startsWith('/phim-ngan/proxy-hls') ||
        reqPath.startsWith('/phim-ngan/stream') ||
        reqPath.startsWith('/phim-ngan/assets/poster') ||
        reqPath.startsWith('/phim-ngan/poster') ||
        reqPath.startsWith('/phim-ngan/subtitle') ||
        reqPath.startsWith('/phim-ngan/subtitles') ||
        reqPath.startsWith('/phim-ngan/api/') ||
        reqPath.startsWith('/phim-ngan/detail/') ||
        reqPath.startsWith('/api/phim-ngan/proxy-hls') ||
        reqPath.startsWith('/api/phim-ngan/stream') ||
        reqPath.startsWith('/api/phim-ngan/subtitle') ||
        reqPath.startsWith('/api/reels/track-interaction') ||
        reqPath.startsWith('/api/reels/instant-suggest') ||
        reqPath.startsWith('/api/reels/feed');

    if (!isStaticAsset) {
        logger.info(`${req.method} ${scrubRequestUrlForLog(req.url)}`, { ip: req.ip });
    }
    next();
});

// ⚡ Compression Middleware (Gzip & Deflate: giảm 75% kích thước CSS/JS/HTML/JSON)
app.use(compression({
    level: 6,
    threshold: 1024,
    filter: (req, res) => {
        if (req.headers['x-no-compression']) return false;
        // Không nén luồng SSE hoặc phân đoạn video nhị phân (tránh gzip buffer làm treo SSE hoặc tăng độ trễ phát phim)
        const reqPath = String(req.path || '');
        const accept = String(req.headers.accept || '');
        const ct = String(res.getHeader('Content-Type') || '').toLowerCase();
        if (
            reqPath === '/api/admin/tv/stream' ||
            reqPath === '/api/tv/stream' ||
            reqPath.startsWith('/api/proxy/media') ||
            reqPath.startsWith('/api/bilingual/media') ||
            reqPath.startsWith('/api/stream/') ||
            reqPath.startsWith('/phim-ngan/proxy-hls') ||
            reqPath.startsWith('/phim-ngan/stream') ||
            reqPath.startsWith('/phim-ngan/assets/poster') ||
            reqPath.startsWith('/phim-ngan/poster') ||
            reqPath.startsWith('/api/phim-ngan/proxy-hls') ||
            reqPath.startsWith('/api/phim-ngan/stream') ||
            accept.includes('text/event-stream') ||
            ct.includes('text/event-stream') ||
            ct.startsWith('video/') ||
            ct.startsWith('audio/') ||
            ct.startsWith('application/octet-stream')
        ) {
            return false;
        }
        return compression.filter(req, res);
    }
}));

// 1. Cấu hình Helmet (Bảo mật HTTP Headers)
app.use(helmet({
    contentSecurityPolicy: false, // Tắt CSP tạm thời để không block ảnh/phim từ CDN
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false, // Cho phép ảnh/icon PWA tải liên nguồn không bị NotSameOrigin
    crossOriginOpenerPolicy: false,
}));
app.disable('x-powered-by');

// 🛡️ Enterprise Security Headers & Anti-Clickjacking for Admin Area
const ADMIN_SECRET_PATH = '/aphim-quan-tri-2026';
const TV_NODE_ROLE = String(process.env.TV_NODE_ROLE || 'primary').trim().toLowerCase() || 'primary';
const IS_TV_API_NODE = TV_NODE_ROLE === 'tv-api';

if (IS_TV_API_NODE) {
    app.use((req, res, next) => {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        const reqPath = req.path || '/';
        if (reqPath === '/robots.txt') {
            return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
        }
        if (reqPath === '/') {
            return res.json({
                success: true,
                service: 'APhim Smart TV API Gateway',
                role: 'tv-api',
                status: 'online',
                timestamp: new Date().toISOString()
            });
        }
        if (reqPath.startsWith(ADMIN_SECRET_PATH) || reqPath.startsWith('/admin') || reqPath.startsWith('/api/admin')) {
            return res.status(404).json({ success: false, error: 'Not available on TV API gateway node' });
        }
        return next();
    });
}

app.use([ADMIN_SECRET_PATH, '/admin', '/api/admin'], (req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.path.includes('/login') || req.originalUrl.startsWith('/api/admin/login')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    } else if (req.baseUrl === ADMIN_SECRET_PATH) {
        res.setHeader('Cache-Control', 'private, no-cache');
    }
    next();
});

// 🌐 Đảm bảo tất cả phản hồi HTML/JS/CSS đều khai báo charset UTF-8 (tránh chữ tiếng Việt bị vỡ)
app.use((req, res, next) => {
    const originalSend = res.send;
    res.send = function (body) {
        const ct = res.getHeader('Content-Type') || '';
        const ctStr = String(ct);
        if ((ctStr.startsWith('text/html') || ctStr.startsWith('application/javascript') || ctStr.startsWith('text/css')) && !ctStr.includes('charset=')) {
            res.setHeader('Content-Type', ct + '; charset=utf-8');
        }
        return originalSend.call(this, body);
    };
    next();
});

// 🚀 Cloudflare Edge Cache Helpers cho các trang Public HTML (ZERO Set-Cookie)
function setPublicEdgeCache(res, { browserSec = 300, edgeSec = 900, swrSec = 3600 } = {}) {
    res.setHeader('Cache-Control', `public, max-age=${browserSec}, s-maxage=${edgeSec}, stale-while-revalidate=${swrSec}`);
    res.setHeader('CDN-Cache-Control', `public, max-age=${edgeSec}, stale-while-revalidate=${swrSec}`);
    res.setHeader('Cloudflare-CDN-Cache-Control', `public, max-age=${edgeSec}, stale-while-revalidate=${swrSec}`);
    res.setHeader('Vary', 'Accept-Encoding');
}

function clearPublicEdgeCache(res) {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
}

// ⚡ Đọc phiên bản asset hiện hành 1 lần lúc khởi động (khớp 100% giữa Link Early Hints, views/watch.ejs và window.__WATCH_ASSETS__)
function loadBootAssetVersions() {
    const defaults = {
        headerShellCssHref: '/css/header-shell.css?v=20261217h1',
        watchCss: '20261217t1',
        watchInlineCss: '20261212seo',
        watchJs: '20261217prewarm1',
        hlsJs: '1.5.20',
        earlyJs: '20261129a'
    };
    try {
        const headPath = path.join(__dirname, 'views', 'partials', 'head.ejs');
        const headerPath = path.join(__dirname, 'views', 'partials', 'header.ejs');
        const headSrc = (fs.existsSync(headPath) ? fs.readFileSync(headPath, 'utf8') : '') + '\n' +
            (fs.existsSync(headerPath) ? fs.readFileSync(headerPath, 'utf8') : '');
        const hdrMatch = headSrc.match(/href="(\/css\/header-shell\.css(?:\?v=[^"]+)?)"/i);
        if (hdrMatch && hdrMatch[1]) defaults.headerShellCssHref = hdrMatch[1];
    } catch (_) {}
    try {
        const watchPath = path.join(__dirname, 'views', 'watch.ejs');
        if (fs.existsSync(watchPath)) {
            const watchSrc = fs.readFileSync(watchPath, 'utf8');
            const mCss = watchSrc.match(/\/css\/watch-page\.css\?v=([^"'\s>]+)/i);
            const mInl = watchSrc.match(/\/css\/watch-inline-extracted\.css\?v=([^"'\s>]+)/i);
            const mJs = watchSrc.match(/\/js\/watch\.js\?v=([^"'\s>]+)/i);
            const mHls = watchSrc.match(/\/js\/hls\.min\.js\?v=([^"'\s>]+)/i);
            const mEarly = watchSrc.match(/\/js\/watch-early-render\.js\?v=([^"'\s>]+)/i);
            if (mCss && mCss[1]) defaults.watchCss = mCss[1];
            if (mInl && mInl[1]) defaults.watchInlineCss = mInl[1];
            if (mJs && mJs[1]) defaults.watchJs = mJs[1];
            if (mHls && mHls[1]) defaults.hlsJs = mHls[1];
            if (mEarly && mEarly[1]) defaults.earlyJs = mEarly[1];
        }
    } catch (_) {}
    return defaults;
}
const BOOT_ASSET_VERSIONS = loadBootAssetVersions();
const WATCH_ASSET_VERSIONS = Object.freeze({
    watchCss: BOOT_ASSET_VERSIONS.watchCss,
    watchInlineCss: BOOT_ASSET_VERSIONS.watchInlineCss,
    watchJs: BOOT_ASSET_VERSIONS.watchJs,
    hlsJs: BOOT_ASSET_VERSIONS.hlsJs,
    earlyJs: BOOT_ASSET_VERSIONS.earlyJs
});

// ⚡ HTTP Link Early Hints (Cloudflare tự nâng cấp thành 103 Early Hints để tải CSS & mở TLS sớm)
function setEarlyHintsLinks(res, extraPreconnects = []) {
    try {
        const links = [
            `<${BOOT_ASSET_VERSIONS.headerShellCssHref}>; rel=preload; as=style`,
            '<https://phimimg.com>; rel=preconnect; crossorigin'
        ];
        const seen = new Set(['https://phimimg.com']);
        for (const rawOrigin of (Array.isArray(extraPreconnects) ? extraPreconnects : [])) {
            const clean = String(rawOrigin || '').trim().replace(/\/+$/, '');
            if (!clean || !/^https:\/\//i.test(clean) || seen.has(clean)) continue;
            seen.add(clean);
            links.push(`<${clean}>; rel=preconnect; crossorigin`);
        }
        res.setHeader('Link', links.join(', '));
    } catch (_) {}
}

// ⚡ Phân loại bodyPageClass cho tất cả route SSR (dùng chung cho light-mode.css & header-shell.css, thay thế :has())
function resolveBodyPageClass(reqPath = '/') {
    const p = String(reqPath || '/').toLowerCase();
    if (p === '/' || p === '/index.html') return 'page-home has-desktop-hero';
    if (p.startsWith('/phim-ngan')) return 'page-shorts';
    if (p.startsWith('/reels')) return 'page-reels';
    if (p.startsWith('/xem-tv')) return 'page-live-tv';
    if (p.startsWith('/xem-phim')) return 'page-watch';
    if (p.startsWith('/phim/')) return 'page-detail';
    if (p.startsWith('/profile') || p.startsWith('/tai-khoan')) return 'page-profile';
    if (
        p.startsWith('/danh-sach') || p.startsWith('/the-loai') || p.startsWith('/quoc-gia') ||
        p.startsWith('/search') || p.startsWith('/tim-kiem') || p.startsWith('/nam-phat-hanh') ||
        p.startsWith('/chu-de') || p.startsWith('/az-list') || p.startsWith('/tat-ca') ||
        p.startsWith('/phim-bo') || p.startsWith('/phim-le') || p.startsWith('/phim-chieu-rap') ||
        p.startsWith('/phim-moi-cap-nhat') || p.startsWith('/phim-hot') || p.startsWith('/phim-thuyet-minh') ||
        p.startsWith('/phim-long-tieng') || p.startsWith('/phim-vietsub') || p.startsWith('/hoat-hinh') ||
        p.startsWith('/tv-shows') || p.startsWith('/phim-song-ngu') || p.startsWith('/subteam')
    ) {
        return 'page-listing';
    }
    return '';
}

// ⚡ Pre-compress HTML payload (Brotli quality 4 + Gzip level 6) để phục vụ < 1ms với 0% CPU nén lặp lại
function buildPrecompressedHtmlEntry(html, lastModified = null) {
    const htmlStr = String(html || '');
    const rawBuf = Buffer.from(htmlStr, 'utf8');
    let etag = '';
    try {
        const hash = require('crypto').createHash('sha1').update(rawBuf).digest('hex').slice(0, 16);
        etag = `W/"html-${rawBuf.length.toString(16)}-${hash}"`;
    } catch (_) {
        etag = `W/"html-${rawBuf.length.toString(16)}-${Date.now().toString(16)}"`;
    }
    let brBuf = null;
    let gzipBuf = null;
    try {
        brBuf = zlib.brotliCompressSync(rawBuf, {
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 }
        });
    } catch (_) {}
    try {
        gzipBuf = zlib.gzipSync(rawBuf, { level: 6 });
    } catch (_) {}
    return {
        html: htmlStr,
        rawBuf,
        brBuf,
        gzipBuf,
        etag,
        ts: Date.now(),
        lastModified: lastModified || new Date().toUTCString()
    };
}

function sendPrecompressedHtml(req, res, entry) {
    if (!entry || !entry.html) return res.status(500).send('Lỗi tải trang');
    if (!entry.etag) {
        try {
            const hash = require('crypto').createHash('sha1').update(entry.html, 'utf8').digest('hex').slice(0, 16);
            entry.etag = `W/"html-${Buffer.byteLength(entry.html, 'utf8').toString(16)}-${hash}"`;
        } catch (_) {
            entry.etag = `W/"html-${entry.html.length.toString(16)}-${(entry.ts || 0).toString(16)}"`;
        }
    }
    const acceptEnc = String(req.headers['accept-encoding'] || '').toLowerCase();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Vary', 'Accept-Encoding');
    if (entry.etag) res.setHeader('ETag', entry.etag);
    if (entry.lastModified) res.setHeader('Last-Modified', entry.lastModified);

    const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
    if (entry.etag && ifNoneMatch) {
        const normalizedEntry = entry.etag.replace(/^W\//, '');
        const matched = ifNoneMatch.split(',').some((tag) => {
            const t = tag.trim();
            return t === '*' || t === entry.etag || t.replace(/^W\//, '') === normalizedEntry;
        });
        if (matched) {
            return res.status(304).end();
        }
    }

    if (acceptEnc.includes('br') && entry.brBuf) {
        res.setHeader('Content-Encoding', 'br');
        res.setHeader('Content-Length', entry.brBuf.length);
        return res.status(200).end(entry.brBuf);
    }
    if (acceptEnc.includes('gzip') && entry.gzipBuf) {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', entry.gzipBuf.length);
        return res.status(200).end(entry.gzipBuf);
    }
    const rawBuf = entry.rawBuf || Buffer.from(entry.html, 'utf8');
    res.setHeader('Content-Length', rawBuf.length);
    return res.status(200).end(rawBuf);
}

// ⚡ RAM SWR HTML Cache (60s tươi / 10 phút stale) cho /reels và /phim-ngan hub mặc định
const SSR_HUB_CACHE_FRESH_MS = 60 * 1000;
const SSR_HUB_CACHE_STALE_MS = 10 * 60 * 1000;
const _ssrHubHtmlCache = new Map();
const _ssrHubRefreshInFlight = new Set();

function triggerLoopbackHubRefresh(targetUrl, cacheKey) {
    if (_ssrHubRefreshInFlight.has(cacheKey)) return;
    _ssrHubRefreshInFlight.add(cacheKey);
    const req = http.get(
        {
            hostname: '127.0.0.1',
            port: PORT,
            path: targetUrl,
            headers: {
                'Host': 'localhost',
                'x-aphim-swr-refresh': '1',
                'Accept-Encoding': 'identity'
            },
            timeout: 8000
        },
        (resp) => {
            resp.resume();
            resp.on('end', () => { _ssrHubRefreshInFlight.delete(cacheKey); });
        }
    );
    req.on('error', () => { _ssrHubRefreshInFlight.delete(cacheKey); });
    req.on('timeout', () => { req.destroy(); _ssrHubRefreshInFlight.delete(cacheKey); });
}

function createHubHtmlSwrMiddleware(hubName) {
    return (req, res, next) => {
        if (req.method !== 'GET') return next();
        const normPath = String(req.path || '/').replace(/\/+$/, '') || '/';
        const isRootHub = normPath === '/';
        const isPhimNganSubHub = hubName === 'phim-ngan' && (normPath === '/de-xuat' || normPath === '/tim-kiem');
        if (!isRootHub && !isPhimNganSubHub) {
            if (req.accepts && req.accepts('html')) {
                setEarlyHintsLinks(res);
            }
            return next();
        }

        const q = req.query || {};
        const cookieStr = String(req.headers.cookie || '');
        let cacheable = false;
        let cacheKey = '';

        if (hubName === 'reels') {
            const hasFilter = Boolean(q.q || q.genre || q.country || q.filter || q.list || q.interests || q.watched || (q.page && String(q.page) !== '1'));
            const hasPersonalCookie = cookieStr.includes('aphim_user_interests=') || cookieStr.includes('aphim_watched_reels=');
            const rawTab = String(q.tab || 'review').toLowerCase();
            const tab = (rawTab === 'reel' || rawTab === 'for-you') ? 'reel' : 'review';
            cacheable = !hasFilter && !hasPersonalCookie;
            cacheKey = `reels:${tab}`;
        } else if (hubName === 'phim-ngan') {
            cacheable = Object.keys(q).length === 0;
            if (normPath === '/de-xuat') cacheKey = 'phim-ngan:de-xuat';
            else if (normPath === '/tim-kiem') cacheKey = 'phim-ngan:tim-kiem';
            else cacheKey = 'phim-ngan:home';
        } else if (hubName === 'live-tv') {
            cacheable = Object.keys(q).length === 0;
            cacheKey = 'live-tv:home';
        }

        setEarlyHintsLinks(res);

        if (!cacheable) return next();

        if (cacheKey === 'phim-ngan:tim-kiem') {
            res.setHeader('X-Robots-Tag', 'noindex, follow');
            setPublicEdgeCache(res, { browserSec: 30, edgeSec: 120, swrSec: 300 });
        } else {
            setPublicEdgeCache(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
        }

        const isInternalRefresh = req.headers['x-aphim-swr-refresh'] === '1' &&
            (req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1');
        const cached = _ssrHubHtmlCache.get(cacheKey);

        if (!isInternalRefresh && cached) {
            const age = Date.now() - cached.ts;
            if (age < SSR_HUB_CACHE_FRESH_MS) {
                res.setHeader('X-SSR-Cache', 'HIT');
                return sendPrecompressedHtml(req, res, cached);
            }
            if (age < SSR_HUB_CACHE_STALE_MS) {
                res.setHeader('X-SSR-Cache', 'STALE');
                triggerLoopbackHubRefresh(req.originalUrl, cacheKey);
                return sendPrecompressedHtml(req, res, cached);
            }
        }

        const origSend = res.send;
        res.send = function (body) {
            res.send = origSend;
            if (res.statusCode === 200 && typeof body === 'string' && body.length > 2000 && body.includes('<html')) {
                const entry = buildPrecompressedHtmlEntry(body);
                _ssrHubHtmlCache.set(cacheKey, entry);
                if (cacheKey === 'phim-ngan:tim-kiem') {
                    res.setHeader('X-Robots-Tag', 'noindex, follow');
                    setPublicEdgeCache(res, { browserSec: 30, edgeSec: 120, swrSec: 300 });
                } else {
                    setPublicEdgeCache(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
                }
                setEarlyHintsLinks(res);
                res.setHeader('X-SSR-Cache', isInternalRefresh ? 'REFRESH' : 'MISS');
                if (isInternalRefresh) {
                    return origSend.call(this, 'ok');
                }
                return sendPrecompressedHtml(req, res, entry);
            }
            return origSend.call(this, body);
        };
        return next();
    };
}

if (typeof phimNganService.onIndexReloaded === 'function') {
    phimNganService.onIndexReloaded(() => {
        for (const k of _ssrHubHtmlCache.keys()) {
            if (k.startsWith('phim-ngan:')) _ssrHubHtmlCache.delete(k);
        }
        if (typeof seoRoutes.invalidatePhimNganSitemap === 'function') {
            seoRoutes.invalidatePhimNganSitemap();
        }
    });
}

// 🚀 Dynamic SEO Sitemaps & Robots.txt
app.use('/', seoRoutes);

// ⚡ Externalized Bilingual Slugs Script (thay thế 37.7 KB inline dump trong <head>, CDN Edge Cache 24h)
let _bilingualJsCache = { key: '', body: '', etag: '' };
app.get('/js/bilingual-slugs.js', (req, res) => {
    try {
        const slugSet = getBilingualSlugSet();
        const cacheKey = `${slugSet.size}:${_bilingualCatalogMtimeMs || 0}`;
        if (_bilingualJsCache.key !== cacheKey || !_bilingualJsCache.body) {
            const crypto = require('crypto');
            const arr = Array.from(slugSet);
            const body = `window.__BILINGUAL_SLUGS__=new Set(${JSON.stringify(arr).replace(/</g, '\\u003c')});`;
            const hash = crypto.createHash('sha1').update(body).digest('hex').slice(0, 16);
            _bilingualJsCache = { key: cacheKey, body, etag: `"bl-${hash}"` };
        }
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
        res.setHeader('CDN-Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
        res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('ETag', _bilingualJsCache.etag);
        if (req.headers['if-none-match'] === _bilingualJsCache.etag) {
            return res.status(304).end();
        }
        return res.status(200).send(_bilingualJsCache.body);
    } catch (_) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
        return res.status(200).send('window.__BILINGUAL_SLUGS__=new Set();');
    }
});

// 🚀 Serve static assets with Smart HTTP Caching (Cache-Control & ETag)
app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: '7d',
    etag: true,
    lastModified: true,
    setHeaders: (res, filePath) => {
        const baseName = path.basename(String(filePath || '')).toLowerCase();
        if (baseName === 'service-worker.js' || baseName === 'sw.js') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('CDN-Cache-Control', 'no-store');
            res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
            res.setHeader('Pragma', 'no-cache');
            return;
        }
        if (/\.(css|js|woff2|woff|ttf|png|jpg|jpeg|webp|svg|ico)$/i.test(filePath)) {
            const req = res.req;
            const hasVersionQuery = Boolean(
                (req && req.query && req.query.v) ||
                (req && typeof req.url === 'string' && /[?&]v=[^&]+/.test(req.url))
            );
            res.setHeader(
                'Cache-Control',
                hasVersionQuery
                    ? 'public, max-age=604800, stale-while-revalidate=86400, immutable'
                    : 'public, max-age=604800, stale-while-revalidate=86400'
            );
        }
    }
}));

// ⚡ Smart Poster Proxy: Chặn đứng lỗi 404 cho các đường dẫn poster narto dạng /assets/poster/:file
app.get(['/assets/poster/:file', '/poster/:file'], async (req, res) => {
    const file = req.params.file;
    const fallbackImg = path.join(__dirname, 'public', 'images', 'avatar-default.png');
    if (!file || !/^[a-zA-Z0-9._-]+$/.test(file)) {
        return res.sendFile(fallbackImg);
    }
    const cdnUrl = `https://img.nartodrama-api.online/poster/${encodeURIComponent(file)}`;
    try {
        const upstream = await axios.get(cdnUrl, {
            responseType: 'stream',
            httpAgent: cdnHttpAgent,
            httpsAgent: cdnHttpsAgent,
            timeout: 5000,
            maxRedirects: 2,
            validateStatus: s => s >= 200 && s < 300
        });
        res.setHeader('Content-Type', upstream.headers['content-type'] || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=604800');
        const stream = upstream.data;
        const cleanup = () => {
            try { stream.destroy(); } catch (_) {}
        };
        res.once('close', cleanup);
        req.once('aborted', cleanup);
        stream.once('error', () => {
            cleanup();
            if (!res.headersSent) {
                res.setHeader('Cache-Control', 'public, max-age=86400');
                res.sendFile(fallbackImg);
            } else if (!res.writableEnded) {
                res.end();
            }
        });
        stream.pipe(res);
    } catch (e) {
        if (!res.headersSent) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
            res.sendFile(fallbackImg);
        }
    }
});

// 2. Cấu hình Rate Limiter (Chống Spam / DDoS — dùng đúng IP thật sau Cloudflare + Nginx)
const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 phút
    max: 5000, // Giới hạn 5000 requests / 15 phút
    message: { status: false, message: 'Quá nhiều yêu cầu từ IP của bạn, vui lòng thử lại sau 15 phút.' },
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
        const rawIp = tvFleet.extractClientIp(req) || req.ip || '127.0.0.1';
        return typeof ipKeyGenerator === 'function' ? ipKeyGenerator(rawIp) : rawIp;
    },
    validate: { keyGeneratorIpFallback: false, xForwardedForHeader: false },
    skip: (req) => {
        const reqPath = req.path || '';
        // Bỏ qua rate limit cho các luồng phân đoạn video/HLS/phụ đề tần suất cao (tránh 429 cho IP CGNAT / Wi-Fi chung)
        if (
            reqPath.startsWith('/api/proxy/media') ||
            reqPath.startsWith('/api/proxy/m3u8') ||
            reqPath.startsWith('/api/bilingual/media') ||
            reqPath.startsWith('/api/bilingual/m3u8') ||
            reqPath.startsWith('/api/stream/') ||
            reqPath.startsWith('/api/proxy/vtt') ||
            reqPath.startsWith('/api/bilingual/vtt') ||
            reqPath.startsWith('/api/vidsrc/hls') ||
            reqPath.startsWith('/phim-ngan/proxy-hls') ||
            reqPath.startsWith('/phim-ngan/stream') ||
            reqPath.startsWith('/phim-ngan/assets/poster') ||
            reqPath.startsWith('/phim-ngan/poster') ||
            reqPath.startsWith('/phim-ngan/subtitle') ||
            reqPath.startsWith('/phim-ngan/subtitles') ||
            reqPath.startsWith('/api/phim-ngan/proxy-hls') ||
            reqPath.startsWith('/api/phim-ngan/stream') ||
            reqPath.startsWith('/api/phim-ngan/subtitle') ||
            reqPath.startsWith('/api/phim-ngan/subtitles')
        ) {
            return true;
        }
        // Tự động bỏ qua rate limit trên localhost / môi trường test nội bộ
        const host = req.hostname || '';
        const ip = tvFleet.extractClientIp(req) || req.ip || req.connection?.remoteAddress || '';
        return host === 'localhost' || host === '127.0.0.1' || ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    }
});
app.use(globalLimiter);



const CORS_STATIC_ALLOWED_ORIGINS = new Set([
    'https://aphim.store',
    'https://www.aphim.store',
    'https://tv.aphim.store',
    'https://tv-api.aphim.store',
    'capacitor://localhost',
    'ionic://localhost',
    'file://',
    'null'
]);

const CORS_ENV_ALLOWED_ORIGINS = new Set(
    String(process.env.CORS_ALLOWED_ORIGINS || '')
        .split(',')
        .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
        .filter(Boolean)
);

function isAllowedCorsOrigin(rawOrigin) {
    // Cho phép request không có Origin header (server-to-server, curl, native apps)
    if (!rawOrigin) return true;
    const origin = String(rawOrigin).trim();
    if (!origin) return true;
    const normalized = origin.replace(/\/+$/, '').toLowerCase();

    if (origin === 'file://' || normalized === 'file:' || normalized === 'null') return true;
    if (CORS_STATIC_ALLOWED_ORIGINS.has(normalized) || CORS_ENV_ALLOWED_ORIGINS.has(normalized)) return true;

    // Cho phép mọi subdomain https://*.aphim.store
    if (/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+aphim\.store$/i.test(normalized)) {
        return true;
    }

    // Cho phép preview URL của Cloudflare Pages (*.pages.dev)
    if (/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+pages\.dev$/i.test(normalized)) {
        return true;
    }

    // Cho phép http/https localhost & 127.0.0.1 (dev + Capacitor Android WebView)
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i.test(normalized)) {
        return true;
    }

    return false;
}

app.use(cors({
    origin: (origin, callback) => {
        if (isAllowedCorsOrigin(origin)) {
            return callback(null, true);
        }
        return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
        'Content-Type',
        'Authorization',
        'If-None-Match',
        'If-Range',
        'Accept-Ranges',
        'Cache-Control',
        'X-Requested-With',
        'Range',
        'x-tv-id',
        'x-tv-device-id',
        'x-tv-hardware-id',
        'x-tv-app-build',
        'x-tv-app-version'
    ],
    exposedHeaders: ['ETag', 'Content-Range', 'Content-Length', 'Accept-Ranges']
}));

// P1-4: Scoped body limits — strict 32kb cho /api/tv, 100mb chỉ cho Admin & Upload, mặc định toàn cục 2mb chống OOM
app.use('/api/tv', express.json({ limit: '32kb' }), express.urlencoded({ extended: true, limit: '32kb' }));

const largePayloadJsonParser = express.json({ limit: '100mb' });
const largePayloadUrlEncodedParser = express.urlencoded({ extended: true, limit: '100mb' });
app.use(
    [
        '/api/admin',
        '/api/settings/upload-interest-image',
        '/api/settings/desktop-hero-showcase',
        '/api/settings/desktop-interests',
        '/api/settings/mobile-3d-showcase',
        '/api/upload',
        '/api/r2'
    ],
    largePayloadJsonParser,
    largePayloadUrlEncodedParser
);

const profileMediaJsonParser = express.json({ limit: '16mb' });
const profileMediaUrlEncodedParser = express.urlencoded({ extended: true, limit: '16mb' });
app.use(
    ['/api/auth/profile', '/api/auth/updatedetails'],
    profileMediaJsonParser,
    profileMediaUrlEncodedParser
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Safe JSON error handler for body-parser errors (413 Payload Too Large, malformed JSON, etc.)
app.use((err, req, res, next) => {
    if (err && req.path.startsWith('/api/')) {
        const status = err.status || err.statusCode || 400;
        let message = err.message || 'Dữ liệu gửi lên không hợp lệ';
        if (status === 413 || err.type === 'entity.too.large') {
            message = 'Dung lượng tải lên vượt quá giới hạn cho phép. Vui lòng giảm kích thước ảnh hoặc chọn ảnh nhẹ hơn.';
        }
        return res.status(status).json({ success: false, error: message });
    }
    next(err);
});

// Set View Engine to EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// ⚡ Global SEO & Trending Hub Context for public HTML routes only (skip /api/*, admin, và các route không dùng SEO/bilingual)
app.use(async (req, res, next) => {
    const reqPath = req.path || '';
    if (
        reqPath.startsWith('/api/') ||
        reqPath === '/api' ||
        reqPath.startsWith(ADMIN_SECRET_PATH) ||
        reqPath.startsWith('/admin') ||
        reqPath.startsWith('/assets/') ||
        reqPath.startsWith('/poster/') ||
        reqPath === '/robots.txt' ||
        reqPath.startsWith('/sitemap') ||
        reqPath.endsWith('.html') ||
        reqPath.endsWith('.mobileconfig') ||
        /^\/xem-phim\/[^/]+\/?$/i.test(reqPath)
    ) {
        return next();
    }

    // Luôn cấp bodyPageClass, watchAssetVersions, asiaHlsProxy & asiaHlsToken cho mọi trang HTML (0ms)
    res.locals.bodyPageClass = resolveBodyPageClass(reqPath);
    res.locals.watchAssetVersions = WATCH_ASSET_VERSIONS;
    res.locals.asiaHlsProxy = process.env.ENABLE_ASIA_HLS_PROXY === '1'
        ? String(process.env.ASIA_HLS_PROXY || '').trim().replace(/\/+$/, '')
        : '';
    res.locals.asiaHlsToken = (() => {
        const secret = String(process.env.ASIA_HLS_SECRET || '').trim();
        if (!secret || !res.locals.asiaHlsProxy) return '';
        const expSec = (Math.floor(Date.now() / 7200000) + 3) * 7200; // Hạn 4-6h, xoay mỗi 2h -> khớp tuyệt đối cache HTML Cloudflare
        const sig = require('crypto')
            .createHash('md5')
            .update(`${expSec} ${secret}`)
            .digest('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/g, '');
        return `e=${expSec}&s=${sig}`;
    })();

    // Bỏ chạy getStoredTrends() & getBilingualSlugs() ở các trang riêng (/profile, /tai-khoan, /reels, /phim-ngan) để tiết kiệm CPU/RAM
    const skipHeavySeoLocals = (
        reqPath.startsWith('/profile') ||
        reqPath.startsWith('/tai-khoan') ||
        reqPath.startsWith('/reels') ||
        reqPath.startsWith('/phim-ngan') ||
        reqPath.startsWith('/xem-tv')
    );

    if (skipHeavySeoLocals) {
        res.locals.seoTrendsList = [];
        res.locals.bilingualSlugs = [];
        try {
            const tvRemoteSnap = typeof tvFleet.getCachedTvRemoteConfig === 'function'
                ? tvFleet.getCachedTvRemoteConfig()
                : null;
            res.locals.tvPauseTaiAppDownload = Boolean(tvRemoteSnap?.pauseTaiAppDownload);
            res.locals.tvPausePairing = Boolean(tvRemoteSnap?.pausePairing);
            res.locals.tvMaintenanceMode = Boolean(process.env.TV_DISABLED === '1' || tvRemoteSnap?.maintenanceMode);
        } catch (_) {
            res.locals.tvPauseTaiAppDownload = false;
            res.locals.tvPausePairing = false;
            res.locals.tvMaintenanceMode = false;
        }
        return next();
    }

    try {
        res.locals.seoTrendsList = trendsControl.getStoredTrends() || [];
        res.locals.trendsFreshness = trendsControl.getTrendsFreshnessMetadata();
    } catch (e) {
        res.locals.seoTrendsList = [];
    }
    try {
        const { getBilingualSlugs } = require('./lib/bilingual.service');
        res.locals.bilingualSlugs = getBilingualSlugs();
    } catch (e) {
        res.locals.bilingualSlugs = [];
    }
    try {
        // Ưu tiên đọc RAM cache đồng bộ (~0ms, không chặn SSR); chỉ đợi ngắn tối đa 250ms khi cold start lần đầu
        let tvRemoteSnap = typeof tvFleet.getCachedTvRemoteConfig === 'function'
            ? tvFleet.getCachedTvRemoteConfig()
            : null;
        if (!tvRemoteSnap) {
            tvRemoteSnap = await Promise.race([
                tvFleet.getTvRemoteConfig().catch(() => null),
                new Promise((resolve) => {
                    const t = setTimeout(() => resolve(null), 250);
                    if (typeof t.unref === 'function') t.unref();
                })
            ]);
        }
        res.locals.tvPauseTaiAppDownload = Boolean(tvRemoteSnap?.pauseTaiAppDownload);
        res.locals.tvPausePairing = Boolean(tvRemoteSnap?.pausePairing);
        res.locals.tvMaintenanceMode = Boolean(process.env.TV_DISABLED === '1' || tvRemoteSnap?.maintenanceMode);
    } catch (_) {
        res.locals.tvPauseTaiAppDownload = false;
        res.locals.tvPausePairing = false;
        res.locals.tvMaintenanceMode = false;
    }
    next();
});

// ==========================================
// MOUNT API ROUTES — Supabase + MongoDB
// ==========================================
app.use('/api/auth', authRoutes);
app.use('/api/gamification', gamificationRoutes);
app.use('/api/history', historyRoutes);
app.use('/api/playlists', playlistsRoutes);
app.use('/api/movies', movieRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/subscriptions', paymentRoutes); // alias
app.use('/api/transactions', paymentRoutes); // alias
// Đồng bộ CDN-Cache-Control / Cloudflare-CDN-Cache-Control cho /api/settings/public
app.use('/api/settings', (req, res, next) => {
    if (req.method === 'GET' && req.path === '/public') {
        const origJson = res.json.bind(res);
        res.json = function (payload) {
            const cc = String(res.getHeader('Cache-Control') || '');
            if (cc.startsWith('public') && !res.getHeader('CDN-Cache-Control')) {
                res.setHeader('CDN-Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
                res.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
            }
            return origJson(payload);
        };
    }
    next();
}, settingsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/admin/social-studio', require('./routes/socialStudio.routes'));
app.use('/api/admin/tv', require('./routes/adminTv.routes'));
app.use('/api/admin/web-notifications', require('./routes/adminNotification.routes'));
app.use('/api/feedback', feedbackRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/reels', createHubHtmlSwrMiddleware('reels'), reelsRoutes.pageRouter || reelsRoutes);
app.use('/api/reels', reelsRoutes.apiRouter || reelsRoutes);
app.use('/phim-ngan', createHubHtmlSwrMiddleware('phim-ngan'), phimNganRoutes); // Mini player + fast dub hls proxy
app.use('/api/phim-ngan', phimNganRoutes);
app.use('/xem-tv', createHubHtmlSwrMiddleware('live-tv'), liveTvRoutes.pageRouter);
app.use('/api/live-tv', liveTvRoutes.apiRouter);
app.use('/api/stream', streamRoutes); // Enterprise video streaming proxy (giấu R2, hỗ trợ 206 Range)
app.use('/api/community', communityRoutes);
app.use('/api/tv', require('./routes/tv.routes'));
app.use('/', iosAppRoutes);
app.get('/tv-activate', async (req, res) => {
    try {
        clearPublicEdgeCache(res);
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        const rawCode = String(req.query.code || '').toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 6);
        const tvRemote = await tvFleet.getTvRemoteConfig().catch(() => ({}));
        const fallbackTvWebOrigin = String(process.env.TV_WEB_ORIGIN || 'https://tv.aphim.store').trim().replace(/\/+$/, '');
        const tvWebOrigin = String((tvRemote && tvRemote.tvWebOrigin) || fallbackTvWebOrigin).trim().replace(/\/+$/, '');
        const r2PublicBase = String(process.env.R2_PUBLIC_DOMAIN || '').trim().replace(/\/+$/, '');
        const tvAuthWallUrl = r2PublicBase
            ? `${r2PublicBase}/brand/tai-app/aphim-ecosystem-16x9-v1.webp`
            : '/images/tai-app/aphim-ecosystem-16x9.webp';
        return res.render('tv-activate', {
            initialCode: rawCode,
            tvMaintenanceMode: !!(tvRemote && tvRemote.maintenanceMode),
            tvMaintenanceMessage: String((tvRemote && tvRemote.maintenanceMessage) || ''),
            tvPausePairing: !!(tvRemote && tvRemote.pausePairing),
            tvWebOrigin,
            tvAuthWallUrl
        });
    } catch (err) {
        console.error('[GET /tv-activate] Error:', err?.message || err);
        clearPublicEdgeCache(res);
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        return res.status(500).type('html').send('<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>Lỗi tải trang kích hoạt TV — APhim</title></head><body style="background:#07080C;color:#fff;font-family:sans-serif;padding:40px;text-align:center;"><h2>Không thể tải trang kích hoạt Smart TV</h2><p>Vui lòng thử lại sau ít phút.</p></body></html>');
    }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
    const mongoose = require('mongoose');
    const mongoReady = mongoose.connection && mongoose.connection.readyState === 1;
    res.status(mongoReady ? 200 : 503).json({
        success: mongoReady,
        status: mongoReady ? 'online' : 'degraded',
        nodeRole: TV_NODE_ROLE,
        timestamp: new Date().toISOString(),
        services: {
            supabase: '✅',
            mongodb: mongoReady ? '✅' : '❌',
            mongodbReadyState: mongoose.connection ? mongoose.connection.readyState : 0,
            firebase: '✅ (client-side)',
            redisBus: tvFleet.getRedisBusStatus()
        }
    });
});

// 🎯 API LẤY DANH SÁCH PHIM SONG NGỮ (Phục vụ trang Song Ngữ và đồng bộ phụ đề)
app.get(['/api/phim-song-ngu', '/v1/api/danh-sach/phim-song-ngu'], async (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=300, stale-while-revalidate=600');
    const page = Math.max(1, parseInt(req.query.page) || 1);
    try {
        const { fetchBilingualMoviesPage } = require('./lib/bilingual.service');
        const result = await fetchBilingualMoviesPage(page);
        return res.json({
            status: 'success',
            data: {
                items: result.items || [],
                titlePage: 'Phim Song Ngữ Chất Lượng Cao',
                params: {
                    pagination: result.pagination || { currentPage: page, totalPages: 25, totalItems: 600 }
                }
            }
        });
    } catch (err) {
        console.error('[API /api/phim-song-ngu] Lỗi:', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            status: 'error',
            message: err.message,
            data: { items: [], params: { pagination: { currentPage: page, totalPages: 1, totalItems: 0 } } }
        });
    }
});

// 🎯 API PHIM SONG NGỮ THEO QUỐC GIA (mục trang chủ: Hàn / Trung / Âu Mỹ)
app.get('/api/phim-song-ngu/quoc-gia/:country', async (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=1800');
    try {
        const { fetchBilingualByCountry } = require('./lib/bilingual.service');
        const result = await fetchBilingualByCountry(req.params.country, parseInt(req.query.limit) || 18);
        if (typeof global.warmMovieMetadataSlugs === 'function' && Array.isArray(result.items)) {
            global.warmMovieMetadataSlugs(result.items.slice(0, 6).map(m => m.slug));
        }
        return res.json({
            status: result.status === 'success' ? 'success' : 'error',
            country: result.country,
            data: { items: result.items || [] }
        });
    } catch (err) {
        console.error('[API /api/phim-song-ngu/quoc-gia] Lỗi:', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({ status: 'error', data: { items: [] }, message: err.message });
    }
});

// 🎯 API LẤY NGUỒN SONG NGỮ CỦA PHIM (Hỗ trợ Client-side fallback & Background merge)
app.get(['/api/bilingual/slugs', '/api/bilingual-slugs'], (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600, stale-while-revalidate=3600');
    try {
        const { getBilingualSlugs } = require('./lib/bilingual.service');
        return res.json(getBilingualSlugs());
    } catch (e) {
        return res.json([]);
    }
});

// ⚡ Bộ nhớ đệm O(1) danh mục Song Ngữ & Negative-Miss RAM Cache (chặn 2–4s call upstream cho phim không có Song Ngữ)
const bilingualNegativeMissCache = new Map();
const BILINGUAL_NEGATIVE_MISS_TTL_MS = 30 * 60 * 1000; // 30 phút cho phim không có Song Ngữ
const BILINGUAL_CATALOG_NULL_TTL_MS = 2 * 60 * 1000;   // 2 phút nếu thuộc catalog nhưng upstream tạm trống
const MAX_BILINGUAL_NEGATIVE_MISS_ITEMS = 2000;
let _bilingualSlugSetSource = null;
let _bilingualSlugSet = new Set();
let _bilingualCatalogMtimeMs = 0;
let _bilingualCatalogCheckedAt = 0;

function getBilingualSlugSet(forceReload = false) {
    try {
        const { getBilingualSlugs, KNOWN_SLUG_ALIASES } = require('./lib/bilingual.service');
        const now = Date.now();
        const catalogPath = path.join(__dirname, 'data', 'bilingual_catalog.json');
        let catalogChanged = false;
        if (forceReload || (now - _bilingualCatalogCheckedAt > 60000)) {
            _bilingualCatalogCheckedAt = now;
            try {
                if (fs.existsSync(catalogPath)) {
                    const mtimeMs = fs.statSync(catalogPath).mtimeMs;
                    if (_bilingualCatalogMtimeMs && mtimeMs !== _bilingualCatalogMtimeMs) {
                        catalogChanged = true;
                    }
                    _bilingualCatalogMtimeMs = mtimeMs;
                }
            } catch (_) {}
        }

        if (forceReload || catalogChanged || _bilingualSlugSet.size === 0) {
            const freshSet = new Set();
            const list = getBilingualSlugs();
            if (Array.isArray(list)) {
                for (const s of list) {
                    const clean = String(s || '').trim().toLowerCase();
                    if (clean) freshSet.add(clean);
                }
            }
            if (fs.existsSync(catalogPath)) {
                try {
                    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
                    if (Array.isArray(catalog)) {
                        for (const item of catalog) {
                            const clean = String(item?.slug || '').trim().toLowerCase();
                            if (clean) freshSet.add(clean);
                        }
                    }
                } catch (_) {}
            }
            if (KNOWN_SLUG_ALIASES && typeof KNOWN_SLUG_ALIASES === 'object') {
                for (const [alias, target] of Object.entries(KNOWN_SLUG_ALIASES)) {
                    if (alias) freshSet.add(String(alias).trim().toLowerCase());
                    if (target) freshSet.add(String(target).trim().toLowerCase());
                }
            }
            _bilingualSlugSetSource = list;
            _bilingualSlugSet = freshSet;
            if (catalogChanged) bilingualNegativeMissCache.clear();
            return _bilingualSlugSet;
        }
        const list = getBilingualSlugs();
        if (Array.isArray(list) && list !== _bilingualSlugSetSource) {
            for (const s of list) {
                const clean = String(s || '').trim().toLowerCase();
                if (clean) _bilingualSlugSet.add(clean);
            }
            _bilingualSlugSetSource = list;
        }
    } catch (_) {}
    return _bilingualSlugSet;
}

function setBilingualNegativeMiss(cacheKey, ttlMs = BILINGUAL_NEGATIVE_MISS_TTL_MS, reason = '') {
    if (!cacheKey) return;
    if (bilingualNegativeMissCache.has(cacheKey)) {
        bilingualNegativeMissCache.delete(cacheKey);
    } else if (bilingualNegativeMissCache.size >= MAX_BILINGUAL_NEGATIVE_MISS_ITEMS) {
        const oldestKey = bilingualNegativeMissCache.keys().next().value;
        if (oldestKey !== undefined) bilingualNegativeMissCache.delete(oldestKey);
    }
    bilingualNegativeMissCache.set(cacheKey, { ts: Date.now(), ttl: ttlMs, reason });
}

app.get(['/api/movies/bilingual/:slug', '/api/bilingual/movie/:slug'], async (req, res) => {
    const cleanSlug = String(req.params.slug || '').trim().toLowerCase();
    if (!cleanSlug || cleanSlug.length > 200) {
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
        return res.json({ status: false, server: null });
    }

    const movieName = String(req.query.name || '').trim();
    const originName = String(req.query.origin_name || '').trim();
    const movieYear = req.query.year || null;
    const movieType = String(req.query.type || '').trim();
    const epCount = parseInt(req.query.episodes_count, 10) || 0;
    const missKey = (originName || movieType)
        ? `${cleanSlug}|${movieType.toLowerCase()}|${originName.toLowerCase().slice(0, 60)}`
        : cleanSlug;

    try {
        const {
            getBilingualServer,
            getBilingualCached,
            isBilingualCandidate,
            resolveBilingualSlug,
            hasCleanBilingualStream,
            attachWorkingStreamsToBilingual
        } = require('./lib/bilingual.service');

        // 1. Kiểm tra Negative-Miss RAM cache (<1ms) trước khi chạm bất kỳ nguồn upstream/R2 nào
        const cachedMiss = bilingualNegativeMissCache.get(missKey) || (!originName && !movieType ? bilingualNegativeMissCache.get(cleanSlug) : null);
        if (cachedMiss) {
            if (Date.now() - cachedMiss.ts < cachedMiss.ttl) {
                res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
                res.setHeader('X-API-Cache', 'HIT-NEG');
                return res.json({
                    status: false,
                    server: null,
                    ...(cachedMiss.reason ? { reason: cachedMiss.reason } : {})
                });
            }
            bilingualNegativeMissCache.delete(missKey);
        }

        // 2. Kiểm tra danh mục Song Ngữ in-memory trước (chặn 2–4s call upstream cho phim thường)
        const slugSet = getBilingualSlugSet();
        let isKnownBilingual = true;
        if (slugSet.size > 0) {
            isKnownBilingual = slugSet.has(cleanSlug) ||
                isBilingualCandidate(cleanSlug) ||
                Boolean(getBilingualCached(cleanSlug));
            if (!isKnownBilingual) {
                const resolvedSlug = String(resolveBilingualSlug(cleanSlug, movieName, originName, movieYear, movieType, epCount) || '').trim().toLowerCase();
                if (resolvedSlug && (slugSet.has(resolvedSlug) || isBilingualCandidate(resolvedSlug) || Boolean(getBilingualCached(resolvedSlug)))) {
                    isKnownBilingual = true;
                }
            }
            if (!isKnownBilingual) {
                setBilingualNegativeMiss(missKey, BILINGUAL_NEGATIVE_MISS_TTL_MS);
                if (missKey !== cleanSlug) setBilingualNegativeMiss(cleanSlug, BILINGUAL_NEGATIVE_MISS_TTL_MS);
                res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
                res.setHeader('X-API-Cache', 'MISS-NEG');
                return res.json({ status: false, server: null });
            }
        }

        const songNguServer = await getBilingualServer(cleanSlug, movieName, originName, movieYear, movieType, epCount);
        if (songNguServer && Array.isArray(songNguServer.server_data)) {
            const isSingle = movieType === 'single' || movieType === 'movie' || epCount === 1;
            if (isSingle && songNguServer.server_data.length > 1) {
                res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
                return res.json({ status: false, server: null });
            }

            // 🛡️ Tự động vá luồng phát hoạt động từ KKPhim/OPhim nếu luồng Song Ngữ cũ bị chết (ChoPhim 404) hoặc thiếu m3u8
            const needsWorkingStream = songNguServer.server_data.some(ep =>
                !ep.link_m3u8 ||
                ep.link_m3u8.includes('chophim') ||
                ep.link_m3u8.includes('stringdeptrai') ||
                ep.link_m3u8.includes('/api/playback/manifest')
            );
            if (needsWorkingStream) {
                try {
                    const meta = await fetchMovieMetadata(cleanSlug);
                    if (meta && Array.isArray(meta.episodes) && meta.episodes.length > 0) {
                        attachWorkingStreamsToBilingual(songNguServer, meta.episodes, true);
                    }
                } catch (_) {}
            }

            // 🛡️ Chỉ trả nguồn Song Ngữ sạch, không trả nguồn dính sub hardcode
            if (!hasCleanBilingualStream(songNguServer)) {
                setBilingualNegativeMiss(missKey, BILINGUAL_NEGATIVE_MISS_TTL_MS, 'Nguồn Song Ngữ dính hardsub');
                res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
                res.setHeader('X-API-Cache', 'MISS-NEG');
                return res.json({ status: false, server: null, reason: 'Nguồn Song Ngữ dính hardsub' });
            }

            bilingualNegativeMissCache.delete(missKey);
            bilingualNegativeMissCache.delete(cleanSlug);
            res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=600');
            res.setHeader('X-API-Cache', 'HIT');
            return res.json({
                status: true,
                server: songNguServer
            });
        }

        // Cache negative miss: 30 phút nếu không có trong catalog; 2 phút nếu thuộc catalog nhưng upstream tạm trống
        const negTtl = (slugSet.size > 0 && isKnownBilingual) ? BILINGUAL_CATALOG_NULL_TTL_MS : BILINGUAL_NEGATIVE_MISS_TTL_MS;
        setBilingualNegativeMiss(missKey, negTtl);
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
        res.setHeader('X-API-Cache', 'MISS-NEG');
        return res.json({
            status: false,
            server: null
        });
    } catch (err) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({ status: false, server: null, error: err.message });
    }
});



// ==========================================
// 🎯 HERO BANNERS API (Curated Real Data + TMDB Logos)
// ==========================================
const CURATED_HERO_MOVIES = [
    {
        movieSlug: 'nhat-au-xuan',
        name: 'Nhất Âu Xuân',
        originName: 'Spring Of The Blade',
        imageUrl: 'https://phimimg.com/upload/vod/20260620-1/00083387b890aaac69f0490b3fda8c13.jpg',
        thumbUrl: 'https://phimimg.com/upload/vod/20260620-1/00083387b890aaac69f0490b3fda8c13.jpg',
        posterUrl: 'https://phimimg.com/uploads/movies/20260917/nhat-au-xuan-poster.webp',
        year: '2026',
        quality: 'FHD',
        episodeCurrent: 'Tập 30',
        content: '"Người đàn ông sát phạt quyết đoán, thâm sâu mưu mô" Thẩm Nhuận và cô gái "thông minh tỉnh táo như bông sen đen" Tạ Thanh Viên trở thành lưỡi dao của nhau, cùng nhau bước trên con đường báo thù đan xen trong lý trí và tình cảm...',
        category: [{ name: 'Chính Kịch', slug: 'chinh-kich' }, { name: 'Gia Đình', slug: 'gia-dinh' }],
        tmdb: { id: 294990, type: 'tv', vote_average: 9.5 },
        imdb: { id: 'tt45956347', vote_average: 9.5 },
        logoUrl: 'https://image.tmdb.org/t/p/w500/uyABqIMLGBYCrLkeIrt6k7WEaK2.png'
    },
    {
        movieSlug: 'minecraft',
        name: 'Một bộ phim Minecraft',
        originName: 'A Minecraft Movie',
        imageUrl: 'https://image.tmdb.org/t/p/w1280/2Nti3gYAX513wvhp8IiLL6ZDyOm.jpg',
        thumbUrl: 'https://image.tmdb.org/t/p/w1280/2Nti3gYAX513wvhp8IiLL6ZDyOm.jpg',
        posterUrl: 'https://vsmov.com/storage/images/2Nti3gYAX513wvhp8IiLL6ZDyOm.jpg',
        year: '2025',
        quality: 'FHD',
        episodeCurrent: 'Full',
        content: 'Chào mừng bạn đến với thế giới của Minecraft, nơi sự sáng tạo không chỉ giúp bạn chế tạo mà còn là yếu tố quan trọng để sống sót! Bốn kẻ lạc lõng bất ngờ bị kéo qua một cánh cổng bí ẩn vào Overworld...',
        category: [{ name: 'Giả Tưởng', slug: 'gia-tuong' }, { name: 'Phiêu Lưu', slug: 'phieu-luu' }, { name: 'Hài', slug: 'hai' }],
        tmdb: { id: 950387, type: 'movie', vote_average: 6.2 },
        imdb: { id: 'tt3566834', vote_average: 6.2 },
        logoUrl: 'https://image.tmdb.org/t/p/w500/5gFN6sNEuzTwx2BY2BrN795JwZl.png'
    },
    {
        movieSlug: 'quat-mo-trung-ma',
        name: 'Quật Mộ Trùng Ma',
        originName: 'Exhuma',
        imageUrl: 'https://phimimg.com/upload/vod/20250530-1/fdf11774cff47f0ffc9c2dbe2e02d0ca.jpg',
        thumbUrl: 'https://phimimg.com/upload/vod/20250530-1/fdf11774cff47f0ffc9c2dbe2e02d0ca.jpg',
        posterUrl: 'https://phimimg.com/upload/vod/20250530-1/759df554cc21bf9d6805966dc3fe2b67.jpg',
        year: '2024',
        quality: 'FHD',
        episodeCurrent: 'Full',
        content: 'Hai pháp sư, một thầy phong thuỷ và một chuyên gia khâm liệm cùng hợp lực khai quật ngôi mộ bị nguyền rủa của một gia đình giàu có, nhằm cứu lấy sinh mạng đứa con mới sinh, nhưng vô tình giải phóng ác linh cổ xưa...',
        category: [{ name: 'Bí Ẩn', slug: 'bi-an' }, { name: 'Kinh Dị', slug: 'kinh-di' }, { name: 'Tâm Lý', slug: 'tam-ly' }],
        tmdb: { id: 838209, type: 'movie', vote_average: 7.6 },
        imdb: { id: 'tt27802490', vote_average: 6.9 },
        logoUrl: 'https://image.tmdb.org/t/p/w500/zzeosUcmoNVZyTUteGFsD5kdSga.png'
    },
    {
        movieSlug: 'deadpool-va-wolverine',
        name: 'Deadpool Và Wolverine',
        originName: 'Deadpool & Wolverine',
        imageUrl: 'https://phimimg.com/upload/vod/20250821-1/1ec414f82adc729512410edd1b083996.jpg',
        thumbUrl: 'https://phimimg.com/upload/vod/20250821-1/1ec414f82adc729512410edd1b083996.jpg',
        posterUrl: 'https://phimimg.com/upload/vod/20250821-1/45b6b9aad03ae0aa2aceb5d73419831a.jpg',
        year: '2024',
        quality: 'FHD',
        episodeCurrent: 'Full',
        content: 'Wade Wilson đang cố gắng sống cuộc đời bình thường sau những ngày làm lính đánh thuê. Nhưng khi quê hương và dòng thời gian của mình đối mặt với hiểm họa hủy diệt, anh phải tìm kiếm sự trợ giúp từ một Wolverine đầy tổn thương...',
        category: [{ name: 'Hành Động', slug: 'hanh-dong' }, { name: 'Hài Hước', slug: 'hai-huoc' }, { name: 'Viễn Tưởng', slug: 'vien-tuong' }],
        tmdb: { id: 533535, type: 'movie', vote_average: 7.6 },
        imdb: { id: 'tt6263850', vote_average: 7.5 },
        logoUrl: 'https://image.tmdb.org/t/p/w500/2o48U3kMXGIqRAkKZQ3n5OTWSBy.png'
    },
    {
        movieSlug: 'do-anh-cong-duoc-toi',
        name: 'Đố Anh Còng Được Tôi',
        originName: 'I, The Executioner',
        imageUrl: 'https://phimimg.com/upload/vod/20241118-1/3b9d2f3c9a5cf65d15a23db8d0c870ac.jpg',
        thumbUrl: 'https://phimimg.com/upload/vod/20241118-1/3b9d2f3c9a5cf65d15a23db8d0c870ac.jpg',
        posterUrl: 'https://phimimg.com/upload/vod/20241118-1/9f929fc12384573847849f8786f16ae2.jpg',
        year: '2024',
        quality: 'FHD',
        episodeCurrent: 'Full',
        content: 'Thám tử kỳ cựu Seo Do-cheol và Đội Điều tra Tội phạm Bạo lực đối mặt với một kẻ giết người hàng loạt bí ẩn gieo rắc kinh hoàng khắp đất nước, kích động sự phẫn nộ của dư luận và thách thức công lý...',
        category: [{ name: 'Hành Động', slug: 'hanh-dong' }, { name: 'Hình Sự', slug: 'hinh-su' }],
        tmdb: { id: 995926, type: 'movie', vote_average: 7.0 },
        imdb: { id: 'tt30287778', vote_average: 6.3 },
        logoUrl: 'https://image.tmdb.org/t/p/w500/qdDvXw018inT0E08ZfPGEFs68nL.png'
    },
    {
        movieSlug: 'van-tu-hanh',
        name: 'Vân Tú Hành',
        originName: 'The Legend Of Rosy Clouds',
        imageUrl: 'https://phimimg.com/upload/vod/20250901-1/377ca3402a12c55372f0145f49c0e4a5.jpg',
        thumbUrl: 'https://phimimg.com/upload/vod/20250901-1/377ca3402a12c55372f0145f49c0e4a5.jpg',
        posterUrl: 'https://phimimg.com/upload/vod/20260620-1/6b7cf552ac9b66e18a5382c922d2bd0d.jpg',
        year: '2026',
        quality: 'FHD',
        episodeCurrent: 'Tập 36',
        content: 'Bộ phim cổ trang chuyển thể theo chân thiếu nữ Hồng Tú Lệ thông minh, kiên cường, dấn thân vào chốn quan trường đầy sóng gió để giúp vị hoàng đế trẻ chấn hưng triều chính, viết nên giai thoại truyền kỳ chốn cung đình...',
        category: [{ name: 'Chính Kịch', slug: 'chinh-kich' }, { name: 'Cổ Trang', slug: 'co-trang' }, { name: 'Hài Hước', slug: 'hai-huoc' }],
        tmdb: { id: 239901, type: 'tv', vote_average: 8.0 },
        imdb: { id: 'tt29489359', vote_average: 5.2 },
        logoUrl: 'https://image.tmdb.org/t/p/w500/76jBz2bfJFkDQgw1rvQNONhn9Zs.png'
    },
    {
        movieSlug: 'tham-tu-lung-danh-conan',
        name: 'Thám Tử Lừng Danh Conan',
        originName: 'Detective Conan',
        imageUrl: 'https://phimimg.com/upload/vod/20241229-1/01a129f40195c588ebc3d00c225fa33c.jpg',
        thumbUrl: 'https://phimimg.com/upload/vod/20241229-1/01a129f40195c588ebc3d00c225fa33c.jpg',
        posterUrl: 'https://phimimg.com/upload/vod/20240310-1/025424cf62248b9a7b54279ef5416e26.jpg',
        year: '1996',
        quality: 'FHD',
        episodeCurrent: 'Tập 1214',
        content: 'Thám tử học sinh Kudo Shinichi bị Tổ chức Áo Đen đầu độc khiến cơ thể bị teo nhỏ thành đứa trẻ tiểu học. Dưới danh phận Edogawa Conan, cậu âm thầm phá giải hàng loạt vụ án hóc búa để tìm kiếm thuốc giải...',
        category: [{ name: 'Bí Ẩn', slug: 'bi-an' }, { name: 'Hài Hước', slug: 'hai-huoc' }],
        tmdb: { id: 30983, type: 'tv', vote_average: 8.5 },
        imdb: { id: 'tt0131179', vote_average: 8.5 },
        logoUrl: 'https://image.tmdb.org/t/p/w500/vX0VEwZViadujTUGcL0EU5orV8p.png'
    }
];

app.get('/api/banners/active', async (req, res) => {
    try {
        const { supabaseAdmin } = require('./lib/supabase');
        const { data: row } = await supabaseAdmin
            .from('system_settings')
            .select('value')
            .eq('key', 'desktop_hero_showcase')
            .maybeSingle();

        if (row && Array.isArray(row.value) && row.value.length > 0) {
            return res.json({ success: true, data: row.value[0] });
        }
    } catch (e) {}
    res.json({ success: true, data: CURATED_HERO_MOVIES[0] });
});

app.get('/api/banners/thumbnails', async (req, res) => {
    try {
        const { supabaseAdmin } = require('./lib/supabase');
        const { data: row } = await supabaseAdmin
            .from('system_settings')
            .select('value')
            .eq('key', 'desktop_hero_showcase')
            .maybeSingle();

        if (row && Array.isArray(row.value) && row.value.length > 0) {
            return res.json({ success: true, data: row.value });
        }
    } catch (e) {}
    res.json({ success: true, data: CURATED_HERO_MOVIES });
});

// ==========================================
// 🎬 TMDB PROXY (Hidden API Key + Cache + Safe 404s)
// ==========================================
const tmdbCache = new Map();
const MAX_TMDB_CACHE = 1000;
const TMDB_BASE_URL = 'https://api.tmdb.org/3';
const TMDB_API_KEY = process.env.TMDB_API_KEY || '5fb3c8d9ad2ca4cd2029836befcc3ab5';

app.use('/api/tmdb', async (req, res) => {
    try {
        const pathAfterTmdb = req.path.replace(/^\/+/, '');
        if (!pathAfterTmdb) {
            return res.json({ results: [], cast: [], crew: [], backdrops: [], posters: [], id: 0 });
        }
        const queryParams = new URLSearchParams(req.query);
        queryParams.set('api_key', TMDB_API_KEY);
        if (!queryParams.has('language')) {
            if (pathAfterTmdb.includes('/images')) {
                queryParams.set('include_image_language', 'vi,en,zh,ja,ko,null');
            } else {
                queryParams.set('language', 'vi-VN');
            }
        }

        const cacheKey = `${pathAfterTmdb}?${queryParams.toString()}`;
        const cached = tmdbCache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < 15 * 60 * 1000) {
            boundedMapTouch(tmdbCache, cacheKey);
            res.setHeader('Cache-Control', 'public, max-age=1800, stale-while-revalidate=3600');
            return res.json(cached.data);
        }

        const targetUrl = `${TMDB_BASE_URL}/${pathAfterTmdb}?${queryParams.toString()}`;
        const response = await axios.get(targetUrl, {
            timeout: 8000,
            httpAgent: cdnHttpAgent,
            httpsAgent: cdnHttpsAgent
        });

        boundedMapSet(tmdbCache, cacheKey, {
            data: response.data,
            timestamp: Date.now()
        }, MAX_TMDB_CACHE);

        res.setHeader('Cache-Control', 'public, max-age=1800, stale-while-revalidate=3600');
        res.json(response.data);
    } catch (err) {
        // Return 200 with empty fields on 404 so client doesn't log red errors in console
        const emptyResult = { results: [], cast: [], crew: [], backdrops: [], posters: [], id: 0 };
        res.setHeader('Cache-Control', 'public, max-age=600');
        res.json(emptyResult);
    }
});

// ==========================================
// 💬 COMMENTS API (Realtime SSE + MongoDB + Safe Fallbacks)
// ==========================================
const Comment = require('./models/Comment');
const localCommentsStore = new Map();
const commentSSEClients = new Map(); // slug -> Set of client entries
const commentSSEAllClients = new Set(); // flat registry for 1 shared heartbeat timer
const commentSSEByIp = new Map(); // ip -> Set of client entries
const MAX_COMMENT_SSE_CLIENTS = 3000;
const MAX_COMMENT_SSE_PER_IP = 20;
const COMMENT_SSE_HEARTBEAT_MS = 20000;
const COMMENT_SSE_BACKPRESSURE_BYTES = 65536;
let _commentSseHeartbeatTimer = null;

// ⚡ 15s RAM Cache + Single-Flight theo movieSlug cho GET /api/comments/movie/:slug
const movieCommentsCache = new Map();    // slug -> { data, ts }
const movieCommentsInflight = new Map(); // slug -> Promise<Array>
const MOVIE_COMMENTS_CACHE_TTL_MS = 15 * 1000;
const MAX_MOVIE_COMMENTS_CACHE = 500;
const MOVIE_COMMENTS_LIMIT = 100;

function invalidateMovieCommentsCache(slug) {
    if (slug) {
        const clean = String(slug).trim();
        movieCommentsCache.delete(clean);
        movieCommentsInflight.delete(clean);
    } else {
        movieCommentsCache.clear();
        movieCommentsInflight.clear();
    }
}
global.invalidateMovieCommentsCache = invalidateMovieCommentsCache;

function removeCommentSseClient(client) {
    if (!client || client._removed) return;
    client._removed = true;
    commentSSEAllClients.delete(client);
    const slugSet = commentSSEClients.get(client.slug);
    if (slugSet) {
        slugSet.delete(client);
        if (slugSet.size === 0) commentSSEClients.delete(client.slug);
    }
    const ipSet = commentSSEByIp.get(client.ip);
    if (ipSet) {
        ipSet.delete(client);
        if (ipSet.size === 0) commentSSEByIp.delete(client.ip);
    }
    if (commentSSEAllClients.size === 0 && _commentSseHeartbeatTimer) {
        clearInterval(_commentSseHeartbeatTimer);
        _commentSseHeartbeatTimer = null;
    }
}

function writeCommentSsePayload(client, payload) {
    const res = client && client.res;
    if (!res || res.writableEnded || res.destroyed || (res.socket && res.socket.destroyed)) {
        removeCommentSseClient(client);
        return false;
    }
    if (typeof res.writableLength === 'number' && res.writableLength > COMMENT_SSE_BACKPRESSURE_BYTES) {
        removeCommentSseClient(client);
        try { res.end(); } catch (_) {}
        return false;
    }
    try {
        res.write(payload);
        return true;
    } catch (_) {
        removeCommentSseClient(client);
        try { res.end(); } catch (_e) {}
        return false;
    }
}

function ensureCommentSseHeartbeat() {
    if (_commentSseHeartbeatTimer) return;
    _commentSseHeartbeatTimer = setInterval(() => {
        if (commentSSEAllClients.size === 0) {
            clearInterval(_commentSseHeartbeatTimer);
            _commentSseHeartbeatTimer = null;
            return;
        }
        for (const client of commentSSEAllClients) {
            writeCommentSsePayload(client, ': ping\n\n');
        }
    }, COMMENT_SSE_HEARTBEAT_MS);
    if (typeof _commentSseHeartbeatTimer.unref === 'function') {
        _commentSseHeartbeatTimer.unref();
    }
}

function broadcastCommentSSE(slug, eventType, data) {
    invalidateMovieCommentsCache(slug);
    if (commentSSEClients.has(slug)) {
        const clients = commentSSEClients.get(slug);
        const payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
        for (const client of Array.from(clients)) {
            writeCommentSsePayload(client, payload);
        }
    }
}

function removeLocalComment(slug, commentId) {
    if (!commentId) return;
    invalidateMovieCommentsCache(slug || undefined);
    const idStr = String(commentId);
    if (slug && localCommentsStore.has(slug)) {
        const list = localCommentsStore.get(slug).filter(c => String(c._id) !== idStr);
        if (list.length > 0) localCommentsStore.set(slug, list);
        else localCommentsStore.delete(slug);
        return;
    }
    for (const [k, list] of localCommentsStore.entries()) {
        const next = list.filter(c => String(c._id) !== idStr);
        if (next.length !== list.length) {
            invalidateMovieCommentsCache(k);
            if (next.length > 0) localCommentsStore.set(k, next);
            else localCommentsStore.delete(k);
        }
    }
}

global.broadcastCommentSSE = broadcastCommentSSE;
global.removeLocalComment = removeLocalComment;

// 1. Realtime SSE endpoint for movie comments (1 shared heartbeat timer + global/per-IP cap + backpressure guard)
app.get('/api/comments/stream/:slug', (req, res) => {
    const slug = String(req.params.slug || '').trim().slice(0, 200);
    if (!slug) {
        return res.status(400).json({ success: false, message: 'Invalid slug' });
    }
    if (commentSSEAllClients.size >= MAX_COMMENT_SSE_CLIENTS) {
        res.setHeader('Retry-After', '30');
        return res.status(503).json({ success: false, message: 'Comment stream capacity reached' });
    }

    const clientIp = tvFleet.extractClientIp(req) || req.ip || 'unknown';
    let ipSet = commentSSEByIp.get(clientIp);
    if (ipSet && ipSet.size >= MAX_COMMENT_SSE_PER_IP) {
        res.setHeader('Retry-After', '15');
        return res.status(429).json({ success: false, message: 'Too many comment stream connections from this IP' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const client = { res, slug, ip: clientIp, _removed: false };

    if (!commentSSEClients.has(slug)) {
        commentSSEClients.set(slug, new Set());
    }
    commentSSEClients.get(slug).add(client);
    commentSSEAllClients.add(client);

    if (!ipSet) {
        ipSet = new Set();
        commentSSEByIp.set(clientIp, ipSet);
    }
    ipSet.add(client);

    ensureCommentSseHeartbeat();

    // Initial connection confirmation
    writeCommentSsePayload(client, `event: connected\ndata: ${JSON.stringify({ status: 'connected', slug, time: Date.now() })}\n\n`);

    const onDisconnect = () => removeCommentSseClient(client);
    req.on('close', onDisconnect);
    res.on('close', onDisconnect);
    res.on('error', onDisconnect);
});

// 2. Fetch comments for a movie
// ⚡ 5m Live User Aesthetics Cache for Movie Comments (bounded max 3000 entries)
const commentAuthorProfileCache = new Map(); // userId -> { data, ts }
const COMMENT_PROFILE_TTL_MS = 5 * 60 * 1000;
const MAX_COMMENT_PROFILE_CACHE = 3000;

global.clearCommentProfileCache = function (userId) {
    if (userId) {
        const targetUid = String(userId).trim();
        commentAuthorProfileCache.delete(targetUid);
        if (targetUid) {
            for (const [slug, entry] of movieCommentsCache.entries()) {
                const list = entry && Array.isArray(entry.data) ? entry.data : null;
                if (list && list.some((c) => c && c.user && String(c.user.id || '').trim() === targetUid)) {
                    movieCommentsCache.delete(slug);
                    movieCommentsInflight.delete(slug);
                }
            }
        }
        return;
    }
    commentAuthorProfileCache.clear();
    invalidateMovieCommentsCache();
};

function withTimeoutStatus(promiseLike, ms) {
    return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve({ ok: false, timedOut: true, value: null });
            }
        }, ms);
        if (typeof timer.unref === 'function') timer.unref();

        Promise.resolve(promiseLike).then(
            (value) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve({ ok: true, timedOut: false, value });
                }
            },
            (err) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve({ ok: false, timedOut: false, error: err, value: null });
                }
            }
        );
    });
}

function isExplicitNoFrameId(val) {
    if (typeof val !== 'string') return false;
    const clean = val.trim().toLowerCase();
    return clean === 'frame_none' || clean === 'none' || clean === 'default';
}

function resolveLiveCommentFrame(p, g, meta) {
    let discordFramesMap = {};
    let cssFrameClassMap = {};
    let sanitizeFrameUrlFn = (u) => (typeof u === 'string' ? u.trim() : '');
    let urlToFrameId = {};
    try {
        const communityHub = require('./lib/communityHub.service');
        if (communityHub && communityHub._internal) {
            const cat = typeof communityHub._internal.getFramesCatalog === 'function'
                ? communityHub._internal.getFramesCatalog()
                : null;
            if (cat && cat.discordFramesMap) discordFramesMap = cat.discordFramesMap;
            if (cat && cat.urlToFrameId) urlToFrameId = cat.urlToFrameId;
            if (communityHub._internal.CSS_FRAME_CLASS_MAP) {
                cssFrameClassMap = communityHub._internal.CSS_FRAME_CLASS_MAP;
            }
            if (typeof communityHub._internal.sanitizeFrameUrl === 'function') {
                sanitizeFrameUrlFn = communityHub._internal.sanitizeFrameUrl;
            }
        }
    } catch (_) {}

    const resolveCssClass = (raw) => {
        if (typeof raw !== 'string') return '';
        const clean = raw.trim();
        if (!clean || isExplicitNoFrameId(clean)) return '';
        const lower = clean.toLowerCase();
        if (cssFrameClassMap[clean]) return cssFrameClassMap[clean];
        if (cssFrameClassMap[lower]) return cssFrameClassMap[lower];
        if (/^av-frame-[a-z0-9_-]+$/i.test(clean)) return clean;
        return '';
    };

    const rawIdCandidates = [
        p && typeof p.equipped_frame === 'string' ? p.equipped_frame.trim() : '',
        g && typeof g.equipped_frame === 'string' ? g.equipped_frame.trim() : '',
        meta && typeof (meta.equipped_frame ?? meta.equippedFrame) === 'string'
            ? String(meta.equipped_frame ?? meta.equippedFrame).trim()
            : ''
    ];
    const liveFrameId = rawIdCandidates.find(Boolean) || '';

    if (liveFrameId && isExplicitNoFrameId(liveFrameId)) {
        return {
            hasLiveFrame: true,
            equippedFrame: 'frame_none',
            equippedFrameUrl: '',
            equippedFrameClass: ''
        };
    }

    const liveDirectUrl = sanitizeFrameUrlFn(
        (g && typeof g.equipped_frame_url === 'string' && g.equipped_frame_url.trim()) ||
        (meta && typeof (meta.equipped_frame_url ?? meta.equippedFrameUrl) === 'string'
            ? String(meta.equipped_frame_url ?? meta.equippedFrameUrl).trim()
            : '')
    );
    const liveDirectClass = resolveCssClass(
        (g && typeof g.equipped_frame_class === 'string' && g.equipped_frame_class.trim()) ||
        (meta && typeof (meta.equipped_frame_class ?? meta.equippedFrameClass) === 'string'
            ? String(meta.equipped_frame_class ?? meta.equippedFrameClass).trim()
            : '')
    );

    if (liveFrameId) {
        if (discordFramesMap[liveFrameId]) {
            return {
                hasLiveFrame: true,
                equippedFrame: liveFrameId,
                equippedFrameUrl: sanitizeFrameUrlFn(discordFramesMap[liveFrameId]),
                equippedFrameClass: ''
            };
        }
        if (/^https?:\/\//i.test(liveFrameId)) {
            return {
                hasLiveFrame: true,
                equippedFrame: liveFrameId,
                equippedFrameUrl: sanitizeFrameUrlFn(liveFrameId),
                equippedFrameClass: ''
            };
        }
        const mappedCss = resolveCssClass(liveFrameId);
        if (mappedCss) {
            return {
                hasLiveFrame: true,
                equippedFrame: liveFrameId,
                equippedFrameUrl: '',
                equippedFrameClass: mappedCss
            };
        }
        if (liveDirectUrl) {
            return {
                hasLiveFrame: true,
                equippedFrame: liveFrameId,
                equippedFrameUrl: liveDirectUrl,
                equippedFrameClass: ''
            };
        }
        if (liveDirectClass) {
            return {
                hasLiveFrame: true,
                equippedFrame: liveFrameId,
                equippedFrameUrl: '',
                equippedFrameClass: liveDirectClass
            };
        }
        return {
            hasLiveFrame: true,
            equippedFrame: liveFrameId,
            equippedFrameUrl: '',
            equippedFrameClass: ''
        };
    }

    if (liveDirectUrl) {
        return {
            hasLiveFrame: true,
            equippedFrame: urlToFrameId[liveDirectUrl] || '',
            equippedFrameUrl: liveDirectUrl,
            equippedFrameClass: ''
        };
    }
    if (liveDirectClass) {
        return {
            hasLiveFrame: true,
            equippedFrame: '',
            equippedFrameUrl: '',
            equippedFrameClass: liveDirectClass
        };
    }

    return {
        hasLiveFrame: false,
        equippedFrame: '',
        equippedFrameUrl: '',
        equippedFrameClass: ''
    };
}

async function enrichCommentsWithLiveProfiles(list) {
    if (!Array.isArray(list) || list.length === 0) return list;
    try {
        const { supabaseAdmin } = require('./lib/supabase');
        if (!supabaseAdmin) return list;

        const now = Date.now();
        const missingIds = new Set();
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        for (const c of list) {
            const uid = c && c.user && typeof c.user.id === 'string' ? c.user.id.trim() : '';
            if (!uid || !uuidRegex.test(uid)) continue;
            const cached = commentAuthorProfileCache.get(uid);
            if (!cached || (now - cached.ts) >= COMMENT_PROFILE_TTL_MS) {
                missingIds.add(uid);
            } else {
                boundedMapTouch(commentAuthorProfileCache, uid);
            }
        }

        const idsToFetch = Array.from(missingIds).slice(0, 60);
        const { pickDefaultAnimeAvatar, isLegacyDicebearUrl } = require('./lib/defaultAvatars');
        const freshById = new Map();

        if (idsToFetch.length > 0) {
            const Gamification = require('./models/Gamification');
            // Ưu tiên tra bảng profiles + Gamification theo batch (chỉ 2 query tổng), KHÔNG gọi getUserById hàng loạt
            const [profResult, gamifResult] = await Promise.all([
                withTimeoutStatus(
                    Promise.resolve(
                        supabaseAdmin
                            .from('profiles')
                            .select('id, name, avatar_url, equipped_frame, role, level')
                            .in('id', idsToFetch)
                    ).catch(() => ({ data: null, error: new Error('profiles query failed') })),
                    1800
                ),
                withTimeoutStatus(
                    Gamification.find({ user_id: { $in: idsToFetch } })
                        .select('user_id gender name_icon equipped_color equipped_badge equipped_frame equipped_frame_url equipped_frame_class level -_id')
                        .maxTimeMS(1800)
                        .lean(),
                    2000
                )
            ]);

            const profilesOk = Boolean(
                profResult.ok &&
                profResult.value &&
                !profResult.value.error &&
                Array.isArray(profResult.value.data)
            );
            const gamifOk = Boolean(gamifResult.ok && Array.isArray(gamifResult.value));

            const profById = new Map();
            if (profilesOk) {
                for (const p of profResult.value.data) {
                    if (p && p.id) profById.set(String(p.id), p);
                }
            }
            const gamifById = new Map();
            if (gamifOk) {
                for (const g of gamifResult.value) {
                    if (g && g.user_id) gamifById.set(String(g.user_id), g);
                }
            }

            // Chỉ fallback gọi getUserById cho những user thật sự thiếu bản ghi trong bảng profiles, giới hạn concurrency <= 4
            const authById = new Map();
            const missingProfileIds = profilesOk
                ? idsToFetch.filter((uid) => !profById.has(uid))
                : [];
            if (missingProfileIds.length > 0) {
                const AUTH_CONCURRENCY = 4;
                let cursor = 0;
                const workers = Array.from(
                    { length: Math.min(AUTH_CONCURRENCY, missingProfileIds.length) },
                    async () => {
                        while (cursor < missingProfileIds.length) {
                            const uid = missingProfileIds[cursor++];
                            const authRes = await withTimeoutStatus(
                                supabaseAdmin.auth.admin.getUserById(uid),
                                1800
                            );
                            authById.set(uid, authRes);
                        }
                    }
                );
                await Promise.all(workers);
            }

            idsToFetch.forEach((uid) => {
                const p = profilesOk ? (profById.get(uid) || null) : null;
                const g = gamifOk ? (gamifById.get(uid) || null) : null;
                const authRes = authById.get(uid) || null;
                const authOk = Boolean(
                    authRes &&
                    authRes.ok &&
                    authRes.value &&
                    !authRes.value.error &&
                    authRes.value.data &&
                    authRes.value.data.user
                );
                const meta = authOk ? (authRes.value.data.user.user_metadata || {}) : null;

                // If ALL lookups timed out/failed, do NOT cache or overwrite Comment.user
                if (!profilesOk && !gamifOk && !authOk) return;

                const hasGender = Boolean(
                    (g && typeof g.gender === 'string') ||
                    (meta && typeof meta.gender === 'string')
                );
                const resolvedGender = (g && typeof g.gender === 'string')
                    ? g.gender.trim().slice(0, 24)
                    : ((meta && typeof meta.gender === 'string') ? meta.gender.trim().slice(0, 24) : undefined);

                const hasNameIcon = Boolean(
                    (g && typeof g.name_icon === 'string') ||
                    (meta && (typeof meta.nameIcon === 'string' || typeof meta.name_icon === 'string'))
                );
                const resolvedIcon = (g && typeof g.name_icon === 'string')
                    ? g.name_icon.trim().slice(0, 12)
                    : (meta && typeof meta.nameIcon === 'string')
                        ? meta.nameIcon.trim().slice(0, 12)
                        : (meta && typeof meta.name_icon === 'string')
                            ? meta.name_icon.trim().slice(0, 12)
                            : undefined;

                const rawLiveAva = String(
                    (p && p.avatar_url) ||
                    (meta && (meta.avatar_url || meta.avatar)) ||
                    ''
                ).trim();
                const liveAva = (rawLiveAva && !isLegacyDicebearUrl(rawLiveAva)) ? rawLiveAva : '';

                const liveFrame = resolveLiveCommentFrame(p, g, meta);

                const rawGamifColor = (g && typeof g.equipped_color === 'string') ? g.equipped_color.trim() : '';
                const rawMetaColor = (meta && typeof (meta.equipped_color || meta.equippedColor || meta.equipped_name_color) === 'string')
                    ? String(meta.equipped_color || meta.equippedColor || meta.equipped_name_color).trim()
                    : '';
                const resolvedColor = rawGamifColor || rawMetaColor || '';

                const hasLiveBadge = Boolean(
                    (g && typeof g.equipped_badge === 'string') ||
                    (meta && (typeof meta.equipped_badge === 'string' || typeof meta.equippedBadge === 'string'))
                );
                const resolvedBadge = (g && typeof g.equipped_badge === 'string')
                    ? g.equipped_badge.trim().slice(0, 40)
                    : (meta && typeof meta.equipped_badge === 'string')
                        ? meta.equipped_badge.trim().slice(0, 40)
                        : (meta && typeof meta.equippedBadge === 'string')
                            ? meta.equippedBadge.trim().slice(0, 40)
                            : (meta && typeof meta.badge === 'string' ? meta.badge.trim().slice(0, 40) : '');

                const liveData = {
                    name: String((p && p.name) || (meta && (meta.name || meta.displayName)) || '').trim(),
                    avatarUrl: liveAva,
                    role: String((p && p.role) || (meta && meta.role) || '').trim(),
                    level: Math.max(Number(g && g.level) || 0, Number((p && p.level) || (meta && meta.level)) || 0),
                    hasLiveFrame: liveFrame.hasLiveFrame,
                    equippedFrame: liveFrame.equippedFrame,
                    equippedFrameUrl: liveFrame.equippedFrameUrl,
                    equippedFrameClass: liveFrame.equippedFrameClass,
                    equippedColor: resolvedColor,
                    hasLiveBadge,
                    equippedBadge: resolvedBadge,
                    hasGender,
                    gender: resolvedGender,
                    hasNameIcon,
                    nameIcon: resolvedIcon
                };

                freshById.set(uid, liveData);
                // Cache 5 phút khi batch profiles + Gamification thành công (và nếu cần fallback auth thì auth cũng thành công)
                const neededAuth = !p;
                if (profilesOk && gamifOk && (!neededAuth || authOk)) {
                    boundedMapSet(commentAuthorProfileCache, uid, {
                        ts: Date.now(),
                        data: liveData
                    }, MAX_COMMENT_PROFILE_CACHE);
                }
            });
        }

        return list.map((c) => {
            const uid = c && c.user && typeof c.user.id === 'string' ? c.user.id.trim() : '';
            const cached = uid ? commentAuthorProfileCache.get(uid) : null;
            const live = (uid && freshById.get(uid)) || (cached && cached.data) || null;
            const u = { ...(c.user || {}) };
            if (live) {
                if (live.name) { u.displayName = live.name; u.name = live.name; }
                if (live.avatarUrl) { u.avatarUrl = live.avatarUrl; u.avatar = live.avatarUrl; }
                if (live.role) u.role = live.role;
                if (live.level > 0) u.level = live.level;
                if (live.hasLiveFrame) {
                    u.equippedFrame = live.equippedFrame;
                    u.equippedFrameUrl = live.equippedFrameUrl;
                    u.equippedFrameClass = live.equippedFrameClass;
                }
                if (live.equippedColor) u.equippedColor = live.equippedColor;
                if (live.hasLiveBadge) {
                    if (live.equippedBadge) {
                        u.equippedBadge = live.equippedBadge;
                        u.badge = live.equippedBadge;
                    } else {
                        u.equippedBadge = '';
                        u.badge = u.role === 'admin'
                            ? 'ADMIN TOP 1'
                            : (u.role === 'vip' ? 'VIP PRO' : ('LV.' + (Number(u.level) || 1)));
                    }
                }
                if (live.hasGender && live.gender !== undefined) u.gender = live.gender;
                if (live.hasNameIcon && live.nameIcon !== undefined) u.nameIcon = live.nameIcon;
            }
            // Enforce mutual exclusion on Comment.user frame fallback too (no ghost dual-frames)
            if (isExplicitNoFrameId(u.equippedFrame)) {
                u.equippedFrame = 'frame_none';
                u.equippedFrameUrl = '';
                u.equippedFrameClass = '';
            } else if (u.equippedFrameUrl && typeof u.equippedFrameUrl === 'string' && u.equippedFrameUrl.trim()) {
                u.equippedFrameClass = '';
            }
            // Only apply Anime avatar fallback if NEITHER live DB NOR Comment.user has a valid non-DiceBear avatar
            const curAva = u.avatarUrl || u.avatar || '';
            if (!curAva || isLegacyDicebearUrl(curAva)) {
                const animeAva = pickDefaultAnimeAvatar(uid || u.displayName || u.name, u.gender);
                u.avatarUrl = animeAva;
                u.avatar = animeAva;
            }
            return { ...c, user: u };
        });
    } catch (_) {
        return list;
    }
}

app.get('/api/comments/movie/:slug', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    try {
        const slug = String(req.params.slug || '').trim();
        if (!slug) {
            return res.json({ success: true, data: [], count: 0 });
        }

        const cached = movieCommentsCache.get(slug);
        if (cached && (Date.now() - cached.ts < MOVIE_COMMENTS_CACHE_TTL_MS)) {
            boundedMapTouch(movieCommentsCache, slug);
            res.setHeader('X-Comments-Cache', 'HIT');
            return res.json({
                success: true,
                data: cached.data,
                count: cached.data.length
            });
        }

        let inflight = movieCommentsInflight.get(slug);
        if (!inflight) {
            inflight = (async () => {
                let dbList = [];
                let dbOk = true;
                try {
                    if (Comment) {
                        const newestDocs = await Comment.find({ movieSlug: slug, status: { $in: ['approved', 'pending'] } })
                            .maxTimeMS(2500)
                            .sort({ createdAt: -1 })
                            .limit(MOVIE_COMMENTS_LIMIT)
                            .lean();
                        dbList = Array.isArray(newestDocs) ? newestDocs.reverse() : [];
                    }
                } catch (dbErr) {
                    dbOk = false;
                    console.warn('[Comments] MongoDB read warning:', dbErr.message);
                }

                const fallbackList = localCommentsStore.get(slug) || [];

                // Merge & deduplicate by ID
                const mapById = new Map();
                dbList.forEach(c => mapById.set(String(c._id), {
                    ...c,
                    _id: String(c._id),
                    parent: c.parentId || null
                }));
                fallbackList.forEach(c => {
                    if (!mapById.has(String(c._id))) {
                        mapById.set(String(c._id), c);
                    }
                });

                const rawList = Array.from(mapById.values());
                const list = await enrichCommentsWithLiveProfiles(rawList);
                if (dbOk) {
                    boundedMapSet(movieCommentsCache, slug, { data: list, ts: Date.now() }, MAX_MOVIE_COMMENTS_CACHE);
                }
                return list;
            })().finally(() => {
                if (movieCommentsInflight.get(slug) === inflight) {
                    movieCommentsInflight.delete(slug);
                }
            });
            movieCommentsInflight.set(slug, inflight);
        }

        const list = await inflight;
        res.setHeader('X-Comments-Cache', 'MISS');
        res.json({
            success: true,
            data: list,
            count: list.length
        });
    } catch (e) {
        res.json({ success: true, data: [], count: 0 });
    }
});

// 2b. Fetch recent comments for homepage showcase (2m SWR RAM Cache + Single-Flight + Epoch Guard)
const HOME_SHOWCASE_COMMENTS_TTL = 2 * 60 * 1000;        // 2 phút RAM cache tươi
const HOME_SHOWCASE_COMMENTS_STALE_TTL = 15 * 60 * 1000; // 15 phút phục vụ stale tức thì khi refresh nền
let homeShowcaseCommentsCache = null; // { data: Array, time: number }
let homeShowcaseCommentsInFlight = null; // { epoch: number, promise: Promise }
let homeShowcaseCommentsEpoch = 0;

function invalidateHomeShowcaseCommentsCache() {
    homeShowcaseCommentsEpoch += 1;
    homeShowcaseCommentsCache = null;
}
global.invalidateHomeShowcaseCommentsCache = invalidateHomeShowcaseCommentsCache;

const SHOWCASE_KNOWN_MOVIE_NAMES = {
    'vu-be-boi-thoi-joseon-be-boi-trieu-dai': 'Vụ Bê Bối Thời Joseon: Bê Bối Triều Đại',
    'tai-phiet-va-canh-sat-phan-2': 'Tài Phiệt Và Cảnh Sát (Phần 2)',
    'mui-pho': 'Mùi Phở',
    'con-ke-ba-nghe': 'Con Kế Ba Nghệ',
    'hen-em-ngay-nhat-thuc': 'Hẹn Em Ngày Nhật Thực',
    'tet-o-lang-dia-nguc': 'Tết Ở Làng Địa Ngục',
    'lat-mat-7-mot-dieu-uoc': 'Lật Mặt 7: Một Điều Ước',
    'ninh-an-nhu-mong': 'Ninh An Như Mộng',
    'du-phuong-hanh': 'Dữ Phượng Hành',
    'mai': 'Mai',
    'dao-hai-tac': 'Đảo Hải Tặc',
    'te-cong-hang-long-tru-yeu': 'Tế Công: Hàng Long Trừ Yêu'
};

function formatShowcaseTimeAgo(dateStr) {
    if (!dateStr) return 'Gần đây';
    const diffMs = Date.now() - new Date(dateStr).getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    if (diffMins < 5) return 'Vừa xong';
    if (diffMins < 60) return `${diffMins} phút trước`;
    if (diffHours < 24) return `${diffHours} giờ trước`;
    if (diffDays < 30) return `${diffDays} ngày trước`;
    return 'Gần đây';
}

async function refreshHomeShowcaseComments() {
    const startEpoch = homeShowcaseCommentsEpoch;
    if (homeShowcaseCommentsInFlight && homeShowcaseCommentsInFlight.epoch === startEpoch) {
        return homeShowcaseCommentsInFlight.promise;
    }
    const entry = { epoch: startEpoch, promise: null };
    entry.promise = (async () => {
        let list = [];
        let dbOk = false;
        try {
            const { connectMongoDB, mongoose } = require('./lib/mongodb');
            if (mongoose && mongoose.connection.readyState !== 1) {
                await connectMongoDB();
            }
            if (Comment) {
                list = await Comment.find({
                    status: { $ne: 'hidden' },
                    movieSlug: { $nin: ['test-realtime-movie', 'general', 'test'] }
                })
                .maxTimeMS(2500)
                .sort({ createdAt: -1 })
                .limit(20)
                .lean();
                dbOk = true;
            }
        } catch (dbErr) {
            console.warn('[Comments] MongoDB read warning for showcase:', dbErr.message);
        }

        const enrichedList = await enrichCommentsWithLiveProfiles(list || []);
        const { pickDefaultAnimeAvatar, isLegacyDicebearUrl } = require('./lib/defaultAvatars');

        const formattedList = (enrichedList || []).map((c) => {
            const userObj = c.user || {};
            const uName = userObj.displayName || userObj.name || c.userName || c.user_name || 'Khách xem phim';
            const rawAva = userObj.avatarUrl || userObj.avatar || c.avatar || c.avatarUrl || '';
            const uAvatar = (rawAva && !isLegacyDicebearUrl(rawAva))
                ? rawAva
                : pickDefaultAnimeAvatar(userObj.id || uName, userObj.gender);
            const frameId = typeof userObj.equippedFrame === 'string' ? userObj.equippedFrame.trim() : '';
            const frameUrl = isExplicitNoFrameId(frameId)
                ? ''
                : (userObj.equippedFrameUrl && typeof userObj.equippedFrameUrl === 'string' && userObj.equippedFrameUrl.trim())
                    ? userObj.equippedFrameUrl.trim()
                    : (c.equippedFrameUrl && typeof c.equippedFrameUrl === 'string' && c.equippedFrameUrl.trim())
                        ? c.equippedFrameUrl.trim()
                        : (c.frameUrl && typeof c.frameUrl === 'string' && c.frameUrl.trim())
                            ? c.frameUrl.trim()
                            : '';
            const frameClass = (isExplicitNoFrameId(frameId) || frameUrl)
                ? ''
                : (userObj.equippedFrameClass || c.equippedFrameClass || c.frameClass || '');
            const isAdmin = (uName && (uName.toLowerCase().includes('admin') || uName === 'Super Admin')) || userObj.role === 'admin' || (userObj.email && userObj.email.toLowerCase().includes('admin'));
            let badge = userObj.equippedBadge || userObj.badge || c.badge || (isAdmin ? 'ADMIN TOP 1' : (userObj.isVip ? 'VIP PRO' : 'LV.' + (userObj.level || 15)));
            if (isAdmin && (!userObj.equippedBadge) && badge && (badge.toLowerCase().includes('admin') || badge.toLowerCase().includes('top 1'))) {
                badge = 'ADMIN TOP 1';
            }
            const isVip = !!(userObj.isVip || userObj.is_vip || userObj.role === 'vip' || (badge && badge.toLowerCase().includes('vip')));
            const rawColor = userObj.equippedColor || c.equippedColor || '';
            const nameColor = rawColor || (isAdmin || isVip ? 'color_gold' : 'color_default');
            const mSlug = c.movieSlug || c.movieId || 'phim';
            const mName = c.movieName || c.movieTitle || SHOWCASE_KNOWN_MOVIE_NAMES[mSlug] || mSlug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

            let reactionsCount = 0;
            if (c.reactions && typeof c.reactions === 'object') {
                for (const key of Object.keys(c.reactions)) {
                    if (Array.isArray(c.reactions[key])) reactionsCount += c.reactions[key].length;
                }
            }
            if (Array.isArray(c.likes)) reactionsCount += c.likes.length;

            return {
                _id: String(c._id),
                userId: userObj.id || '',
                userName: uName,
                userAvatar: uAvatar,
                equippedFrame: frameId,
                equippedFrameUrl: frameUrl,
                equippedFrameClass: frameClass,
                badge: badge,
                nameColor: nameColor,
                nameIcon: typeof userObj.nameIcon === 'string' ? userObj.nameIcon : '',
                gender: typeof userObj.gender === 'string' ? userObj.gender : '',
                isAdmin: !!isAdmin,
                isVip: isVip,
                level: Number(userObj.level || (isAdmin ? 99 : (isVip ? 30 : 10))),
                timeAgo: formatShowcaseTimeAgo(c.createdAt),
                content: c.content || '',
                movieSlug: mSlug,
                movieName: mName,
                reactionsCount: reactionsCount
            };
        });

        // Epoch guard: only write cache if no invalidation occurred while this query was in-flight
        if (dbOk && homeShowcaseCommentsEpoch === startEpoch) {
            homeShowcaseCommentsCache = { data: formattedList, time: Date.now() };
        }
        return { data: formattedList, dbOk };
    })().finally(() => {
        if (homeShowcaseCommentsInFlight === entry) {
            homeShowcaseCommentsInFlight = null;
        }
    });
    homeShowcaseCommentsInFlight = entry;
    return entry.promise;
}

app.get('/api/comments/home-showcase', async (req, res) => {
    try {
        const now = Date.now();
        if (homeShowcaseCommentsCache) {
            const age = now - homeShowcaseCommentsCache.time;
            if (age < HOME_SHOWCASE_COMMENTS_TTL) {
                res.setHeader('X-API-Cache', 'HIT');
                res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
                return res.json({ success: true, data: homeShowcaseCommentsCache.data });
            }
            if (age < HOME_SHOWCASE_COMMENTS_STALE_TTL) {
                refreshHomeShowcaseComments().catch(() => {});
                res.setHeader('X-API-Cache', 'STALE');
                res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
                return res.json({ success: true, data: homeShowcaseCommentsCache.data });
            }
        }

        const fresh = await refreshHomeShowcaseComments();
        if (!fresh.dbOk && homeShowcaseCommentsCache && Array.isArray(homeShowcaseCommentsCache.data)) {
            res.setHeader('X-API-Cache', 'STALE');
            res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
            return res.json({ success: true, data: homeShowcaseCommentsCache.data });
        }

        res.setHeader('X-API-Cache', 'MISS');
        res.setHeader('Cache-Control', fresh.dbOk
            ? 'public, max-age=60, s-maxage=120, stale-while-revalidate=300'
            : 'no-store');
        return res.json({
            success: true,
            data: fresh.data
        });
    } catch (e) {
        if (homeShowcaseCommentsCache && Array.isArray(homeShowcaseCommentsCache.data)) {
            res.setHeader('X-API-Cache', 'STALE');
            res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
            return res.json({ success: true, data: homeShowcaseCommentsCache.data });
        }
        res.setHeader('Cache-Control', 'no-store');
        return res.json({ success: true, data: [] });
    }
});

// 3. Post a new comment
app.post('/api/comments', async (req, res) => {
    try {
        const { movieSlug, movieId, content, avatar, avatarUrl, parentId, isSpoiler, episodeInfo } = req.body;
        const slug = movieSlug || movieId || 'general';
        const userObj = req.body.user || req.user || {};

        // If an Authorization Bearer JWT is present, verify it safely so authenticated posts lock authoritative user.id & role
        let verifiedAuthUser = null;
        let verifiedProfile = null;
        try {
            const authHeader = req.headers.authorization || '';
            const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
            if (
                bearerToken &&
                !bearerToken.startsWith('demo_') &&
                !bearerToken.startsWith('mock-') &&
                supabaseAdmin &&
                supabaseAdmin.auth &&
                typeof supabaseAdmin.auth.getUser === 'function'
            ) {
                const authRes = await withTimeoutStatus(
                    Promise.resolve(supabaseAdmin.auth.getUser(bearerToken)).catch(() => null),
                    1500
                );
                if (authRes.ok && authRes.value && !authRes.value.error && authRes.value.data && authRes.value.data.user && authRes.value.data.user.id) {
                    verifiedAuthUser = authRes.value.data.user;
                    const profRes = await withTimeoutStatus(
                        Promise.resolve(
                            supabaseAdmin
                                .from('profiles')
                                .select('id, name, email, role, level, avatar_url, equipped_frame')
                                .eq('id', verifiedAuthUser.id)
                                .maybeSingle()
                        ).catch(() => null),
                        1200
                    );
                    if (profRes.ok && profRes.value && !profRes.value.error && profRes.value.data) {
                        verifiedProfile = profRes.value.data;
                    }
                }
            }
        } catch (_) {}

        const authMeta = verifiedAuthUser?.user_metadata || {};
        const authoritativeId = verifiedAuthUser ? String(verifiedAuthUser.id) : (userObj.id || userObj._id || '');
        const authoritativeRole = verifiedAuthUser
            ? String(verifiedProfile?.role || authMeta.role || 'user').trim().toLowerCase()
            : (userObj.role || req.user?.role || 'user');
        const resolvedName = (
            (verifiedProfile && verifiedProfile.name) ||
            userObj.displayName ||
            userObj.name ||
            authMeta.name ||
            req.user?.displayName ||
            req.user?.name ||
            'Thành viên'
        );
        const resolvedAvatar = (
            (verifiedProfile && verifiedProfile.avatar_url) ||
            avatarUrl ||
            avatar ||
            userObj.avatarUrl ||
            userObj.avatar ||
            req.user?.avatar ||
            ''
        );
        const rawFrameId = (userObj.equippedFrame !== undefined || userObj.equipped_frame !== undefined)
            ? String(userObj.equippedFrame !== undefined ? userObj.equippedFrame : userObj.equipped_frame).trim().slice(0, 120)
            : String((verifiedProfile && verifiedProfile.equipped_frame) || '').trim().slice(0, 120);
        let resolvedFrameUrl = typeof (userObj.equippedFrameUrl ?? userObj.equipped_frame_url) === 'string'
            ? String(userObj.equippedFrameUrl ?? userObj.equipped_frame_url).trim()
            : '';
        let resolvedFrameClass = typeof (userObj.equippedFrameClass ?? userObj.equipped_frame_class) === 'string'
            ? String(userObj.equippedFrameClass ?? userObj.equipped_frame_class).trim()
            : '';
        if (isExplicitNoFrameId(rawFrameId)) {
            resolvedFrameUrl = '';
            resolvedFrameClass = '';
        } else if (resolvedFrameUrl) {
            resolvedFrameClass = '';
        }
        const resolvedLevel = Number(userObj.level) || Number(verifiedProfile?.level) || 15;
        const resolvedBadge = userObj.equippedBadge || userObj.badge || (
            authoritativeRole === 'admin'
                ? 'ADMIN TOP 1'
                : ((authoritativeRole === 'vip' || userObj.isVip) ? 'VIP PRO' : 'LV.' + resolvedLevel)
        );

        const finalUser = {
            id: authoritativeId,
            displayName: resolvedName,
            name: resolvedName,
            email: (verifiedProfile && verifiedProfile.email) || (verifiedAuthUser && verifiedAuthUser.email) || userObj.email || req.user?.email || '',
            avatarUrl: resolvedAvatar,
            avatar: resolvedAvatar,
            equippedFrame: rawFrameId,
            equippedFrameUrl: resolvedFrameUrl,
            equippedFrameClass: resolvedFrameClass,
            equippedColor: userObj.equippedColor || userObj.equipped_color || 'color_default',
            gender: typeof userObj.gender === 'string' ? userObj.gender.slice(0, 24) : '',
            nameIcon: typeof (userObj.nameIcon ?? userObj.name_icon) === 'string' ? String(userObj.nameIcon ?? userObj.name_icon).slice(0, 12) : '',
            role: authoritativeRole,
            level: resolvedLevel,
            badge: resolvedBadge,
            equippedBadge: resolvedBadge
        };

        const newCmtData = {
            movieSlug: slug,
            movieId: movieId || slug,
            user: finalUser,
            content: (content || '').trim(),
            parent: parentId || null,
            parentId: parentId || null,
            isSpoiler: !!isSpoiler,
            episodeInfo: episodeInfo || '',
            likes: [],
            reactions: {},
            createdAt: new Date()
        };

        let savedDoc = null;
        try {
            if (Comment) {
                const doc = new Comment({
                    movieSlug: slug,
                    movieId: movieId || slug,
                    user: finalUser,
                    content: newCmtData.content,
                    isSpoiler: newCmtData.isSpoiler,
                    parentId: newCmtData.parentId,
                    episodeInfo: newCmtData.episodeInfo,
                    likes: [],
                    reactions: {}
                });
                savedDoc = await doc.save();
                newCmtData._id = String(savedDoc._id);
                newCmtData.createdAt = savedDoc.createdAt;
            }
        } catch (dbErr) {
            console.warn('[Comments] MongoDB save warning:', dbErr.message);
        }

        if (!savedDoc) {
            if (!newCmtData._id) {
                newCmtData._id = 'cmt_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
            }
            // Only keep in-memory fallback when MongoDB save fails (prevents deleted/hidden comments resurrecting)
            if (!localCommentsStore.has(slug)) {
                localCommentsStore.set(slug, []);
            }
            localCommentsStore.get(slug).push(newCmtData);
        }

        // Realtime Broadcast to all connected clients on this movie
        broadcastCommentSSE(slug, 'new_comment', newCmtData);
        invalidateHomeShowcaseCommentsCache();
        try {
            const communityHub = require('./lib/communityHub.service');
            if (communityHub && typeof communityHub.invalidateCommunityHubCache === 'function') {
                communityHub.invalidateCommunityHubCache();
            }
        } catch (_) {}

        res.json({ success: true, data: newCmtData });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// 4. React to a comment (Like, Love, Haha, Wow, Sad, Angry)
app.post('/api/comments/:id/react', async (req, res) => {
    try {
        const commentId = req.params.id;
        const { slug, reactionType, userKey } = req.body;
        if (!userKey) return res.json({ success: false, message: 'Missing userKey' });

        let reactedMovieSlug = slug || '';
        try {
            const { mongoose } = require('./lib/mongodb');
            if (Comment && mongoose && mongoose.Types.ObjectId.isValid(commentId)) {
                const cmt = await Comment.findById(commentId);
                if (cmt) {
                    if (!reactedMovieSlug && cmt.movieSlug) reactedMovieSlug = cmt.movieSlug;
                    let reactions = cmt.reactions || new Map();
                    // Remove userKey from all reactions
                    for (const [type, users] of reactions.entries()) {
                        const filtered = (users || []).filter(u => u !== userKey);
                        reactions.set(type, filtered);
                    }
                    if (reactionType) {
                        const current = reactions.get(reactionType) || [];
                        if (!current.includes(userKey)) {
                            current.push(userKey);
                            reactions.set(reactionType, current);
                        }
                    }
                    cmt.reactions = reactions;
                    if (typeof cmt.markModified === 'function') cmt.markModified('reactions');
                    await cmt.save();
                }
            }
        } catch (e) { }

        // Broadcast reaction to realtime listeners & invalidate movie comment cache
        if (reactedMovieSlug) {
            invalidateMovieCommentsCache(reactedMovieSlug);
        } else {
            invalidateMovieCommentsCache();
        }
        if (slug) {
            broadcastCommentSSE(slug, 'reaction_updated', { commentId, reactionType, userKey });
        }
        invalidateHomeShowcaseCommentsCache();
        if (typeof global.invalidateCommunityHubCache === 'function') {
            global.invalidateCommunityHubCache();
        }

        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// ==========================================
// 👤 ACTOR AVATAR RESOLVER (TMDB + Wikipedia + In-memory Cache)
// ==========================================
const actorAvatarCache = new Map();

function normalizePersonName(str) {
    if (!str) return '';
    return str.normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/đ/g, 'd').replace(/Đ/g, 'D')
              .toLowerCase()
              .replace(/[^a-z0-9\s]/g, '')
              .replace(/\s+/g, ' ')
              .trim();
}

function cleanActorTitle(name) {
    if (!name) return '';
    return name.replace(/^(NSƯT|NSND|Nghệ sĩ|Đạo diễn|MC|Diễn viên)\s+/i, '').trim();
}

app.get('/api/actor-avatar', async (req, res) => {
    try {
        const rawName = (req.query.name || '').trim();
        if (!rawName || rawName === 'Đang cập nhật' || rawName.length < 2) {
            return res.json({ success: false, url: null });
        }

        const cleanedName = cleanActorTitle(rawName);
        if (!cleanedName || cleanedName.length < 2) {
            return res.json({ success: false, url: null });
        }

        const cacheKey = cleanedName.toLowerCase();
        if (actorAvatarCache.has(cacheKey)) {
            const cachedUrl = actorAvatarCache.get(cacheKey);
            if (cachedUrl) {
                res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
            } else {
                res.setHeader('Cache-Control', 'public, max-age=86400');
            }
            return res.json({ success: !!cachedUrl, url: cachedUrl });
        }

        const targetNorm = normalizePersonName(cleanedName);

        // 1. Try TMDB Person Search with Strict Name Verification
        try {
            const tmdbRes = await axios.get(`${TMDB_BASE_URL}/search/person`, {
                params: {
                    api_key: TMDB_API_KEY,
                    query: cleanedName
                },
                timeout: 2500
            });
            const results = tmdbRes.data?.results || [];
            if (results.length > 0) {
                const match = results.find(p => {
                    if (!p.profile_path) return false;
                    const pNorm = normalizePersonName(p.name || '');
                    const pOrig = normalizePersonName(p.original_name || '');
                    if (pNorm === targetNorm || pOrig === targetNorm) return true;
                    // If target has at least 2 words, allow exact token matching
                    if (targetNorm.includes(' ')) {
                        if (pNorm === targetNorm || pNorm.startsWith(targetNorm + ' ') || pNorm.endsWith(' ' + targetNorm)) return true;
                        if (pOrig === targetNorm || pOrig.startsWith(targetNorm + ' ') || pOrig.endsWith(' ' + targetNorm)) return true;
                    }
                    return false;
                });
                if (match && match.profile_path) {
                    const imgUrl = `https://image.tmdb.org/t/p/w300${match.profile_path}`;
                    actorAvatarCache.set(cacheKey, imgUrl);
                    res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
                    return res.json({ success: true, url: imgUrl });
                }
            }
        } catch (e) { }

        // Helper to check valid person photo from Wikipedia
        const isValidWikiPhoto = (imgUrl, title, summaryData) => {
            if (!imgUrl) return false;
            const lowerUrl = imgUrl.toLowerCase();
            if (lowerUrl.includes('.svg') || lowerUrl.includes('map') || lowerUrl.includes('flag') || lowerUrl.includes('logo') || lowerUrl.includes('diagram') || lowerUrl.includes('location')) {
                return false;
            }
            const tNorm = normalizePersonName(title || '');
            if (tNorm !== targetNorm && !tNorm.includes(targetNorm)) {
                return false;
            }
            const text = `${summaryData?.description || ''} ${summaryData?.extract || ''}`.toLowerCase();
            return /diễn viên|nghệ sĩ|ca sĩ|người|sinh năm|đạo diễn|nhân vật|actor|actress|artist|director/.test(text);
        };

        // 2. Try Wikipedia VI & EN Direct Summaries in parallel (prefer VI over EN, cuts sequential wait in half)
        const wikiHeaders = { 'User-Agent': 'APhimSuper/2.0 (webmaster@aphim.com)' };
        const [wikiViSettled, wikiEnSettled] = await Promise.allSettled([
            axios.get(`https://vi.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanedName)}`, {
                timeout: 1800,
                headers: wikiHeaders
            }),
            axios.get(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanedName)}`, {
                timeout: 1800,
                headers: wikiHeaders
            })
        ]);
        for (const s of [wikiViSettled, wikiEnSettled]) {
            if (s.status === 'fulfilled') {
                const d = s.value?.data;
                const imgUrl = d?.thumbnail?.source;
                if (imgUrl && isValidWikiPhoto(imgUrl, d?.title, d)) {
                    actorAvatarCache.set(cacheKey, imgUrl);
                    res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
                    return res.json({ success: true, url: imgUrl });
                }
            }
        }

        // 3. Try Wikipedia VI OpenSearch (only when both direct summaries miss)
        try {
            const searchRes = await axios.get('https://vi.wikipedia.org/w/api.php', {
                params: {
                    action: 'opensearch',
                    search: cleanedName,
                    limit: 3,
                    format: 'json'
                },
                timeout: 1800,
                headers: wikiHeaders
            });
            const titles = searchRes.data?.[1] || [];
            for (const title of titles) {
                const tNorm = normalizePersonName(title);
                if (tNorm === targetNorm || tNorm.includes(targetNorm)) {
                    try {
                        const sumRes = await axios.get(`https://vi.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, {
                            timeout: 1600,
                            headers: wikiHeaders
                        });
                        const imgUrl = sumRes.data?.thumbnail?.source;
                        if (imgUrl && isValidWikiPhoto(imgUrl, title, sumRes.data)) {
                            actorAvatarCache.set(cacheKey, imgUrl);
                            res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
                            return res.json({ success: true, url: imgUrl });
                        }
                    } catch (e) { }
                }
            }
        } catch (e) { }

        // Negative cache
        actorAvatarCache.set(cacheKey, null);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.json({ success: false, url: null });

    } catch (err) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.json({ success: false, url: null });
    }
});

// ==========================================
// 📡 SECONDARY SOURCES PROXY (VSMov & NguonC)
// ==========================================
const vsmovCache = new Map();
const _vsmovInflight = new Map();
const _vsmovFastInflight = new Map();
const MAX_VSMOV_CACHE = 800;
const nguoncCache = new Map();
const MAX_NGUONC_CACHE = 800;
const sofaflixFastCache = new Map();
const _sofaflixFastInflight = new Map();
const MAX_SOFAFLIX_FAST_CACHE = 800;
const customStreams = require('./lib/customStreams');

function normalizeEpMatchKey(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    if (s === 'full' || s === 'tap-full' || s === 'tập full' || s === 'bản full') return 'full';
    const stripped = s.replace(/^(?:tập|tap|ep|episode)[\s\-_:]*/i, '').trim();
    if (/^\d+$/.test(stripped)) return String(parseInt(stripped, 10));
    return stripped || s;
}

function findMatchingEpisode(serverData, cleanEp) {
    if (!Array.isArray(serverData) || serverData.length === 0) return null;
    if (!cleanEp) return serverData[0];
    const targetKey = normalizeEpMatchKey(cleanEp);
    if (!targetKey) return serverData[0];
    const hit = serverData.find(ep => {
        if (!ep) return false;
        const slugKey = normalizeEpMatchKey(ep.slug);
        const nameKey = normalizeEpMatchKey(ep.name);
        return slugKey === targetKey || nameKey === targetKey;
    });
    return hit || null;
}

function serverHasRequestedEpisode(server, cleanEp) {
    if (!server || !Array.isArray(server.server_data) || server.server_data.length === 0) return false;
    if (!cleanEp) return true;
    return Boolean(findMatchingEpisode(server.server_data, cleanEp));
}

function normalizeExternalServersResult(raw) {
    if (!raw) return [];
    let list = [];
    if (Array.isArray(raw)) {
        list = raw;
    } else if (Array.isArray(raw.episodes)) {
        list = raw.episodes;
    } else if (Array.isArray(raw.servers)) {
        list = raw.servers;
    } else if (Array.isArray(raw.server_data)) {
        list = [raw];
    }
    return list.filter(s => s && Array.isArray(s.server_data) && s.server_data.length > 0);
}

function unwrapProxyTargetUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s) return '';
    if (s.includes('/api/proxy/') && s.includes('url=')) {
        try {
            const qIdx = s.indexOf('?');
            if (qIdx !== -1) {
                const target = new URLSearchParams(s.slice(qIdx + 1)).get('url');
                if (target) return target.trim();
            }
        } catch (_) {}
    }
    return s;
}

function detectServerLangTag(server) {
    const raw = `${server?.server_name || ''} ${server?.original_server_name || ''}`.toLowerCase();
    if (raw.includes('song ngữ') || raw.includes('song ngu') || raw.includes('bilingual')) return 'song-ngu';
    if (raw.includes('thuyết minh') || raw.includes('thuyet minh') || raw.includes('vicdn-female') || raw.includes('vicdn-male') || /\btm\b/.test(raw)) return 'thuyet-minh';
    if (raw.includes('lồng tiếng') || raw.includes('long tieng') || /\blt\b/.test(raw)) return 'long-tieng';
    return 'vietsub';
}

function getLangDisplayLabel(langTag) {
    if (langTag === 'song-ngu') return 'Song Ngữ';
    if (langTag === 'thuyet-minh') return 'Thuyết Minh';
    if (langTag === 'long-tieng') return 'Lồng Tiếng';
    return 'Vietsub';
}

const CATALOG_SEASON_SUFFIX_RE = /^(?:phan|season|ss|tap|part|mua)(?:-\d+|\d+)$/i;

function lookupLocalNameHints(cleanSlug) {
    const targetSlug = String(cleanSlug || '').trim().toLowerCase();
    let name = '';
    let originName = '';
    let matchedSlug = '';
    let year = null;
    let type = '';
    try {
        if (typeof movieMetadataCache !== 'undefined') {
            const mHit = movieMetadataCache.get(targetSlug);
            if (mHit && mHit.data) {
                if (mHit.data.name) name = String(mHit.data.name).trim();
                if (mHit.data.origin_name) originName = String(mHit.data.origin_name).trim();
                if (mHit.data.year) year = mHit.data.year;
                if (mHit.data.type) type = String(mHit.data.type).trim().toLowerCase();
                matchedSlug = targetSlug;
            }
        }
    } catch (_) {}
    try {
        if (!name && typeof seoCatalogMap !== 'undefined') {
            const cHit = seoCatalogMap.get(targetSlug);
            if (cHit && cHit.name) {
                name = String(cHit.name).trim();
                matchedSlug = String(cHit.slug || targetSlug).trim().toLowerCase();
            }
            if (!originName && cHit && cHit.origin_name) originName = String(cHit.origin_name).trim();
            if (!year && cHit && cHit.year) year = cHit.year;
            if (!type && cHit && typeof cHit.isSingle === 'boolean') type = cHit.isSingle ? 'single' : 'series';
        }
    } catch (_) {}
    // Guarded hyphen-boundary prefix/suffix fallback (e.g. 'toi-ac-ngo-ngan' -> 'toi-ac-ngo-ngan-toi-pham-iq-thap')
    // Guarded to >= 8 chars and >= 3 tokens so short slugs (e.g. 'me-min') never false-match unrelated titles
    try {
        if (!name && targetSlug.length >= 8 && typeof seoCatalogList !== 'undefined' && Array.isArray(seoCatalogList)) {
            const tokens = targetSlug.split('-').filter(Boolean);
            if (tokens.length >= 3) {
                const hasSeasonTag = /(?:^|-)(?:phan|season|ss|mua)-?\d+(?:$|-)/i.test(targetSlug);
                let bestMatch = null;
                let bestScore = 0;
                for (let i = 0; i < seoCatalogList.length; i++) {
                    const item = seoCatalogList[i];
                    if (!item || !item.slug) continue;
                    const mSlug = String(item.slug).trim().toLowerCase();
                    if (!mSlug || mSlug === targetSlug) continue;
                    let score = 0;
                    if (mSlug.startsWith(`${targetSlug}-`)) {
                        const rest = mSlug.slice(targetSlug.length + 1);
                        if (hasSeasonTag || !CATALOG_SEASON_SUFFIX_RE.test(rest)) {
                            score = 95 - Math.min(20, Math.floor(rest.length / 4));
                        }
                    } else if (mSlug.endsWith(`-${targetSlug}`)) {
                        const lead = mSlug.slice(0, mSlug.length - targetSlug.length - 1);
                        if (lead.length >= 3) {
                            score = 88 - Math.min(20, Math.floor(lead.length / 4));
                        }
                    }
                    if (score > bestScore) {
                        bestScore = score;
                        bestMatch = item;
                    }
                }
                if (bestMatch) {
                    if (bestMatch.name) name = String(bestMatch.name).trim();
                    if (bestMatch.origin_name) originName = String(bestMatch.origin_name).trim();
                    if (!year && bestMatch.year) year = bestMatch.year;
                    if (!type && typeof bestMatch.isSingle === 'boolean') type = bestMatch.isSingle ? 'single' : 'series';
                    matchedSlug = String(bestMatch.slug).trim().toLowerCase();
                }
            }
        }
    } catch (_) {}
    return { name, originName, matchedSlug, year, type };
}

function mergeDeduplicateAndRankServers(serverLists, { isSingle = false, preserveCustom = false } = {}) {
    const rawServers = [];
    for (const grp of (Array.isArray(serverLists) ? serverLists : [])) {
        for (const srv of normalizeExternalServersResult(grp)) {
            rawServers.push(srv);
        }
    }
    if (rawServers.length === 0) return [];

    // Enrich VSMov embeds -> direct native link_m3u8 while preserving link_embed
    const enriched = streamRanker.enrichVsmovEpisodes(rawServers);

    const byKey = new Map();
    const order = [];

    for (const srv of enriched) {
        const cleanedData = (srv.server_data || [])
            .filter(ep => ep && (ep.link_m3u8 || ep.link_embed))
            .map(ep => {
                const item = {
                    name: ep.name || 'Tập 1',
                    slug: ep.slug || 'tap-1',
                    link_m3u8: String(ep.link_m3u8 || '').trim(),
                    link_embed: String(ep.link_embed || '').trim(),
                    subtitles: Array.isArray(ep.subtitles) ? ep.subtitles : []
                };
                if (ep.prefer_embed === true || srv.prefer_embed === true) item.prefer_embed = true;
                if (ep.episode_id) item.episode_id = String(ep.episode_id).trim();
                if (typeof ep.has_hardsub === 'boolean') item.has_hardsub = ep.has_hardsub;
                if (typeof ep.has_vietsub === 'boolean') item.has_vietsub = ep.has_vietsub;
                if (typeof ep.subtitle_status === 'string') item.subtitle_status = ep.subtitle_status;
                return item;
            });
        if (cleanedData.length === 0) continue;
        if (isSingle && cleanedData.length > 1 && srv._allowMismatch !== true && !srv._isPrimary) {
            continue;
        }

        const sample = cleanedData[0];
        const rawSampleUrl = String(sample.link_m3u8 || sample.link_embed || '').trim();
        const primaryUrl = unwrapProxyTargetUrl(rawSampleUrl).toLowerCase();
        const langTag = detectServerLangTag(srv);

        // Giữ nguyên track= cho ViCDN lazy URLs (female vs male không bị gộp nhầm)
        let vicdnTrackSuffix = '';
        if (rawSampleUrl.includes('/api/proxy/') && /[?&]track=([a-z0-9_-]+)/i.test(rawSampleUrl)) {
            const tm = rawSampleUrl.match(/[?&]track=([a-z0-9_-]+)/i);
            if (tm && tm[1]) vicdnTrackSuffix = `|track=${tm[1].toLowerCase()}`;
        }

        // Dedup KKPhim xuyên host, dedup VSMov theo (langTag + hd/4k), và dedup Song Ngữ theo (sub vs dub) để KHÔNG BAO GIỜ hiện 2 nút trùng nhau!
        const is4kSrv = Boolean(srv.is_4k || /\b4k\b|2160p/i.test(`${srv.server_name || ''} ${srv.original_server_name || ''}`));
        let dedupKey = `${langTag}|${primaryUrl}${vicdnTrackSuffix}`;
        const vsmovIdMatch = primaryUrl.match(/streamvsmov\.com\/(?:video|stream)\/([a-f0-9-]{16,})/i);
        if (langTag === 'song-ngu') {
            const isSnDub = /thuyết minh|thuyet minh|lồng tiếng|long tieng/i.test(`${srv.server_name || ''} ${srv.original_server_name || ''}`);
            dedupKey = `song-ngu:${isSnDub ? 'dub' : 'sub'}`;
        } else if (vsmovIdMatch && vsmovIdMatch[1]) {
            dedupKey = `${langTag}|vsmov:${is4kSrv ? '4k' : 'hd'}`;
        } else if (streamRanker.getStreamCdnFamily(primaryUrl) === 'kkphim') {
            const kkPathMatch = primaryUrl.match(/\/(\d{8}\/[a-z0-9_-]+\/index\.m3u8)/i);
            if (kkPathMatch && kkPathMatch[1]) {
                dedupKey = `${langTag}|kkphim:${kkPathMatch[1].toLowerCase()}`;
            }
        }

        const rawCombinedName = `${srv.server_name || ''} ${srv.original_server_name || ''}`.toLowerCase();
        const hasLangKeyword = /vietsub|song ngữ|song ngu|bilingual|thuyết minh|thuyet minh|lồng tiếng|long tieng/.test(rawCombinedName);
        const preferredOrigName = (srv.server_name && /vietsub|song ngữ|song ngu|thuyết minh|thuyet minh|lồng tiếng|long tieng/i.test(srv.server_name))
            ? String(srv.server_name).trim()
            : (hasLangKeyword ? String(srv.original_server_name || srv.server_name).trim() : getLangDisplayLabel(langTag));

        const candidate = {
            ...srv,
            original_server_name: preferredOrigName,
            server_data: cleanedData
        };

        if (!byKey.has(dedupKey)) {
            byKey.set(dedupKey, candidate);
            order.push(dedupKey);
        } else {
            const existing = byKey.get(dedupKey);
            const existSubCount = (existing.server_data[0]?.subtitles || []).length;
            const candSubCount = (candidate.server_data[0]?.subtitles || []).length;
            const existTier = streamRanker.getServerSpeedTier(existing);
            const candTier = streamRanker.getServerSpeedTier(candidate);

            // PhimAPI sống luôn thắng sofaflix_kkphim khi trùng path KKPhim (tránh ghi đè bằng host cũ)
            const existingIsPhimapiKk = existing._provider === 'phimapi' && candidate._provider === 'sofaflix_kkphim';
            const candIsPhimapiKk = candidate._provider === 'phimapi' && existing._provider === 'sofaflix_kkphim';
            // Với Song Ngữ, ưu tiên bản có luồng HLS sạch + phụ đề VTT (không bị Cloudflare Turnstile trên iPhone Safari!)
            const candIsCleanSn = langTag === 'song-ngu' && candidate.prefer_embed !== true && (candidate.server_data || []).some(e => e && e.link_m3u8);
            const existIsCleanSn = langTag === 'song-ngu' && existing.prefer_embed !== true && (existing.server_data || []).some(e => e && e.link_m3u8);
            const candBeatsSn = candIsCleanSn && !existIsCleanSn;
            const existBeatsSn = existIsCleanSn && !candIsCleanSn;

            const preferCandidate = existingIsPhimapiKk
                ? false
                : (candIsPhimapiKk
                    ? true
                    : (candBeatsSn
                        ? true
                        : (existBeatsSn
                            ? false
                            : (candidate.server_data.length > existing.server_data.length ||
                                (candidate.server_data.length === existing.server_data.length && candTier < existTier) ||
                                (candidate.server_data.length === existing.server_data.length && candTier === existTier && candSubCount > existSubCount) ||
                                (candidate.server_data.length === existing.server_data.length && candTier === existTier && candSubCount === existSubCount && Boolean(candidate.is_sofaflix) && !existing.is_sofaflix)))));

            // Khi trùng UUID VSMov giữa vsmov.com (HLS) và sofaflix_vsmov_embed (prefer_embed): gộp thành 1 nút duy nhất, giữ tập nhiều hơn + giữ prefer_embed để 0% tải VPS mọi thiết bị!
            const isKkMerge = existingIsPhimapiKk || candIsPhimapiKk;
            const mergedIsSofaflix = isKkMerge ? false : Boolean(existing.is_sofaflix || candidate.is_sofaflix);
            const mergedPreferEmbed = (isKkMerge || langTag === 'song-ngu') ? false : Boolean(existing.prefer_embed === true || candidate.prefer_embed === true);
            const mergedSourceTag = isKkMerge ? '' : (candidate.source_tag || existing.source_tag || '');
            const mergedIs4k = Boolean(existing.is_4k || candidate.is_4k);

            const applyMergedFlags = (targetSrv) => {
                if (mergedIsSofaflix) targetSrv.is_sofaflix = true;
                if (mergedSourceTag) targetSrv.source_tag = mergedSourceTag;
                if (mergedIs4k) targetSrv.is_4k = true;
                if (mergedPreferEmbed) {
                    targetSrv.prefer_embed = true;
                    targetSrv.server_data = targetSrv.server_data.map((ep) => {
                        if (ep && ep.link_embed) {
                            return { ...ep, link_m3u8: '', prefer_embed: true };
                        }
                        return ep;
                    });
                }
            };

            if (preferCandidate) {
                if (existSubCount > 0 && candSubCount === 0) {
                    candidate.server_data = candidate.server_data.map((ep, idx) => {
                        const oldEp = existing.server_data[idx];
                        return (oldEp && Array.isArray(oldEp.subtitles) && oldEp.subtitles.length > 0 && (!ep.subtitles || ep.subtitles.length === 0))
                            ? { ...ep, subtitles: oldEp.subtitles, ...(oldEp.episode_id && !ep.episode_id ? { episode_id: oldEp.episode_id } : {}) }
                            : ep;
                    });
                }
                applyMergedFlags(candidate);
                byKey.set(dedupKey, candidate);
            } else {
                if (candSubCount > 0 && existSubCount === 0) {
                    existing.server_data = existing.server_data.map((ep, idx) => {
                        const newEp = candidate.server_data[idx];
                        return (newEp && Array.isArray(newEp.subtitles) && newEp.subtitles.length > 0 && (!ep.subtitles || ep.subtitles.length === 0))
                            ? { ...ep, subtitles: newEp.subtitles, ...(newEp.episode_id && !ep.episode_id ? { episode_id: newEp.episode_id } : {}) }
                            : ep;
                    });
                }
                applyMergedFlags(existing);
            }
        }
    }

    let deduped = order.map(k => byKey.get(k)).filter(Boolean);

    // Bỏ server Song Ngữ chỉ còn playembed.vip (không có link_m3u8) nếu đã có server Song Ngữ có link_m3u8 chạy được (ngoại trừ máy chủ chủ đích prefer_embed nguyên bản SofaFlix)
    const hasPlayableSongNgu = deduped.some(s =>
        detectServerLangTag(s) === 'song-ngu' &&
        Array.isArray(s.server_data) &&
        s.server_data.some(ep => ep && ep.link_m3u8)
    );
    if (hasPlayableSongNgu) {
        deduped = deduped.filter(s => {
            if (s.prefer_embed === true) return true;
            if (detectServerLangTag(s) !== 'song-ngu') return true;
            const hasM3u8 = Array.isArray(s.server_data) && s.server_data.some(ep => ep && ep.link_m3u8);
            if (hasM3u8) return true;
            const onlyPlayembed = Array.isArray(s.server_data) && s.server_data.every(ep => !ep.link_m3u8 && String(ep.link_embed || '').includes('playembed.vip'));
            return !onlyPlayembed;
        });
    }

    const sorted = preserveCustom
        ? deduped
        : streamRanker.sortServersBySpeed(deduped);

    // Format clear, transparent labels (nhãn SofaFlix rõ ràng, không bao giờ chôn dưới "Nguồn 3")
    const baseLabels = sorted.map((srv) => {
        const sampleEp = srv.server_data.find(e => e && (e.link_m3u8 || e.link_embed)) || srv.server_data[0];
        const sampleUrl = String(sampleEp?.link_m3u8 || sampleEp?.link_embed || '');
        const fam = streamRanker.getStreamCdnFamily(sampleUrl);
        const tier = streamRanker.getServerSpeedTier(srv);
        const langTag = detectServerLangTag(srv);
        const langLabel = getLangDisplayLabel(langTag);
        const isSofaflix = Boolean(srv.is_sofaflix || srv.source_tag === 'SofaFlix' || /sofaflix/i.test(`${srv.server_name || ''} ${srv.original_server_name || ''}`));

        if (srv._isCustom || tier === 0 || fam === 'r2') {
            return { langLabel, cdnTag: 'VIP Fast', preserveRaw: Boolean(srv._isCustom && srv.server_name && !/^nguồn\s*\d+$/i.test(srv.server_name)) };
        }
        if (langTag === 'song-ngu') {
            const isVp = srv._provider === 'sofaflix_vp_embed' || /playembed\.vip/i.test(sampleUrl) || /\(vp\)/i.test(srv.server_name || '');
            if (isVp) {
                const isTmSn = /thuyết minh|thuyet minh|lồng tiếng|long tieng/i.test(`${srv.server_name || ''} ${srv.original_server_name || ''}`);
                return { langLabel: isTmSn ? 'Song Ngữ + Thuyết Minh' : 'Song Ngữ', cdnTag: 'VP', preserveRaw: false };
            }
            return { langLabel, cdnTag: '', preserveRaw: Boolean(srv.server_name && /song ngữ/i.test(srv.server_name)) };
        }
        if (fam === 'vicdn' || srv._provider === 'sofaflix_vicdn' || srv._provider === 'sofaflix_vicdn_embed' || srv._provider === 'vicdn') {
            const isMaleVicdn = srv.original_server_name === 'vicdn-male' || /thuyết minh nam/i.test(srv.server_name || '');
            return { langLabel: isMaleVicdn ? 'Thuyết Minh Nam' : langLabel, cdnTag: 'ViCDN', preserveRaw: false };
        }
        if (fam === 'vsmov' || srv._provider === 'vsmov' || srv._provider === 'sofaflix_vsmov_embed' || srv._provider === 'sofaflix_vsmov') {
            const is4kTag = Boolean(srv.is_4k || /\b4k\b/i.test(srv.server_name || ''));
            return { langLabel: is4kTag ? `${langLabel} 4K` : langLabel, cdnTag: '', preserveRaw: false, hideProviderTag: true };
        }
        if (fam === 'kkphim' || srv._provider === 'phimapi') {
            return { langLabel, cdnTag: 'KKPhim', preserveRaw: false };
        }
        if (fam === 'oncdn') {
            return { langLabel, cdnTag: 'OnCDN', preserveRaw: false };
        }
        if (srv._provider === 'nguonc' || /streamc\.xyz/i.test(sampleUrl)) {
            return { langLabel, cdnTag: 'NguonC', preserveRaw: false };
        }
        return { langLabel, cdnTag: '', preserveRaw: false };
    });

    const groupTotals = new Map();
    for (const info of baseLabels) {
        const key = `${info.langLabel}|${info.cdnTag}`;
        groupTotals.set(key, (groupTotals.get(key) || 0) + 1);
    }
    const groupSeen = new Map();

    return sorted.map((srv, idx) => {
        const info = baseLabels[idx];
        const key = `${info.langLabel}|${info.cdnTag}`;
        const count = (groupSeen.get(key) || 0) + 1;
        groupSeen.set(key, count);
        const total = groupTotals.get(key) || 1;
        const isSofaflix = Boolean(srv.is_sofaflix || srv.source_tag === 'SofaFlix' || /sofaflix/i.test(info.cdnTag || ''));

        let displayName;
        if (info.preserveRaw) {
            displayName = String(srv.server_name).trim();
        } else if (info.cdnTag) {
            displayName = total > 1
                ? `${info.langLabel} #${count} (${info.cdnTag})`
                : `${info.langLabel} (${info.cdnTag})`;
        } else {
            displayName = total > 1 ? `${info.langLabel} #${count}` : info.langLabel;
        }
        // Không bao giờ hiển thị tên trang bên thứ 3 (SofaFlix / VSMov) lên nhãn máy chủ người dùng
        const stripVisibleProviderTag = (val) => String(val || '')
            .replace(/\s*[•·|/-]\s*(?:sofaflix|vsmov)\b/gi, '')
            .replace(/\s*\(\s*(?:sofaflix|vsmov)\s*\)/gi, '')
            .replace(/\b(?:sofaflix|vsmov)\b/gi, '')
            .replace(/\(\s+/g, '(')
            .replace(/\s+\)/g, ')')
            .replace(/\(\s*\)/g, '')
            .replace(/\s{2,}/g, ' ')
            .trim();
        displayName = stripVisibleProviderTag(displayName);

        const out = {
            server_name: displayName,
            original_server_name: (isSofaflix || info.hideProviderTag || info.cdnTag === 'ViCDN' || info.cdnTag === 'VP')
                ? displayName
                : (stripVisibleProviderTag(srv.original_server_name) || displayName),
            server_data: srv.server_data
        };
        if (isSofaflix) {
            out.is_sofaflix = true;
            out.source_tag = info.cdnTag || (srv.source_tag && !/sofaflix|vsmov/i.test(srv.source_tag) ? srv.source_tag : '');
        }
        if (srv.prefer_embed === true) out.prefer_embed = true;
        if (srv.is_4k) out.is_4k = true;
        if (typeof srv.has_hardsub === 'boolean') out.has_hardsub = srv.has_hardsub;
        if (typeof srv.has_vietsub === 'boolean') out.has_vietsub = srv.has_vietsub;
        if (typeof srv.subtitle_status === 'string') out.subtitle_status = srv.subtitle_status;
        return out;
    });
}

function overlayAndRankCachedEpisodes(episodes, { preserveCustom = false } = {}) {
    if (!Array.isArray(episodes) || episodes.length === 0) return [];
    const overlaid = vsmovSubtitleService.overlayCachedVsmovMetadata(episodes);
    return preserveCustom ? overlaid : streamRanker.sortServersBySpeed(overlaid);
}

async function hydrateAndRankWebEpisodes(episodes, { focusEpSlug = '', maxSyncEpisodes = 10, budgetMs = 950, preserveCustom = false, onBackgroundDone = null } = {}) {
    if (!Array.isArray(episodes) || episodes.length === 0) return [];
    const hydrated = await vsmovSubtitleService.hydrateVsmovServers(episodes, {
        focusEpSlug,
        maxSyncEpisodes,
        budgetMs,
        onBackgroundDone
    });
    return preserveCustom ? hydrated : streamRanker.sortServersBySpeed(hydrated);
}

function isVsmovCandidateMatch({ candSlug, cleanSlug, expectedName, expectedOriginName, expectedYear, vsmovMovie }) {
    if (candSlug === cleanSlug) return true;
    const vm = vsmovMovie || {};
    const parseYear = (y) => {
        const m = String(y || '').match(/(19|20)\d{2}/);
        return m ? parseInt(m[0], 10) : 0;
    };
    const eYear = parseYear(expectedYear);
    const vYear = parseYear(vm.year);
    if (eYear >= 1900 && vYear >= 1900 && Math.abs(eYear - vYear) > 1) {
        return false;
    }

    const norm = (s) => streamRanker.slugifyVietnamese(s || '');
    const eNames = [norm(expectedName), norm(expectedOriginName)].filter(Boolean);
    const vNames = [norm(vm.name), norm(vm.origin_name)].filter(Boolean);
    if (eNames.length === 0) {
        // Nếu không có tên gốc để đối chiếu thì không được nhận bừa phim từ slug rút gọn
        return false;
    }
    if (vNames.length === 0) return false;
    for (const vn of vNames) {
        for (const en of eNames) {
            if (vn === en) return true;
        }
    }
    return false;
}

async function fetchVsmovWithAltSlugs(primarySlug, { name = '', originName = '', year = null, existingSlugs = [], timeoutMs = 1500, onBackgroundReady = null } = {}) {
    const clean = String(primarySlug || '').trim().toLowerCase();
    if (!clean) return null;

    const fallbackHints = (!name || !originName || !year) ? lookupLocalNameHints(clean) : null;
    const expectedName = name || (fallbackHints && fallbackHints.name) || '';
    const expectedOriginName = originName || (fallbackHints && fallbackHints.originName) || '';
    const expectedYear = year || (fallbackHints && fallbackHints.year) || null;

    const altSlugs = streamRanker.buildAltSlugs({ slug: clean, name: expectedName, originName: expectedOriginName, existingSlugs });
    const candidates = [clean, ...altSlugs].filter(Boolean).slice(0, 4);
    const cacheKey = 'fast_' + clean;
    const cached = vsmovCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < 15 * 60 * 1000)) {
        const hasHit = Boolean(cached.data && Array.isArray(cached.data.episodes) && cached.data.episodes.length > 0);
        // Nếu cache miss trước đó chưa có altSlugs mà lần này có altSlugs mới -> không dùng negative cache cũ
        if (hasHit || altSlugs.length === 0 || cached.hadAltSlugs) {
            boundedMapTouch(vsmovCache, cacheKey);
            return cached.data;
        }
    }

    const inflightKey = `${clean}|${candidates.join(',')}`;
    let inflight = _vsmovFastInflight.get(inflightKey);
    if (!inflight) {
        inflight = (async () => {
            const probeOne = async (candSlug) => {
                const response = await axios.get(`https://vsmov.com/api/phim/${encodeURIComponent(candSlug)}`, {
                    timeout: Math.max(2500, timeoutMs),
                    httpAgent: cdnHttpAgent,
                    httpsAgent: cdnHttpsAgent,
                    validateStatus: () => true,
                    headers: {
                        'Accept': 'application/json',
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
                    }
                });
                if (response.status < 200 || response.status >= 300 || !response.data || response.data.status === false) {
                    throw new Error(`VSMov HTTP ${response.status}`);
                }
                const rawCandMovie = response.data.movie || null;
                // VSMov returns portrait 2:3 in thumb_url and landscape 16:9 in poster_url (opposite of PhimAPI)
                const candMovie = rawCandMovie ? {
                    ...rawCandMovie,
                    poster_url: rawCandMovie.thumb_url || rawCandMovie.poster_url || '',
                    thumb_url: rawCandMovie.poster_url || rawCandMovie.thumb_url || ''
                } : null;
                if (!isVsmovCandidateMatch({ candSlug, cleanSlug: clean, expectedName, expectedOriginName, expectedYear, vsmovMovie: candMovie })) {
                    throw new Error(`VSMov mismatch: ${candSlug} (${candMovie?.name || ''} ${candMovie?.year || ''}) != (${expectedName} ${expectedYear || ''})`);
                }
                const rawEps = normalizeExternalServersResult(response.data.episodes);
                if (rawEps.length === 0) throw new Error('VSMov empty episodes');
                const enrichedEps = streamRanker.enrichVsmovEpisodes(rawEps).map(srv => ({
                    ...srv,
                    original_server_name: String(srv.original_server_name || srv.server_name || 'Vietsub').replace(/\s*#\d+/g, '').trim(),
                    _provider: 'vsmov'
                }));
                return {
                    status: true,
                    matchedSlug: candSlug,
                    source: `https://vsmov.com/api/phim/${encodeURIComponent(candSlug)}`,
                    movie: candMovie,
                    episodes: enrichedEps
                };
            };

            try {
                const winner = await Promise.any(candidates.map(probeOne));
                boundedMapSet(vsmovCache, cacheKey, { data: winner, timestamp: Date.now(), hadAltSlugs: altSlugs.length > 0 }, MAX_VSMOV_CACHE);
                return winner;
            } catch (_) {
                // Negative cache ngắn 2 phút
                boundedMapSet(vsmovCache, cacheKey, { data: null, timestamp: Date.now() - (13 * 60 * 1000), hadAltSlugs: altSlugs.length > 0 }, MAX_VSMOV_CACHE);
                return null;
            }
        })().finally(() => {
            if (_vsmovFastInflight.get(inflightKey) === inflight) {
                _vsmovFastInflight.delete(inflightKey);
            }
        });
        _vsmovFastInflight.set(inflightKey, inflight);
    }

    if (timeoutMs > 0) {
        const TIMED_OUT = Symbol('vsmov_timeout');
        const raced = await Promise.race([
            inflight,
            new Promise((resolve) => {
                const t = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
                if (typeof t.unref === 'function') t.unref();
            })
        ]);
        if (raced === TIMED_OUT) {
            if (typeof onBackgroundReady === 'function') {
                inflight.then(hit => {
                    if (hit && Array.isArray(hit.episodes) && hit.episodes.length > 0) {
                        try { onBackgroundReady(hit); } catch (_) {}
                    }
                }).catch(() => {});
            }
            return null;
        }
        return raced;
    }
    return inflight;
}

async function fetchSofaflixFastServersCached(primarySlug, movieName = '', originName = '', timeoutMs = 1500, { onBackgroundReady = null, year = null, type = '', expectedEpCount = 0, focusEpSlug = '', allowSearch = true } = {}) {
    const clean = String(primarySlug || '').trim().toLowerCase();
    if (!clean) return [];

    let bilingualService;
    try {
        bilingualService = require('./lib/bilingual.service');
    } catch (_) {
        return [];
    }
    if (!bilingualService || typeof bilingualService.fetchSofaflixFastServers !== 'function') {
        return [];
    }

    const hasNameHint = Boolean((movieName && String(movieName).trim()) || (originName && String(originName).trim()));
    const cached = sofaflixFastCache.get(clean);
    if (cached && (Date.now() - cached.timestamp < 15 * 60 * 1000)) {
        const hasHit = Array.isArray(cached.servers) && cached.servers.length > 0;
        if (hasHit || !hasNameHint || (cached.hadNameHint && (!year || cached.hadYear))) {
            boundedMapTouch(sofaflixFastCache, clean);
            return cached.servers || [];
        }
    }

    const inflightKey = `${clean}|${hasNameHint ? '1' : '0'}|${year || ''}|${focusEpSlug ? 'f' : ''}`;
    let inflight = _sofaflixFastInflight.get(inflightKey);
    if (!inflight) {
        inflight = (async () => {
            try {
                // Inner upstream timeout rộng (>= 5500ms) để phim dài 1000+ tập (~1.2MB JSON như dao-hai-tac) luôn tải xong 100%
                // kể cả khi outer Promise.race đã trả sớm và chạy tiếp nền qua onBackgroundReady!
                const raw = await bilingualService.fetchSofaflixFastServers(clean, movieName, originName, {
                    year,
                    type,
                    expectedEpCount,
                    focusEpSlug,
                    allowSearch,
                    includeSubtitles: true,
                    timeoutMs: Math.max(5500, (timeoutMs || 1800) * 2)
                });
                const list = streamRanker.enrichVsmovEpisodes(normalizeExternalServersResult(raw));
                const ttlOffset = list.length > 0 ? 0 : (14 * 60 * 1000 + 15 * 1000); // hit 15p, miss ngắn 45s
                boundedMapSet(sofaflixFastCache, clean, {
                    servers: list,
                    timestamp: Date.now() - ttlOffset,
                    hadNameHint: hasNameHint,
                    hadYear: Boolean(year)
                }, MAX_SOFAFLIX_FAST_CACHE);
                return list;
            } catch (_) {
                // Lỗi mạng/timeout tạm thời: chỉ giữ negative cache 15s để phục hồi tức thì
                boundedMapSet(sofaflixFastCache, clean, {
                    servers: [],
                    timestamp: Date.now() - (15 * 60 * 1000 - 15 * 1000),
                    hadNameHint: hasNameHint,
                    hadYear: Boolean(year)
                }, MAX_SOFAFLIX_FAST_CACHE);
                return [];
            }
        })().finally(() => {
            if (_sofaflixFastInflight.get(inflightKey) === inflight) {
                _sofaflixFastInflight.delete(inflightKey);
            }
        });
        _sofaflixFastInflight.set(inflightKey, inflight);
    }

    if (timeoutMs > 0) {
        const TIMED_OUT = Symbol('sofaflix_timeout');
        const raced = await Promise.race([
            inflight,
            new Promise((resolve) => {
                const t = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
                if (typeof t.unref === 'function') t.unref();
            })
        ]);
        if (raced === TIMED_OUT) {
            if (typeof onBackgroundReady === 'function') {
                inflight.then(servers => {
                    if (Array.isArray(servers) && servers.length > 0) {
                        try { onBackgroundReady(servers); } catch (_) {}
                    }
                }).catch(() => {});
            }
            return [];
        }
        return Array.isArray(raced) ? raced : [];
    }
    const res = await inflight;
    return Array.isArray(res) ? res : [];
}

function mapNguoncEpisodesToServers(nguonCData) {
    if (!nguonCData || nguonCData.status !== 'success' || !nguonCData.movie || !Array.isArray(nguonCData.movie.episodes)) {
        return [];
    }
    return nguonCData.movie.episodes
        .map(s => ({
            server_name: s.server_name || 'Vietsub',
            original_server_name: s.server_name || 'Vietsub',
            _provider: 'nguonc',
            server_data: (s.items || []).map(it => ({
                name: it.name && !it.name.toLowerCase().includes('tập') ? `Tập ${it.name}` : (it.name || 'Tập 1'),
                slug: it.slug || `tap-${it.name}`,
                link_embed: it.embed || '',
                link_m3u8: it.m3u8 || ''
            }))
        }))
        .filter(s => Array.isArray(s.server_data) && s.server_data.length > 0);
}

async function fetchNguoncMovieSafe(cleanSlug, timeoutMs = 2000, reasonPrefix = 'nguonc', options = {}) {
    if (!cleanSlug || isNguoncCircuitOpen()) return null;
    const allowTripCircuit = options.allowTripCircuit !== false;
    try {
        const response = await axios.get(`https://phim.nguonc.com/api/film/${encodeURIComponent(cleanSlug)}`, {
            timeout: timeoutMs,
            httpAgent: cdnHttpAgent,
            httpsAgent: cdnHttpsAgent,
            validateStatus: () => true,
            headers: {
                'Accept': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            }
        });
        if (isNguoncBlockedResponse(response.status, response.data)) {
            if (allowTripCircuit) {
                tripNguoncCircuit(`${reasonPrefix}:${response.status}`, NGUONC_BLOCK_COOLDOWN_MS);
            }
            return null;
        }
        if (isNguoncTransientServerError(response.status)) {
            if (allowTripCircuit) {
                recordNguoncTransientFailure(`${reasonPrefix}:${response.status}`);
            }
            return null;
        }
        if (response.status === 404) {
            // API phản hồi 404 rõ ràng (không có phim) -> upstream vẫn sống, reset chuỗi lỗi liên tiếp
            upstreamBreaker.recordSuccess('nguonc');
            return null;
        }
        if (response.status >= 200 && response.status < 300 && response.data && typeof response.data === 'object') {
            upstreamBreaker.recordSuccess('nguonc');
            return response.data;
        }
        return null;
    } catch (err) {
        if (allowTripCircuit) {
            if (isNguoncBlockedResponse(err?.response?.status, err?.response?.data)) {
                tripNguoncCircuit(`${reasonPrefix}:${err?.response?.status || 'blocked'}`, NGUONC_BLOCK_COOLDOWN_MS);
            } else if (isTransientNetworkError(err) || isNguoncTransientServerError(err?.response?.status)) {
                recordNguoncTransientFailure(`${reasonPrefix}:${err?.code || err?.response?.status || 'err'}`);
            }
        }
        return null;
    }
}

async function fetchNguoncAltSlugsSafe(altSlugs = [], timeoutMs = 1000, reasonPrefix = 'movie-merged-alt') {
    if (isNguoncCircuitOpen()) return null;
    const candidates = Array.from(new Set(
        (Array.isArray(altSlugs) ? altSlugs : [])
            .map(s => String(s || '').trim().toLowerCase())
            .filter(Boolean)
    )).slice(0, 2);
    if (candidates.length === 0) return null;

    let timer = null;
    try {
        const winner = await Promise.race([
            Promise.any(
                candidates.map(async (cand) => {
                    const data = await fetchNguoncMovieSafe(cand, timeoutMs, reasonPrefix, { allowTripCircuit: false });
                    if (data && data.status === 'success' && data.movie && Array.isArray(data.movie.episodes) && data.movie.episodes.length > 0) {
                        return data;
                    }
                    throw new Error('nguonc_alt_miss');
                })
            ).catch(() => null),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(null), timeoutMs);
                if (typeof timer.unref === 'function') timer.unref();
            })
        ]);
        return winner || null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

global.clearMovieCache = (slug) => {
    if (!slug) return;
    const clean = String(slug).toLowerCase().trim();
    movieMetadataCache.delete(clean);
    if (typeof _movieMetadataInflight !== 'undefined') _movieMetadataInflight.delete(clean);
    if (typeof mergedCache !== 'undefined') mergedCache.delete(clean);
    vsmovCache.delete(clean);
    vsmovCache.delete('direct_' + clean);
    vsmovCache.delete('fast_' + clean);
    nguoncCache.delete(clean);
    sofaflixFastCache.delete(clean);
    try { global.invalidateTvCatalogCaches?.(clean); } catch (_) {}
    try { global.invalidateStreamHiddenCache?.(); } catch (_) {}
};

app.get('/api/vsmov/:slug', async (req, res) => {
    const slug = req.params.slug;
    if (!slug || slug.length > 200) {
        return res.status(400).json({ status: false, message: 'Invalid slug' });
    }

    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=600');
    const clean = String(slug).toLowerCase().trim();
    const customCandidateV = customStreams.getBySlug(clean);
    const custom = (customCandidateV && !customCandidateV.merge_with_api && !customStreams.isAliasEntry(customCandidateV)) ? customCandidateV : null;
    if (custom && custom.episodes && custom.episodes.length > 0) {
        return res.json({ status: true, movie: { ...custom, is_custom: true }, episodes: custom.episodes });
    }

    const cached = vsmovCache.get(clean);
    if (cached && Date.now() - cached.timestamp < 15 * 60 * 1000) {
        boundedMapTouch(vsmovCache, clean);
        return res.json(cached.data);
    }

    let inflight = _vsmovInflight.get(clean);
    if (!inflight) {
        inflight = (async () => {
            const localHints = lookupLocalNameHints(clean);
            let nameHint = String(req.query.name || localHints.name || '').trim();
            let originHint = String(req.query.origin_name || localHints.originName || '').trim();
            const hintSlugs = (localHints.matchedSlug && localHints.matchedSlug !== clean) ? [localHints.matchedSlug] : [];
            const sofaSlug = (localHints.matchedSlug && localHints.matchedSlug !== clean) ? localHints.matchedSlug : clean;

            const collectedServers = [];
            let foundMovie = null;
            let primarySource = '';

            // 1. Chạy song song VSMov (với buildAltSlugs + prefix catalog slug), SofaFlix fast servers, và NguonC/OPhim (chỉ khi circuit đóng!)
            const tasks = [
                fetchVsmovWithAltSlugs(clean, { name: nameHint, originName: originHint, existingSlugs: hintSlugs, timeoutMs: 2200 })
                    .then(r => ({ kind: 'vsmov', data: r })),
                fetchSofaflixFastServersCached(sofaSlug, nameHint, originHint, 2200)
                    .then(servers => ({ kind: 'sofaflix', data: servers }))
            ];

            if (!isNguoncCircuitOpen()) {
                tasks.push(
                    fetchNguoncMovieSafe(clean, 2200, 'vsmov-api').then(d => {
                        if (!d || !d.movie || !Array.isArray(d.movie.episodes) || d.movie.episodes.length === 0) return { kind: 'nguonc', data: null };
                        const mappedEps = d.movie.episodes.map(s => ({
                            server_name: s.server_name || 'Vietsub',
                            original_server_name: s.server_name || 'Vietsub',
                            _provider: 'nguonc',
                            server_data: (s.items || []).map(it => ({
                                name: it.name && !it.name.toLowerCase().includes('tập') ? `Tập ${it.name}` : (it.name || 'Tập 1'),
                                slug: it.slug || `tap-${it.name}`,
                                link_embed: it.embed || '',
                                link_m3u8: it.m3u8 || ''
                            }))
                        }));
                        return {
                            kind: 'nguonc',
                            data: {
                                source: `https://phim.nguonc.com/api/film/${encodeURIComponent(clean)}`,
                                episodes: mappedEps,
                                movie: {
                                    name: d.movie.name,
                                    origin_name: d.movie.original_name,
                                    thumb_url: d.movie.thumb_url,
                                    poster_url: d.movie.poster_url,
                                    content: d.movie.description,
                                    quality: d.movie.quality,
                                    lang: d.movie.language,
                                    year: d.movie.created ? new Date(d.movie.created).getFullYear() : ''
                                }
                            }
                        };
                    })
                );
            }

            if (!isOphimCircuitOpen()) {
                tasks.push((async () => {
                    try {
                        const response = await axios.get(`https://ophim1.com/phim/${encodeURIComponent(clean)}`, {
                            timeout: 2200,
                            httpAgent: cdnHttpAgent,
                            httpsAgent: cdnHttpsAgent,
                            validateStatus: () => true,
                            headers: {
                                'Accept': 'application/json',
                                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
                            }
                        });
                        if (isOphimDeadResponse(response.status, response.data)) {
                            tripOphimCircuit(`vsmov:${response.status}`);
                            return { kind: 'ophim', data: null };
                        }
                        if (response.status >= 200 && response.status < 300 && Array.isArray(response.data?.episodes) && response.data.episodes.length > 0) {
                            upstreamBreaker.recordSuccess('ophim');
                            return {
                                kind: 'ophim',
                                data: {
                                    source: `https://ophim1.com/phim/${encodeURIComponent(clean)}`,
                                    episodes: response.data.episodes,
                                    movie: response.data.movie || null
                                }
                            };
                        }
                    } catch (err) {
                        if (isTransientNetworkError(err) || isOphimDeadResponse(err?.response?.status, err?.response?.data)) {
                            tripOphimCircuit(`vsmov:${err?.code || err?.response?.status || 'err'}`);
                        }
                    }
                    return { kind: 'ophim', data: null };
                })());
            }

            const settled = await Promise.allSettled(tasks);
            let gotVsmov = false;
            for (const st of settled) {
                if (st.status !== 'fulfilled' || !st.value || !st.value.data) continue;
                const { kind, data } = st.value;
                if (kind === 'vsmov' && Array.isArray(data.episodes) && data.episodes.length > 0) {
                    gotVsmov = true;
                    collectedServers.push(data.episodes);
                    if (!foundMovie && data.movie) foundMovie = data.movie;
                    if (!primarySource) primarySource = data.source || `https://vsmov.com/api/phim/${encodeURIComponent(clean)}`;
                } else if (kind === 'sofaflix' && Array.isArray(data) && data.length > 0) {
                    collectedServers.push(data);
                    if (!primarySource) primarySource = 'sofaflix';
                } else if ((kind === 'nguonc' || kind === 'ophim') && Array.isArray(data.episodes) && data.episodes.length > 0) {
                    collectedServers.push(data.episodes);
                    if (!foundMovie && data.movie) foundMovie = data.movie;
                    if (!primarySource) primarySource = data.source || kind;
                }
            }

            // 2. Nếu chưa có tên phim cục bộ và VSMov miss slug gốc -> tra nhanh PhimAPI để lấy tên Việt rồi mở khóa alt-slug VSMov + SofaFlix (vd: tantara -> tantara-cham-ma-manh-liet)
            if (!gotVsmov && !nameHint) {
                try {
                    const pRes = await axios.get(`https://phimapi.com/phim/${encodeURIComponent(clean)}`, {
                        timeout: 1500,
                        httpAgent: cdnHttpAgent,
                        httpsAgent: cdnHttpsAgent
                    });
                    const pm = pRes.data?.movie;
                    if (pm && (pm.name || pm.origin_name)) {
                        nameHint = String(pm.name || '').trim();
                        originHint = String(pm.origin_name || '').trim();
                        const [vsAlt, sfAlt] = await Promise.allSettled([
                            fetchVsmovWithAltSlugs(clean, { name: nameHint, originName: originHint, timeoutMs: 1800 }),
                            fetchSofaflixFastServersCached(clean, nameHint, originHint, 1800)
                        ]);
                        if (vsAlt.status === 'fulfilled' && vsAlt.value && Array.isArray(vsAlt.value.episodes) && vsAlt.value.episodes.length > 0) {
                            collectedServers.push(vsAlt.value.episodes);
                            if (!foundMovie && vsAlt.value.movie) foundMovie = vsAlt.value.movie;
                            primarySource = vsAlt.value.source || primarySource;
                        }
                        if (sfAlt.status === 'fulfilled' && Array.isArray(sfAlt.value) && sfAlt.value.length > 0) {
                            collectedServers.push(sfAlt.value);
                            if (!primarySource) primarySource = 'sofaflix';
                        }
                    }
                } catch (_) {}
            }

            const rankedEpisodes = mergeDeduplicateAndRankServers(collectedServers);
            if (rankedEpisodes.length > 0) {
                const winner = {
                    status: true,
                    source: primarySource || 'vsmov',
                    episodes: rankedEpisodes,
                    movie: foundMovie || null
                };
                boundedMapSet(vsmovCache, clean, { data: winner, timestamp: Date.now() }, MAX_VSMOV_CACHE);
                return winner;
            }

            const notFoundResult = { status: false, episodes: [], message: 'Không tìm thấy nguồn phim phụ' };
            // Cache kết quả rỗng ngắn 2 phút thay vì 15 phút để sớm tự hồi phục
            boundedMapSet(vsmovCache, clean, { data: notFoundResult, timestamp: Date.now() - (13 * 60 * 1000) }, MAX_VSMOV_CACHE);
            return notFoundResult;
        })().finally(() => {
            if (_vsmovInflight.get(clean) === inflight) {
                _vsmovInflight.delete(clean);
            }
        });
        _vsmovInflight.set(clean, inflight);
    }

    const result = await inflight;
    return res.json(result);
});

app.get('/api/vsmov-episodes/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase().trim();
    const cacheKey = 'direct_' + slug;
    const cached = vsmovCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < 30 * 60 * 1000) {
        boundedMapTouch(vsmovCache, cacheKey);
        return res.json(cached.data);
    }
    try {
        const localHints = lookupLocalNameHints(slug);
        const nameHint = String(req.query.name || localHints.name || '').trim();
        const originHint = String(req.query.origin_name || localHints.originName || '').trim();
        const hintSlugs = (localHints.matchedSlug && localHints.matchedSlug !== slug) ? [localHints.matchedSlug] : [];
        const hit = await fetchVsmovWithAltSlugs(slug, { name: nameHint, originName: originHint, existingSlugs: hintSlugs, timeoutMs: 2500 });
        if (hit && Array.isArray(hit.episodes) && hit.episodes.length > 0) {
            const ranked = mergeDeduplicateAndRankServers([hit.episodes]);
            const vData = { status: true, movie: hit.movie || null, episodes: ranked };
            boundedMapSet(vsmovCache, cacheKey, { data: vData, timestamp: Date.now() }, MAX_VSMOV_CACHE);
            return res.json(vData);
        }
        boundedMapSet(vsmovCache, cacheKey, { data: { status: false, episodes: [] }, timestamp: Date.now() - (28 * 60 * 1000) }, MAX_VSMOV_CACHE);
        return res.json({ status: false, episodes: [] });
    } catch (err) {
        boundedMapSet(vsmovCache, cacheKey, { data: { status: false, episodes: [] }, timestamp: Date.now() - (28 * 60 * 1000) }, MAX_VSMOV_CACHE);
        return res.json({ status: false, episodes: [] });
    }
});

app.get('/api/nguonc-episodes/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase().trim();
    if (isNguoncCircuitOpen()) {
        return res.json({ status: 'error', movie: { episodes: [] }, circuit_open: true });
    }
    const cached = nguoncCache.get(slug);
    if (cached && Date.now() - cached.timestamp < 30 * 60 * 1000) {
        boundedMapTouch(nguoncCache, slug);
        return res.json(cached.data);
    }
    const data = await fetchNguoncMovieSafe(slug, 2500, 'nguonc-episodes');
    if (data) {
        boundedMapSet(nguoncCache, slug, { data, timestamp: Date.now() }, MAX_NGUONC_CACHE);
        return res.json(data);
    }
    boundedMapSet(nguoncCache, slug, { data: { status: 'error', movie: { episodes: [] } }, timestamp: Date.now() - (28 * 60 * 1000) }, MAX_NGUONC_CACHE);
    return res.json({ status: 'error', movie: { episodes: [] } });
});

// ==========================================
// ==========================================
// 🔞 PHIM 18+ HIGH-SPEED MEMORY INDEX & API
// ==========================================
let adultPool = null;
let adultPoolTimestamp = 0;
const ADULT_POOL_TTL = 12 * 60 * 60 * 1000; // 12 giờ cache



async function getAdultMoviePool(forceRefresh = false) {
    if (!forceRefresh && adultPool && adultPool.length >= 100 && (Date.now() - adultPoolTimestamp < ADULT_POOL_TTL)) {
        return adultPool;
    }

    try {
        const httpHeaders = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
            'Accept': 'application/json'
        };

        // 1. Kiểm tra số trang thực tế của các nguồn (bỏ qua ngay phim.nguonc.com nếu circuit mở!)
        const nguoncProbePromise = isNguoncCircuitOpen()
            ? Promise.resolve(null)
            : axios.get('https://phim.nguonc.com/api/films/the-loai/phim-18?page=1', {
                timeout: 5000,
                httpAgent: cdnHttpAgent,
                httpsAgent: cdnHttpsAgent,
                validateStatus: () => true,
                headers: httpHeaders
            }).then(resp => {
                if (isNguoncBlockedResponse(resp.status, resp.data)) {
                    tripNguoncCircuit(`adult-pool:${resp.status}`, NGUONC_BLOCK_COOLDOWN_MS);
                    return null;
                }
                if (isNguoncTransientServerError(resp.status)) {
                    recordNguoncTransientFailure(`adult-pool:${resp.status}`);
                    return null;
                }
                if (resp.status >= 200 && resp.status < 300 && resp.data && typeof resp.data === 'object') {
                    upstreamBreaker.recordSuccess('nguonc');
                    return resp;
                }
                return null;
            }).catch(err => {
                if (isNguoncBlockedResponse(err?.response?.status, err?.response?.data)) {
                    tripNguoncCircuit(`adult-pool:${err?.response?.status || 'blocked'}`, NGUONC_BLOCK_COOLDOWN_MS);
                } else if (isTransientNetworkError(err) || isNguoncTransientServerError(err?.response?.status)) {
                    recordNguoncTransientFailure(`adult-pool:${err?.code || err?.response?.status || 'err'}`);
                }
                return null;
            });

        const [rNguonc, rPhimapi] = await Promise.allSettled([
            nguoncProbePromise,
            axios.get('https://phimapi.com/v1/api/the-loai/phim-18?page=1', {
                timeout: 8000,
                httpAgent: cdnHttpAgent,
                httpsAgent: cdnHttpsAgent,
                headers: httpHeaders
            })
        ]);

        let totalNguoncPages = 0;
        if (rNguonc.status === 'fulfilled' && rNguonc.value && rNguonc.value.data?.paginate?.total_page) {
            totalNguoncPages = Math.min(100, parseInt(rNguonc.value.data.paginate.total_page, 10) || 0);
        }

        let totalPhimapiPages = 4;
        if (rPhimapi.status === 'fulfilled' && rPhimapi.value.data?.data?.params?.pagination?.totalPages) {
            totalPhimapiPages = Math.min(20, parseInt(rPhimapi.value.data.data.params.pagination.totalPages, 10));
        }

        const urls = [];
        for (let p = 1; p <= totalNguoncPages; p++) {
            urls.push('https://phim.nguonc.com/api/films/the-loai/phim-18?page=' + p);
        }
        for (let p = 1; p <= totalPhimapiPages; p++) {
            urls.push('https://phimapi.com/v1/api/the-loai/phim-18?page=' + p);
        }

        // 2. Tải theo từng lô nhỏ (chunks) để tránh nghẽn mạng (tự bỏ qua nguonc nếu circuit vừa mở)
        const chunkSize = 15;
        const results = [];
        for (let i = 0; i < urls.length; i += chunkSize) {
            const chunk = urls.slice(i, i + chunkSize);
            const chunkPromises = chunk.map(url => {
                const isNguoncUrl = url.includes('nguonc.com');
                if (isNguoncUrl && isNguoncCircuitOpen()) {
                    return Promise.resolve({ error: true, skipped: true });
                }
                return axios.get(url, {
                    timeout: 8000,
                    httpAgent: cdnHttpAgent,
                    httpsAgent: cdnHttpsAgent,
                    validateStatus: isNguoncUrl ? (() => true) : undefined,
                    headers: httpHeaders
                }).then(resp => {
                    if (isNguoncUrl && isNguoncBlockedResponse(resp.status, resp.data)) {
                        tripNguoncCircuit(`adult-pool-chunk:${resp.status}`);
                        return { error: true, msg: `HTTP ${resp.status}` };
                    }
                    return resp;
                }).catch(err => {
                    if (isNguoncUrl && (isTransientNetworkError(err) || isNguoncBlockedResponse(err?.response?.status, err?.response?.data))) {
                        tripNguoncCircuit(`adult-pool-chunk:${err?.code || err?.response?.status || 'err'}`);
                    }
                    return { error: true, msg: err.message };
                });
            });
            const chunkRes = await Promise.all(chunkPromises);
            results.push(...chunkRes);
        }

        const seenSlugs = new Set();
        const movies = [];

        const jpRegex = /\b(nhật|nhat|japan|japanese|jav|tokyo|yua|mikami|hibiki|fukada|tsubasa|hatano|aoi|sora|ozawa|maria|kaede|karen|shirakawa|nagai|yamada|tanaka|sato|watanabe|takahashi|kobayashi|suzuki|matsumoto|inoue|hayashi|yamazaki|mori|abe|ikeda|hashimoto|yamashita|ishikawa|nakajima|maeda|fujita|ogawa|goto|okada|hasegawa|murakami|kondo|saito|ssis|sone|star|mide|ipx|ebod|snis|abw|stars|jul|pred|meyd|miaa|dldss|dass|fc2|carib|1pon|heyzo)\b/i;
        const krRegex = /\b(hàn|han|korea|korean|seoul|gangnam|kim|park|lee|choi|jung|kang|yoon|jang|lim|seo|shin|kwon|hwang|ahn|song|ryu|hong|moon|yang|bae|baek|heo|yoo|noh|kwak|sung|cha|woo|min|jin|eom|won)\b/i;
        const cnRegex = /\b(trung|hoa|china|chinese|hong kong|đài loan|taiwan|bắc kinh|thượng hải|quảng đông|triều|lương|triệu|vương|trần|chu|ngô|tôn|quách|lâm)\b/i;
        const usRegex = /\b(mỹ|my|us|uk|anh|pháp|đức|ý|tây ban nha|brazil|nga|canada|úc|australia|hollywood|american|europe|western)\b/i;

        results.forEach(r => {
            if (r && r.data) {
                const list = r.data.items || r.data.data?.items || [];
                list.forEach(it => {
                    const slug = it.slug || it._id;
                    if (!slug || seenSlugs.has(slug)) return;
                    seenSlugs.add(slug);

                    const name = it.name || '';
                    const orig = it.origin_name || it.original_name || '';
                    const desc = it.description || '';
                    const casts = it.casts || '';
                    const countries = (Array.isArray(it.country) ? it.country.map(c => c.name || c).join(' ') : (it.country || ''));
                    const fullText = (name + ' ' + orig + ' ' + desc + ' ' + casts + ' ' + countries).toLowerCase();

                    let matchedCountry = 'viet-nam';
                    if (jpRegex.test(fullText)) matchedCountry = 'nhat-ban';
                    else if (krRegex.test(fullText)) matchedCountry = 'han-quoc';
                    else if (cnRegex.test(fullText)) matchedCountry = 'trung-quoc';
                    else if (usRegex.test(fullText)) matchedCountry = 'my';

                    const resolveCdnImg = (imgStr) => {
                        if (!imgStr) return '';
                        let s = String(imgStr).trim();
                        if (s.startsWith('http://') || s.startsWith('https://')) {
                            return s.replace('img.phimapi.com', 'phimimg.com')
                                    .replace('img.ophimimg.com', 'phimimg.com');
                        }
                        const clean = s.replace(/^\//, '');
                        if (clean.startsWith('img/')) {
                            return 'https://oncdn.vip/' + clean;
                        }
                        return clean.startsWith('upload/') || clean.startsWith('uploads/') 
                            ? ('https://phimimg.com/' + clean)
                            : ('https://phimimg.com/uploads/movies/' + clean);
                    };

                    const thumb = resolveCdnImg(it.thumb_url);
                    const poster = resolveCdnImg(it.poster_url || it.thumb_url);

                    movies.push({
                        _id: it._id || slug,
                        name: name,
                        slug: slug,
                        origin_name: orig,
                        thumb_url: thumb,
                        poster_url: poster,
                        year: it.year || 2026,
                        quality: it.quality || 'Full HD',
                        lang: it.lang || it.language || 'Vietsub',
                        time: it.time || '',
                        episode_current: it.episode_current || it.current_episode || 'FULL',
                        type: 'single',
                        category: [{ id: 'phim-18', name: 'Phim 18+', slug: 'phim-18' }],
                        country_slug: matchedCountry
                    });
                });
            }
        });

        if (movies.length > 0) {
            movies.sort((a, b) => (parseInt(b.year) || 0) - (parseInt(a.year) || 0));
            // Chỉ cập nhật nếu số lượng phim tìm được nhiều hơn hoặc bằng dữ liệu hiện có
            if (!adultPool || movies.length >= adultPool.length) {
                adultPool = movies;
                adultPoolTimestamp = Date.now();
            }
        }
        return adultPool || [];
    } catch (e) {
        console.error('[AdultPool] Fetch error:', e.message);
        return adultPool || [];
    }
}

app.get('/api/the-loai/phim-18', async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const country = (req.query.country || '').trim().toLowerCase();
    const query = (req.query.q || req.query.keyword || '').trim().toLowerCase();

    try {
        const pool = await getAdultMoviePool();
        let filtered = pool;

        if (query) {
            filtered = filtered.filter(m => 
                m.name.toLowerCase().includes(query) || 
                (m.origin_name && m.origin_name.toLowerCase().includes(query))
            );
        } else if (country) {
            if (country === 'nhat-ban' || country === 'japan' || country === 'jp') {
                filtered = filtered.filter(m => m.country_slug === 'nhat-ban');
            } else if (country === 'han-quoc' || country === 'korea' || country === 'kr') {
                filtered = filtered.filter(m => m.country_slug === 'han-quoc');
            } else if (country === 'trung-quoc' || country === 'china' || country === 'cn') {
                filtered = filtered.filter(m => m.country_slug === 'trung-quoc');
            } else if (country === 'my' || country === 'au-my' || country === 'us') {
                filtered = filtered.filter(m => m.country_slug === 'my');
            } else if (country === 'viet-nam' || country === 'vietnam' || country === 'vn') {
                filtered = filtered.filter(m => m.country_slug === 'viet-nam');
            }
        }

        const totalItems = filtered.length;
        const totalPages = Math.max(1, Math.ceil(totalItems / 20));
        const paginatedItems = filtered.slice((page - 1) * 20, page * 20);

        const result = {
            status: 'success',
            data: {
                seoOnPage: {
                    titleHead: 'Phim 18+ Hay Nhất, Tuyển Chọn Mới Nhất - APhim',
                    descriptionHead: 'Kho Phim 18+ Full HD Vietsub đặc sắc, chất lượng cao, tốc độ siêu nhanh tại APhim Super.',
                    og_type: 'website',
                    og_image: ['https://aphim.store/android-chrome-512x512.png']
                },
                items: paginatedItems,
                params: {
                    pagination: {
                        totalItems: totalItems,
                        totalItemsPerPage: 20,
                        currentPage: page,
                        totalPages: totalPages
                    }
                }
            }
        };

        return res.json(result);

    } catch (err) {
        console.error('[API phim-18] Lỗi fetch:', err.message);
        return res.json({
            status: 'success',
            data: {
                items: [],
                params: { pagination: { totalItems: 0, totalItemsPerPage: 20, currentPage: page, totalPages: 1 } }
            }
        });
    }
});

// ==========================================
// 🚀 CORS PROXY CHO LUỒNG PHIM & PHỤ ĐỀ SONG NGỮ (TOPHIM / ONCDN / VICDN / CHOPHIM)
// ==========================================
function decryptVicdnAesGcm(txt) {
    if (!txt || typeof txt !== 'string' || !txt.includes('#ENC-AESGCM')) return txt;
    try {
        const crypto = require('crypto');
        const ivM = txt.match(/#ENC-AESGCM;iv=([0-9a-fA-F]+)/);
        if (!ivM) return txt;
        const iv = Buffer.from(ivM[1], 'hex');
        const lines = txt.trim().split('\n');
        const b64 = lines[lines.length - 1];
        const ciphertext = Buffer.from(b64, 'base64');
        const key = crypto.createHash('sha256').update('vicdn_cc_key').digest();
        const authTag = ciphertext.subarray(ciphertext.length - 16);
        const data = ciphertext.subarray(0, ciphertext.length - 16);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(authTag);
        const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
        return decrypted.toString('utf8');
    } catch (e) {
        console.warn('[ViCDN Decrypt Error]:', e.message);
        return txt;
    }
}

const PUBLIC_API_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*aphim\.(?:store|io\.vn)$/;
const STRICT_HOST_PORT_RE = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/;

function isValidPrivateLanIpv4(hostname) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
    if (!m) return false;
    const octets = m.slice(1).map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    const [a, b] = octets;
    return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function resolvePublicApiOrigin(req) {
    const rawForwardedHost = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim();
    const rawHost = rawForwardedHost || String((req?.get ? req.get('host') : req?.headers?.host) || '').trim();
    if (rawHost) {
        const match = STRICT_HOST_PORT_RE.exec(rawHost.toLowerCase());
        if (match) {
            const hostOnly = match[1];
            const portStr = match[2] || '';
            const portNum = portStr ? parseInt(portStr, 10) : 0;
            const hasValidPort = !portStr || (portNum >= 1 && portNum <= 65535);
            if (hasValidPort) {
                if (hostOnly === 'localhost' || hostOnly === '127.0.0.1' || isValidPrivateLanIpv4(hostOnly)) {
                    const rawProto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http')
                        .split(',')[0]
                        .trim()
                        .toLowerCase();
                    const proto = rawProto === 'https' ? 'https' : 'http';
                    return `${proto}://${hostOnly}${portStr ? ':' + portNum : ''}`;
                }
                if (PUBLIC_API_HOST_RE.test(hostOnly) && (!portStr || portNum === 443)) {
                    return `https://${hostOnly}`;
                }
            }
        }
    }
    const envOrigin = IS_TV_API_NODE
        ? (process.env.TV_API_PUBLIC_ORIGIN || 'https://tv-api.aphim.store')
        : (process.env.PUBLIC_SITE_ORIGIN || process.env.SITE_PUBLIC_URL || 'https://aphim.store');
    return String(envOrigin).trim().replace(/\/+$/, '');
}

function sendProxyUpstreamError(res, message, { json = false } = {}) {
    if (!res || res.headersSent || res.writableEnded) return;
    res.removeHeader('Access-Control-Allow-Credentials');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.vary('Origin');
    res.setHeader('Cache-Control', 'no-store');
    // Dùng HTTP 503 (tránh 502/504 để Cloudflare không ghi đè thành trang HTML lỗi mất CORS header)
    if (json) {
        return res.status(503).json({ error: message });
    }
    return res.status(503).type('text/plain; charset=utf-8').send(message);
}

const VICDN_MEDIA_HOST_RE = /vicdn\.cc|-vicdn-cc\.pages\.dev/i;
const DIRECT_CORS_OPEN_CDN_RE = /vicdn\.cc|-vicdn-cc\.pages\.dev|streamvsmov\.com|\.r2\.dev(?:[/?#]|$)|kvp\d+\.|kkphim/i;
const ANTI_LEECH_CDN_RE = /oncdn\.vip|tophim\.vip/i;
const APPLE_SAFE_DIRECT_CDN_RE = /\.r2\.dev(?:[/?#]|$)|kvp\d+\.|kkphim/i;

const m3u8InFlight = new Map();
const m3u8UpstreamRawCache = new Map();
const MAX_M3U8_UPSTREAM_RAW_ITEMS = 400;
const M3U8_CACHE_FRESH_MS = 30 * 60 * 1000;
const M3U8_CACHE_STALE_MS = 2 * 60 * 60 * 1000;

app.get(['/api/proxy/m3u8', '/api/bilingual/stream'], async (req, res) => {
    const rawTargetUrl = req.query.url;
    if (!rawTargetUrl || typeof rawTargetUrl !== 'string' || !rawTargetUrl.startsWith('http')) {
        return res.status(400).send('Invalid url');
    }
    const urlCheck = await validateSafeUpstreamUrl(rawTargetUrl, { sig: req.query.sig });
    if (!urlCheck.safe) {
        logger.warn(`[SSRF Shield] Blocked /api/proxy/m3u8 target: ${rawTargetUrl} (${urlCheck.reason})`, { ip: req.ip });
        return res.status(403).send('Forbidden upstream target');
    }
    const targetUrl = urlCheck.url;
    const apiOrigin = resolvePublicApiOrigin(req);
    const ua = String(req.headers['user-agent'] || '');
    const isAppleNative = req.query.native === '1' ||
        /iPhone|iPad|iPod/i.test(ua) ||
        (/Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua));
    const reqOriginHeader = String(req.headers.origin || '').trim().toLowerCase();
    const isNonHttpsOrigin = Boolean(reqOriginHeader && !reqOriginHeader.startsWith('https://'));
    const forceProxyVsmov = req.query.force_proxy === '1' || isNonHttpsOrigin;
    const isVicdnTarget = VICDN_MEDIA_HOST_RE.test(targetUrl);
    const isVicdnLazyEmbed = isVicdnTarget && !/\/hls\//i.test(targetUrl) && !/\.m3u8(?:\?|#|$)/i.test(targetUrl);
    const rawTrackParam = String(req.query.track || '').trim().toLowerCase();
    const vicdnTrack = isVicdnLazyEmbed
        ? (['original', 'female', 'male'].includes(rawTrackParam) ? rawTrackParam : 'original')
        : '';
    const m3u8CacheControl = (isNonHttpsOrigin && req.query.force_proxy !== '1')
        ? 'private, max-age=60'
        : 'public, max-age=120, s-maxage=600, stale-while-revalidate=1800';
    const baseCacheKey = `${targetUrl}${vicdnTrack ? `|track=${vicdnTrack}` : ''}${isAppleNative ? '|apple' : ''}${forceProxyVsmov ? '|fpvsmov' : ''}`;
    const cacheKey = `${apiOrigin}|${baseCacheKey}`;
    const now = Date.now();

    const cachedM3u8 = m3u8Cache.get(cacheKey);
    if (cachedM3u8 && (now - cachedM3u8.time < M3U8_CACHE_FRESH_MS)) {
        res.removeHeader('Access-Control-Allow-Credentials');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.vary('Origin');
        res.setHeader('Cache-Control', m3u8CacheControl);
        res.setHeader('X-Proxy-Cache', 'HIT');
        return res.send(cachedM3u8.content);
    }

    try {
        let inflightPromise = m3u8InFlight.get(cacheKey);
        if (!inflightPromise) {
            inflightPromise = (async () => {
                let effectiveTargetUrl = targetUrl;

                // ⚡ Lazy ViCDN embed resolver: tự giải mã URL embed (vd: https://vicdn.cc/tv-37854-1-1?track=original|female|male)
                // sang playlist .html mã hóa AES-GCM thực sự khi người dùng bấm xem tập đó (chịu tải tốt phim 1.168 tập!)
                if (isVicdnLazyEmbed) {
                    const bilingualService = require('./lib/bilingual.service');
                    const sofaOrigin = typeof bilingualService.getSofaflixOrigin === 'function'
                        ? bilingualService.getSofaflixOrigin()
                        : 'https://sofaflix.beauty';
                    const audioSources = await bilingualService.unpackVicdnAudioSources(targetUrl, sofaOrigin, 3500);
                    const resolvedHlsUrl = audioSources[vicdnTrack] || audioSources.original || audioSources.female || audioSources.male || '';
                    if (!resolvedHlsUrl) {
                        throw new Error(`ViCDN lazy track unavailable (${vicdnTrack})`);
                    }
                    const resolvedCheck = await validateSafeUpstreamUrl(resolvedHlsUrl);
                    if (!resolvedCheck.safe) {
                        throw new Error(`SSRF blocked resolved ViCDN URL: ${resolvedCheck.reason}`);
                    }
                    effectiveTargetUrl = resolvedCheck.url;
                }

                const isAntiLeech = ANTI_LEECH_CDN_RE.test(effectiveTargetUrl);
                const isVicdn = VICDN_MEDIA_HOST_RE.test(effectiveTargetUrl);
                const isVsmov = effectiveTargetUrl.includes('streamvsmov.com') || effectiveTargetUrl.includes('vsmov.com');

                let m3u8Content = '';
                const rawCached = m3u8UpstreamRawCache.get(effectiveTargetUrl);
                if (rawCached && (Date.now() - rawCached.time < M3U8_CACHE_FRESH_MS)) {
                    m3u8Content = rawCached.content;
                } else {
                    const headers = {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                        'Accept': '*/*',
                        'Accept-Encoding': 'gzip, deflate, br'
                    };
                    if (isAntiLeech) {
                        headers['Referer'] = 'https://tophim.vip/';
                        headers['Origin'] = 'https://tophim.vip';
                    } else if (isVicdn) {
                        headers['Referer'] = 'https://vicdn.cc/';
                        headers['Origin'] = 'https://vicdn.cc';
                    } else if (isVsmov) {
                        headers['Referer'] = 'https://v9.streamvsmov.com/';
                        headers['Origin'] = 'https://v9.streamvsmov.com';
                    }

                    const response = await axios.get(effectiveTargetUrl, {
                        timeout: 12000,
                        maxRedirects: 3,
                        responseType: 'text',
                        decompress: true,
                        maxContentLength: 2 * 1024 * 1024,
                        maxBodyLength: 2 * 1024 * 1024,
                        httpAgent: cdnHttpAgent,
                        httpsAgent: cdnHttpsAgent,
                        headers
                    });

                    m3u8Content = response.data;
                    if (isVicdn && typeof m3u8Content === 'string' && m3u8Content.includes('#ENC-AESGCM')) {
                        m3u8Content = decryptVicdnAesGcm(m3u8Content);
                    }
                    if (typeof m3u8Content === 'string' && m3u8Content.includes('#EXTM3U')) {
                        if (m3u8UpstreamRawCache.size >= MAX_M3U8_UPSTREAM_RAW_ITEMS) {
                            const oldestRawKey = m3u8UpstreamRawCache.keys().next().value;
                            m3u8UpstreamRawCache.delete(oldestRawKey);
                        }
                        m3u8UpstreamRawCache.set(effectiveTargetUrl, { time: Date.now(), content: m3u8Content });
                    }
                }

                if (typeof m3u8Content === 'string' && m3u8Content.includes('#EXTM3U')) {
                    // 🛡️ LÀM SẠCH M3U8 MEDIA PLAYLIST (Khôi phục phân đoạn gốc convertv9/*.ts -> *.ts & cắt quảng cáo /v9/<hash>/segment_*.ts gây rè tiếng)
                    if (m3u8Content.includes('#EXTINF:') && (m3u8Content.includes('DISCONTINUITY') || m3u8Content.includes('convertv') || m3u8Content.includes('/v9/') || m3u8Content.includes('adjump'))) {
                        const rawLines = m3u8Content.split(/\r?\n/);
                        const cleanLines = [];
                        let pendingDisc = false;
                        let suppressNextDisc = false;
                        let hasEmittedSeg = false;
                        const isAdSeg = (u) => /(\/v\d+\/[a-f0-9]{16,}\/segment_\d+\.ts|\/adjump\/|\/ad_segment\/|\/ads\/segment_)/i.test(u);
                        const cvRegex = /(^|\/)(convertv\d+)\/([^\/]+\.ts(?:\?.*)?)$/i;

                        for (let idx = 0; idx < rawLines.length; idx++) {
                            const l = rawLines[idx].trim();
                            if (!l) continue;
                            if (l === '#EXT-X-DISCONTINUITY') {
                                if (!suppressNextDisc && hasEmittedSeg) pendingDisc = true;
                                continue;
                            }
                            if (l.startsWith('#EXTINF:')) {
                                const meta = [l];
                                let j = idx + 1;
                                while (j < rawLines.length) {
                                    const nt = rawLines[j].trim();
                                    if (!nt) { j++; continue; }
                                    if (nt.startsWith('#') && !nt.startsWith('#EXTINF:') && nt !== '#EXT-X-DISCONTINUITY' && !nt.startsWith('#EXT-X-ENDLIST')) {
                                        meta.push(nt);
                                        j++;
                                        continue;
                                    }
                                    break;
                                }
                                if (j < rawLines.length && !rawLines[j].trim().startsWith('#')) {
                                    let segUri = rawLines[j].trim();
                                    idx = j;
                                    if (isAdSeg(segUri)) {
                                        pendingDisc = false;
                                        suppressNextDisc = true;
                                        if (cleanLines.length > 0 && cleanLines[cleanLines.length - 1] === '#EXT-X-KEY:METHOD=NONE') {
                                            cleanLines.pop();
                                        }
                                        continue;
                                    }
                                    if (cvRegex.test(segUri)) {
                                        segUri = segUri.replace(cvRegex, '$1$3');
                                        pendingDisc = false;
                                        suppressNextDisc = true;
                                    } else {
                                        if (pendingDisc && !suppressNextDisc && hasEmittedSeg) {
                                            cleanLines.push('#EXT-X-DISCONTINUITY');
                                        }
                                        pendingDisc = false;
                                        suppressNextDisc = false;
                                    }
                                    for (const m of meta) cleanLines.push(m);
                                    cleanLines.push(segUri);
                                    hasEmittedSeg = true;
                                    continue;
                                }
                            }
                            if (l === '#EXT-X-KEY:METHOD=NONE') {
                                let la = idx + 1;
                                let nextU = '';
                                while (la < rawLines.length && la <= idx + 5) {
                                    const nl = rawLines[la].trim();
                                    if (nl && !nl.startsWith('#')) { nextU = nl; break; }
                                    la++;
                                }
                                if (nextU && isAdSeg(nextU)) continue;
                            }
                            cleanLines.push(l);
                        }
                        m3u8Content = cleanLines.join('\n');
                    }

                    const base = new URL(effectiveTargetUrl);
                    const lines = m3u8Content.split('\n');
                    const trustedHostsInReq = new Set();
                    const trustHostOnce = (absHref) => {
                        try {
                            const h = new URL(absHref).hostname.toLowerCase();
                            if (h && !trustedHostsInReq.has(h)) {
                                trustedHostsInReq.add(h);
                                trustUpstreamHost(absHref);
                            }
                        } catch (_) {}
                    };

                    // Thu thập các GROUP-ID audio tách rời hợp lệ (có URI="...") để chỉ giữ AUDIO="..." khi thực sự có track audio tương ứng
                    const validAudioGroups = new Set();
                    for (const rawLine of lines) {
                        const t = rawLine.trim();
                        if (/^#EXT-X-MEDIA:.*\bTYPE=AUDIO\b/i.test(t) && /\bURI="[^"]+"/i.test(t)) {
                            const groupMatch = t.match(/\bGROUP-ID="([^"]+)"/i);
                            if (groupMatch && groupMatch[1]) {
                                validAudioGroups.add(groupMatch[1]);
                            }
                        }
                    }
                    const rewritten = [];
                    for (let line of lines) {
                        const trimmed = line.trim();
                        if (!trimmed) continue;

                        // 🛡️ TRIỆT TIÊU SUB ĐEN & LỖI FRAG PARSING ERROR:
                        if (trimmed.startsWith('#EXT-X-MEDIA:TYPE=SUBTITLES')) {
                            continue;
                        }

                        // 🛡️ TRIỆT TIÊU MÀN HÌNH ĐEN TRÊN SAFARI MOBILE:
                        if (/^#EXT-X-MEDIA:.*\bTYPE=AUDIO\b/i.test(trimmed) && !/\bURI="[^"]+"/i.test(trimmed)) {
                            continue;
                        }

                        // Xóa thuộc tính SUBTITLES="..." và chỉ xóa AUDIO="..." khi không có #EXT-X-MEDIA:TYPE=AUDIO (có URI) khớp GROUP-ID
                        if (trimmed.startsWith('#EXT-X-STREAM-INF:')) {
                            line = line.replace(/,SUBTITLES="[^"]+"/g, '');
                            line = line.replace(/(^\s*#EXT-X-STREAM-INF:|,)\s*AUDIO="([^"]+)"(,)?/g, (match, prefix, groupId, trailingComma) => {
                                if (validAudioGroups.has(groupId)) return match;
                                if (prefix.trim().startsWith('#EXT-X-STREAM-INF:')) {
                                    return prefix;
                                }
                                return trailingComma || '';
                            });
                        }

                        // 🛡️ Bọc mọi URI trong các thẻ EXT-X-MEDIA (AUDIO), EXT-X-KEY, EXT-X-MAP
                        if (trimmed.startsWith('#')) {
                            const isMapTag = trimmed.startsWith('#EXT-X-MAP');
                            if (trimmed.includes('URI="')) {
                                line = line.replace(/URI="([^"]+)"/g, (match, uri) => {
                                    let absUri;
                                    try { absUri = new URL(uri, base).href; } catch (e) { absUri = uri; }
                                    const isPlaylist = absUri.includes('.m3u8') || absUri.includes('format=m3u8') || absUri.includes('media=');
                                    const isAntiLeechUri = ANTI_LEECH_CDN_RE.test(absUri);
                                    const isVicdnUri = VICDN_MEDIA_HOST_RE.test(absUri);
                                    const isVsmovUri = /streamvsmov\.com|vsmov\.com/i.test(absUri);
                                    const isDirectCorsOpenUri = !isAntiLeechUri && DIRECT_CORS_OPEN_CDN_RE.test(absUri) && !(forceProxyVsmov && isVsmovUri);

                                    // ⚡ Non-Apple clients (Desktop/Android/TV hls.js): giữ DIRECT cho #EXT-X-MAP & media URI từ CDN mở CORS (0 VPS egress!)
                                    if (!isPlaylist && !isAppleNative && isDirectCorsOpenUri) {
                                        return `URI="${absUri}"`;
                                    }
                                    // 🛡️ Apple native Safari/iOS (hoặc Anti-Leech oncdn/tophim): bọc #EXT-X-MAP qua /api/proxy/media/init.mp4 để chuẩn Content-Type: video/mp4
                                    if (isMapTag && !isPlaylist) {
                                        trustHostOnce(absUri);
                                        const sigParam = `&sig=${signProxyUrl(absUri)}`;
                                        return `URI="${apiOrigin}/api/proxy/media/init.mp4?url=${encodeURIComponent(absUri)}${sigParam}"`;
                                    }
                                    // Apple native vẫn tải thẳng các nguồn sạch không ngụy trang image/png (kvp*, kkphim, .r2.dev)
                                    if (!isPlaylist && !isAntiLeechUri && APPLE_SAFE_DIRECT_CDN_RE.test(absUri)) {
                                        return `URI="${absUri}"`;
                                    }
                                    trustHostOnce(absUri);
                                    const sigParam = `&sig=${signProxyUrl(absUri)}`;
                                    const endpoint = isPlaylist ? '/api/proxy/m3u8' : (isVicdnUri ? '/api/proxy/media/seg.m4s' : '/api/proxy/media');
                                    const nativeSuffix = (isPlaylist && isAppleNative) ? '&native=1' : '';
                                    const forceProxySuffix = (isPlaylist && forceProxyVsmov) ? '&force_proxy=1' : '';
                                    return `URI="${apiOrigin}${endpoint}?url=${encodeURIComponent(absUri)}${nativeSuffix}${forceProxySuffix}${sigParam}"`;
                                });
                            }
                            rewritten.push(line);
                            continue;
                        }

                        // 🛡️ Bọc phân đoạn video .ts / .m4s, variant playlist
                        let absUrl;
                        try { absUrl = new URL(trimmed, base).href; } catch (e) { absUrl = trimmed; }

                        const isPlaylist = absUrl.includes('.m3u8') || absUrl.includes('format=m3u8') || absUrl.includes('media=');
                        const isAntiLeechSeg = ANTI_LEECH_CDN_RE.test(absUrl);
                        const isVicdnSeg = VICDN_MEDIA_HOST_RE.test(absUrl);
                        const isVsmovSeg = /streamvsmov\.com|vsmov\.com/i.test(absUrl);
                        const isDirectCorsOpenSeg = !isAntiLeechSeg && DIRECT_CORS_OPEN_CDN_RE.test(absUrl) && !(forceProxyVsmov && isVsmovSeg);

                        // ⚡ Non-Apple clients (Desktop/Android/TV hls.js): tải phân đoạn trực tiếp từ CF Edge / R2 / VSMov (trên HTTPS) / ViCDN / KKPhim (0 VPS egress!)
                        if (!isPlaylist && !isAppleNative && isDirectCorsOpenSeg) {
                            rewritten.push(absUrl);
                            continue;
                        }
                        // Apple native vẫn tải thẳng các nguồn sạch không ngụy trang image/png (kvp*, kkphim, .r2.dev)
                        if (!isPlaylist && isAppleNative && !isAntiLeechSeg && APPLE_SAFE_DIRECT_CDN_RE.test(absUrl)) {
                            rewritten.push(absUrl);
                            continue;
                        }
                        trustHostOnce(absUrl);
                        const sigParam = `&sig=${signProxyUrl(absUrl)}`;
                        const endpoint = isPlaylist ? '/api/proxy/m3u8' : (isVicdnSeg ? '/api/proxy/media/seg.m4s' : '/api/proxy/media');
                        const nativeSuffix = (isPlaylist && isAppleNative) ? '&native=1' : '';
                        const forceProxySuffix = (isPlaylist && forceProxyVsmov) ? '&force_proxy=1' : '';
                        rewritten.push(`${apiOrigin}${endpoint}?url=${encodeURIComponent(absUrl)}${nativeSuffix}${forceProxySuffix}${sigParam}`);
                    }
                    m3u8Content = rewritten.join('\n');
                }
                // Chỉ lưu vào RAM Cache khi nội dung thực sự là playlist #EXTM3U hợp lệ (tránh cache trang lỗi HTML/challenge)
                if (typeof m3u8Content === 'string' && m3u8Content.includes('#EXTM3U')) {
                    if (m3u8Cache.size >= MAX_M3U8_CACHE_ITEMS) {
                        const firstKey = m3u8Cache.keys().next().value;
                        m3u8Cache.delete(firstKey);
                    }
                    m3u8Cache.set(cacheKey, { time: Date.now(), content: m3u8Content });
                }
                return m3u8Content;
            })().finally(() => {
                if (m3u8InFlight.get(cacheKey) === inflightPromise) {
                    m3u8InFlight.delete(cacheKey);
                }
            });
            m3u8InFlight.set(cacheKey, inflightPromise);
        }

        const finalContent = await inflightPromise;
        res.removeHeader('Access-Control-Allow-Credentials');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.vary('Origin');
        res.setHeader('Cache-Control', m3u8CacheControl);
        res.setHeader('X-Proxy-Cache', 'MISS');
        return res.send(finalContent);
    } catch (err) {
        // Phục vụ bản stale cache (tối đa 2 giờ) nếu upstream gốc tạm lỗi để tránh đứt luồng Smart TV
        if (cachedM3u8 && (Date.now() - cachedM3u8.time < M3U8_CACHE_STALE_MS)) {
            res.removeHeader('Access-Control-Allow-Credentials');
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Headers', '*');
            res.vary('Origin');
            res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
            res.setHeader('X-Proxy-Cache', 'STALE');
            return res.send(cachedM3u8.content);
        }
        console.error('[Proxy M3U8 Error]:', err.message);
        return sendProxyUpstreamError(res, 'Error proxying m3u8');
    }
});

// ⚡ Proxy cho từng phân đoạn video .ts, .png, .m4s và phụ đề .vtt vượt tường lửa Anti-Leech 100%
app.get(['/api/proxy/media', '/api/proxy/media/:filename', '/api/bilingual/media'], async (req, res) => {
    const rawTargetUrl = req.query.url;
    if (!rawTargetUrl || typeof rawTargetUrl !== 'string' || !rawTargetUrl.startsWith('http')) {
        return res.status(400).send('Invalid url');
    }
    const urlCheck = await validateSafeUpstreamUrl(rawTargetUrl, { sig: req.query.sig });
    if (!urlCheck.safe) {
        logger.warn(`[SSRF Shield] Blocked /api/proxy/media target: ${rawTargetUrl} (${urlCheck.reason})`, { ip: req.ip });
        return res.status(403).send('Forbidden upstream target');
    }
    const targetUrl = urlCheck.url;
    try {
        const isAntiLeech = ANTI_LEECH_CDN_RE.test(targetUrl);
        const isVicdn = VICDN_MEDIA_HOST_RE.test(targetUrl);
        const isVsmov = targetUrl.includes('streamvsmov.com') || targetUrl.includes('vsmov.com');
        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': '*/*',
            'Accept-Encoding': 'identity'
        };
        if (isAntiLeech) {
            headers['Referer'] = 'https://tophim.vip/';
            headers['Origin'] = 'https://tophim.vip';
        } else if (isVicdn) {
            headers['Referer'] = 'https://vicdn.cc/';
            headers['Origin'] = 'https://vicdn.cc';
        } else if (isVsmov) {
            headers['Referer'] = 'https://v9.streamvsmov.com/';
            headers['Origin'] = 'https://v9.streamvsmov.com';
        }
        if (req.headers.range) {
            headers['Range'] = req.headers.range;
        }

        const upstream = await axios({
            method: 'get',
            url: targetUrl,
            headers,
            responseType: 'stream',
            httpAgent: cdnHttpAgent,
            httpsAgent: cdnHttpsAgent,
            timeout: 20000,
            validateStatus: status => status >= 200 && status < 400
        });

        const MEDIA_STREAM_IDLE_TIMEOUT_MS = 30000;
        let activeUnmasker = null;
        let idleTimer = null;
        let streamCleanedUp = false;

        const clearIdleTimer = () => {
            if (idleTimer) {
                clearTimeout(idleTimer);
                idleTimer = null;
            }
        };

        const destroyUpstreamPipe = () => {
            clearIdleTimer();
            if (streamCleanedUp) return;
            streamCleanedUp = true;
            if (activeUnmasker && typeof activeUnmasker.destroy === 'function') {
                try { activeUnmasker.destroy(); } catch (_) {}
            }
            if (upstream.data && typeof upstream.data.destroy === 'function') {
                try { upstream.data.destroy(); } catch (_) {}
            }
        };

        const resetIdleTimer = () => {
            clearIdleTimer();
            idleTimer = setTimeout(() => {
                logger.warn(`[Proxy Media] Idle timeout (${MEDIA_STREAM_IDLE_TIMEOUT_MS}ms), aborting pipe: ${targetUrl.slice(0, 120)}`);
                destroyUpstreamPipe();
                if (!res.headersSent) {
                    try { sendProxyUpstreamError(res, 'Upstream media stream idle timeout'); } catch (_) {}
                } else if (!res.writableEnded) {
                    try { res.end(); } catch (_) {}
                }
            }, MEDIA_STREAM_IDLE_TIMEOUT_MS);
            if (typeof idleTimer.unref === 'function') idleTimer.unref();
        };

        resetIdleTimer();
        res.on('finish', clearIdleTimer);
        res.on('close', () => {
            clearIdleTimer();
            if (!res.writableEnded) {
                destroyUpstreamPipe();
            }
        });
        if (upstream.data && typeof upstream.data.on === 'function') {
            upstream.data.on('end', clearIdleTimer);
            upstream.data.on('close', clearIdleTimer);
            upstream.data.on('error', () => {
                destroyUpstreamPipe();
                if (!res.headersSent) {
                    try { sendProxyUpstreamError(res, 'Upstream media stream error'); } catch (_) {}
                } else if (!res.writableEnded) {
                    try { res.end(); } catch (_) {}
                }
            });
        }

        res.status(upstream.status);
        res.removeHeader('Access-Control-Allow-Credentials');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Accept');
        res.vary('Origin');

        const upstreamCt = String(upstream.headers['content-type'] || '').toLowerCase();
        const isSubtitle = targetUrl.includes('.vtt') ||
            targetUrl.includes('sub_') ||
            (targetUrl.includes('seg=') && /(?:sub|vtt|caption)/i.test(targetUrl)) ||
            upstreamCt.includes('text/vtt');
        const contentType = isSubtitle ? 'text/vtt; charset=utf-8' : (upstream.headers['content-type'] || 'video/mp2t');

        if (isSubtitle) {
            res.setHeader('Content-Type', contentType);
            ['content-length', 'content-range', 'accept-ranges', 'cache-control'].forEach(h => {
                if (upstream.headers[h]) res.setHeader(h, upstream.headers[h]);
            });
            if (!upstream.headers['cache-control']) {
                res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable');
            }
            upstream.data.pipe(res);
            upstream.data.on('data', resetIdleTimer);
            return;
        }

        // 🛡️ BỘ LỌC GIẢI MÃ MẶT NẠ PNG CHO VIDEO TS (188B OnCDN + 637B VSMov) & TỰ ĐỘNG NHẬN DIỆN FMP4 (ViCDN)
        let headerBuf = Buffer.alloc(0);
        let inspected = false;
        const FMP4_BOX_TYPES = new Set(['ftyp', 'styp', 'moof', 'sidx', 'mdat', 'emsg', 'free', 'prft', 'moov']);

        const findPngTsOffset = (buf) => {
            if (!buf || buf.length < 189) return -1;
            if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4E || buf[3] !== 0x47) return -1;
            if (buf[188] === 0x47 && (buf.length < 377 || buf[376] === 0x47)) {
                return 188;
            }
            const maxScan = Math.min(4096, buf.length - 377);
            for (let i = 4; i <= maxScan; i++) {
                if (buf[i] === 0x47 && buf[i + 188] === 0x47 && buf[i + 376] === 0x47) {
                    return i;
                }
            }
            return -1;
        };

        const applyMediaHeaders = (isMasked, buf) => {
            const boxType = (buf && buf.length >= 8) ? buf.subarray(4, 8).toString('ascii') : '';
            const startsWithTsSync = Boolean(buf && buf.length > 0 && buf[0] === 0x47);
            const isFmp4 = !isMasked && !startsWithTsSync && (
                FMP4_BOX_TYPES.has(boxType) ||
                Boolean(req.params && req.params.filename && /\.(mp4|m4s)$/i.test(req.params.filename))
            );
            res.setHeader('Content-Type', isFmp4 ? 'video/mp4' : 'video/mp2t');
            res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
            if (upstream.headers['accept-ranges']) res.setHeader('Accept-Ranges', upstream.headers['accept-ranges']);
            if (!isMasked) {
                if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
                if (upstream.headers['content-range']) res.setHeader('Content-Range', upstream.headers['content-range']);
            }
        };

        const tsUnmasker = new Transform({
            transform(chunk, encoding, callback) {
                resetIdleTimer();
                if (!inspected) {
                    headerBuf = Buffer.concat([headerBuf, chunk]);
                    if (headerBuf.length < 8) {
                        return callback();
                    }
                    const isPngMagic = headerBuf[0] === 0x89 && headerBuf[1] === 0x50 && headerBuf[2] === 0x4E && headerBuf[3] === 0x47;
                    if (!isPngMagic) {
                        inspected = true;
                        applyMediaHeaders(false, headerBuf);
                        this.push(headerBuf);
                        headerBuf = null;
                        return callback();
                    }
                    const tsOffset = findPngTsOffset(headerBuf);
                    if (tsOffset > 0) {
                        inspected = true;
                        const cleanSlice = headerBuf.subarray(tsOffset);
                        applyMediaHeaders(true, cleanSlice);
                        this.push(cleanSlice);
                        headerBuf = null;
                        return callback();
                    }
                    if (headerBuf.length < 4480) {
                        return callback();
                    }
                    inspected = true;
                    applyMediaHeaders(false, headerBuf);
                    this.push(headerBuf);
                    headerBuf = null;
                    return callback();
                }
                this.push(chunk);
                callback();
            },
            flush(callback) {
                if (!inspected && headerBuf && headerBuf.length > 0) {
                    inspected = true;
                    const tsOffset = findPngTsOffset(headerBuf);
                    if (tsOffset > 0) {
                        const cleanSlice = headerBuf.subarray(tsOffset);
                        applyMediaHeaders(true, cleanSlice);
                        this.push(cleanSlice);
                    } else {
                        applyMediaHeaders(false, headerBuf);
                        this.push(headerBuf);
                    }
                    headerBuf = null;
                }
                callback();
            }
        });
        activeUnmasker = tsUnmasker;
        tsUnmasker.on('error', () => {
            destroyUpstreamPipe();
            if (!res.headersSent) {
                try { sendProxyUpstreamError(res, 'Error proxying media chunk'); } catch (_) {}
            } else if (!res.writableEnded) {
                try { res.end(); } catch (_) {}
            }
        });

        upstream.data.pipe(tsUnmasker).pipe(res);
        upstream.data.on('data', resetIdleTimer);
    } catch (err) {
        console.error('[Proxy Media Error]:', err.message);
        return sendProxyUpstreamError(res, 'Error proxying media chunk');
    }
});

// ==========================================
// 🛡️ VTT SUBTITLE SHIELD (Bảo vệ phụ đề vĩnh viễn, chống chết nguồn, 0ms Local Cache)
// ==========================================
const VTT_CACHE_DIR = path.join(__dirname, 'cache/vtt_cache');
if (!fs.existsSync(VTT_CACHE_DIR)) {
    try { fs.mkdirSync(VTT_CACHE_DIR, { recursive: true }); } catch (_) {}
}

const DEAD_CHOPHIM_VTT_HOST_RE = /^(?:[a-z0-9-]+\.)?chophim\.(?:ink|lat|cam)$/i;
const ANY_CHOPHIM_VTT_HOST_RE = /^(?:[a-z0-9-]+\.)?chophim\.(?:cc|tv|ink|lat|cam)$/i;

function normalizeVttMirrorTargetUrl(rawUrl) {
    let u = String(rawUrl || '').trim();
    if (!u) return { normalizedUrl: '', rawUrl: '', isChophim: false };
    if (!u.startsWith('http')) {
        u = 'https://chophim.cc' + (u.startsWith('/') ? '' : '/') + u;
    }
    try {
        const parsed = new URL(u);
        const host = parsed.hostname.toLowerCase();
        const isChophim = ANY_CHOPHIM_VTT_HOST_RE.test(host);
        if (DEAD_CHOPHIM_VTT_HOST_RE.test(host)) {
            parsed.protocol = 'https:';
            parsed.hostname = 'chophim.cc';
            return { normalizedUrl: parsed.href, rawUrl: u, isChophim: true };
        }
        return { normalizedUrl: parsed.href, rawUrl: u, isChophim };
    } catch (_) {
        return { normalizedUrl: u, rawUrl: u, isChophim: false };
    }
}

const MAX_VTT_BYTES = 2 * 1024 * 1024; // 2MB cap chống OOM

async function readDiskVttAsync(filePath, minLength = 20) {
    if (!filePath) return null;
    try {
        const content = await fs.promises.readFile(filePath, 'utf8');
        if (content && content.length > minLength) return content;
    } catch (_) {}
    return null;
}

app.get(['/api/proxy/vtt', '/api/bilingual/vtt', '/api/proxy/subtitle'], async (req, res) => {
    const incomingUrl = req.query.url;
    if (!incomingUrl || typeof incomingUrl !== 'string') return res.status(400).send('Invalid url');

    // Chuẩn hóa các mirror ChoPhim đã chết DNS / trỏ về private IP (chophim.ink -> 192.168.1.1, chophim.lat -> ENOTFOUND)
    // sang mirror sống https://chophim.cc TRƯỚC khi chạy validateSafeUpstreamUrl (vẫn giữ 100% lớp bảo vệ chống SSRF!)
    const { normalizedUrl, rawUrl: originalResolvedUrl, isChophim } = normalizeVttMirrorTargetUrl(incomingUrl);
    const urlCheck = await validateSafeUpstreamUrl(normalizedUrl, { sig: req.query.sig });
    if (!urlCheck.safe) {
        logger.warn(`[SSRF Shield] Blocked /api/proxy/vtt target: ${normalizedUrl} (${urlCheck.reason})`, { ip: req.ip });
        return res.status(403).send('Forbidden upstream target');
    }
    const targetUrl = urlCheck.url;

    const nodeCrypto = require('crypto');
    const urlHash = nodeCrypto.createHash('md5').update(targetUrl).digest('hex');
    const diskCachePath = path.join(VTT_CACHE_DIR, `${urlHash}.vtt`);
    const legacyRawHash = (originalResolvedUrl && originalResolvedUrl !== targetUrl)
        ? nodeCrypto.createHash('md5').update(originalResolvedUrl).digest('hex')
        : '';
    const legacyDiskCachePath = legacyRawHash ? path.join(VTT_CACHE_DIR, `${legacyRawHash}.vtt`) : '';

    // ⚡ 1. Async non-blocking disk cache read (0 Event-Loop blocking)
    for (const candidatePath of [diskCachePath, legacyDiskCachePath]) {
        const cachedVtt = await readDiskVttAsync(candidatePath, 20);
        if (cachedVtt) {
            if (candidatePath !== diskCachePath) {
                fs.promises.writeFile(diskCachePath, cachedVtt, 'utf8').catch(() => {});
            }
            res.removeHeader('Access-Control-Allow-Credentials');
            res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable');
            res.setHeader('X-Subtitle-Shield', 'HIT-LOCAL-DISK');
            return res.send(cachedVtt);
        }
    }

    const isAntiLeech = ANTI_LEECH_CDN_RE.test(targetUrl);
    let dynamicSofaOrigin = 'https://sofaflix.beauty';
    try {
        const { getSofaflixOrigin } = require('./lib/bilingual.service');
        if (typeof getSofaflixOrigin === 'function') {
            dynamicSofaOrigin = getSofaflixOrigin() || dynamicSofaOrigin;
        }
    } catch (_) {}
    let dynamicSofaHost = 'sofaflix.beauty';
    try { dynamicSofaHost = new URL(dynamicSofaOrigin).hostname.toLowerCase(); } catch (_) {}
    const isSofaflix = targetUrl.includes(dynamicSofaHost) || targetUrl.includes('sofaflix.beauty') || targetUrl.includes('sofaflix.cam') || targetUrl.includes('onflixcdn.com') || targetUrl.includes('edgecontent.site');

    const reqHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    };

    if (isAntiLeech) {
        reqHeaders['Referer'] = 'https://tophim.vip/';
        reqHeaders['Origin'] = 'https://tophim.vip';
    } else if (isSofaflix) {
        reqHeaders['Referer'] = `${dynamicSofaOrigin}/`;
        reqHeaders['Origin'] = dynamicSofaOrigin;
    } else if (isChophim) {
        reqHeaders['Referer'] = 'https://chophim.cc/';
        reqHeaders['Origin'] = 'https://chophim.cc';
    }

    // 2. Thử tải từ nguồn chính (chặn redirect SSRF + giới hạn 2MB)
    try {
        const response = await axios.get(targetUrl, {
            timeout: 8000,
            maxRedirects: 0,
            maxContentLength: MAX_VTT_BYTES,
            maxBodyLength: MAX_VTT_BYTES,
            responseType: 'text',
            httpAgent: cdnHttpAgent,
            httpsAgent: cdnHttpsAgent,
            headers: reqHeaders
        });
        let data = response.data;
        if (typeof data === 'string' && data.includes('#EXTM3U')) {
            const lines = data.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
            if (lines.length > 0) {
                const subSegUrl = new URL(lines[0], targetUrl).href;
                const segCheck = await validateSafeUpstreamUrl(subSegUrl, { sig: req.query.sig });
                if (segCheck.safe) {
                    const segRes = await axios.get(segCheck.url, {
                        timeout: 8000,
                        maxRedirects: 0,
                        maxContentLength: MAX_VTT_BYTES,
                        maxBodyLength: MAX_VTT_BYTES,
                        responseType: 'text',
                        httpAgent: cdnHttpAgent,
                        httpsAgent: cdnHttpsAgent,
                        headers: reqHeaders
                    });
                    data = segRes.data;
                }
            }
        }
        if (typeof data === 'string' && data.length > 20) {
            // Lưu async vào ổ cứng để lần sau không bao giờ sợ sập nguồn
            fs.promises.writeFile(diskCachePath, data, 'utf8').catch(() => {});
            res.removeHeader('Access-Control-Allow-Credentials');
            res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable');
            res.setHeader('X-Subtitle-Shield', 'SAVED-TO-DISK');
            return res.send(data);
        }
    } catch (err) {
        // Nguồn chính lỗi -> tiếp tục fallback mirror sống
    }

    // 3. Fallback qua các Mirror ChoPhim đang sống (chophim.cc / chophim.tv — bỏ hoàn toàn chophim.ink)
    if (isChophim) {
        const liveMirrors = [
            targetUrl.replace(/^https?:\/\/[^\/]+/, 'https://chophim.cc'),
            targetUrl.replace(/^https?:\/\/[^\/]+/, 'https://chophim.tv')
        ].filter((u, i, arr) => u !== targetUrl && arr.indexOf(u) === i);

        for (const urlToFetch of liveMirrors) {
            try {
                const mirrorCheck = await validateSafeUpstreamUrl(urlToFetch);
                if (!mirrorCheck.safe) continue;
                const response = await axios.get(mirrorCheck.url, {
                    timeout: 6000,
                    maxRedirects: 0,
                    maxContentLength: MAX_VTT_BYTES,
                    maxBodyLength: MAX_VTT_BYTES,
                    responseType: 'text',
                    httpAgent: cdnHttpAgent,
                    httpsAgent: cdnHttpsAgent,
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                        'Referer': 'https://chophim.cc/'
                    }
                });
                if (response.data && typeof response.data === 'string' && response.data.length > 20) {
                    fs.promises.writeFile(diskCachePath, response.data, 'utf8').catch(() => {});
                    res.removeHeader('Access-Control-Allow-Credentials');
                    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
                    res.setHeader('Access-Control-Allow-Origin', '*');
                    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable');
                    res.setHeader('X-Subtitle-Shield', 'MIRROR-FALLBACK');
                    return res.send(response.data);
                }
            } catch (_) {}
        }
    }

    // 4. Cứu hộ cuối cùng (async): Nếu có bất kỳ file cache cũ nào còn lưu
    for (const candidatePath of [diskCachePath, legacyDiskCachePath]) {
        const cachedVtt = await readDiskVttAsync(candidatePath, 0);
        if (cachedVtt) {
            res.removeHeader('Access-Control-Allow-Credentials');
            res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable');
            return res.send(cachedVtt);
        }
    }

    return sendProxyUpstreamError(res, 'Error proxying vtt');
});

// ==========================================
// 🎬 VIDSRC HLS PROXY (Billions S6/S7 — bypass quảng cáo iframe)
// 1) /api/vidsrc/master?tmdb=&s=&e=  → resolve token + trả master m3u8 (children trỏ về proxy)
// 2) /api/vidsrc/hls?url=&token=     → fetch playlist/segment với token, rewrite đệ quy
// ==========================================
const VIDSRC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const vidsrcResolveCache = new Map(); // key -> { data, ts }
const MAX_VIDSRC_RESOLVE_CACHE = 300;
const VIDSRC_RESOLVE_TTL = 4 * 60 * 1000;
const VIDSRC_FETCH_TIMEOUT_MS = 12000;
const MAX_VIDSRC_PLAYLIST_BYTES = 2 * 1024 * 1024; // 2MB hard cap for m3u8 playlists

async function vidsrcFetchWithTimeout(url, options = {}, timeoutMs = VIDSRC_FETCH_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function vidsrcFetchSafeStream(initialUrl, headers, timeoutMs = VIDSRC_FETCH_TIMEOUT_MS, maxHops = 2) {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= maxHops; hop++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
        let response;
        try {
            response = await fetch(currentUrl, {
                headers,
                redirect: 'manual',
                signal: controller.signal
            });
        } catch (err) {
            clearTimeout(timer);
            throw err;
        }
        clearTimeout(timer);

        const isRedirect = response.status >= 300 && response.status < 400 && response.headers.get('location');
        if (!isRedirect) {
            return { response, finalUrl: currentUrl, controller };
        }

        try { await response.body?.cancel?.(); } catch (_) {}
        if (hop === maxHops) {
            const err = new Error('Too many upstream redirects');
            err.code = 'MAX_REDIRECTS';
            throw err;
        }

        let nextUrl;
        try {
            nextUrl = new URL(response.headers.get('location'), currentUrl).href;
        } catch (_) {
            const err = new Error('Invalid redirect Location');
            err.code = 'SSRF_BLOCKED';
            throw err;
        }

        const hopCheck = await validateSafeUpstreamUrl(nextUrl);
        if (!hopCheck.safe) {
            const err = new Error(`Blocked unsafe redirect: ${hopCheck.reason}`);
            err.code = 'SSRF_BLOCKED';
            throw err;
        }
        currentUrl = hopCheck.url;
    }
}

function vidsrcB64(s) { return Uint8Array.from(Buffer.from(s, 'base64')); }

async function vidsrcDecrypt(encB64, vs) {
    let wasmBytes;
    if (vs.wasm_url) {
        wasmBytes = new Uint8Array(await vidsrcFetchWithTimeout(vs.wasm_url).then(r => r.arrayBuffer()));
    } else if (vs.wasm) {
        wasmBytes = vidsrcB64(vs.wasm);
    } else {
        throw new Error('no wasm');
    }
    const mod = await WebAssembly.compile(wasmBytes);
    const inst = await WebAssembly.instantiate(mod, {});
    const enc = vidsrcB64(encB64);
    const ptr = inst.exports.alloc(enc.length);
    new Uint8Array(inst.exports.memory.buffer, ptr, enc.length).set(enc);
    const outLen = inst.exports.decrypt(ptr, enc.length);
    return new TextDecoder().decode(new Uint8Array(inst.exports.memory.buffer, ptr + 12, outLen)).split('\n').filter(Boolean);
}

async function vidsrcResolve(tmdb, season, episode) {
    const key = `${tmdb}:${season}:${episode}`;
    const cached = vidsrcResolveCache.get(key);
    if (cached && Date.now() - cached.ts < VIDSRC_RESOLVE_TTL) {
        boundedMapTouch(vidsrcResolveCache, key);
        return cached.data;
    }

    const VIDS = 'https://vidsrc.sh';
    const STELLAR = 'https://stellarconductornexus.com';

    // 1) vidsrc.sh → stellar landing
    const vsrc = await vidsrcFetchWithTimeout(`${VIDS}/vs_src.php?type=tv&id=${tmdb}&season=${season}&episode=${episode}`, {
        headers: { 'User-Agent': VIDSRC_UA, 'Referer': `${VIDS}/embed/tv/${tmdb}/${season}/${episode}` }
    }).then(r => r.json());
    if (!vsrc || !vsrc.src) throw new Error('vs_src.php no src');

    const landingHtml = await vidsrcFetchWithTimeout(vsrc.src, { headers: { 'User-Agent': VIDSRC_UA, 'Referer': VIDS + '/' } }).then(r => r.text());
    const landingCfg = JSON.parse(landingHtml.match(/window\.CFG = (\{[\s\S]*?\});/)[1]);
    const playerHtml = await vidsrcFetchWithTimeout(STELLAR + landingCfg.playerUrl, { headers: { 'User-Agent': VIDSRC_UA, 'Referer': STELLAR + '/' } }).then(r => r.text());
    const cfg = JSON.parse(playerHtml.match(/window\.CONFIG = (\{[\s\S]*?\});/)[1]);
    if (!cfg.apiToken) throw new Error('no apiToken (captcha gate?)');

    // 2) metadata → pool host
    const metaJson = await vidsrcFetchWithTimeout(cfg.streamBase + `&season=${season}&episode=${episode}&api_token=${encodeURIComponent(cfg.apiToken)}`, {
        headers: { 'User-Agent': VIDSRC_UA, 'Referer': STELLAR + '/' }
    }).then(r => r.json());
    const poolHost = (metaJson.data || {}).stream_urls_api_host || 'data.vidsrc.sh';

    // 3) stream_urls + giải mã
    const apiJson = await vidsrcFetchWithTimeout(`https://${poolHost}/api.php?type=tv&tmdb=${tmdb}&season=${season}&episode=${episode}&stream_urls&api_token=${encodeURIComponent(cfg.apiToken)}`, {
        headers: { 'User-Agent': VIDSRC_UA, 'Referer': STELLAR + '/' }
    }).then(r => r.json());
    const data = apiJson.data || {};
    let urls;
    if (typeof data.stream_urls === 'string') {
        urls = await vidsrcDecrypt(data.stream_urls, apiJson.vs);
    } else if (Array.isArray(data.stream_urls)) {
        urls = data.stream_urls;
    } else {
        throw new Error('no stream_urls');
    }
    const masterUrl = urls[0];
    const plU = new URL(masterUrl);

    // 4) /generate.php → token
    const genRes = await vidsrcFetchWithTimeout(`${plU.protocol}//${plU.host}/generate.php?api_token=${encodeURIComponent(cfg.apiToken)}`, {
        headers: { 'User-Agent': VIDSRC_UA, 'Referer': STELLAR + '/' }
    });
    const token = (await genRes.text()).trim();
    if (!token || token.includes('<')) throw new Error('generate.php failed');

    const result = { masterUrl, token };
    trustUpstreamHost(masterUrl);
    boundedMapSet(vidsrcResolveCache, key, { data: result, ts: Date.now() }, MAX_VIDSRC_RESOLVE_CACHE);
    return result;
}

function vidsrcRewritePlaylist(text, baseUrl, token, apiOrigin = '') {
    return text.split('\n').map(line => {
        const t = line.trim();
        if (!t || t.startsWith('#')) return line;
        let abs;
        try { abs = new URL(t, baseUrl).href; } catch (e) { return line; }
        trustUpstreamHost(abs);
        const sig = signProxyUrl(abs);
        const proxied = `${apiOrigin}/api/vidsrc/hls?url=${encodeURIComponent(abs)}&token=${encodeURIComponent(token)}&sig=${sig}`;
        return proxied;
    }).join('\n');
}

app.get('/api/vidsrc/master', async (req, res) => {
    const tmdb = parseInt(req.query.tmdb, 10);
    const s = parseInt(req.query.s, 10);
    const e = parseInt(req.query.e, 10);
    if (!tmdb || !s || !e) return res.status(400).send('Missing tmdb/s/e');
    const apiOrigin = resolvePublicApiOrigin(req);
    try {
        const { masterUrl, token } = await vidsrcResolve(tmdb, s, e);
        const plRes = await vidsrcFetchWithTimeout(masterUrl + '?token=' + encodeURIComponent(token), {
            headers: { 'User-Agent': VIDSRC_UA, 'Referer': 'https://stellarconductornexus.com/' },
            redirect: 'manual'
        });
        if (!plRes.ok) {
            try { await plRes.body?.cancel?.(); } catch (_) {}
            return sendProxyUpstreamError(res, 'vidsrc master fetch failed: ' + plRes.status);
        }
        const text = await plRes.text();
        const rewritten = vidsrcRewritePlaylist(text, masterUrl, token, apiOrigin);
        res.removeHeader('Access-Control-Allow-Credentials');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.vary('Origin');
        res.setHeader('Cache-Control', 'no-store');
        return res.send(rewritten);
    } catch (err) {
        console.error('[VidSrcProxy] master error:', err.message);
        return sendProxyUpstreamError(res, err.message, { json: true });
    }
});

app.get('/api/vidsrc/hls', async (req, res) => {
    let target = req.query.url;
    const token = req.query.token;
    if (!target || typeof target !== 'string' || !target.startsWith('http')) return res.status(400).send('Invalid url');
    const urlCheck = await validateSafeUpstreamUrl(target, { sig: req.query.sig });
    if (!urlCheck.safe) {
        logger.warn(`[SSRF Shield] Blocked /api/vidsrc/hls target: ${target} (${urlCheck.reason})`, { ip: req.ip });
        return res.status(403).send('Forbidden upstream target');
    }
    target = urlCheck.url;
    const apiOrigin = resolvePublicApiOrigin(req);
    try {
        const sep = target.includes('?') ? '&' : '?';
        const fetchUrl = token ? target + sep + 'token=' + encodeURIComponent(token) : target;
        const { response: upstream, finalUrl, controller } = await vidsrcFetchSafeStream(
            fetchUrl,
            { 'User-Agent': VIDSRC_UA, 'Referer': 'https://stellarconductornexus.com/' },
            VIDSRC_FETCH_TIMEOUT_MS,
            2
        );

        if (!upstream.ok) {
            try { await upstream.body?.cancel?.(); } catch (_) {}
            if (upstream.status === 502 || upstream.status === 504) {
                return sendProxyUpstreamError(res, 'vidsrc hls fetch failed: ' + upstream.status);
            }
            res.removeHeader('Access-Control-Allow-Credentials');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.vary('Origin');
            return res.status(upstream.status).send('vidsrc hls fetch failed: ' + upstream.status);
        }

        if (!upstream.body || typeof upstream.body.getReader !== 'function') {
            return sendProxyUpstreamError(res, 'vidsrc empty body');
        }

        const reader = upstream.body.getReader();
        const firstRead = await reader.read();
        if (firstRead.done || !firstRead.value) {
            return sendProxyUpstreamError(res, 'vidsrc empty segment');
        }

        let firstChunk = Buffer.from(firstRead.value);
        const head = firstChunk.subarray(0, 64).toString('utf8');

        // Playlist (kể cả khi disguised text/plain hoặc text/html) — giới hạn 2MB chống OOM
        if (head.trimStart().startsWith('#EXTM3U')) {
            const chunks = [firstChunk];
            let totalBytes = firstChunk.length;
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const buf = Buffer.from(value);
                totalBytes += buf.length;
                if (totalBytes > MAX_VIDSRC_PLAYLIST_BYTES) {
                    try { controller.abort(); } catch (_) {}
                    try { await reader.cancel(); } catch (_) {}
                    return sendProxyUpstreamError(res, 'vidsrc playlist exceeds size limit');
                }
                chunks.push(buf);
            }
            const playlistText = Buffer.concat(chunks, totalBytes).toString('utf8');
            const rewritten = vidsrcRewritePlaylist(playlistText, finalUrl || target, token || '', apiOrigin);
            res.removeHeader('Access-Control-Allow-Credentials');
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.vary('Origin');
            res.setHeader('Cache-Control', 'no-store');
            return res.send(rewritten);
        }

        // Segment nhị phân (ts/mp4 disguised .html) → stream pipe trực tiếp, không nạp toàn bộ vào RAM
        res.removeHeader('Access-Control-Allow-Credentials');
        res.setHeader('Content-Type', 'video/mp2t');
        const contentLen = upstream.headers.get('content-length');
        if (contentLen) res.setHeader('Content-Length', contentLen);
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.vary('Origin');
        res.setHeader('Cache-Control', 'public, max-age=86400');

        let idleTimer = null;
        const clearIdle = () => {
            if (idleTimer) {
                clearTimeout(idleTimer);
                idleTimer = null;
            }
        };
        const resetIdle = () => {
            clearIdle();
            idleTimer = setTimeout(() => {
                try { controller.abort(); } catch (_) {}
                try { reader.cancel().catch(() => {}); } catch (_) {}
            }, 25000);
            if (typeof idleTimer.unref === 'function') idleTimer.unref();
        };
        resetIdle();

        const passthroughStream = new Readable({
            async read() {
                try {
                    if (firstChunk) {
                        const chunk = firstChunk;
                        firstChunk = null;
                        if (!this.push(chunk)) return;
                    }
                    const { done, value } = await reader.read();
                    resetIdle();
                    if (done) {
                        clearIdle();
                        this.push(null);
                    } else {
                        this.push(Buffer.from(value));
                    }
                } catch (streamErr) {
                    clearIdle();
                    this.destroy(streamErr);
                }
            },
            destroy(err, cb) {
                clearIdle();
                try { controller.abort(); } catch (_) {}
                try { reader.cancel().catch(() => {}); } catch (_) {}
                cb(err);
            }
        });

        res.on('close', () => {
            clearIdle();
            if (!res.writableFinished) {
                passthroughStream.destroy();
            }
        });
        passthroughStream.on('error', () => {
            clearIdle();
            if (!res.writableEnded) {
                try { res.end(); } catch (_) {}
            }
        });

        return passthroughStream.pipe(res);
    } catch (err) {
        if (err && err.code === 'SSRF_BLOCKED') {
            logger.warn(`[SSRF Shield] Blocked /api/vidsrc/hls redirect: ${target} (${err.message})`, { ip: req.ip });
            return res.status(403).send('Forbidden upstream target');
        }
        console.error('[VidSrcProxy] hls error:', err.message);
        return sendProxyUpstreamError(res, err.message, { json: true });
    }
});

// ==========================================
// 🎬 NATIVE DUAL SUBTITLES API (Hỗ trợ Apple AVPlayer & Mobile Fullscreen 100%)
// ==========================================
app.get('/api/bilingual/merged-vtt', async (req, res) => {
    const { top, bottom } = req.query;
    if (!top && !bottom) return res.status(400).send('Missing subtitle URLs');

    try {
        const fetchVtt = async (u) => {
            if (!u || typeof u !== 'string') return '';
            let target = u;
            if (target.startsWith('/api/proxy/vtt?url=')) {
                target = decodeURIComponent(target.replace('/api/proxy/vtt?url=', '').split('&')[0]);
            }
            const urlCheck = await validateSafeUpstreamUrl(target);
            if (!urlCheck.safe) {
                logger.warn(`[SSRF Shield] Blocked /api/bilingual/merged-vtt target: ${target} (${urlCheck.reason})`, { ip: req.ip });
                return '';
            }
            const r = await axios.get(urlCheck.url, {
                timeout: 8000,
                maxRedirects: 3,
                responseType: 'text',
                httpAgent: cdnHttpAgent,
                httpsAgent: cdnHttpsAgent,
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
            });
            return (typeof r.data === 'string') ? r.data : '';
        };

        const [topText, bottomText] = await Promise.all([
            fetchVtt(top).catch(() => ''),
            fetchVtt(bottom).catch(() => '')
        ]);

        const parseCues = (vttStr) => {
            if (!vttStr) return [];
            const lines = vttStr.replace(/\r/g, '').split('\n');
            const cues = [];
            let i = 0;
            const timeRegex = /((?:\d{1,2}:)?\d{2}:\d{2}[\.,]\d{3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[\.,]\d{3})/;

            const parseSec = (tStr) => {
                const parts = tStr.replace(',', '.').split(':');
                if (parts.length === 3) return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
                if (parts.length === 2) return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
                return parseFloat(parts[0]) || 0;
            };

            while (i < lines.length) {
                const line = lines[i].trim();
                const match = line.match(timeRegex);
                if (match) {
                    const start = parseSec(match[1]);
                    const end = parseSec(match[2]);
                    i++;
                    const textLines = [];
                    while (i < lines.length && lines[i].trim() !== '') {
                        textLines.push(lines[i].trim());
                        i++;
                    }
                    const text = textLines.join('\n').replace(/<[^>]+>/g, '').trim();
                    if (text && end > start) {
                        cues.push({ start, end, text });
                    }
                }
                i++;
            }
            return cues;
        };

        const tCues = parseCues(topText);
        const bCues = parseCues(bottomText);

        const formatVtt = (sec) => {
            const h = Math.floor(sec / 3600);
            const m = Math.floor((sec % 3600) / 60);
            const s = (sec % 60).toFixed(3);
            return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.padStart(6, '0')}`;
        };

        let result = 'WEBVTT - Song Ngu\n\nSTYLE\n::cue {\n  background-color: transparent;\n  color: #ffd54f;\n  text-shadow: 0 1px 2px #000, 0 0 5px #000;\n}\n\n';

        if (!tCues.length && !bCues.length) {
            res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=60');
            return res.send(result);
        }

        if (!tCues.length) {
            bCues.forEach((c, idx) => {
                result += `${idx + 1}\n${formatVtt(c.start)} --> ${formatVtt(c.end)}\n${c.text}\n\n`;
            });
            res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
            return res.send(result);
        }

        if (!bCues.length) {
            tCues.forEach((c, idx) => {
                result += `${idx + 1}\n${formatVtt(c.start)} --> ${formatVtt(c.end)}\n${c.text}\n\n`;
            });
            res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
            return res.send(result);
        }

        const merged = [];
        const usedB = new Set();

        tCues.forEach(tc => {
            let bestB = null;
            let maxOverlap = 0;
            bCues.forEach((bc, idx) => {
                if (usedB.has(idx)) return;
                const overlap = Math.min(tc.end, bc.end) - Math.max(tc.start, bc.start);
                if (overlap > 0.2 && overlap > maxOverlap) {
                    maxOverlap = overlap;
                    bestB = { cue: bc, idx };
                }
            });

            if (bestB) {
                usedB.add(bestB.idx);
                merged.push({
                    start: Math.min(tc.start, bestB.cue.start),
                    end: Math.max(tc.end, bestB.cue.end),
                    text: `${tc.text}\n${bestB.cue.text}`
                });
            } else {
                merged.push({ start: tc.start, end: tc.end, text: tc.text });
            }
        });

        bCues.forEach((bc, idx) => {
            if (!usedB.has(idx)) {
                merged.push({ start: bc.start, end: bc.end, text: bc.text });
            }
        });

        merged.sort((a, b) => a.start - b.start);

        merged.forEach((m, idx) => {
            result += `${idx + 1}\n${formatVtt(m.start)} --> ${formatVtt(m.end)}\n${m.text}\n\n`;
        });

        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
        res.send(result);
    } catch (e) {
        console.error('Error generating merged vtt:', e.message);
        res.status(500).send('Error');
    }
});

// ==========================================
// 📡 SERVER-SIDE MOVIE MERGED API (Tối ưu Client + 1-Wave Fast Path + RAM SWR)
// ==========================================
const mergedCache = new Map();
const _mergedInflight = new Map();
const MAX_MERGED_CACHE = 800;
const MERGED_CACHE_FRESH_TTL_MS = 15 * 60 * 1000; // 15 phút tươi
const MERGED_CACHE_STALE_TTL_MS = 60 * 60 * 1000; // 60 phút SWR (phục vụ 0ms + refresh nền)

function mergeExtraServersIntoMergedCache(keys, extraServers, { isSingle = false } = {}) {
    try {
        const list = normalizeExternalServersResult(extraServers);
        if (list.length === 0) return;
        const uniqueKeys = Array.from(new Set((Array.isArray(keys) ? keys : [keys]).filter(Boolean)));
        for (const k of uniqueKeys) {
            const existing = mergedCache.get(k);
            if (!existing || !existing.data || !existing.data.status) continue;
            const mergedEps = mergeDeduplicateAndRankServers(
                [existing.data.episodes || [], list],
                { isSingle }
            );
            if (mergedEps.length > 0) {
                const overlaid = overlayAndRankCachedEpisodes(mergedEps);
                boundedMapSet(
                    mergedCache,
                    k,
                    {
                        data: { ...existing.data, episodes: overlaid },
                        timestamp: Date.now()
                    },
                    MAX_MERGED_CACHE
                );
                if (vsmovSubtitleService.needsVsmovHydration(overlaid)) {
                    hydrateAndRankWebEpisodes(overlaid, { maxSyncEpisodes: 10, budgetMs: 1200 })
                        .then((hydratedEps) => {
                            const cur = mergedCache.get(k);
                            if (cur && cur.data && cur.data.status) {
                                boundedMapSet(
                                    mergedCache,
                                    k,
                                    { data: { ...cur.data, episodes: hydratedEps }, timestamp: Date.now() },
                                    MAX_MERGED_CACHE
                                );
                            }
                        })
                        .catch(() => {});
                }
            }
        }
    } catch (_) {}
}

function buildMergedMovieInflight(cleanSlug, querySlug, rawSlug) {
    const existingInflight = _mergedInflight.get(querySlug);
    if (existingInflight) return existingInflight;

    const inflight = (async () => {
        const localHints = lookupLocalNameHints(querySlug);
        const cleanNoYear = querySlug.replace(/-(19|20)\d{2}$/, '');
        const hasYearSuffix = Boolean(cleanNoYear && cleanNoYear !== querySlug);
        const extraSlugs = [];
        if (cleanSlug !== querySlug) extraSlugs.push(cleanSlug);
        if (localHints.matchedSlug && localHints.matchedSlug !== querySlug && !extraSlugs.includes(localHints.matchedSlug)) {
            extraSlugs.push(localHints.matchedSlug);
        }
        if (hasYearSuffix && !extraSlugs.includes(cleanNoYear)) {
            extraSlugs.push(cleanNoYear);
        }

        const hasLocalHints = Boolean(localHints.name || localHints.originName || localHints.matchedSlug);
        const wave1SofaSlug = (localHints.matchedSlug && localHints.matchedSlug !== querySlug) ? localHints.matchedSlug : querySlug;

        // Wave 1: Chạy song song PhimAPI + NguonC (gốc + bỏ hậu tố năm nếu có) + VSMov + API JSON chính SofaFlix cho TẤT CẢ các phim (~80-150ms!)
        const nguoncWave1Promise = isNguoncCircuitOpen()
            ? Promise.resolve(null)
            : (hasYearSuffix
                ? Promise.any([
                    fetchNguoncMovieSafe(querySlug, 1800, 'movie-merged').then(d => {
                        if (d && d.status === 'success' && d.movie && Array.isArray(d.movie.episodes) && d.movie.episodes.length > 0) return d;
                        throw new Error('nguonc_primary_miss');
                    }),
                    fetchNguoncMovieSafe(cleanNoYear, 1400, 'movie-merged-noyear', { allowTripCircuit: false }).then(d => {
                        if (d && d.status === 'success' && d.movie && Array.isArray(d.movie.episodes) && d.movie.episodes.length > 0) return d;
                        throw new Error('nguonc_noyear_miss');
                    })
                ]).catch(() => null)
                : fetchNguoncMovieSafe(querySlug, 1800, 'movie-merged'));

        const [phimApiRes, nguonCDataRes, vsmovWave1Res, sofaWave1Res] = await Promise.allSettled([
            axios.get(`https://phimapi.com/phim/${encodeURIComponent(querySlug)}`, {
                timeout: 2200,
                httpAgent: cdnHttpAgent,
                httpsAgent: cdnHttpsAgent
            }),
            nguoncWave1Promise,
            fetchVsmovWithAltSlugs(querySlug, {
                name: localHints.name,
                originName: localHints.originName,
                year: localHints.year,
                existingSlugs: extraSlugs,
                timeoutMs: 1800
            }),
            fetchSofaflixFastServersCached(wave1SofaSlug, localHints.name, localHints.originName, 2200, {
                year: localHints.year,
                type: localHints.type,
                allowSearch: hasLocalHints,
                onBackgroundReady: (servers) => mergeExtraServersIntoMergedCache([cleanSlug, querySlug], servers)
            })
        ]);

        let finalData = { status: false, message: 'Không tìm thấy phim ở mọi nguồn' };
        let baseItem = null;
        const serverCollections = [];

        // 1. Lấy Base Data từ PhimAPI (Ưu tiên metadata chính)
        if (phimApiRes.status === 'fulfilled' && phimApiRes.value.data && phimApiRes.value.data.status) {
            finalData = { ...phimApiRes.value.data };
            if (finalData.movie) {
                baseItem = finalData.movie;
                const pEps = Array.isArray(finalData.episodes) ? finalData.episodes.map(s => ({
                    ...s,
                    _isPrimary: true,
                    _provider: 'phimapi'
                })) : [];
                if (pEps.length > 0) serverCollections.push(pEps);
                finalData.source = 'phimapi';
            }
        }

        // 2. Fallback Base Data từ NguonC (Nếu PhimAPI lỗi/không có)
        let nguonCData = nguonCDataRes.status === 'fulfilled' ? nguonCDataRes.value : null;
        if (!baseItem && nguonCData && nguonCData.status === 'success' && nguonCData.movie) {
            const m = nguonCData.movie;
            baseItem = {
                name: m.name,
                origin_name: m.original_name,
                thumb_url: m.thumb_url,
                poster_url: m.poster_url,
                content: m.description,
                quality: m.quality,
                lang: m.language,
                year: m.created ? new Date(m.created).getFullYear() : '',
                slug: m.slug || rawSlug
            };
            finalData = { status: true, movie: baseItem, episodes: [], source: 'nguonc' };
        }

        // 3. Xử lý Episodes từ NguonC (Wave 1)
        const wave1NguoncEps = mapNguoncEpisodesToServers(nguonCData);
        let hasNguoncHit = wave1NguoncEps.length > 0;
        if (hasNguoncHit) {
            serverCollections.push(wave1NguoncEps);
        }

        // 4. Xử lý Episodes từ VSMov & SofaFlix (Wave 1)
        let vsmovHit = (vsmovWave1Res.status === 'fulfilled' && vsmovWave1Res.value && Array.isArray(vsmovWave1Res.value.episodes) && vsmovWave1Res.value.episodes.length > 0)
            ? vsmovWave1Res.value
            : null;
        const sofaWave1Servers = (sofaWave1Res.status === 'fulfilled' && Array.isArray(sofaWave1Res.value))
            ? sofaWave1Res.value
            : [];
        if (sofaWave1Servers.length > 0) {
            serverCollections.push(sofaWave1Servers);
        }

        const hasTier1FastInWave1 = Boolean(
            vsmovHit ||
            sofaWave1Servers.some(s => streamRanker.getServerSpeedTier(s) <= 1)
        );
        const currentServerCount = serverCollections.reduce((acc, grp) => acc + (Array.isArray(grp) ? grp.length : 0), 0);

        const resolvedName = String(baseItem?.name || localHints.name || '').trim();
        const resolvedOrigin = String(baseItem?.origin_name || localHints.originName || '').trim();
        const resolvedYear = baseItem?.year || localHints.year || null;
        const resolvedType = String(baseItem?.type || localHints.type || '').trim().toLowerCase();
        const sofaQuerySlug = (localHints.matchedSlug && localHints.matchedSlug !== querySlug) ? localHints.matchedSlug : querySlug;
        const rawTypeGuess = resolvedType;
        const isSingleGuess = (rawTypeGuess === 'single' || rawTypeGuess === 'movie' || baseItem?.chieu_rap === true) && rawTypeGuess !== 'series';
        const cacheKeysForBg = [cleanSlug, querySlug];
        const hasNewSofaHints = Boolean(
            (resolvedName || resolvedOrigin) &&
            (!hasLocalHints || resolvedName !== localHints.name || resolvedOrigin !== localHints.originName || (!localHints.year && resolvedYear))
        );
        const needSofaWave2 = sofaWave1Servers.length === 0 && hasNewSofaHints;

        // 5. Wave 2 thông minh:
        // - Nếu Wave 1 SofaFlix trả rỗng (404 do lệch slug như xac-uop-ai-cap-4 / tantara / avengers-*) và sau Wave 1 đã có tên/năm từ PhimAPI ->
        //   luôn chạy Search fallback SofaFlix (<= 1400ms, thực tế ~200ms) ngay cả khi Wave 1 đã có KKPhim/VSMov!
        // - Nếu Wave 1 CHƯA có nguồn Tier 1 (hoặc thiếu baseItem / tổng server <= 1): chạy thêm VSMov alt-slug + NguonC alt-slug song song.
        const wave2Tasks = [];
        const altSlugs = streamRanker.buildAltSlugs({
            slug: querySlug,
            name: resolvedName,
            originName: resolvedOrigin,
            existingSlugs: extraSlugs
        });

        if (needSofaWave2) {
            wave2Tasks.push(
                fetchSofaflixFastServersCached(sofaQuerySlug, resolvedName, resolvedOrigin, 1400, {
                    year: resolvedYear,
                    type: resolvedType,
                    allowSearch: true,
                    onBackgroundReady: (servers) => mergeExtraServersIntoMergedCache(cacheKeysForBg, servers, { isSingle: isSingleGuess })
                }).then(servers => ({ kind: 'sofaflix', servers }))
            );
        }

        if (!hasTier1FastInWave1 || !baseItem) {
            if (!baseItem && localHints.matchedSlug && localHints.matchedSlug !== querySlug) {
                wave2Tasks.push(
                    axios.get(`https://phimapi.com/phim/${encodeURIComponent(localHints.matchedSlug)}`, {
                        timeout: 1200,
                        httpAgent: cdnHttpAgent,
                        httpsAgent: cdnHttpsAgent
                    }).then(res => ({ kind: 'phimapi_alt', data: res.data })).catch(() => ({ kind: 'phimapi_alt', data: null }))
                );
            }

            if (!vsmovHit && altSlugs.length > 0) {
                wave2Tasks.push(
                    fetchVsmovWithAltSlugs(querySlug, {
                        name: resolvedName,
                        originName: resolvedOrigin,
                        year: (baseItem && baseItem.year) || localHints.year || null,
                        existingSlugs: altSlugs,
                        timeoutMs: 1200,
                        onBackgroundReady: (hit) => mergeExtraServersIntoMergedCache(cacheKeysForBg, hit?.episodes, { isSingle: isSingleGuess })
                    }).then(hit => ({ kind: 'vsmov', hit }))
                );
            }

            // Bổ sung NguonC alt-slug (<= 2 slug, timeout <= 1000ms) khi NguonC miss ở Wave 1 và phim thiếu nguồn mạnh
            if (!hasNguoncHit && !isNguoncCircuitOpen() && (!vsmovHit || currentServerCount <= 1)) {
                const triedNc = new Set([querySlug]);
                if (hasYearSuffix) triedNc.add(cleanNoYear);
                const ncAltCandidates = altSlugs.filter(s => s && !triedNc.has(s)).slice(0, 2);
                if (ncAltCandidates.length > 0) {
                    wave2Tasks.push(
                        fetchNguoncAltSlugsSafe(ncAltCandidates, 1000, 'movie-merged-alt')
                            .then(data => ({ kind: 'nguonc_alt', data }))
                    );
                }
            }
        }

        if (wave2Tasks.length > 0) {
            const wave2Results = await Promise.allSettled(wave2Tasks);
            for (const wr of wave2Results) {
                if (wr.status !== 'fulfilled' || !wr.value) continue;
                if (wr.value.kind === 'phimapi_alt' && wr.value.data && wr.value.data.status && wr.value.data.movie) {
                    if (!baseItem) {
                        finalData = { ...wr.value.data, source: 'phimapi' };
                        baseItem = finalData.movie;
                    }
                    const altPEps = Array.isArray(wr.value.data.episodes) ? wr.value.data.episodes.map(s => ({
                        ...s,
                        _isPrimary: true,
                        _provider: 'phimapi'
                    })) : [];
                    if (altPEps.length > 0) serverCollections.push(altPEps);
                } else if (wr.value.kind === 'vsmov' && wr.value.hit && Array.isArray(wr.value.hit.episodes) && wr.value.hit.episodes.length > 0) {
                    vsmovHit = wr.value.hit;
                } else if (wr.value.kind === 'sofaflix' && Array.isArray(wr.value.servers) && wr.value.servers.length > 0) {
                    serverCollections.push(wr.value.servers);
                } else if (wr.value.kind === 'nguonc_alt' && wr.value.data) {
                    const altNcEps = mapNguoncEpisodesToServers(wr.value.data);
                    if (altNcEps.length > 0) {
                        hasNguoncHit = true;
                        serverCollections.push(altNcEps);
                    }
                }
            }
        }

        if (vsmovHit && Array.isArray(vsmovHit.episodes) && vsmovHit.episodes.length > 0) {
            serverCollections.push(vsmovHit.episodes);
            if (!baseItem && vsmovHit.movie) {
                baseItem = vsmovHit.movie;
                finalData = { status: true, movie: baseItem, episodes: [], source: 'vsmov' };
            }
        }

        // Nếu vẫn chưa có baseItem nhưng có fast servers + catalog match cục bộ -> dựng baseItem từ seoCatalogMap
        if (!baseItem && serverCollections.length > 0 && localHints.matchedSlug && typeof seoCatalogMap !== 'undefined') {
            const catFallback = seoCatalogMap.get(localHints.matchedSlug);
            if (catFallback) {
                baseItem = {
                    slug: localHints.matchedSlug,
                    name: catFallback.name || localHints.name || querySlug,
                    origin_name: catFallback.origin_name || localHints.originName || '',
                    thumb_url: catFallback.thumb_url || catFallback.poster_url || '',
                    poster_url: catFallback.poster_url || catFallback.thumb_url || '',
                    type: catFallback.isSingle ? 'single' : 'series'
                };
                finalData = { status: true, movie: baseItem, episodes: [], source: 'sofaflix' };
            }
        }

        // 6. Hợp nhất, khử trùng lặp, gắn link_m3u8 trực tiếp + hydrate phụ đề VSMov (VTT / signedMasterUrl / hardsub) & xếp hạng ưu tiên Verified Vietsub #0
        if (baseItem) {
            const rawType = String(baseItem.type || '').trim().toLowerCase();
            const isSingleBase = (rawType === 'single' || rawType === 'movie' || baseItem.chieu_rap === true) && rawType !== 'series';
            const mergedRanked = mergeDeduplicateAndRankServers(serverCollections, { isSingle: isSingleBase });
            const hydratedEpisodes = await hydrateAndRankWebEpisodes(mergedRanked, {
                maxSyncEpisodes: 10,
                budgetMs: 950
            });
            delete baseItem.episodes;
            finalData.episodes = hydratedEpisodes;
            finalData.status = true;
        }

        if (finalData.status) {
            boundedMapSet(mergedCache, cleanSlug, { data: finalData, timestamp: Date.now() }, MAX_MERGED_CACHE);
            if (querySlug !== cleanSlug) {
                boundedMapSet(mergedCache, querySlug, { data: finalData, timestamp: Date.now() }, MAX_MERGED_CACHE);
            }
        }
        return finalData;
    })().finally(() => {
        if (_mergedInflight.get(querySlug) === inflight) {
            _mergedInflight.delete(querySlug);
        }
    });

    _mergedInflight.set(querySlug, inflight);
    return inflight;
}

app.get('/api/movie-merged/:slug', async (req, res) => {
    const slug = req.params.slug;
    if (!slug || slug.length > 200) {
        return res.status(400).json({ status: false, message: 'Invalid slug' });
    }

    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=600');
    const isMetaOnly = req.query.meta === '1' || req.query.light === '1';
    const focusEpSlug = String(req.query.ep || req.query.episode || '').trim();
    const sendMerged = (payload) => {
        if (!isMetaOnly || !payload || !payload.status) return res.json(payload);
        const lightMovie = payload.movie ? { ...payload.movie } : null;
        if (lightMovie) delete lightMovie.episodes;
        return res.json({
            status: true,
            source: payload.source || 'aphim',
            movie: lightMovie,
            episodes: []
        });
    };

    const cleanSlug = String(slug).toLowerCase().trim();
    let querySlug = cleanSlug;
    try {
        const customCanon = customStreams.getCanonicalSlug(cleanSlug);
        if (customCanon) querySlug = customCanon;
        const { getCanonicalSlug } = require('./lib/bilingual.service');
        const cSlug = getCanonicalSlug(querySlug);
        if (cSlug) querySlug = cSlug;
    } catch (_) {}

    const ensureHydratedMergedPayload = async (payload, { preserveCustom = false, updateCache = false } = {}) => {
        if (isMetaOnly || !payload || !payload.status || !Array.isArray(payload.episodes) || payload.episodes.length === 0) {
            return payload;
        }
        let nextEps = overlayAndRankCachedEpisodes(payload.episodes, { preserveCustom });
        if (!preserveCustom && vsmovSubtitleService.needsVsmovHydration(nextEps, focusEpSlug)) {
            nextEps = await hydrateAndRankWebEpisodes(nextEps, {
                focusEpSlug,
                maxSyncEpisodes: focusEpSlug ? 2 : 10,
                budgetMs: 950
            });
        }
        try {
            nextEps = customStreams.mergeAliasEpisodes(querySlug, nextEps);
            nextEps = customStreams.applyDefaultSourcePreference(querySlug, nextEps);
        } catch (_) {}
        const nextPayload = { ...payload, episodes: nextEps };
        if (updateCache) {
            boundedMapSet(mergedCache, cleanSlug, { data: nextPayload, timestamp: Date.now() }, MAX_MERGED_CACHE);
            if (querySlug !== cleanSlug) {
                boundedMapSet(mergedCache, querySlug, { data: nextPayload, timestamp: Date.now() }, MAX_MERGED_CACHE);
            }
        }
        return nextPayload;
    };

    // 🎬 0. Ưu tiên luồng phát tùy biến / R2 nội bộ từ Admin (0ms, không gọi API bên ngoài)
    // Bỏ qua nếu bản custom đã gộp về slug API gốc (canonical_slug) HOẶC bật merge_with_api để dùng metadata API + gộp đủ API + link riêng ở bước ensureHydratedMergedPayload
    const customCandidate = customStreams.getBySlug(cleanSlug) || customStreams.getBySlug(querySlug);
    const custom = (customCandidate && !customCandidate.merge_with_api && !customStreams.isAliasEntry(customCandidate)) ? customCandidate : null;
    if (custom && custom.episodes && custom.episodes.length > 0) {
        const customPayload = await ensureHydratedMergedPayload({
            status: true,
            source: 'aphim-custom',
            movie: { ...custom, is_custom: true },
            episodes: custom.episodes
        }, { preserveCustom: true });
        return sendMerged(customPayload);
    }

    // ⚡ 1. RAM SWR cho mergedCache: tươi 15 phút (0ms), stale 15-60 phút (trả ngay 0ms + refresh nền 1 in-flight)
    const cachedKey = mergedCache.has(cleanSlug) ? cleanSlug : (mergedCache.has(querySlug) ? querySlug : null);
    const cached = cachedKey ? mergedCache.get(cachedKey) : null;
    if (cached && cached.data) {
        const cacheAgeMs = Date.now() - cached.timestamp;
        if (cacheAgeMs < MERGED_CACHE_FRESH_TTL_MS) {
            boundedMapTouch(mergedCache, cachedKey);
            const readyPayload = await ensureHydratedMergedPayload(cached.data, { updateCache: true });
            return sendMerged(readyPayload);
        }
        if (cacheAgeMs < MERGED_CACHE_STALE_TTL_MS) {
            boundedMapTouch(mergedCache, cachedKey);
            if (!_mergedInflight.has(querySlug)) {
                buildMergedMovieInflight(cleanSlug, querySlug, slug).catch(() => {});
            }
            const readyPayload = await ensureHydratedMergedPayload(cached.data, { updateCache: false });
            return sendMerged(readyPayload);
        }
    }

    // ⚡ 2. Tái sử dụng trực tiếp movieMetadataCache (0ms) khi SSR đã merge hoàn chỉnh Tier 0/1 & giữ nguyên schema gốc
    try {
        if (typeof movieMetadataCache !== 'undefined') {
            const metaEntry = movieMetadataCache.get(cleanSlug) || movieMetadataCache.get(querySlug);
            if (
                metaEntry &&
                metaEntry.data &&
                (Date.now() - metaEntry.ts < MERGED_CACHE_FRESH_TTL_MS) &&
                metaEntry.data._ssrMergedComplete === true &&
                metaEntry.data._rawMovie &&
                typeof metaEntry.data._rawMovie === 'object' &&
                Array.isArray(metaEntry.data.episodes) &&
                metaEntry.data.episodes.length > 0
            ) {
                const reusedMovie = { ...metaEntry.data._rawMovie };
                delete reusedMovie.episodes;
                const reusedPayload = await ensureHydratedMergedPayload({
                    status: true,
                    source: metaEntry.data._rawSource || 'phimapi',
                    movie: reusedMovie,
                    episodes: metaEntry.data.episodes
                }, { updateCache: true });
                return sendMerged(reusedPayload);
            }
        }
    } catch (_) {}

    try {
        const finalData = await buildMergedMovieInflight(cleanSlug, querySlug, slug);
        const readyPayload = await ensureHydratedMergedPayload(finalData, { updateCache: Boolean(focusEpSlug) });
        return sendMerged(readyPayload);
    } catch (err) {
        console.error('[MovieMerged] Lỗi:', err.message);
        res.status(500).json({ status: false, message: 'Lỗi server khi fetch phim' });
    }
});

// 🌐 Lazy VSMov Subtitle + Signed HLS Resolver (dành cho tập 11+ chưa warm kịp ở SSR/merged)
app.get('/api/vsmov-subtitles', async (req, res) => {
    const embedUrl = String(req.query.embed || '').trim();
    if (!embedUrl || !vsmovSubtitleService.VSMOV_VIDEO_EMBED_RE.test(embedUrl)) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(400).json({
            ok: false,
            error: 'Invalid VSMov embed URL',
            subtitles: [],
            link_m3u8: '',
            has_hardsub: false,
            has_vietsub: false,
            subtitle_status: 'unverified'
        });
    }

    try {
        const meta = await vsmovSubtitleService.fetchVsmovEmbedMetadata(embedUrl, 4500, { bypassErrorCache: true });
        const ok = Boolean(meta && meta.ok);
        const viSubtitles = ok && Array.isArray(meta.viSubtitles) ? meta.viSubtitles : [];
        const hasViVtt = viSubtitles.length > 0;
        const hasHardsub = Boolean(ok && !hasViVtt && meta.hasHardsub);
        const hasVietsub = hasViVtt || hasHardsub;
        const subtitleStatus = hasViVtt ? 'vtt' : (hasHardsub ? 'hardsub' : 'unverified');
        const linkM3u8 = (ok && meta.enableSignedUrl && meta.signedMasterUrl)
            ? meta.signedMasterUrl
            : streamRanker.deriveVsmovMasterM3u8(embedUrl);

        if (!ok) {
            res.setHeader('Cache-Control', 'no-store');
        } else if (meta.enableSignedUrl) {
            setPublicEdgeCache(res, { browserSec: 120, edgeSec: 180, swrSec: 180 });
        } else {
            setPublicEdgeCache(res, { browserSec: 300, edgeSec: 600, swrSec: 600 });
        }

        return res.json({
            ok,
            subtitles: viSubtitles,
            link_m3u8: linkM3u8,
            enable_signed_url: Boolean(ok && meta.enableSignedUrl),
            has_hardsub: hasHardsub,
            has_vietsub: hasVietsub,
            subtitle_status: subtitleStatus
        });
    } catch (_) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({
            ok: false,
            subtitles: [],
            link_m3u8: streamRanker.deriveVsmovMasterM3u8(embedUrl),
            has_hardsub: false,
            has_vietsub: false,
            subtitle_status: 'unverified'
        });
    }
});

// 🌐 Lazy SofaFlix VodPhim Subtitle Resolver (dành cho tập 4+ của máy chủ Song Ngữ SofaFlix)
app.get('/api/sofaflix/extras', async (req, res) => {
    const episodeId = String(req.query.episode_id || '').trim();
    if (!episodeId || !/^[a-f0-9]{16,64}$/i.test(episodeId)) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(400).json({ ok: false, error: 'Invalid episode_id', subtitles: [] });
    }
    try {
        const bilingualService = require('./lib/bilingual.service');
        const subtitles = await bilingualService.fetchSofaflixVodphimExtras(episodeId, 2500);
        if (Array.isArray(subtitles) && subtitles.length > 0) {
            setPublicEdgeCache(res, { browserSec: 1800, edgeSec: 3600, swrSec: 7200 });
            return res.json({ ok: true, episode_id: episodeId, subtitles });
        }
        res.setHeader('Cache-Control', 'no-store');
        return res.json({ ok: false, episode_id: episodeId, subtitles: [] });
    } catch (_) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({ ok: false, episode_id: episodeId, subtitles: [] });
    }
});


// ==========================================
// CLEAN PRETTY ROUTES (NO .html EXTENSIONS)
// ==========================================

// Helper giải mã HTML entities cơ bản để tránh double-escaping khi render EJS (<%= %>)
function decodeHtmlEntitiesForSeo(str) {
    if (!str) return '';
    return String(str)
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

function sanitizeSeoYear(rawYear, fallbackYear = Math.max(2026, new Date().getFullYear())) {
    const match = String(rawYear || '').match(/\b(19\d{2}|20\d{2}|2100)\b/);
    if (match) {
        const y = parseInt(match[1], 10);
        if (y >= 1900 && y <= 2100) return y;
    }
    return fallbackYear;
}

function normalizeSeoImageUrl(rawUrl) {
    if (!rawUrl) return '';
    const u = String(rawUrl).trim();
    if (!u) return '';
    if (/^https?:\/\//i.test(u)) {
        return u
            .replace('phimimg.com/uploads/movies/upload/vod/', 'phimimg.com/upload/vod/')
            .replace('phimimg.com/uploads/movies/img/', 'oncdn.vip/img/')
            .replace('img.phimapi.com', 'phimimg.com')
            .replace('img.ophimimg.com', 'phimimg.com');
    }
    const clean = u.replace(/^\/+/, '');
    if (clean.startsWith('img/')) return `https://oncdn.vip/${clean}`;
    if (clean.startsWith('uploads/movies/upload/vod/')) {
        return `https://phimimg.com/${clean.replace('uploads/movies/', '')}`;
    }
    if (clean.startsWith('uploads/') || clean.startsWith('upload/')) return `https://phimimg.com/${clean}`;
    if (/^\d{8}-\d+\//.test(clean)) return `https://phimimg.com/upload/vod/${clean}`;
    if (u.startsWith('/')) return `https://aphim.store${u}`;
    return `https://phimimg.com/uploads/movies/${clean}`;
}

function stripUnclosedBracketsAndPunct(str) {
    if (!str) return '';
    let out = String(str).replace(/[\s,;:\-|/(\[]+$/g, '').trim();
    const openParen = (out.match(/\(/g) || []).length;
    const closeParen = (out.match(/\)/g) || []).length;
    if (openParen > closeParen) {
        const idx = out.lastIndexOf('(');
        if (idx > 0) out = out.slice(0, idx).replace(/[\s,;:\-|/]+$/g, '').trim();
    }
    const openBrk = (out.match(/\[/g) || []).length;
    const closeBrk = (out.match(/\]/g) || []).length;
    if (openBrk > closeBrk) {
        const idx = out.lastIndexOf('[');
        if (idx > 0) out = out.slice(0, idx).replace(/[\s,;:\-|/]+$/g, '').trim();
    }
    return out;
}

function truncateAtWordBoundary(text, maxLen, suffix = '...') {
    const clean = decodeHtmlEntitiesForSeo(text);
    if (!clean) return '';
    if (clean.length <= maxLen) return clean;
    const limit = Math.max(10, maxLen - suffix.length);
    let cut = clean.slice(0, limit);
    const nextChar = clean.charAt(limit);
    if (nextChar && !/[\s.,;:!?()\[\]]/.test(nextChar)) {
        const lastSpace = cut.lastIndexOf(' ');
        if (lastSpace >= Math.floor(limit * 0.5)) {
            cut = cut.slice(0, lastSpace);
        }
    }
    cut = stripUnclosedBracketsAndPunct(cut).replace(/\.+$/g, '').trim();
    return cut ? `${cut}${suffix}` : clean.slice(0, limit).trim();
}

// Helper chuẩn hóa độ dài Meta Description theo chuẩn Google & Bing (giữa 50 và 160 ký tự, cắt đúng ranh giới từ)
function formatMetaDescription(text, maxLen = 155) {
    if (!text) return '';
    const clean = trendsControl.sanitizeVietnameseText(decodeHtmlEntitiesForSeo(text))
        .replace(/\(\s*\)/g, '')
        .replace(/\.{2,}/g, '.')
        .replace(/\s+/g, ' ')
        .trim();
    if (!clean) return '';
    if (clean.length <= maxLen) return clean;
    return truncateAtWordBoundary(clean, maxLen, '...');
}

// Helper chuẩn hóa Title chuẩn SEO (Google & Bing: tối đa 65 ký tự, cắt đúng ranh giới từ, không mất thương hiệu)
function formatSeoTitle(rawTitle, maxLen = 65) {
    const currentYear = Math.max(2026, new Date().getFullYear());
    if (!rawTitle) return `APhim - Xem Phim Online Full HD Vietsub Mới Nhất ${currentYear}`;
    let title = trendsControl.sanitizeVietnameseText(decodeHtmlEntitiesForSeo(rawTitle))
        .replace(/\(\s*\)/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (title.length <= maxLen) return title;

    const brand = ' - APhim';
    title = title
        .replace(/\s*[-|]\s*APhim\s+Super$/i, brand)
        .replace(/\s*\|\s*APhim$/i, brand);
    if (title.length <= maxLen) return title;

    if (title.endsWith(brand)) {
        const mainPart = title.slice(0, title.length - brand.length).trim();
        const available = maxLen - brand.length;
        if (mainPart.length <= available) return `${mainPart}${brand}`;
        const truncatedMain = truncateAtWordBoundary(mainPart, available, '...');
        return `${truncatedMain}${brand}`;
    }

    return truncateAtWordBoundary(title, maxLen, '...');
}

function buildDistinctMovieNamePair(name, originName) {
    const cleanName = trendsControl.sanitizeVietnameseText(decodeHtmlEntitiesForSeo(name || ''));
    const cleanOrigin = trendsControl.sanitizeVietnameseText(decodeHtmlEntitiesForSeo(originName || ''));
    if (!cleanOrigin) return { name: cleanName, originParen: '' };
    const norm = (s) => removeVietnameseAccents(s).replace(/[^a-z0-9]/g, '');
    if (norm(cleanOrigin) === norm(cleanName)) {
        return { name: cleanName, originParen: '' };
    }
    return { name: cleanName, originParen: ` (${cleanOrigin})` };
}

function normalizeTitleWithYear(name, year) {
    const cleanName = String(name || '').trim();
    const yStr = String(year || '');
    if (!yStr) return cleanName;
    if (new RegExp(`\\b${yStr}\\b`).test(cleanName)) return cleanName;
    return `${cleanName} (${yStr})`;
}

// ── Shared Origin SSR Timeout + Single-Flight Helpers ────────
function withSsrTimeout(promise, ms, fallbackValue) {
    return Promise.race([
        promise,
        new Promise((resolve) => setTimeout(() => resolve(fallbackValue), ms))
    ]);
}

function isValidShowcaseImgUrl(u) {
    return Boolean(u && typeof u === 'string' && !/\/example\.(?:jpe?g|png|webp)(?:$|\?)/i.test(u));
}

// ── In-Memory Cache for Desktop Hero Showcase (SWR + Single-Flight) ────────
let cachedHeroSlides = null;
let cachedHeroSlidesTime = 0;
let heroSlidesInFlight = null;

global.invalidateHeroCache = function() {
    cachedHeroSlides = null;
    cachedHeroSlidesTime = 0;
    cachedHeroAutoSlide = null;
    cachedHeroAutoSlideTime = 0;
    if (global.invalidateSettingsRouteCache) global.invalidateSettingsRouteCache();
    if (global.invalidateHomepageCache) global.invalidateHomepageCache();
};

function refreshHeroSlidesFromDb() {
    if (heroSlidesInFlight) return heroSlidesInFlight;
    heroSlidesInFlight = withSsrTimeout((async () => {
        try {
            const { data: row } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'desktop_hero_showcase')
                .maybeSingle();

            if (row && Array.isArray(row.value) && row.value.length > 0) {
                const optTmdbThumb = (u, sz = 'w500') => {
                    if (!isValidShowcaseImgUrl(u)) return '';
                    return u.replace(/image\.tmdb\.org\/t\/p\/(original|w\d+)\//, `image.tmdb.org/t/p/${sz}/`);
                };
                cachedHeroSlides = row.value.map((s) => {
                    const candidateImg = s.imageUrl || s.thumb_url || s.thumbUrl || s.bannerUrl || s.backdropUrl || '';
                    const rawImg = isValidShowcaseImgUrl(candidateImg) ? candidateImg : '';
                    return {
                        ...s,
                        rawImageUrl: rawImg,
                        // ⚡ Giữ nguyên 100% chất lượng cũ gốc cho tất cả các slide desktop
                        imageUrl: rawImg,
                        thumb_url: optTmdbThumb(s.thumb_url || s.thumbUrl || rawImg, 'w500'),
                        thumbUrl: optTmdbThumb(s.thumbUrl || s.thumb_url || rawImg, 'w500'),
                        poster_url: optTmdbThumb(s.poster_url || s.posterUrl || rawImg, 'w500'),
                        posterUrl: optTmdbThumb(s.posterUrl || s.poster_url || rawImg, 'w500'),
                        logoUrl: isValidShowcaseImgUrl(s.logoUrl) ? s.logoUrl : ''
                    };
                });
                cachedHeroSlidesTime = Date.now();
                if (typeof global.warmMovieMetadataSlugs === 'function') {
                    global.warmMovieMetadataSlugs(cachedHeroSlides.map(s => s.movieSlug || s.slug));
                }
                return cachedHeroSlides;
            }
        } catch (e) {}
        return cachedHeroSlides;
    })(), 3500, cachedHeroSlides).finally(() => { heroSlidesInFlight = null; });
    return heroSlidesInFlight;
}

async function getDesktopHeroSlides() {
    if (cachedHeroSlides && (Date.now() - cachedHeroSlidesTime < 300000)) {
        return cachedHeroSlides;
    }
    if (cachedHeroSlides) {
        refreshHeroSlidesFromDb().catch(() => {});
        return cachedHeroSlides;
    }
    return refreshHeroSlidesFromDb();
}

let cachedHeroAutoSlide = null;
let cachedHeroAutoSlideTime = 0;
let heroAutoSlideInFlight = null;

function refreshHeroAutoSlideFromDb() {
    if (heroAutoSlideInFlight) return heroAutoSlideInFlight;
    const fallbackAuto = { enabled: true, interval: 6, pauseOnHover: true };
    heroAutoSlideInFlight = withSsrTimeout((async () => {
        try {
            const { data: row } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'desktop_hero_autoslide')
                .maybeSingle();

            if (row && row.value && typeof row.value === 'object') {
                cachedHeroAutoSlide = {
                    enabled: typeof row.value.enabled === 'boolean' ? row.value.enabled : true,
                    interval: Math.min(10, Math.max(3, parseInt(row.value.interval, 10) || 6)),
                    pauseOnHover: typeof row.value.pauseOnHover === 'boolean' ? row.value.pauseOnHover : true
                };
                cachedHeroAutoSlideTime = Date.now();
                return cachedHeroAutoSlide;
            }
        } catch (e) {}
        return cachedHeroAutoSlide || fallbackAuto;
    })(), 3500, cachedHeroAutoSlide || fallbackAuto).finally(() => { heroAutoSlideInFlight = null; });
    return heroAutoSlideInFlight;
}

async function getDesktopHeroAutoSlide() {
    if (cachedHeroAutoSlide && (Date.now() - cachedHeroAutoSlideTime < 300000)) {
        return cachedHeroAutoSlide;
    }
    if (cachedHeroAutoSlide) {
        refreshHeroAutoSlideFromDb().catch(() => {});
        return cachedHeroAutoSlide;
    }
    return refreshHeroAutoSlideFromDb();
}

// ── In-Memory Cache for Desktop Interests ("Bạn đang quan tâm gì?") ──
let cachedDesktopInterests = null;
let cachedDesktopInterestsTime = 0;
let desktopInterestsInFlight = null;

let cachedHomepageHtml = null;
let cachedHomepageTime = 0;
let cachedHomepageLastModified = null;
let homepageBuildInFlight = null;
const HOMEPAGE_SSR_CACHE_TTL = 60 * 1000;          // 1 phut SSR cache tươi
const HOMEPAGE_SSR_STALE_TTL = 24 * 60 * 60 * 1000; // 24 giờ phục vụ stale tức thì 0ms khi refresh nền

let cachedHomepageEntry = null;
global.invalidateHomepageCache = function() {
    cachedHomepageHtml = null;
    cachedHomepageEntry = null;
    cachedHomepageTime = 0;
    cachedHomepageLastModified = null;
    if (typeof refreshHomepageCacheBackground === 'function') {
        refreshHomepageCacheBackground();
    }
};

global.invalidateInterestsCache = function() {
    cachedDesktopInterests = null;
    cachedDesktopInterestsTime = 0;
    if (global.invalidateSettingsRouteCache) global.invalidateSettingsRouteCache();
    if (global.invalidateHomepageCache) global.invalidateHomepageCache();
};

function refreshDesktopInterestsFromDb() {
    if (desktopInterestsInFlight) return desktopInterestsInFlight;
    desktopInterestsInFlight = withSsrTimeout((async () => {
        try {
            const { data: row } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'desktop_interests')
                .maybeSingle();

            if (row && Array.isArray(row.value) && row.value.length > 0) {
                cachedDesktopInterests = row.value.map(item => ({
                    ...item,
                    imageUrl: isValidShowcaseImgUrl(item.imageUrl) ? item.imageUrl : '',
                    iconSvg: item.iconSvg ? item.iconSvg.replace(/14s1\.5\s*2\s*4\s*2\s*4-2(\s*4-2)?/g, '14c1.5 2 6.5 2 8 0') : item.iconSvg
                }));
                cachedDesktopInterestsTime = Date.now();
                return cachedDesktopInterests;
            }
        } catch (e) {}
        return cachedDesktopInterests;
    })(), 3500, cachedDesktopInterests).finally(() => { desktopInterestsInFlight = null; });
    return desktopInterestsInFlight;
}

async function getDesktopInterests() {
    if (cachedDesktopInterests && (Date.now() - cachedDesktopInterestsTime < 300000)) {
        return cachedDesktopInterests;
    }
    if (cachedDesktopInterests) {
        refreshDesktopInterestsFromDb().catch(() => {});
        return cachedDesktopInterests;
    }
    return refreshDesktopInterestsFromDb();
}

// ── In-Memory Cache for Mobile 3D Coverflow Showcase (Instant SSR + SWR) ──
let cachedMobile3DShowcase = null;
let cachedMobile3DShowcaseTime = 0;
let mobile3DShowcaseInFlight = null;

let cachedMobile3DAutoSlide = null;
let cachedMobile3DAutoSlideTime = 0;
let mobile3DAutoSlideInFlight = null;

function refreshMobile3DAutoSlideFromDb() {
    if (mobile3DAutoSlideInFlight) return mobile3DAutoSlideInFlight;
    const fallbackAuto = { enabled: true, interval: 5 };
    mobile3DAutoSlideInFlight = withSsrTimeout((async () => {
        try {
            const { data: row } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'mobile_3d_autoslide')
                .maybeSingle();

            if (row && row.value && typeof row.value === 'object') {
                const parsedInterval = parseInt(row.value.interval, 10);
                cachedMobile3DAutoSlide = {
                    enabled: typeof row.value.enabled === 'boolean' ? row.value.enabled : true,
                    interval: Math.min(10, Math.max(3, !isNaN(parsedInterval) ? parsedInterval : 5))
                };
                cachedMobile3DAutoSlideTime = Date.now();
                return cachedMobile3DAutoSlide;
            }
        } catch (e) {}
        return cachedMobile3DAutoSlide || fallbackAuto;
    })(), 3500, cachedMobile3DAutoSlide || fallbackAuto).finally(() => { mobile3DAutoSlideInFlight = null; });
    return mobile3DAutoSlideInFlight;
}

async function getMobile3DAutoSlide() {
    if (cachedMobile3DAutoSlide && (Date.now() - cachedMobile3DAutoSlideTime < 300000)) {
        return cachedMobile3DAutoSlide;
    }
    if (cachedMobile3DAutoSlide) {
        refreshMobile3DAutoSlideFromDb().catch(() => {});
        return cachedMobile3DAutoSlide;
    }
    return refreshMobile3DAutoSlideFromDb();
}

global.invalidateMobile3DShowcaseCache = function() {
    cachedMobile3DShowcase = null;
    cachedMobile3DShowcaseTime = 0;
    cachedMobile3DAutoSlide = null;
    cachedMobile3DAutoSlideTime = 0;
    if (global.invalidateSettingsRouteCache) global.invalidateSettingsRouteCache();
    if (global.invalidateHomepageCache) global.invalidateHomepageCache();
};

global.invalidateAllShowcaseCaches = function() {
    cachedHeroSlides = null;
    cachedHeroSlidesTime = 0;
    cachedHeroAutoSlide = null;
    cachedHeroAutoSlideTime = 0;
    cachedMobile3DShowcase = null;
    cachedMobile3DShowcaseTime = 0;
    cachedMobile3DAutoSlide = null;
    cachedMobile3DAutoSlideTime = 0;
    if (global.invalidateSettingsRouteCache) global.invalidateSettingsRouteCache();
    if (global.invalidateHomepageCache) global.invalidateHomepageCache();
};

function formatMobileShowcaseImg(url) {
    if (!isValidShowcaseImgUrl(url)) return '';
    let u = String(url).trim();
    if (u.includes('image.tmdb.org')) {
        // ⚡ Chuẩn w780 cho Mobile 3D Showcase: Độ nét Retina 3.5x trên khung 220px, nhẹ hơn 8-10 lần so với bản original 3MB
        return u.replace(/image\.tmdb\.org\/t\/p\/(original|w\d+)\//, 'image.tmdb.org/t/p/w780/');
    }
    if (u.startsWith('http://') || u.startsWith('https://')) {
        return u.replace('img.ophimimg.com', 'phimimg.com')
            .replace('ophim1.com/uploads', 'phimimg.com/uploads')
            .replace('img.phimapi.com', 'phimimg.com');
    }
    let clean = u.replace(/^\//, '');
    clean = clean.replace(/^(uploads\/movies\/)+/, 'uploads/movies/');
    clean = clean.replace(/^(upload\/vod\/)+/, 'upload/vod/');
    if (clean.startsWith('img/')) {
        return 'https://oncdn.vip/' + clean;
    } else if (clean.startsWith('upload/') || clean.startsWith('uploads/')) {
        return 'https://phimimg.com/' + clean;
    } else if (clean.match(/^\d{8}-\d+\//)) {
        return 'https://phimimg.com/upload/vod/' + clean;
    } else if (clean.includes('.vn/') || clean.includes('.com/') || clean.includes('.org/') || clean.includes('.net/')) {
        return 'https://' + clean;
    }
    return 'https://phimimg.com/uploads/movies/' + clean;
}

const DEFAULT_MOBILE_3D_SHOWCASE = [
    {
        slug: 'doraemon-nobita-va-lau-dai-duoi-day-bien-phien-ban-moi',
        name: 'Doraemon: Nobita và Lâu Đài Dưới Đáy Biển (Phiên Bản Mới)',
        origin_name: 'Doraemon the Movie: New Nobita and the Castle of the Undersea Devil',
        poster_url: 'https://phimimg.com/uploads/movies/20260829/doraemon-nobita-va-lau-dai-duoi-day-bien-phien-ban-moi-poster.webp',
        thumb_url: 'https://phimimg.com/uploads/movies/20260829/doraemon-nobita-va-lau-dai-duoi-day-bien-phien-ban-moi-thumb.webp',
        quality: 'FHD',
        year: '2026',
        lang: 'Vietsub + Lồng Tiếng',
        content: '"Doraemon: Nobita và Lâu đài dưới đáy biển" là một trong những tác phẩm kinh điển thuộc loạt truyện dài Doraemon. Chuyến thám hiểm đáy đại dương kỳ vĩ và hấp dẫn của nhóm bạn Nobita.'
    },
    {
        slug: 'quat-mo-trung-ma',
        name: 'Quật Mộ Trùng Ma',
        origin_name: 'Exhuma',
        poster_url: 'https://phimimg.com/upload/vod/20250530-1/759df554cc21bf9d6805966dc3fe2b67.jpg',
        thumb_url: 'https://phimimg.com/upload/vod/20250530-1/fdf11774cff47f0ffc9c2dbe2e02d0ca.jpg',
        quality: 'FHD',
        year: '2024',
        lang: 'Vietsub Full',
        content: 'Hai pháp sư, một thầy phong thuỷ và một chuyên gia khâm liệm cùng hợp lực khai quật ngôi mộ bí ẩn của một gia tộc giàu có, mở ra chuỗi sự kiện kinh dị tâm linh rùng rợn.'
    },
    {
        slug: 'tham-tu-lung-danh-conan-ngoi-sao-5-canh-1-trieu-do',
        name: 'Thám Tử Lừng Danh Conan: Ngôi Sao 5 Cánh 1 Triệu Đô',
        origin_name: 'Detective Conan Movie 27: The Million Dollar Pentagram',
        poster_url: 'https://phimimg.com/upload/vod/20241229-1/01a129f40195c588ebc3d00c225fa33c.jpg',
        thumb_url: 'https://phimimg.com/upload/vod/20241229-1/309e1f1623755fa993140a83167f577b.jpg',
        quality: 'FHD',
        year: '2024',
        lang: 'Vietsub + Lồng Tiếng',
        content: 'Cuộc đối đầu kịch tính giữa Siêu trộm Kaito Kid, Thám tử miền Tây Hattori Heiji và Conan tại Hakodate xoay quanh thanh kiếm Nhật cổ chứa đựng bí mật lịch sử chấn động.'
    }
];

function refreshMobile3DShowcaseFromDb() {
    if (mobile3DShowcaseInFlight) return mobile3DShowcaseInFlight;
    mobile3DShowcaseInFlight = withSsrTimeout((async () => {
        try {
            const { data: row } = await supabaseAdmin
                .from('system_settings')
                .select('value')
                .eq('key', 'mobile_3d_showcase')
                .maybeSingle();

            const rawList = (row && Array.isArray(row.value) && row.value.length > 0)
                ? row.value
                : DEFAULT_MOBILE_3D_SHOWCASE;

            cachedMobile3DShowcase = rawList.map(item => ({
                ...item,
                poster_url: formatMobileShowcaseImg(item.poster_url || item.thumb_url),
                thumb_url: formatMobileShowcaseImg(item.thumb_url || item.poster_url)
            }));
            cachedMobile3DShowcaseTime = Date.now();
            if (typeof global.warmMovieMetadataSlugs === 'function') {
                global.warmMovieMetadataSlugs(cachedMobile3DShowcase.map(s => s.movieSlug || s.slug));
            }
            return cachedMobile3DShowcase;
        } catch (e) {
            console.warn('[getMobile3DShowcase Error]', e);
        }
        return cachedMobile3DShowcase;
    })(), 3500, cachedMobile3DShowcase || DEFAULT_MOBILE_3D_SHOWCASE).finally(() => { mobile3DShowcaseInFlight = null; });
    return mobile3DShowcaseInFlight;
}

async function getMobile3DShowcase() {
    if (cachedMobile3DShowcase && (Date.now() - cachedMobile3DShowcaseTime < 300000)) {
        return cachedMobile3DShowcase;
    }
    if (cachedMobile3DShowcase) {
        refreshMobile3DShowcaseFromDb().catch(() => {});
        return cachedMobile3DShowcase;
    }
    return refreshMobile3DShowcaseFromDb();
}

function getHomepageFreshnessData() {
    const now = Date.now();
    return (typeof global.getLatestSeoFreshnessData === 'function')
        ? global.getLatestSeoFreshnessData()
        : {
            updatedAtMs: now,
            updatedAtIso: new Date(now + 7 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, '+07:00'),
            updatedAtHttp: new Date(now).toUTCString(),
            latestMovies: []
        };
}

async function buildAndCacheHomepageHtml() {
    if (homepageBuildInFlight) return homepageBuildInFlight;
    homepageBuildInFlight = (async () => {
        const freshness = getHomepageFreshnessData();
        const [heroSlides, heroAutoSlide, desktopInterests, mobileShowcase, mobileShowcaseAutoSlide, tvRemoteSnap] = await Promise.all([
            getDesktopHeroSlides(),
            getDesktopHeroAutoSlide(),
            getDesktopInterests(),
            getMobile3DShowcase(),
            getMobile3DAutoSlide(),
            tvFleet.getTvRemoteConfig().catch(() => null)
        ]);
        const { CURATED_REVIEWS } = require('./lib/reels.seeds');
        const homeReels = (CURATED_REVIEWS || []).slice(0, 10);
        const currentYear = Math.max(2026, new Date().getFullYear());
        const homeTitle = formatSeoTitle(`APhim - Xem Phim Online Full HD Vietsub Mới Nhất ${currentYear}`, 65);
        const homeDesc = formatMetaDescription(`APhim - Xem phim online Full HD 4K Vietsub, Thuyết Minh, Lồng Tiếng miễn phí. Kho phim lẻ chiếu rạp, phim bộ, anime mới nhất ${currentYear} cập nhật nhanh.`, 160);
        const homeKeywords = trendsControl.buildTrendingSeoKeywords({ limit: 12, year: currentYear });

        const rawHomeTrends = (Array.isArray(freshness.latestMovies) && freshness.latestMovies.length > 0)
            ? freshness.latestMovies
            : (Array.isArray(heroSlides) ? heroSlides : trendsControl.getTrendingLinksForSeo(16));

        const seoTrendsList = [];
        const seenHomeTrendSlugs = new Set();
        for (const item of rawHomeTrends) {
            const s = String(item?.slug || item?.movie_slug || item?.movieSlug || '').trim().toLowerCase();
            if (!s || seenHomeTrendSlugs.has(s) || moviesControl.isBlockedDMCA(s) || moviesControl.isHidden(s)) continue;
            seenHomeTrendSlugs.add(s);
            const cleanLabel = trendsControl.sanitizeVietnameseText(decodeHtmlEntitiesForSeo(item?.name || item?.movie_name || item?.title || s));
            seoTrendsList.push({
                ...item,
                slug: s,
                movie_slug: s,
                name: cleanLabel,
                movie_name: cleanLabel
            });
        }
        if (seoTrendsList.length === 0) {
            seoTrendsList.push(...trendsControl.getTrendingLinksForSeo(16));
        }

        const firstHeroSlide = (Array.isArray(heroSlides) && heroSlides[0]) ? heroSlides[0] : null;
        const rawHomeOgImg = String(firstHeroSlide?.rawImageUrl || firstHeroSlide?.imageUrl || firstHeroSlide?.backdropUrl || firstHeroSlide?.bannerUrl || '').trim();
        const homeOgImage = /^https?:\/\//i.test(rawHomeOgImg)
            ? rawHomeOgImg.replace(/image\.tmdb\.org\/t\/p\/original\//, 'image.tmdb.org/t/p/w1280/')
            : (rawHomeOgImg.startsWith('/') ? `https://aphim.store${rawHomeOgImg}` : 'https://aphim.store/android-chrome-512x512.png');

        const homeSchemaData = {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "WebPage",
                    "@id": "https://aphim.store/#webpage",
                    "url": "https://aphim.store/",
                    "name": homeTitle,
                    "description": homeDesc,
                    "image": homeOgImage,
                    "primaryImageOfPage": {
                        "@type": "ImageObject",
                        "url": homeOgImage
                    },
                    "inLanguage": "vi-VN",
                    "datePublished": "2024-01-01T00:00:00+07:00",
                    "dateModified": freshness.updatedAtIso,
                    "isPartOf": {
                        "@type": "WebSite",
                        "name": "APhim",
                        "url": "https://aphim.store/"
                    }
                },
                {
                    "@type": "ItemList",
                    "name": "Phim Mới Cập Nhật & Thịnh Hành 24h",
                    "numberOfItems": Math.min(12, seoTrendsList.length),
                    "itemListElement": seoTrendsList.slice(0, 12).map((m, idx) => ({
                        "@type": "ListItem",
                        "position": idx + 1,
                        "name": m.name || m.movie_name || m.title || m.slug,
                        "url": `https://aphim.store/phim/${m.slug}`
                    }))
                }
            ]
        };

        const html = await new Promise((resolve, reject) => {
            app.render('index', {
                title: homeTitle,
                metaDescription: homeDesc,
                metaKeywords: homeKeywords,
                canonicalUrl: 'https://aphim.store/',
                ogImage: homeOgImage,
                seoUpdatedIso: freshness.updatedAtIso,
                seoTrendsList: seoTrendsList,
                schemaData: homeSchemaData,
                heroSlides: heroSlides || null,
                heroAutoSlide: heroAutoSlide || null,
                desktopInterests: desktopInterests || null,
                homeReels: homeReels || [],
                mobileShowcase: mobileShowcase || null,
                mobileShowcaseAutoSlide: mobileShowcaseAutoSlide || null,
                tvPauseTaiAppDownload: Boolean(tvRemoteSnap?.pauseTaiAppDownload),
                tvPausePairing: Boolean(tvRemoteSnap?.pausePairing),
                tvMaintenanceMode: Boolean(process.env.TV_DISABLED === '1' || tvRemoteSnap?.maintenanceMode),
                bodyPageClass: 'page-home has-desktop-hero',
                watchAssetVersions: WATCH_ASSET_VERSIONS
            }, (err, renderedHtml) => {
                if (err) reject(err);
                else resolve(renderedHtml);
            });
        });

        const entry = buildPrecompressedHtmlEntry(html, freshness.updatedAtHttp);
        cachedHomepageHtml = html;
        cachedHomepageEntry = entry;
        cachedHomepageTime = entry.ts;
        cachedHomepageLastModified = freshness.updatedAtHttp;
        return entry;
    })().finally(() => { homepageBuildInFlight = null; });
    return homepageBuildInFlight;
}

function refreshHomepageCacheBackground() {
    buildAndCacheHomepageHtml().catch((err) => {
        console.warn('[Homepage SWR Refresh Warning]', err?.message || err);
    });
}

// 1. Homepage Route (SSR Direct Injection + Pre-compressed Brotli/Gzip + Stale-While-Revalidate < 1ms)
app.get('/', async (req, res) => {
    setPublicEdgeCache(res, { browserSec: 60, edgeSec: 600, swrSec: 1800 });
    setEarlyHintsLinks(res);
    const now = Date.now();
    const freshness = getHomepageFreshnessData();
    res.setHeader('Last-Modified', cachedHomepageLastModified || freshness.updatedAtHttp);

    if (cachedHomepageEntry) {
        const age = now - cachedHomepageTime;
        if (age < HOMEPAGE_SSR_CACHE_TTL) {
            res.setHeader('X-SSR-Cache', 'HIT');
            return sendPrecompressedHtml(req, res, cachedHomepageEntry);
        }
        if (age < HOMEPAGE_SSR_STALE_TTL) {
            res.setHeader('X-SSR-Cache', 'STALE');
            refreshHomepageCacheBackground();
            return sendPrecompressedHtml(req, res, cachedHomepageEntry);
        }
    }

    try {
        const built = await buildAndCacheHomepageHtml();
        res.setHeader('X-SSR-Cache', 'MISS');
        return sendPrecompressedHtml(req, res, built);
    } catch (e) {
        console.error('[Homepage Route Error]', e);
        if (cachedHomepageEntry) {
            res.setHeader('X-SSR-Cache', 'STALE-ERR');
            return sendPrecompressedHtml(req, res, cachedHomepageEntry);
        }
        return res.status(500).send('Lỗi tải trang');
    }
});

// ==========================================
// 🛡️ DYNAMIC MOVIE CONTROLS (DMCA / ẨN KHỎI WEB / GHIM TRANG CHỦ)
// ==========================================
const moviesControl = require('./lib/moviesControl');

// Public API lấy danh sách trạng thái phim để frontend & client-side API tự động lọc
app.get('/api/movies/control-status', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=30');
    return res.json(moviesControl.getAll());
});

function checkBlockedSlug(req, res, next) {
    const slug = (req.params.slug || req.query.slug || '').toLowerCase().trim();
    if (!slug) return next();

    // 1. Kiểm tra chặn DMCA (Báo cáo vi phạm)
    if (moviesControl.isBlockedDMCA(slug)) {
        console.warn(`[DMCA BLOCK] Chặn truy cập phim bị báo cáo DMCA: ${slug}`);
        return res.redirect('/?notice=dmca&slug=' + encodeURIComponent(slug));
    }

    // 2. Kiểm tra ẩn khỏi website
    if (moviesControl.isHidden(slug)) {
        console.warn(`[HIDDEN BLOCK] Chặn truy cập phim đã ẩn khỏi web: ${slug}`);
        return res.redirect('/?notice=hidden&slug=' + encodeURIComponent(slug));
    }

    next();
}

// ==========================================
// 🚀 ENTERPRISE MOVIE SEO & METADATA CACHE
// ==========================================
function removeVietnameseAccents(str) {
    if (!str) return '';
    return str
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .toLowerCase()
        .trim();
}

function cleanAlpha(str) {
    return removeVietnameseAccents(str).replace(/[^a-z0-9]/g, '');
}

function isVietnameseMovie(movie) {
    if (!movie) return false;
    const countries = Array.isArray(movie.country)
        ? movie.country.map(c => (typeof c === 'object' ? (c.name || c.slug || '') : String(c)).toLowerCase())
        : [String(movie.country || '').toLowerCase()];

    const isVNCountry = countries.some(c =>
        c.includes('việt nam') || c.includes('viet nam') || c === 'vn' || c === 'viet-nam'
    );
    if (isVNCountry) return true;

    const vnCharRegex = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
    const hasVnChar = vnCharRegex.test(movie.name || '');
    if (hasVnChar) {
        const isOtherCountry = countries.some(c =>
            c.includes('trung quốc') || c.includes('hàn quốc') || c.includes('nhật bản') ||
            c.includes('mỹ') || c.includes('thái lan') || c.includes('anh') || c.includes('pháp') ||
            c.includes('âu mỹ') || c.includes('hong kong') || c.includes('đài loan')
        );
        if (!isOtherCountry) return true;
    }
    return false;
}

function isCountryCompatibleWithTMDB(cand, movie, isVN) {
    if (!cand || !movie) return true;
    const candLang = String(cand.original_language || '').toLowerCase();
    const candCountries = Array.isArray(cand.origin_country)
        ? cand.origin_country.map(c => String(c).toUpperCase())
        : (Array.isArray(cand.production_countries) ? cand.production_countries.map(c => String(c.iso_3166_1 || '').toUpperCase()) : []);

    if (isVN) {
        const isVnLang = candLang === 'vi';
        const isVnCountry = candCountries.includes('VN');
        return isVnLang || isVnCountry;
    }

    const mCountries = (Array.isArray(movie.country) ? movie.country : [movie.country || ''])
        .map(c => removeVietnameseAccents(typeof c === 'object' ? (c.name || c.slug || '') : String(c)))
        .filter(Boolean);
    if (mCountries.length === 0 || (!candLang && candCountries.length === 0)) return true;

    // Nếu phim thuộc một quốc gia châu Á rõ ràng (Hàn, Trung/HK/Đài, Nhật, Thái), cấm tuyệt đối việc khớp nhầm sang phim Âu/Mỹ
    const isKR = mCountries.some(c => c.includes('han quoc') || c === 'kr');
    const isCN = mCountries.some(c => c.includes('trung quoc') || c.includes('hong kong') || c.includes('dai loan') || c === 'cn' || c === 'hk' || c === 'tw');
    const isJP = mCountries.some(c => c.includes('nhat ban') || c === 'jp');
    const isTH = mCountries.some(c => c.includes('thai lan') || c === 'th');

    if (isKR && !isCN && !isJP) {
        if (candLang && candLang !== 'ko') return false;
        if (candCountries.length > 0 && !candCountries.includes('KR')) return false;
    } else if (isCN && !isKR && !isJP) {
        if (candLang && !['zh', 'cn', 'yue', 'bo'].includes(candLang)) return false;
        if (candCountries.length > 0 && !candCountries.some(code => ['CN', 'HK', 'TW', 'SG'].includes(code))) return false;
    } else if (isJP && !isKR && !isCN) {
        if (candLang && candLang !== 'ja') return false;
        if (candCountries.length > 0 && !candCountries.includes('JP')) return false;
    } else if (isTH) {
        if (candLang && candLang !== 'th') return false;
        if (candCountries.length > 0 && !candCountries.includes('TH')) return false;
    }
    return true;
}

function isValidTMDBMatch(cand, movie, isVN, isDirectId = false) {
    if (!cand || !cand.backdrop_path) return false;
    const candTitle = cand.title || cand.name || '';
    const candOrig = cand.original_title || cand.original_name || '';
    const cTitleClean = cleanAlpha(candTitle);
    const cOrigClean = cleanAlpha(candOrig);
    const mNameClean = cleanAlpha(movie.name);
    const mOrigClean = cleanAlpha(movie.origin_name);

    // 1. Kiểm tra tương thích quốc gia & ngôn ngữ gốc (chặn phim Hàn/Trung/Việt bị khớp nhầm sang show Mỹ/Âu)
    if (!isCountryCompatibleWithTMDB(cand, movie, isVN)) {
        return false;
    }

    // 2. Kiểm tra năm sản xuất: cho phép lệch <= 3 năm khi tra trực tiếp bằng tmdb.id, hoặc <= 2 năm khi tìm kiếm
    if (movie.year) {
        const dStr = cand.release_date || cand.first_air_date || '';
        const cYear = parseInt(dStr.substring(0, 4), 10);
        const mYear = parseInt(movie.year, 10);
        if (!isNaN(cYear) && !isNaN(mYear)) {
            const maxDiff = isDirectId ? 3 : 2;
            if (Math.abs(cYear - mYear) > maxDiff) return false;
        }
    }

    // 3. Nếu đã có sẵn tmdb.id chính chủ từ PhimAPI/OPhim và đã vượt qua rào chắn Năm + Quốc gia ở trên:
    // Tin cậy tmdb.id chính chủ (vì tên dịch tiếng Việt trên TMDB như "Vấn Đề Gia Đình" có thể khác với "Chuyện Gia Đình", và original_name là chữ Hàn/Trung "가족계획")
    if (isDirectId) {
        if (isVN) {
            const matchVnName = (cTitleClean && mNameClean && (cTitleClean === mNameClean || cOrigClean === mNameClean));
            if (!isCountryCompatibleWithTMDB(cand, movie, true) && !matchVnName) return false;
        }
        return true;
    }

    // 4. Khi tìm kiếm bằng từ khóa (Fallback Search): kiểm tra tên nghiêm ngặt, KHÔNG dùng includes() lỏng lẻo kiểu "mathisfamilymatters".includes("familymatters")
    // Collect thêm các tiêu đề dịch nếu có trong translations / alternative_titles
    const extraTitles = [];
    if (cand.translations && Array.isArray(cand.translations.translations)) {
        for (const tr of cand.translations.translations) {
            const tName = tr?.data?.title || tr?.data?.name;
            if (tName) extraTitles.push(cleanAlpha(tName));
        }
    }
    const allCandTitles = [cTitleClean, cOrigClean, ...extraTitles].filter(Boolean);

    const isExactOrCleanPrefixMatch = (candStr, targetStr) => {
        if (!candStr || !targetStr) return false;
        if (candStr === targetStr) return true;
        // Chỉ cho phép khớp phần đầu khi chênh lệch là hậu tố phần/mùa (season/part/phan) chứ không bao giờ cho phép tiền tố lạ ở đằng trước (như "mathis" + "familymatters")
        if (targetStr.length >= 8 && candStr.startsWith(targetStr)) {
            const suffix = candStr.slice(targetStr.length);
            if (/^(season\d*|part\d*|phan\d*|ss\d*|\d+)$/.test(suffix)) return true;
        }
        if (candStr.length >= 8 && targetStr.startsWith(candStr)) {
            const suffix = targetStr.slice(candStr.length);
            if (/^(season\d*|part\d*|phan\d*|ss\d*|\d+)$/.test(suffix)) return true;
        }
        return false;
    };

    const titleMatches = allCandTitles.some(ct =>
        isExactOrCleanPrefixMatch(ct, mNameClean) || isExactOrCleanPrefixMatch(ct, mOrigClean)
    );
    if (!titleMatches) return false;

    return true;
}

// 🖼️ Tra cứu và nạp ảnh nền TMDB Backdrop 4K sắc nét trực tiếp từ Server-Side
async function enrichMovieBackdrop(movie) {
    if (!movie) return;
    const isVN = isVietnameseMovie(movie);

    if (movie.backdrop_url && movie.backdrop_url.includes('image.tmdb.org') && movie._backdropVerified) return;

    try {
        let tmdbId = movie.tmdb?.id;
        let tmdbType = movie.tmdb?.type === 'tv' ? 'tv' : (movie.type === 'series' ? 'tv' : 'movie');

        // 1. Nếu có sẵn tmdb.id từ API PhimAPI/Ophim -> gọi trực tiếp chi tiết TMDB và kiểm tra an toàn (isDirectId = true)
        if (tmdbId && String(tmdbId).trim() !== '') {
            try {
                const res = await axios.get(`${TMDB_BASE_URL}/${tmdbType}/${tmdbId}`, {
                    params: { api_key: TMDB_API_KEY, language: 'vi-VN' },
                    httpAgent: cdnHttpAgent,
                    httpsAgent: cdnHttpsAgent,
                    timeout: 2000
                });
                if (res.data?.backdrop_path && isValidTMDBMatch(res.data, movie, isVN, true)) {
                    movie.backdrop_url = `https://image.tmdb.org/t/p/original${res.data.backdrop_path}`;
                    movie._backdropVerified = true;
                    return;
                }
            } catch (err) {
                if (err.response?.status === 404) {
                    const altType = tmdbType === 'tv' ? 'movie' : 'tv';
                    try {
                        const altRes = await axios.get(`${TMDB_BASE_URL}/${altType}/${tmdbId}`, {
                            params: { api_key: TMDB_API_KEY, language: 'vi-VN' },
                            httpAgent: cdnHttpAgent,
                            httpsAgent: cdnHttpsAgent,
                            timeout: 1500
                        });
                        if (altRes.data?.backdrop_path && isValidTMDBMatch(altRes.data, movie, isVN, true)) {
                            movie.backdrop_url = `https://image.tmdb.org/t/p/original${altRes.data.backdrop_path}`;
                            movie._backdropVerified = true;
                            return;
                        }
                    } catch (_) {}
                }
            }
        }

        // 2. Tra cứu bằng tên với rào chắn ngôn ngữ, quốc gia và năm phát hành chuẩn xác
        // Lưu ý quan trọng: Khi tìm bằng origin_name (thường là tên tiếng Anh quốc tế như "Family Matters"), phải truyền language='en-US'
        // để TMDB trả về trường name bằng tiếng Anh giúp đối chiếu khớp 100%, không bị ẩn sau bản dịch tiếng Việt khác tên!
        let searchQueries = [];
        if (isVN) {
            if (movie.name) searchQueries.push({ q: movie.name, lang: 'vi-VN' });
            const noAcc = removeVietnameseAccents(movie.name);
            if (noAcc && noAcc !== movie.name) searchQueries.push({ q: noAcc, lang: 'vi-VN' });
        } else {
            if (movie.origin_name) searchQueries.push({ q: movie.origin_name, lang: 'en-US' });
            if (movie.name) searchQueries.push({ q: movie.name, lang: 'vi-VN' });
        }

        const isSeries = movie.type === 'series';
        const searchEndpoint = isSeries ? '/search/tv' : '/search/movie';
        const yearParam = isSeries ? 'first_air_date_year' : 'primary_release_year';

        for (const item of searchQueries) {
            const q = item.q;
            const qLang = item.lang;
            // Lần 1: Tra cứu chính xác với năm sản xuất
            if (movie.year) {
                try {
                    const sRes = await axios.get(`${TMDB_BASE_URL}${searchEndpoint}`, {
                        params: {
                            api_key: TMDB_API_KEY,
                            query: q,
                            [yearParam]: movie.year,
                            language: qLang
                        },
                        httpAgent: cdnHttpAgent,
                        httpsAgent: cdnHttpsAgent,
                        timeout: 1800
                    });
                    if (sRes.data?.results && sRes.data.results.length > 0) {
                        const match = sRes.data.results.find(r => isValidTMDBMatch(r, movie, isVN, false));
                        if (match && match.backdrop_path) {
                            movie.backdrop_url = `https://image.tmdb.org/t/p/original${match.backdrop_path}`;
                            if (!movie.tmdb) movie.tmdb = { id: match.id, type: isSeries ? 'tv' : 'movie' };
                            movie._backdropVerified = true;
                            return;
                        }
                    }
                } catch (_) {}
            }

            // Lần 2: Tra cứu không có năm (vẫn giữ kiểm tra lệch <= 2 năm + đúng quốc gia + khớp tên chính xác trong isValidTMDBMatch)
            try {
                const sRes = await axios.get(`${TMDB_BASE_URL}${searchEndpoint}`, {
                    params: {
                        api_key: TMDB_API_KEY,
                        query: q,
                        language: qLang
                    },
                    httpAgent: cdnHttpAgent,
                    httpsAgent: cdnHttpsAgent,
                    timeout: 1800
                });
                if (sRes.data?.results && sRes.data.results.length > 0) {
                    const match = sRes.data.results.find(r => isValidTMDBMatch(r, movie, isVN, false));
                    if (match && match.backdrop_path) {
                        movie.backdrop_url = `https://image.tmdb.org/t/p/original${match.backdrop_path}`;
                        if (!movie.tmdb) movie.tmdb = { id: match.id, type: isSeries ? 'tv' : 'movie' };
                        movie._backdropVerified = true;
                        return;
                    }
                }
            } catch (_) {}

            // Lần 3: Multi-search fallback có kiểm tra nghiêm ngặt
            try {
                const sRes = await axios.get(`${TMDB_BASE_URL}/search/multi`, {
                    params: {
                        api_key: TMDB_API_KEY,
                        query: q,
                        language: qLang
                    },
                    httpAgent: cdnHttpAgent,
                    httpsAgent: cdnHttpsAgent,
                    timeout: 1800
                });
                if (sRes.data?.results && sRes.data.results.length > 0) {
                    const match = sRes.data.results.find(r => isValidTMDBMatch(r, movie, isVN, false));
                    if (match && match.backdrop_path) {
                        movie.backdrop_url = `https://image.tmdb.org/t/p/original${match.backdrop_path}`;
                        if (!movie.tmdb) movie.tmdb = { id: match.id, type: match.media_type };
                        movie._backdropVerified = true;
                        return;
                    }
                }
            } catch (_) {}
        }

        // 3. Nếu không tìm thấy backdrop TMDB hợp lệ: fallback về thumb_url gốc của phim
        if (movie.backdrop_url && movie.backdrop_url.includes('image.tmdb.org') && !movie._backdropVerified) {
            movie.backdrop_url = (movie.thumb_url || movie.poster_url || '').trim();
        }
    } catch (_) {}
}

const movieMetadataCache = new Map();
const _movieMetadataInflight = new Map();
const MAX_MOVIE_METADATA_CACHE = 1500;
const MOVIE_CACHE_TTL = 60 * 60 * 1000;          // 1 giờ fresh
const MOVIE_CACHE_STALE_TTL = 6 * 60 * 60 * 1000; // 6 giờ SWR stale window

function setMovieMetadataCache(slug, entry) {
    boundedMapSet(movieMetadataCache, slug, entry, MAX_MOVIE_METADATA_CACHE);
}

async function fetchMovieMetadataLive(cleanSlug) {
    // 🎬 0. ƯU TIÊN LUỒNG PHÁT TÙY BIẾN TỪ ADMIN (Cloudflare R2, m3u8, MP4, Bản Đẹp Rạp)
    const customCandidate = customStreams.getBySlug(cleanSlug);
    const custom = (customCandidate && !customCandidate.merge_with_api && !customStreams.isAliasEntry(customCandidate)) ? customCandidate : null;
    if (custom && custom.episodes && custom.episodes.length > 0) {
        const thumbUrl = String(custom.thumb_url || custom.poster_url || '').trim();
        const posterUrl = String(custom.poster_url || custom.thumb_url || '').trim();
        const customResult = {
            slug: cleanSlug,
            is_custom: true,
            name: custom.name || cleanSlug,
            origin_name: custom.origin_name || '',
            year: custom.year || new Date().getFullYear(),
            quality: custom.quality || 'Bản Đẹp Rạp (Full HD)',
            lang: custom.lang || 'Vietsub / Thuyết Minh',
            episode_current: custom.episodes[0]?.server_data?.length === 1 ? 'FULL' : `${custom.episodes[0]?.server_data?.length || 1} Tập`,
            episode_total: String(custom.episodes[0]?.server_data?.length || '1'),
            status: 'completed',
            time: custom.time || '120 phút',
            content: custom.content || `Xem phim ${custom.name || cleanSlug} bản đẹp sắc nét miễn phí tại APhim Super.`,
            thumb_url: thumbUrl,
            poster_url: posterUrl,
            actor: custom.actor || [],
            director: custom.director || [],
            category: custom.category || ['Phim Chiếu Rạp'],
            country: custom.country || ['Việt Nam'],
            type: custom.type || 'single',
            trailer_url: custom.trailer_url || '',
            tmdb: custom.tmdb || null,
            episodes: custom.episodes,
            _ssrMergedComplete: true
        };
        setMovieMetadataCache(cleanSlug, { data: customResult, ts: Date.now() });

        const hasValidArtwork = Boolean(
            (posterUrl && (/^https?:\/\//i.test(posterUrl) || posterUrl.startsWith('/'))) ||
            (thumbUrl && (/^https?:\/\//i.test(thumbUrl) || thumbUrl.startsWith('/')))
        );
        const bgEnrich = enrichMovieBackdrop(customResult)
            .then(() => {
                setMovieMetadataCache(cleanSlug, { data: customResult, ts: Date.now() });
            })
            .catch(() => {});

        // Nếu phim Custom R2 đã có poster/thumb hợp lệ -> chạy enrichMovieBackdrop hoàn toàn ở nền, KHÔNG chặn SSR
        // Nếu thiếu cả poster lẫn thumb -> chờ ngắn tối đa 1200ms rồi vẫn trả về, tiếp tục hoàn tất ở nền
        if (!hasValidArtwork) {
            await Promise.race([
                bgEnrich,
                new Promise((resolve) => {
                    const t = setTimeout(resolve, 1200);
                    if (typeof t.unref === 'function') t.unref();
                })
            ]);
        }
        return customResult;
    }

    // ⚡ 0.5. CHỈ short-circuit nguồn Bilingual nếu ĐÃ có luồng Verified Vietsub tốc độ cao (tránh bỏ rơi Vietsub VSMov/KKPhim trên 1400+ phim Song Ngữ!)
    let earlyBilingualFallback = null;
    try {
        const { getBilingualFullMovie, getBilingualSlugs, getBilingualCached } = require('./lib/bilingual.service');
        const bSlugs = getBilingualSlugs();
        if (Array.isArray(bSlugs) && bSlugs.includes(cleanSlug)) {
            const hasWarmBilingual = Boolean(getBilingualCached(cleanSlug));
            if (hasWarmBilingual) {
                const bilingualMovie = await getBilingualFullMovie(cleanSlug);
                if (bilingualMovie && bilingualMovie.name && bilingualMovie.episodes && bilingualMovie.episodes.length > 0) {
                    const enrichedBilingual = streamRanker.enrichVsmovEpisodes(bilingualMovie.episodes);
                    bilingualMovie.episodes = await hydrateAndRankWebEpisodes(enrichedBilingual, { maxSyncEpisodes: 10, budgetMs: 950 });
                    const hasVerifiedFastVietsub = bilingualMovie.episodes.some(s =>
                        streamRanker.getServerLanguageRank(s) === 0 &&
                        streamRanker.getServerSpeedTier(s) <= 1 &&
                        s.subtitle_status !== 'unverified' &&
                        s.has_vietsub !== false
                    );
                    if (hasVerifiedFastVietsub) {
                        bilingualMovie._ssrMergedComplete = true;
                        setMovieMetadataCache(cleanSlug, { data: bilingualMovie, ts: Date.now() });
                        enrichMovieBackdrop(bilingualMovie).catch(() => {});
                        return bilingualMovie;
                    }
                    // Giữ lại làm fallback nếu PhimAPI/VSMov đều không có; luồng chính tiếp tục xuống Bước 1 để gộp đủ Vietsub (VSMov/KKPhim) + Song Ngữ
                    earlyBilingualFallback = bilingualMovie;
                }
            }
        }
    } catch (_) {}

    // ⚡ 1. CHẠY SONG SONG (PARALLEL RACE) CẢ PHIMAPI VÀ OPHIM (có Circuit Breaker 5p + HTTP Keep-Alive) VỚI TIMEOUT 2800ms
    const fetchPhimApiPromise = async () => {
        const response = await axios.get(`https://phimapi.com/phim/${encodeURIComponent(cleanSlug)}`, {
            timeout: 2800,
            httpAgent: cdnHttpAgent,
            httpsAgent: cdnHttpsAgent,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) APhim-Enterprise-SEO/2.0' }
        });
        if (response.data?.status && response.data?.movie) {
            const m = response.data.movie;
            const actors = Array.isArray(m.actor) ? m.actor.filter(Boolean) : (m.actor ? [m.actor] : []);
            const directors = Array.isArray(m.director) ? m.director.filter(Boolean) : (m.director ? [m.director] : []);
            const categories = Array.isArray(m.category) ? m.category.map(c => c.name || c) : [];
            const countries = Array.isArray(m.country) ? m.country.map(c => c.name || c) : [];
            const cleanContent = (m.content || '')
                .replace(/<[^>]*>/g, ' ')
                .replace(/&nbsp;/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();

            const thumbUrl = m.thumb_url ? (m.thumb_url.startsWith('http') ? m.thumb_url : `https://img.phimapi.com/${m.thumb_url}`) : '';
            const posterUrl = m.poster_url ? (m.poster_url.startsWith('http') ? m.poster_url : `https://img.phimapi.com/${m.poster_url}`) : '';

            const phimMeta = {
                slug: cleanSlug,
                name: m.name || cleanSlug,
                origin_name: m.origin_name || '',
                year: m.year || new Date().getFullYear(),
                quality: m.quality || 'HD',
                lang: m.lang || 'Vietsub',
                episode_current: m.episode_current || '',
                episode_total: m.episode_total || '',
                status: m.status || '',
                time: m.time || '',
                content: cleanContent,
                thumb_url: thumbUrl,
                poster_url: posterUrl,
                actor: actors,
                director: directors,
                category: categories,
                country: countries,
                type: m.type || 'single',
                trailer_url: m.trailer_url || '',
                tmdb: m.tmdb || null,
                episodes: response.data?.episodes || []
            };
            // Non-enumerable để không lọt vào JSON.stringify/EJS SSR nhưng cho phép /api/movie-merged tái sử dụng đúng schema gốc 0ms
            Object.defineProperty(phimMeta, '_rawMovie', { value: m, enumerable: false, configurable: true });
            Object.defineProperty(phimMeta, '_rawSource', { value: 'phimapi', enumerable: false, configurable: true });
            return phimMeta;
        }
        throw new Error('PhimAPI invalid payload');
    };

    const fetchOPhimPromise = async () => {
        if (isOphimCircuitOpen()) {
            throw new Error('OPhim circuit breaker open');
        }
        try {
            const ophimRes = await axios.get(`https://ophim1.com/phim/${encodeURIComponent(cleanSlug)}`, {
                timeout: 2800,
                httpAgent: cdnHttpAgent,
                httpsAgent: cdnHttpsAgent,
                validateStatus: () => true,
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) APhim-Enterprise-SEO/2.0' }
            });
            if (isOphimDeadResponse(ophimRes.status, ophimRes.data)) {
                tripOphimCircuit(`metadata:${ophimRes.status}`);
                throw new Error(`OPhim stopped/dead (${ophimRes.status})`);
            }
            const oItem = ophimRes.data?.movie || ophimRes.data?.data?.item;
            if (ophimRes.data?.status && oItem) {
                upstreamBreaker.recordSuccess('ophim');
                const actors = Array.isArray(oItem.actor) ? oItem.actor.filter(Boolean) : (oItem.actor ? [oItem.actor] : []);
                const directors = Array.isArray(oItem.director) ? oItem.director.filter(Boolean) : (oItem.director ? [oItem.director] : []);
                const categories = Array.isArray(oItem.category) ? oItem.category.map(c => c.name || c) : [];
                const countries = Array.isArray(oItem.country) ? oItem.country.map(c => c.name || c) : [];
                const cleanContent = (oItem.content || '')
                    .replace(/<[^>]*>/g, ' ')
                    .replace(/&nbsp;/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim();

                // OPhim returns portrait 2:3 in thumb_url and landscape 16:9 in poster_url (opposite of PhimAPI)
                const oRawThumb = oItem.thumb_url ? (oItem.thumb_url.startsWith('http') ? oItem.thumb_url : `https://img.ophim.live/uploads/movies/${oItem.thumb_url}`) : '';
                const oRawPoster = oItem.poster_url ? (oItem.poster_url.startsWith('http') ? oItem.poster_url : `https://img.ophim.live/uploads/movies/${oItem.poster_url}`) : '';
                const posterUrl = oRawThumb || oRawPoster;
                const thumbUrl = oRawPoster || oRawThumb;

                const ophimMeta = {
                    slug: cleanSlug,
                    name: oItem.name || cleanSlug,
                    origin_name: oItem.origin_name || '',
                    year: oItem.year || new Date().getFullYear(),
                    quality: oItem.quality || 'HD',
                    lang: oItem.lang || 'Vietsub',
                    episode_current: oItem.episode_current || '',
                    episode_total: oItem.episode_total || '',
                    status: oItem.status || '',
                    time: oItem.time || '',
                    content: cleanContent,
                    thumb_url: thumbUrl,
                    poster_url: posterUrl,
                    actor: actors,
                    director: directors,
                    category: categories,
                    country: countries,
                    type: oItem.type || 'single',
                    trailer_url: oItem.trailer_url || '',
                    tmdb: oItem.tmdb || null,
                    episodes: ophimRes.data?.episodes || []
                };
                Object.defineProperty(ophimMeta, '_rawMovie', { value: oItem, enumerable: false, configurable: true });
                Object.defineProperty(ophimMeta, '_rawSource', { value: 'ophim', enumerable: false, configurable: true });
                return ophimMeta;
            }
            throw new Error('OPhim invalid payload');
        } catch (err) {
            if (err && (isTransientNetworkError(err) || isOphimDeadResponse(err.response?.status, err.response?.data))) {
                tripOphimCircuit(`metadata:${err.code || err.response?.status || 'err'}`);
            }
            throw err;
        }
    };

    try {
        const primaryAttempts = [fetchPhimApiPromise()];
        if (!isOphimCircuitOpen()) {
            primaryAttempts.push(fetchOPhimPromise());
        }
        const primaryResult = await Promise.any(primaryAttempts);
        if (primaryResult) {
            const rawPrimaryType = String(primaryResult.type || '').trim().toLowerCase();
            const isSinglePrimary = (rawPrimaryType === 'single' || rawPrimaryType === 'movie' || primaryResult.chieu_rap === true) && rawPrimaryType !== 'series';
            const isSingleForBilingual = isSinglePrimary || (primaryResult.episodes?.[0]?.server_data?.length === 1 && rawPrimaryType !== 'series');
            const epCount = primaryResult.episodes?.[0]?.server_data?.length || 0;
            const altSlugs = streamRanker.buildAltSlugs({
                slug: cleanSlug,
                name: primaryResult.name || '',
                originName: primaryResult.origin_name || ''
            });

            // Helper nền: khi VSMov/SofaFlix lạnh chậm quá 1500ms, hoàn tất ở nền rồi tự trộn vào movieMetadataCache cho lần tải kế tiếp!
            const mergeFastServersIntoCacheBg = (extraServers) => {
                try {
                    const list = normalizeExternalServersResult(extraServers);
                    if (list.length === 0) return;
                    const entry = movieMetadataCache.get(cleanSlug);
                    if (!entry || !entry.data) return;
                    const mergedEps = mergeDeduplicateAndRankServers(
                        [entry.data.episodes || [], list],
                        { isSingle: isSinglePrimary }
                    );
                    if (mergedEps.length > 0) {
                        const updated = {
                            ...entry.data,
                            episodes: mergedEps,
                            _ssrMergedComplete: mergedEps.some(s => streamRanker.getServerSpeedTier(s) <= 1)
                        };
                        if (entry.data._rawMovie) {
                            Object.defineProperty(updated, '_rawMovie', { value: entry.data._rawMovie, enumerable: false, configurable: true });
                        }
                        if (entry.data._rawSource) {
                            Object.defineProperty(updated, '_rawSource', { value: entry.data._rawSource, enumerable: false, configurable: true });
                        }
                        setMovieMetadataCache(cleanSlug, { data: updated, ts: Date.now() });
                        // Cập nhật nối thêm vào mergedCache thay vì xóa trắng làm mất cache vừa build
                        mergeExtraServersIntoMergedCache([cleanSlug], list, { isSingle: isSinglePrimary });
                    }
                } catch (_) {}
            };

            // ⚡ Chạy song song (ngân sách SSR tối đa 1500ms):
            // (1) VSMov (slug + altSlugs -> link_m3u8 16.4 MB/s), (2) SofaFlix fast servers (ViCDN / VSMov), (3) Bilingual Song Ngữ (600ms)
            const vsmovSsrPromise = fetchVsmovWithAltSlugs(cleanSlug, {
                name: primaryResult.name || '',
                originName: primaryResult.origin_name || '',
                year: primaryResult.year || null,
                existingSlugs: altSlugs,
                timeoutMs: 1500,
                onBackgroundReady: (hit) => mergeFastServersIntoCacheBg(hit?.episodes)
            }).catch(() => null);

            const sofaflixSsrPromise = fetchSofaflixFastServersCached(
                cleanSlug,
                primaryResult.name || '',
                primaryResult.origin_name || '',
                2200,
                {
                    year: primaryResult.year || null,
                    type: primaryResult.type || '',
                    expectedEpCount: epCount,
                    allowSearch: true,
                    onBackgroundReady: (servers) => mergeFastServersIntoCacheBg(servers)
                }
            ).catch(() => []);

            const bilingualSsrPromise = (async () => {
                try {
                    const { isBilingualCandidate, getBilingualServer, attachWorkingStreamsToBilingual, getBilingualCached } = require('./lib/bilingual.service');
                    if (!isBilingualCandidate(cleanSlug, primaryResult)) return null;

                    let songNguServer = getBilingualCached(cleanSlug);
                    if (!songNguServer) {
                        const bilingualRacePromise = getBilingualServer(
                            cleanSlug,
                            primaryResult.name,
                            primaryResult.origin_name,
                            primaryResult.year || null,
                            primaryResult.type || (isSingleForBilingual ? 'single' : 'series'),
                            epCount
                        );
                        const bilingualTimeoutPromise = new Promise((resolve) => {
                            const t = setTimeout(() => resolve(null), 600);
                            if (typeof t.unref === 'function') t.unref();
                        });
                        songNguServer = await Promise.race([bilingualRacePromise, bilingualTimeoutPromise]);

                        if (!songNguServer) {
                            bilingualRacePromise.then(srv => {
                                if (srv) {
                                    console.log(`[Bilingual Warm] ✅ Background warmed cache: ${cleanSlug}`);
                                    mergeFastServersIntoCacheBg([srv]);
                                }
                            }).catch(() => {});
                        }
                    }

                    if (songNguServer && Array.isArray(songNguServer.server_data) && songNguServer.server_data.length > 0) {
                        const isMismatched = isSingleForBilingual && songNguServer.server_data.length > 1;
                        if (!isMismatched) {
                            const needsStream = songNguServer.server_data.some(ep => !ep.link_m3u8 || ep.link_m3u8.includes('chophim') || ep.link_m3u8.includes('stringdeptrai') || ep.link_m3u8.includes('/api/playback/manifest'));
                            if (needsStream) {
                                attachWorkingStreamsToBilingual(songNguServer, primaryResult.episodes, false);
                            }
                            return songNguServer;
                        }
                    }
                } catch (bErr) {
                    console.warn('[Bilingual Service Error]:', bErr.message);
                }
                return null;
            })();

            const [vsmovRes, sofaflixServers, songNguServer] = await Promise.all([
                vsmovSsrPromise,
                sofaflixSsrPromise,
                bilingualSsrPromise
            ]);

            const primaryTagged = (primaryResult.episodes || []).map(s => ({
                ...s,
                _isPrimary: true,
                _provider: 'phimapi'
            }));
            const allServerLists = [primaryTagged];
            if (vsmovRes && Array.isArray(vsmovRes.episodes) && vsmovRes.episodes.length > 0) {
                allServerLists.push(vsmovRes.episodes);
            }
            if (Array.isArray(sofaflixServers) && sofaflixServers.length > 0) {
                allServerLists.push(sofaflixServers);
            }
            if (songNguServer) {
                allServerLists.push([songNguServer]);
            }

            const mergedPrimaryEps = mergeDeduplicateAndRankServers(allServerLists, { isSingle: isSinglePrimary });
            primaryResult.episodes = await hydrateAndRankWebEpisodes(mergedPrimaryEps, { maxSyncEpisodes: 10, budgetMs: 950 });
            primaryResult._ssrMergedComplete = primaryResult.episodes.some(s => streamRanker.getServerSpeedTier(s) <= 1);

            setMovieMetadataCache(cleanSlug, { data: primaryResult, ts: Date.now() });
            enrichMovieBackdrop(primaryResult).catch(() => {});
            return primaryResult;
        }
    } catch (parallelErr) {
        // Cả mirror chính đều không có hoặc timeout -> tiếp tục fallback
    }

    // ⚡ 1.8. FAST CINEMA-HOT PATH: Nếu là phim đang chiếu rạp MoMo Cinema đã có trong bộ nhớ đệm
    if (typeof global.getCinemaHotMovieBySlug === 'function') {
        const cinemaHit = global.getCinemaHotMovieBySlug(cleanSlug);
        if (cinemaHit) {
            setMovieMetadataCache(cleanSlug, { data: cinemaHit, ts: Date.now() - (MOVIE_CACHE_TTL - 15 * 60 * 1000) });
            enrichMovieBackdrop(cinemaHit).catch(() => {});
            if (!isNguoncCircuitOpen()) {
                fetchNguoncMovieSafe(cleanSlug, 1200, 'cinema-hot', { allowTripCircuit: false }).then(nData => {
                    if (nData?.status === 'success' && nData?.movie && Array.isArray(nData.movie.episodes) && nData.movie.episodes.length > 0) {
                        const m = nData.movie;
                        const mappedEps = (m.episodes || []).map(s => ({
                            server_name: s.server_name || 'Vietsub #1',
                            original_server_name: s.server_name || 'Vietsub #1',
                            _provider: 'nguonc',
                            server_data: (s.items || []).map(it => ({
                                name: it.name && !it.name.toLowerCase().includes('tập') ? `Tập ${it.name}` : (it.name || 'Tập 1'),
                                slug: it.slug || `tap-${it.name}`,
                                link_embed: it.embed || '',
                                link_m3u8: it.m3u8 || ''
                            }))
                        }));
                        if (mappedEps.some(s => s.server_data.length > 0)) {
                            const upgraded = {
                                ...cinemaHit,
                                quality: m.quality || 'HD',
                                lang: m.language || 'Vietsub',
                                episode_current: m.current_episode || 'FULL',
                                status: 'completed',
                                episodes: mergeDeduplicateAndRankServers([mappedEps])
                            };
                            setMovieMetadataCache(cleanSlug, { data: upgraded, ts: Date.now() });
                        }
                    }
                }).catch(() => {});
            }
            return cinemaHit;
        }
    }

    // 2. Fallback to NguonC (phim.nguonc.com) với timeout 900ms — low-priority, TUYỆT ĐỐI KHÔNG trip global circuit breaker!
    if (!isNguoncCircuitOpen()) {
        try {
            const nData = await fetchNguoncMovieSafe(cleanSlug, 900, 'metadata-fallback', { allowTripCircuit: false });

            if (nData?.status === 'success' && nData?.movie) {
                const m = nData.movie;
                const actors = m.casts ? m.casts.split(',').map(s => s.trim()).filter(Boolean) : [];
                const directors = m.director ? m.director.split(',').map(s => s.trim()).filter(Boolean) : [];
                const categories = m.category ? (Array.isArray(m.category) ? m.category.map(c => c.name || c) : [m.category]) : ['Phim 18+'];
                const countries = m.country ? (Array.isArray(m.country) ? m.country.map(c => c.name || c) : [m.country]) : ['Quốc tế'];
                const cleanContent = (m.description || '')
                    .replace(/<[^>]*>/g, ' ')
                    .replace(/&nbsp;/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim();

                const mappedEps = (m.episodes || []).map(s => ({
                    server_name: s.server_name || 'Vietsub #1',
                    original_server_name: s.server_name || 'Vietsub #1',
                    _provider: 'nguonc',
                    server_data: (s.items || []).map(it => ({
                        name: it.name && !it.name.toLowerCase().includes('tập') ? `Tập ${it.name}` : (it.name || 'Tập 1'),
                        slug: it.slug || `tap-${it.name}`,
                        link_embed: it.embed || '',
                        link_m3u8: it.m3u8 || ''
                    }))
                }));

                const rankedNguoncEps = mergeDeduplicateAndRankServers([mappedEps]);
                const result = {
                    slug: cleanSlug,
                    name: m.name || cleanSlug,
                    origin_name: m.original_name || '',
                    year: m.year || (m.created ? new Date(m.created).getFullYear() : new Date().getFullYear()),
                    quality: m.quality || 'HD',
                    lang: m.language || 'Vietsub',
                    episode_current: m.current_episode || 'FULL',
                    episode_total: String(m.total_episodes || '1'),
                    status: 'completed',
                    time: m.time || '',
                    content: cleanContent,
                    // NguonC returns portrait 2:3 in thumb_url and landscape 16:9/4:3 in poster_url (opposite of PhimAPI)
                    poster_url: m.thumb_url || m.thumb_url_webp || m.poster_url || m.poster_url_webp || '',
                    thumb_url: m.poster_url || m.poster_url_webp || m.thumb_url || m.thumb_url_webp || '',
                    actor: actors,
                    director: directors,
                    category: categories,
                    country: countries,
                    type: (m.total_episodes && m.total_episodes > 1) ? 'series' : 'single',
                    trailer_url: '',
                    tmdb: null,
                    episodes: rankedNguoncEps,
                    _ssrMergedComplete: rankedNguoncEps.some(s => streamRanker.getServerSpeedTier(s) <= 1)
                };

                setMovieMetadataCache(cleanSlug, { data: result, ts: Date.now() });
                enrichMovieBackdrop(result).catch(() => {});
                return result;
            }
        } catch (err2) {}
    }

    // 2.2 ⚡ Fallback to VSMov trực tiếp (với alt slugs từ seoCatalogMap nếu có)
    try {
        const localHints = lookupLocalNameHints(cleanSlug);
        const vsHit = await fetchVsmovWithAltSlugs(cleanSlug, {
            name: localHints.name,
            originName: localHints.originName,
            year: localHints.year,
            existingSlugs: localHints.matchedSlug ? [localHints.matchedSlug] : [],
            timeoutMs: 1500
        });
        if (vsHit && Array.isArray(vsHit.episodes) && vsHit.episodes.length > 0 && vsHit.movie) {
            const vm = vsHit.movie;
            const mergedVsEps = mergeDeduplicateAndRankServers([vsHit.episodes]);
            const rankedVsEps = await hydrateAndRankWebEpisodes(mergedVsEps, { maxSyncEpisodes: 10, budgetMs: 950 });
            const result = {
                slug: cleanSlug,
                name: vm.name || localHints.name || cleanSlug,
                origin_name: vm.origin_name || '',
                year: vm.year || new Date().getFullYear(),
                quality: vm.quality || 'HD',
                lang: vm.lang || 'Vietsub',
                episode_current: vm.episode_current || 'FULL',
                episode_total: String(vm.episode_total || rankedVsEps[0]?.server_data?.length || '1'),
                status: vm.status || 'completed',
                time: vm.time || '',
                content: (vm.content || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(),
                thumb_url: vm.thumb_url || '',
                poster_url: vm.poster_url || vm.thumb_url || '',
                actor: Array.isArray(vm.actor) ? vm.actor.filter(Boolean) : [],
                director: Array.isArray(vm.director) ? vm.director.filter(Boolean) : [],
                category: Array.isArray(vm.category) ? vm.category.map(c => c.name || c) : [],
                country: Array.isArray(vm.country) ? vm.country.map(c => c.name || c) : [],
                type: vm.type || ((rankedVsEps[0]?.server_data?.length || 1) > 1 ? 'series' : 'single'),
                trailer_url: vm.trailer_url || '',
                tmdb: vm.tmdb || null,
                episodes: rankedVsEps,
                _ssrMergedComplete: rankedVsEps.some(s => streamRanker.getServerSpeedTier(s) <= 1)
            };
            setMovieMetadataCache(cleanSlug, { data: result, ts: Date.now() });
            enrichMovieBackdrop(result).catch(() => {});
            return result;
        }
    } catch (_) {}

    // 2.3 ⚡ Fallback trực tiếp API JSON chính SofaFlix (khi PhimAPI + OPhim + NguonC + VSMov đều chưa có)
    try {
        const bilingualService = require('./lib/bilingual.service');
        if (typeof bilingualService.fetchSofaflixSlugBundle === 'function') {
            const sfBundle = await bilingualService.fetchSofaflixSlugBundle(cleanSlug, { includeSubtitles: true, timeoutMs: 1800 });
            if (sfBundle && sfBundle.movie && Array.isArray(sfBundle.fastServers) && sfBundle.fastServers.length > 0) {
                const sm = sfBundle.movie;
                const mergedSfEps = mergeDeduplicateAndRankServers([sfBundle.fastServers]);
                const rankedSfEps = await hydrateAndRankWebEpisodes(mergedSfEps, { maxSyncEpisodes: 10, budgetMs: 950 });
                const result = {
                    slug: cleanSlug,
                    name: sm.name || cleanSlug,
                    origin_name: sm.origin_name || '',
                    year: sm.year || new Date().getFullYear(),
                    quality: sm.quality || 'HD',
                    lang: sm.lang || 'Vietsub',
                    episode_current: sm.episode_current || 'FULL',
                    episode_total: String(sm.episode_total || rankedSfEps[0]?.server_data?.length || '1'),
                    status: sm.status || 'completed',
                    time: sm.time || '',
                    content: (sm.content || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(),
                    thumb_url: sm.thumb_url || '',
                    poster_url: sm.poster_url || sm.thumb_url || '',
                    actor: Array.isArray(sm.actor) ? sm.actor.filter(Boolean) : [],
                    director: Array.isArray(sm.director) ? sm.director.filter(Boolean) : [],
                    category: Array.isArray(sm.category) ? sm.category.map(c => c.name || c) : [],
                    country: Array.isArray(sm.country) ? sm.country.map(c => c.name || c) : [],
                    type: sm.type || ((rankedSfEps[0]?.server_data?.length || 1) > 1 ? 'series' : 'single'),
                    trailer_url: sm.trailer_url || '',
                    tmdb: sm.tmdb || null,
                    episodes: rankedSfEps,
                    _ssrMergedComplete: rankedSfEps.some(s => streamRanker.getServerSpeedTier(s) <= 1)
                };
                setMovieMetadataCache(cleanSlug, { data: result, ts: Date.now() });
                enrichMovieBackdrop(result).catch(() => {});
                return result;
            }
        }
    } catch (_) {}

    // 2.5 🌟 Fallback to ChoPhim / Bilingual Service (chỉ gọi khi slug thuộc ứng viên Song Ngữ)
    try {
        if (earlyBilingualFallback && earlyBilingualFallback.episodes && earlyBilingualFallback.episodes.length > 0) {
            setMovieMetadataCache(cleanSlug, { data: earlyBilingualFallback, ts: Date.now() });
            enrichMovieBackdrop(earlyBilingualFallback).catch(() => {});
            return earlyBilingualFallback;
        }
        const { getBilingualFullMovie, isBilingualCandidate } = require('./lib/bilingual.service');
        if (isBilingualCandidate(cleanSlug)) {
            const bilingualMovie = await getBilingualFullMovie(cleanSlug);
            if (bilingualMovie && bilingualMovie.episodes && bilingualMovie.episodes.length > 0) {
                const enrichedBilingual = streamRanker.enrichVsmovEpisodes(bilingualMovie.episodes);
                bilingualMovie.episodes = await hydrateAndRankWebEpisodes(enrichedBilingual, { maxSyncEpisodes: 10, budgetMs: 950 });
                setMovieMetadataCache(cleanSlug, { data: bilingualMovie, ts: Date.now() });
                enrichMovieBackdrop(bilingualMovie).catch(() => {});
                return bilingualMovie;
            }
        }
    } catch (bErr) {
        console.warn('[fetchMovieMetadata] ChoPhim fallback error:', bErr.message);
    }

    // 3. 🎬 Dynamic TMDB fallback: Tự động tra cứu phim đang chiếu rạp hoặc chưa có bản lậu từ TMDB
    try {
        const queryText = cleanSlug.replace(/-/g, ' ');
        const tmdbRes = await axios.get(`${TMDB_BASE_URL}/search/multi`, {
            params: {
                api_key: TMDB_API_KEY,
                query: queryText,
                language: 'vi-VN'
            },
            httpAgent: cdnHttpAgent,
            httpsAgent: cdnHttpsAgent,
            timeout: 900
        });

        if (tmdbRes.data?.results && tmdbRes.data.results.length > 0) {
            const hit = tmdbRes.data.results.find(r => r.poster_path) || tmdbRes.data.results[0];
            const title = hit.title || hit.name || cleanSlug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
            const originalTitle = hit.original_title || hit.original_name || '';
            const year = (hit.release_date || hit.first_air_date || '').split('-')[0] || new Date().getFullYear();
            const posterUrl = hit.poster_path ? `https://image.tmdb.org/t/p/w500${hit.poster_path}` : '';
            const thumbUrl = hit.backdrop_path ? `https://image.tmdb.org/t/p/w1280${hit.backdrop_path}` : posterUrl;

            const result = {
                slug: cleanSlug,
                name: title,
                origin_name: originalTitle,
                year: Number(year) || new Date().getFullYear(),
                quality: 'Chiếu Rạp',
                lang: 'Vietsub',
                episode_current: 'Chiếu Rạp',
                episode_total: '1',
                status: 'trailer',
                time: 'Đang chiếu rạp',
                content: hit.overview || `Phim điện ảnh ${title} hiện đang được công chiếu tại các cụm rạp trên toàn quốc. Trang sẽ sớm cập nhật bản đẹp cho bạn thưởng thức.`,
                thumb_url: thumbUrl,
                poster_url: posterUrl,
                actor: [],
                director: [],
                category: ['Phim Chiếu Rạp'],
                country: [hit.original_language === 'vi' ? 'Việt Nam' : 'Quốc tế'],
                type: hit.media_type === 'tv' ? 'series' : 'single',
                trailer_url: '',
                tmdb: hit,
                episodes: [] // Phim chiếu rạp chưa có tập phim stream
            };

            // Nếu là fallback TMDB không có tập, cache 10 phút để tránh spam request liên tục
            setMovieMetadataCache(cleanSlug, { data: result, ts: Date.now() - (MOVIE_CACHE_TTL - 10 * 60 * 1000) });
            return result;
        }
    } catch (err3) {}

    // ⚡ Negative Cache: Chỉ lưu ngắn 30s nếu tạm thời không tìm thấy, tránh dính 1 giờ khi mạng timeout
    setMovieMetadataCache(cleanSlug, { data: null, isMissing: true, ts: Date.now() - (MOVIE_CACHE_TTL - 30 * 1000) });
    return null;
}

function getOrStartMovieMetadataFetch(cleanSlug) {
    let inflight = _movieMetadataInflight.get(cleanSlug);
    if (!inflight) {
        inflight = fetchMovieMetadataLive(cleanSlug).finally(() => {
            if (_movieMetadataInflight.get(cleanSlug) === inflight) {
                _movieMetadataInflight.delete(cleanSlug);
            }
        });
        _movieMetadataInflight.set(cleanSlug, inflight);
    }
    return inflight;
}

async function fetchMovieMetadata(slug) {
    if (!slug) return null;
    const cleanSlug = String(slug).trim().toLowerCase();
    const withMergedAliases = (data) => {
        if (!data || !Array.isArray(data.episodes)) return data;
        try {
            let mergedEps = customStreams.mergeAliasEpisodes(cleanSlug, data.episodes);
            mergedEps = customStreams.applyDefaultSourcePreference(cleanSlug, mergedEps);
            if (mergedEps !== data.episodes) {
                return { ...data, episodes: mergedEps };
            }
        } catch (_) {}
        return data;
    };

    // ⚡ Kiểm tra RAM cache TRƯỚC customStreams (sửa lỗi dead cache phim Custom R2 -> trả tức thì < 5ms)
    const cached = movieMetadataCache.get(cleanSlug);
    if (cached) {
        const age = Date.now() - cached.ts;
        if (cached.isMissing) {
            if (age < MOVIE_CACHE_TTL) {
                return null;
            }
            movieMetadataCache.delete(cleanSlug);
        } else if (
            cached.data &&
            cached.data.content &&
            cached.data.content.startsWith('Xem phim ') &&
            cached.data.content.includes('tại APhim Super') &&
            (!cached.data.episodes || cached.data.episodes.length === 0)
        ) {
            movieMetadataCache.delete(cleanSlug);
        } else if (cached.data) {
            if (age < MOVIE_CACHE_TTL) {
                boundedMapTouch(movieMetadataCache, cleanSlug);
                return withMergedAliases(cached.data);
            }
            if (age < MOVIE_CACHE_STALE_TTL) {
                // SWR + Single-Flight: trả bản stale tức thì (~0ms) và âm thầm làm mới nền 1 promise duy nhất
                boundedMapTouch(movieMetadataCache, cleanSlug);
                getOrStartMovieMetadataFetch(cleanSlug).catch(() => {});
                return withMergedAliases(cached.data);
            }
        }
    }

    const fresh = await getOrStartMovieMetadataFetch(cleanSlug);
    return withMergedAliases(fresh);
}

// ⭐ Helper tạo đánh giá sao SEO uy tín, tự nhiên và ổn định (Google Rich Snippets)
function getSeoRating(meta, slug) {
    if (meta?.tmdb?.vote_average && Number(meta.tmdb.vote_average) > 0) {
        const val = Math.min(9.8, Math.max(8.8, Number(meta.tmdb.vote_average))).toFixed(1);
        const count = meta?.tmdb?.vote_count ? Math.max(1200, meta.tmdb.vote_count * 2) : 2480;
        return { ratingValue: String(val), ratingCount: String(count) };
    }
    let hash = 0;
    const s = String(slug || 'aphim');
    for (let i = 0; i < s.length; i++) hash = ((hash << 5) - hash) + s.charCodeAt(i) | 0;
    const absHash = Math.abs(hash);
    const ratingValue = (9.2 + ((absHash % 7) * 0.1)).toFixed(1); // Điểm tự nhiên từ 9.2 đến 9.8
    const ratingCount = String(1850 + (absHash % 3000)); // Lượt vote tự nhiên từ 1850 đến 4850
    return { ratingValue, ratingCount };
}

// ==========================================
// 🚀 BỘ ĐỆM CATALOG SEO TRONG RAM (0ms Internal Linking, Related Movies & Anti-Soft-404 Fallback)
// ==========================================
const seoCatalogMap = new Map();
const seoCatalogList = [];
try {
    const catalogFile = path.join(__dirname, 'data', 'sitemap-catalog.json');
    if (fs.existsSync(catalogFile)) {
        const rawCat = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
        if (Array.isArray(rawCat)) {
            for (const item of rawCat) {
                if (item && item.slug) {
                    const normalizedItem = {
                        ...item,
                        name: decodeHtmlEntitiesForSeo(item.name || item.slug),
                        poster_url: normalizeSeoImageUrl(item.poster_url || item.thumb_url || ''),
                        thumb_url: normalizeSeoImageUrl(item.thumb_url || item.poster_url || '')
                    };
                    seoCatalogMap.set(item.slug, normalizedItem);
                    seoCatalogList.push(normalizedItem);
                }
            }
        }
    }
    try {
        const { getBilingualSitemapEntries } = require('./lib/bilingual-sitemap');
        for (const bItem of getBilingualSitemapEntries()) {
            if (!bItem || !bItem.slug) continue;
            const bPoster = normalizeSeoImageUrl(bItem.poster_url || '');
            const bThumb = normalizeSeoImageUrl(bItem.thumb_url || '');
            if (!seoCatalogMap.has(bItem.slug)) {
                const mapped = {
                    slug: bItem.slug,
                    name: decodeHtmlEntitiesForSeo(bItem.name || bItem.slug),
                    poster_url: bPoster || bThumb,
                    thumb_url: bThumb || bPoster,
                    isSingle: bItem.isSingle
                };
                seoCatalogMap.set(bItem.slug, mapped);
                seoCatalogList.push(mapped);
            } else if (bPoster && bPoster !== bThumb && !/(?:[-_/]thumb(?:nail)?(?:[-_.]|$))/i.test(bPoster)) {
                const existing = seoCatalogMap.get(bItem.slug);
                if (existing && (!existing.poster_url || existing.poster_url === existing.thumb_url || /(?:[-_/]thumb(?:nail)?(?:[-_.]|$))/i.test(existing.poster_url))) {
                    existing.poster_url = bPoster;
                    if (bThumb) existing.thumb_url = bThumb;
                }
            }
        }
    } catch (_e) {}
    console.log(`📚 [SEO Catalog RAM] Đã nạp ${seoCatalogList.length} phim phục vụ SSR Internal Linking & Anti-Soft-404`);
} catch (e) {
    console.warn('[SEO Catalog RAM] Không thể nạp sitemap-catalog.json:', e.message);
}
global.seoCatalogMap = seoCatalogMap;
global.seoCatalogMovies = seoCatalogList;

// 🔤 Pre-indexed A–Z RAM Directory (0ms lookup cho /az-list và /az-list/:letter)
const AZ_LETTERS = ['0-9', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z'];
const AZ_LETTER_SET = new Set(AZ_LETTERS);
let _azCatalogBuckets = null;

function getAzLetterKey(name) {
    const clean = removeVietnameseAccents(String(name || '')).replace(/^[^a-z0-9]+/, '');
    if (!clean) return '0-9';
    const ch = clean.charAt(0);
    return (ch >= 'a' && ch <= 'z') ? ch : '0-9';
}

function getAzCatalogBuckets() {
    if (_azCatalogBuckets) return _azCatalogBuckets;
    const buckets = { all: [] };
    for (const l of AZ_LETTERS) buckets[l] = [];
    const sorted = seoCatalogList.slice().sort((a, b) => {
        const na = removeVietnameseAccents(a.name || a.slug || '');
        const nb = removeVietnameseAccents(b.name || b.slug || '');
        return na.localeCompare(nb, 'vi');
    });
    for (const item of sorted) {
        if (!item || !item.slug) continue;
        buckets.all.push(item);
        const key = getAzLetterKey(item.name || item.slug);
        if (buckets[key]) buckets[key].push(item);
        else buckets['0-9'].push(item);
    }
    _azCatalogBuckets = buckets;
    return _azCatalogBuckets;
}

function getAzCatalogPage(letterKey = 'all', page = 1, perPage = 48) {
    const buckets = getAzCatalogBuckets();
    const rawList = buckets[letterKey] || buckets.all || [];
    const filtered = filterBlockedSsrItems(rawList);
    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
    const currentPage = Math.max(1, Math.min(totalPages, parseInt(page, 10) || 1));
    const start = (currentPage - 1) * perPage;
    const currentYear = Math.max(2026, new Date().getFullYear());
    const items = filtered.slice(start, start + perPage).map(item => normalizeSsrListingItem({
        ...item,
        episode_current: item.episode_current || (item.isSingle ? 'Full' : 'Tập Mới')
    }, currentYear, false));
    return {
        items,
        pagination: { currentPage, totalPages, totalItems }
    };
}

// 🔧 Auto-heal poster dọc từ PhimAPI cho các phim bị trùng poster_url === thumb_url trong sitemap-catalog.json
const catalogPosterHealCache = new Map();
const catalogPosterHealInFlight = new Map();
const POSTER_HEAL_HIT_TTL = 24 * 60 * 60 * 1000;
const POSTER_HEAL_MISS_TTL = 2 * 60 * 60 * 1000;
const POSTER_HEAL_MAX_CACHE = 8000;

function isLikelyThumbPosterUrl(url) {
    return /(?:[-_/]thumb(?:nail)?(?:[-_.]|$))/i.test(String(url || ''));
}

function setPosterHealCache(slug, entry) {
    if (catalogPosterHealCache.has(slug)) {
        catalogPosterHealCache.delete(slug);
    } else if (catalogPosterHealCache.size >= POSTER_HEAL_MAX_CACHE) {
        const oldestKey = catalogPosterHealCache.keys().next().value;
        if (oldestKey !== undefined) catalogPosterHealCache.delete(oldestKey);
    }
    catalogPosterHealCache.set(slug, entry);
}

function needsCatalogPosterHeal(item) {
    if (!item || !item.slug) return false;
    const p = String(item.poster_url || '').trim();
    const t = String(item.thumb_url || '').trim();
    if (!p) return true;
    if (isLikelyThumbPosterUrl(p)) return true;
    if (t && p === t) return true;
    return false;
}

function applyHealedPoster(slug, posterUrl, thumbUrl) {
    if (!slug || !posterUrl) return;
    const existing = seoCatalogMap.get(slug);
    if (existing && (needsCatalogPosterHeal(existing) || existing.poster_url !== posterUrl)) {
        if (!isLikelyThumbPosterUrl(posterUrl)) {
            existing.poster_url = posterUrl;
            if (thumbUrl) existing.thumb_url = thumbUrl;
        }
    }
}

function passivelyLearnPosterFromListing(rawItem) {
    if (!rawItem || !rawItem.slug) return;
    const slug = String(rawItem.slug).trim().toLowerCase();
    const existing = seoCatalogMap.get(slug);
    if (!existing || !needsCatalogPosterHeal(existing)) return;
    const p = normalizeSeoImageUrl(rawItem.poster_url || '');
    const t = normalizeSeoImageUrl(rawItem.thumb_url || '');
    if (p && !isLikelyThumbPosterUrl(p) && (!t || p !== t)) {
        existing.poster_url = p;
        if (t) existing.thumb_url = t;
        setPosterHealCache(slug, { poster_url: p, thumb_url: t || existing.thumb_url, found: true, ts: Date.now() });
    }
}

async function fetchOneRealPoster(slug, timeoutMs = 1100) {
    if (catalogPosterHealInFlight.has(slug)) return catalogPosterHealInFlight.get(slug);
    const p = (async () => {
        try {
            const resp = await axios.get(`https://phimapi.com/phim/${encodeURIComponent(slug)}`, {
                timeout: timeoutMs,
                httpAgent: cdnHttpAgent,
                httpsAgent: cdnHttpsAgent,
                headers: { 'User-Agent': 'Mozilla/5.0 (compatible; APhim-SSR-Engine/3.0)' }
            });
            const mv = resp.data?.movie;
            if (mv) {
                const realPoster = normalizeSeoImageUrl(mv.poster_url || '');
                const realThumb = normalizeSeoImageUrl(mv.thumb_url || '');
                if (realPoster && !isLikelyThumbPosterUrl(realPoster) && (!realThumb || realPoster !== realThumb)) {
                    const entry = { poster_url: realPoster, thumb_url: realThumb || realPoster, found: true, ts: Date.now() };
                    setPosterHealCache(slug, entry);
                    applyHealedPoster(slug, entry.poster_url, entry.thumb_url);
                    return entry;
                }
            }
        } catch (_) {}
        const miss = { poster_url: '', thumb_url: '', found: false, ts: Date.now() };
        setPosterHealCache(slug, miss);
        return miss;
    })().finally(() => {
        catalogPosterHealInFlight.delete(slug);
    });
    catalogPosterHealInFlight.set(slug, p);
    return p;
}

async function healCatalogPosters(items, options = {}) {
    if (!Array.isArray(items) || items.length === 0) return items;
    const maxBudgetMs = Number(options.maxBudgetMs || 1400);
    const concurrency = Math.max(1, Number(options.concurrency || 10));
    const perReqTimeoutMs = Number(options.perReqTimeoutMs || 1100);
    const now = Date.now();
    const toFetch = [];

    for (const item of items) {
        if (!needsCatalogPosterHeal(item)) continue;
        const slug = String(item.slug || '').trim().toLowerCase();
        const cached = catalogPosterHealCache.get(slug);
        if (cached) {
            const ttl = cached.found ? POSTER_HEAL_HIT_TTL : POSTER_HEAL_MISS_TTL;
            if (now - cached.ts < ttl) {
                if (cached.found && cached.poster_url) {
                    item.poster_url = cached.poster_url;
                    if (cached.thumb_url) item.thumb_url = cached.thumb_url;
                }
                continue;
            }
        }
        toFetch.push(item);
    }

    if (toFetch.length === 0) return items;

    let cursor = 0;
    const work = async () => {
        while (cursor < toFetch.length) {
            const item = toFetch[cursor++];
            const slug = String(item.slug || '').trim().toLowerCase();
            const res = await fetchOneRealPoster(slug, perReqTimeoutMs);
            if (res && res.found && res.poster_url) {
                item.poster_url = res.poster_url;
                if (res.thumb_url) item.thumb_url = res.thumb_url;
            }
        }
    };

    const workers = Promise.all(Array.from({ length: Math.min(concurrency, toFetch.length) }, work));
    let timer;
    const budget = new Promise(resolve => { timer = setTimeout(resolve, maxBudgetMs); });
    await Promise.race([workers, budget]);
    clearTimeout(timer);
    return items;
}

function matchCatalogByKeywords(patterns = [], limit = 24, page = 1) {
    if (!Array.isArray(patterns) || !patterns.length || !seoCatalogList.length) return [];
    const matched = [];
    for (const item of seoCatalogList) {
        if (!item || !item.slug) continue;
        const hay = `${removeVietnameseAccents(item.name || '')} ${String(item.slug || '').toLowerCase()}`;
        if (patterns.some(rx => rx.test(hay))) {
            if (!moviesControl.isBlockedDMCA(item.slug) && !moviesControl.isHidden(item.slug)) {
                matched.push(item);
            }
        }
    }
    const start = (Math.max(1, page) - 1) * limit;
    const currentYear = Math.max(2026, new Date().getFullYear());
    return matched.slice(start, start + limit).map(m => normalizeSsrListingItem(m, currentYear, false));
}

function getRelatedSeoMovies(currentSlug, count = 12) {
    const result = [];
    const seen = new Set([String(currentSlug || '').toLowerCase()]);
    const currentYear = Math.max(2026, new Date().getFullYear());
    const freshness = (typeof global.getLatestSeoFreshnessData === 'function') ? global.getLatestSeoFreshnessData() : null;
    const latest = Array.isArray(freshness?.latestMovies) ? freshness.latestMovies : [];

    // 1. Lấy 4 phim mới cập nhật đầu tiên để luôn truyền PageRank cho phim mới (lọc DMCA/ẩn)
    for (let i = 0; i < latest.length && result.length < 4; i++) {
        const m = latest[i];
        const s = String(m?.slug || m?.movie_slug || m?.movieSlug || '').toLowerCase();
        if (s && !seen.has(s) && !moviesControl.isBlockedDMCA(s) && !moviesControl.isHidden(s)) {
            seen.add(s);
            result.push({
                slug: s,
                name: trendsControl.sanitizeVietnameseText(decodeHtmlEntitiesForSeo(m.name || m.movie_name || m.title || s)),
                poster_url: normalizeSeoImageUrl(m.poster_url || m.thumb_url || ''),
                year: sanitizeSeoYear(m.year, currentYear)
            });
        }
    }

    // 2. Lấy 8 phim phân bổ đều khắp kho theo hash(currentSlug) để 100% phim trong sitemap đều có internal link trỏ tới (0 Orphan Pages)
    if (seoCatalogList.length > 0) {
        let hash = 0;
        const str = String(currentSlug || 'aphim');
        for (let i = 0; i < str.length; i++) hash = ((hash << 5) - hash) + str.charCodeAt(i) | 0;
        const startIdx = Math.abs(hash) % seoCatalogList.length;
        const step = 173;
        for (let k = 0; k < seoCatalogList.length && result.length < count; k++) {
            const item = seoCatalogList[(startIdx + k * step) % seoCatalogList.length];
            if (item && item.slug && !seen.has(item.slug) && !moviesControl.isBlockedDMCA(item.slug) && !moviesControl.isHidden(item.slug)) {
                seen.add(item.slug);
                result.push({
                    slug: item.slug,
                    name: item.name || item.slug,
                    poster_url: item.poster_url || item.thumb_url || '',
                    year: sanitizeSeoYear(item.year, currentYear)
                });
            }
        }
    }
    return result;
}

const ssrListingCache = new Map();
const ssrListingInFlight = new Map();
const SSR_LISTING_CACHE_TTL = 15 * 60 * 1000;      // 15 phút RAM cache tươi
const SSR_LISTING_STALE_TTL = 6 * 60 * 60 * 1000;  // 6 giờ phục vụ stale tức thì khi refresh nền
const SSR_SEARCH_CACHE_TTL = 5 * 60 * 1000;        // 5 phút cho kết quả tìm kiếm SSR
const SSR_SEARCH_STALE_TTL = 30 * 60 * 1000;       // 30 phút stale cho tìm kiếm SSR
const MAX_SSR_LISTING_CACHE_ITEMS = 200;

global.invalidateSsrListingCache = function() {
    ssrListingCache.clear();
};

function setSsrListingCacheEntry(cacheKey, entry) {
    if (ssrListingCache.has(cacheKey)) {
        ssrListingCache.delete(cacheKey);
    } else if (ssrListingCache.size >= MAX_SSR_LISTING_CACHE_ITEMS) {
        const oldestKey = ssrListingCache.keys().next().value;
        if (oldestKey !== undefined) ssrListingCache.delete(oldestKey);
    }
    ssrListingCache.set(cacheKey, entry);
}

function filterBlockedSsrItems(items) {
    if (!Array.isArray(items)) return [];
    return items.filter(m => m && m.slug && !moviesControl.isBlockedDMCA(m.slug) && !moviesControl.isHidden(m.slug));
}

function normalizeSsrListingItem(m, currentYear, forceBilingual = false) {
    const posterUrl = normalizeSeoImageUrl(m.poster_url || m.thumb_url || '');
    const thumbUrl = normalizeSeoImageUrl(m.thumb_url || m.poster_url || '') || posterUrl;
    return {
        slug: m.slug,
        name: decodeHtmlEntitiesForSeo(m.name || m.origin_name || m.slug),
        origin_name: decodeHtmlEntitiesForSeo(m.origin_name || ''),
        poster_url: posterUrl,
        thumb_url: thumbUrl,
        year: sanitizeSeoYear(m.year, currentYear),
        quality: m.quality || 'Full HD',
        lang: m.lang || (forceBilingual ? 'Song Ngữ' : 'Vietsub'),
        episode_current: m.episode_current || 'Full',
        type: m.type || '',
        is_song_ngu: Boolean(forceBilingual || m.is_song_ngu),
        available_languages: Array.isArray(m.available_languages) ? m.available_languages : []
    };
}

async function fetchAndCacheSsrListing({ normalizedListType, category, country, year, keyword, page, limit, cacheKey }) {
    if (ssrListingInFlight.has(cacheKey)) return ssrListingInFlight.get(cacheKey);

    const p = (async () => {
        const currentYear = Math.max(2026, new Date().getFullYear());

        if (normalizedListType === 'phim-song-ngu') {
            try {
                const { fetchBilingualMoviesPage } = require('./lib/bilingual.service');
                const result = await fetchBilingualMoviesPage(page);
                const rawItems = Array.isArray(result?.items) ? result.items : [];
                if (rawItems.length > 0) {
                    const items = filterBlockedSsrItems(
                        rawItems.slice(0, limit).map(m => normalizeSsrListingItem(m, currentYear, true))
                    );
                    const pag = result.pagination || { currentPage: page, totalPages: 25, totalItems: items.length };
                    const entry = {
                        time: Date.now(),
                        items,
                        pagination: {
                            currentPage: parseInt(pag.currentPage, 10) || page,
                            totalPages: parseInt(pag.totalPages, 10) || 1,
                            totalItems: parseInt(pag.totalItems, 10) || items.length
                        }
                    };
                    setSsrListingCacheEntry(cacheKey, entry);
                    return { items: entry.items, pagination: entry.pagination, isFallback: false };
                }
            } catch (_) {}

            try {
                const { getBilingualSitemapEntries } = require('./lib/bilingual-sitemap');
                const items = filterBlockedSsrItems(
                    getBilingualSitemapEntries().slice(0, limit).map(b => normalizeSsrListingItem({
                        ...b,
                        episode_current: b.episode_current || (b.isSingle ? 'Full' : 'Tập 1')
                    }, currentYear, true))
                );
                if (items.length > 0) {
                    const entry = {
                        time: Date.now(),
                        items,
                        pagination: { currentPage: 1, totalPages: 25, totalItems: items.length }
                    };
                    setSsrListingCacheEntry(cacheKey, entry);
                    return { items: entry.items, pagination: entry.pagination, isFallback: false };
                }
            } catch (_) {}
        }

        const DIRECT_API_LISTS = new Set([
            'phim-bo', 'phim-le', 'hoat-hinh', 'tv-shows',
            'phim-thuyet-minh', 'phim-long-tieng', 'phim-vietsub',
            'phim-chieu-rap', 'phim-sap-chieu', 'subteam'
        ]);
        const effectiveListType = (normalizedListType === 'phim-bo-dang-chieu' || normalizedListType === 'phim-bo-da-xong')
            ? 'phim-bo'
            : normalizedListType;

        let apiUrl = `https://phimapi.com/danh-sach/phim-moi-cap-nhat?page=${page}`;
        if (keyword) {
            apiUrl = `https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(keyword)}&page=${page}&limit=${limit}`;
        } else if (year) {
            apiUrl = `https://phimapi.com/v1/api/nam/${encodeURIComponent(year)}?page=${page}&limit=${limit}`;
        } else if (category) {
            apiUrl = `https://phimapi.com/v1/api/the-loai/${encodeURIComponent(category)}?page=${page}&limit=${limit}`;
        } else if (country) {
            apiUrl = `https://phimapi.com/v1/api/quoc-gia/${encodeURIComponent(country)}?page=${page}&limit=${limit}`;
        } else if (effectiveListType && DIRECT_API_LISTS.has(effectiveListType)) {
            apiUrl = `https://phimapi.com/v1/api/danh-sach/${encodeURIComponent(effectiveListType)}?page=${page}&limit=${limit}`;
        }

        try {
            const resp = await axios.get(apiUrl, {
                timeout: keyword ? 1400 : 1800,
                httpAgent: cdnHttpAgent,
                httpsAgent: cdnHttpsAgent,
                headers: { 'User-Agent': 'Mozilla/5.0 (compatible; APhim-SSR-Engine/3.0)' }
            });
            const rawItems = resp.data?.data?.items || resp.data?.items || [];
            const rawPagination = resp.data?.data?.params?.pagination || resp.data?.pagination || {};
            if (Array.isArray(rawItems) && rawItems.length > 0) {
                for (const rawItem of rawItems) passivelyLearnPosterFromListing(rawItem);
                const normalized = filterBlockedSsrItems(
                    rawItems.slice(0, limit).map(m => normalizeSsrListingItem(m, currentYear, false))
                );
                if (normalized.length > 0) {
                    const entry = {
                        time: Date.now(),
                        items: normalized,
                        pagination: {
                            currentPage: parseInt(rawPagination.currentPage, 10) || page,
                            totalPages: Math.max(1, parseInt(rawPagination.totalPages, 10) || 1),
                            totalItems: parseInt(rawPagination.totalItems, 10) || normalized.length
                        }
                    };
                    setSsrListingCacheEntry(cacheKey, entry);
                    return { items: entry.items, pagination: entry.pagination, isFallback: false };
                }
            } else if (keyword && resp.data?.status === 'success') {
                const entry = {
                    time: Date.now(),
                    items: [],
                    pagination: { currentPage: page, totalPages: 1, totalItems: 0 }
                };
                setSsrListingCacheEntry(cacheKey, entry);
                return { items: [], pagination: entry.pagination, isFallback: false };
            }
        } catch (_e) {}

        // Đặc biệt cho năm phát hành sắp tới (vd: 2027) khi API /nam/2027 chưa có phim: kéo phim-sap-chieu thực tế để trang luôn giàu nội dung SSR
        if (year && Number(year) >= currentYear) {
            try {
                const upResp = await axios.get(`https://phimapi.com/v1/api/danh-sach/phim-sap-chieu?page=${page}&limit=${limit}`, {
                    timeout: 1800,
                    httpAgent: cdnHttpAgent,
                    httpsAgent: cdnHttpsAgent,
                    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; APhim-SSR-Engine/3.0)' }
                });
                const upItems = upResp.data?.data?.items || upResp.data?.items || [];
                const upPag = upResp.data?.data?.params?.pagination || upResp.data?.pagination || {};
                if (Array.isArray(upItems) && upItems.length > 0) {
                    const normalized = filterBlockedSsrItems(
                        upItems.slice(0, limit).map(m => normalizeSsrListingItem(m, currentYear, false))
                    );
                    if (normalized.length > 0) {
                        const entry = {
                            time: Date.now(),
                            items: normalized,
                            pagination: {
                                currentPage: parseInt(upPag.currentPage, 10) || page,
                                totalPages: Math.max(1, parseInt(upPag.totalPages, 10) || 1),
                                totalItems: parseInt(upPag.totalItems, 10) || normalized.length
                            }
                        };
                        setSsrListingCacheEntry(cacheKey, entry);
                        return { items: entry.items, pagination: entry.pagination, isFallback: false };
                    }
                }
            } catch (_) {}
        }

        if (keyword) {
            return {
                items: [],
                pagination: { currentPage: page, totalPages: 1, totalItems: 0 },
                isFallback: true
            };
        }

        const fallbackItems = filterBlockedSsrItems(getRelatedSeoMovies(cacheKey, limit));
        return {
            items: fallbackItems,
            pagination: { currentPage: 1, totalPages: 50, totalItems: fallbackItems.length },
            isFallback: true
        };
    })().finally(() => {
        ssrListingInFlight.delete(cacheKey);
    });

    ssrListingInFlight.set(cacheKey, p);
    return p;
}

async function getSsrListingData({ listType = '', category = '', country = '', year = '', keyword = '', page = 1, limit = 24 } = {}) {
    const normalizedListType = listType === 'phim-moi' ? 'phim-moi-cap-nhat' : listType;
    const cleanKeyword = String(keyword || '').trim();
    const cleanYear = year ? String(year).trim() : '';
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const cacheKey = `${normalizedListType}|${category}|${country}|${cleanYear}|${cleanKeyword.toLowerCase()}|${safePage}|${limit}`;
    const freshTtl = cleanKeyword ? SSR_SEARCH_CACHE_TTL : SSR_LISTING_CACHE_TTL;
    const staleTtl = cleanKeyword ? SSR_SEARCH_STALE_TTL : SSR_LISTING_STALE_TTL;

    const cached = ssrListingCache.get(cacheKey);
    if (cached && (cached.items.length > 0 || cleanKeyword)) {
        const age = Date.now() - cached.time;
        if (age < freshTtl) {
            return {
                items: filterBlockedSsrItems(cached.items).slice(0, limit),
                pagination: cached.pagination,
                isFallback: false
            };
        }
        if (age < staleTtl) {
            fetchAndCacheSsrListing({
                normalizedListType,
                category,
                country,
                year: cleanYear,
                keyword: cleanKeyword,
                page: safePage,
                limit,
                cacheKey
            }).catch(() => {});
            return {
                items: filterBlockedSsrItems(cached.items).slice(0, limit),
                pagination: cached.pagination,
                isFallback: false
            };
        }
    }

    return fetchAndCacheSsrListing({
        normalizedListType,
        category,
        country,
        year: cleanYear,
        keyword: cleanKeyword,
        page: safePage,
        limit,
        cacheKey
    });
}

async function getSsrListingMovies(opts = {}) {
    const res = await getSsrListingData(opts);
    return res.items || [];
}

// Map tên tiếng Việt đầy đủ dấu cho Thể loại & Quốc gia chuẩn SEO (đồng bộ với filter-panel, header & sitemaps)
const CATEGORY_NAMES_MAP = {
    'am-nhac': 'Âm Nhạc', 'bi-an': 'Bí Ẩn', 'chien-tranh': 'Chiến Tranh', 'chinh-kich': 'Chính Kịch',
    'co-trang': 'Cổ Trang', 'gay-can': 'Gây Cấn', 'gia-dinh': 'Gia Đình', 'gia-tuong': 'Giả Tưởng',
    'hai-huoc': 'Hài Hước', 'hanh-dong': 'Hành Động', 'hinh-su': 'Hình Sự', 'hoat-hinh': 'Hoạt Hình',
    'hoc-duong': 'Học Đường', 'khoa-hoc': 'Khoa Học', 'vien-tuong': 'Viễn Tưởng',
    'khoa-hoc-vien-tuong': 'Khoa Học Viễn Tưởng', 'kinh-di': 'Kinh Dị', 'kinh-dien': 'Kinh Điển',
    'lang-man': 'Lãng Mạn', 'lich-su': 'Lịch Sử', 'mien-tay': 'Miền Tây', 'phieu-luu': 'Phiêu Lưu',
    'phim-hai': 'Phim Hài', 'phim-ngan': 'Phim Ngắn', 'phim-nhac': 'Phim Nhạc', 'short-drama': 'Phim Ngắn',
    'tai-lieu': 'Tài Liệu', 'tam-ly': 'Tâm Lý', 'than-thoai': 'Thần Thoại', 'the-thao': 'Thể Thao',
    'tinh-cam': 'Tình Cảm', 'tre-em': 'Trẻ Em', 'tv-shows': 'TV Shows', 'vo-thuat': 'Võ Thuật',
    'phim-18': 'Phim 18+'
};

const COUNTRY_NAMES_MAP = {
    'viet-nam': 'Việt Nam', 'trung-quoc': 'Trung Quốc', 'han-quoc': 'Hàn Quốc', 'nhat-ban': 'Nhật Bản',
    'thai-lan': 'Thái Lan', 'au-my': 'Âu Mỹ', 'my': 'Mỹ', 'dai-loan': 'Đài Loan',
    'hong-kong': 'Hồng Kông', 'an-do': 'Ấn Độ', 'anh': 'Anh', 'phap': 'Pháp',
    'canada': 'Canada', 'duc': 'Đức', 'tay-ban-nha': 'Tây Ban Nha', 'tho-nhi-ky': 'Thổ Nhĩ Kỳ',
    'indonesia': 'Indonesia', 'malaysia': 'Malaysia', 'ba-lan': 'Ba Lan', 'thuy-si': 'Thụy Sĩ',
    'ha-lan': 'Hà Lan', 'y': 'Ý', 'estonia': 'Estonia', 'uc': 'Úc', 'nga': 'Nga',
    'quoc-gia-khac': 'Quốc Gia Khác'
};

function findCategorySlugByName(catName) {
    if (!catName) return '';
    const norm = removeVietnameseAccents(catName).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (CATEGORY_NAMES_MAP[norm]) return norm;
    for (const [slugKey, label] of Object.entries(CATEGORY_NAMES_MAP)) {
        if (removeVietnameseAccents(label) === removeVietnameseAccents(catName)) return slugKey;
    }
    return '';
}

// 2. Movie Detail Showcase Route: /phim/:slug
app.get('/phim/:slug', checkBlockedSlug, async (req, res) => {
    setPublicEdgeCache(res, { browserSec: 300, edgeSec: 1800, swrSec: 3600 });
    setEarlyHintsLinks(res);
    const rawSlug = req.params.slug || '';
    const slug = rawSlug.trim().toLowerCase();

    // 🔀 SEO: 301 redirect nếu slug là alias customStreams / ChoPhim hoặc viết hoa → slug chuẩn (tránh Duplicate Content)
    try {
        if (slug === 'cuoc-phieu-luu' && req.query.version === 'song-ngu') {
            return res.redirect(301, req.originalUrl.replace(`/phim/${rawSlug}`, '/phim/the-odyssey'));
        }
        const customCanonicalSlug = customStreams.getCanonicalSlug(slug);
        if (customCanonicalSlug && customCanonicalSlug !== slug) {
            const target = req.originalUrl.replace(`/phim/${rawSlug}`, `/phim/${customCanonicalSlug}`);
            console.log(`[Custom 301] /phim/${rawSlug} → /phim/${customCanonicalSlug}`);
            return res.redirect(301, target);
        }
        const { getCanonicalSlug } = require('./lib/bilingual.service');
        const canonicalSlug = getCanonicalSlug(slug);
        if (canonicalSlug && canonicalSlug !== slug) {
            const target = req.originalUrl.replace(`/phim/${rawSlug}`, `/phim/${canonicalSlug}`);
            return res.redirect(301, target);
        }
        if (rawSlug !== slug) {
            return res.redirect(301, req.originalUrl.replace(`/phim/${rawSlug}`, `/phim/${slug}`));
        }
    } catch (_e) {}

    let meta = await fetchMovieMetadata(slug);
    let isCatalogFallbackMeta = false;
    const currentYear = Math.max(2026, new Date().getFullYear());
    if (!meta && seoCatalogMap.has(slug)) {
        const catItem = seoCatalogMap.get(slug);
        isCatalogFallbackMeta = true;
        meta = {
            slug: slug,
            name: catItem.name || slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
            origin_name: '',
            year: currentYear,
            quality: 'Full HD',
            lang: 'Vietsub',
            time: 'Full HD',
            episode_current: catItem.isSingle ? 'Full' : 'Tập 1',
            episode_total: catItem.isSingle ? '1' : '',
            type: catItem.isSingle ? 'single' : 'series',
            poster_url: catItem.poster_url || catItem.thumb_url || '',
            thumb_url: catItem.thumb_url || catItem.poster_url || '',
            content: `Xem phim ${catItem.name || slug} chất lượng cao Full HD Vietsub Thuyết Minh miễn phí tại APhim.`,
            category: ['Phim Mới'],
            country: ['Quốc Tế'],
            actor: [],
            director: [],
            episodes: []
        };
    }

    if (meta) {
        if (isCatalogFallbackMeta) {
            clearPublicEdgeCache(res);
        }
        const isSeries = meta.type === 'series';
        const cleanYear = sanitizeSeoYear(meta.year, currentYear);
        const { name: cleanName, originParen } = buildDistinctMovieNamePair(meta.name || slug, meta.origin_name);
        const cleanNameNoPhimPrefix = cleanName.replace(/^phim\s+/i, '').trim() || cleanName;
        const titleNameWithYear = normalizeTitleWithYear(cleanName, cleanYear);
        const titleNameCompactWithYear = normalizeTitleWithYear(cleanNameNoPhimPrefix, cleanYear);

        // 1. Chuẩn hóa Title chuẩn SEO (<= 65 ký tự, cắt đúng ranh giới từ, không trùng chữ/năm)
        let langBadge = ' [Vietsub]';
        if (meta.lang) {
            const l = meta.lang.toLowerCase();
            if (l.includes('song ngữ') || l.includes('song ngu')) langBadge = ' [Song Ngữ]';
            else if (l.includes('lồng tiếng') || l.includes('long tieng')) langBadge = ' [Lồng Tiếng]';
            else if (l.includes('thuyết minh') || l.includes('thuyet minh')) langBadge = ' [Thuyết Minh]';
            else langBadge = ' [Vietsub]';
        }

        const titleCandidates = [
            `Xem Phim ${titleNameWithYear}${langBadge} Full HD - APhim`,
            `Phim ${titleNameCompactWithYear}${langBadge} Full HD - APhim`,
            `Xem Phim ${titleNameWithYear} Full HD - APhim`,
            `Xem Phim ${titleNameWithYear} - APhim`,
            `Phim ${titleNameCompactWithYear} - APhim`
        ];
        const title = formatSeoTitle(titleCandidates.find(c => c.length <= 65) || titleCandidates[titleCandidates.length - 1], 65);

        const cleanActors = Array.isArray(meta.actor) ? meta.actor.map(a => decodeHtmlEntitiesForSeo(a)).filter(Boolean) : [];
        const cleanDirectors = Array.isArray(meta.director) ? meta.director.map(d => decodeHtmlEntitiesForSeo(d)).filter(Boolean) : [];
        const cleanCategories = Array.isArray(meta.category) ? meta.category.map(c => decodeHtmlEntitiesForSeo(c)).filter(Boolean) : [];
        const cleanCountries = Array.isArray(meta.country) ? meta.country.map(c => decodeHtmlEntitiesForSeo(c)).filter(Boolean) : [];
        const cleanContent = decodeHtmlEntitiesForSeo(meta.content || '');

        const actorList = cleanActors.length ? cleanActors.slice(0, 3).join(', ') : '';
        const actorText = actorList ? ` Diễn viên: ${actorList}.` : '';
        const qualityRaw = decodeHtmlEntitiesForSeo(meta.quality || 'Full HD');
        const qualityLabel = /full\s*hd|4k|fhd/i.test(qualityRaw) ? qualityRaw : `${qualityRaw} Full HD`;
        const langLabel = decodeHtmlEntitiesForSeo(meta.lang || 'Vietsub, Thuyết Minh');
        const descSnippet = (cleanContent && !cleanContent.startsWith('Xem phim ')) ? ` ${truncateAtWordBoundary(cleanContent, 75, '...')}` : '';

        const rawDesc = `Xem phim ${cleanName}${originParen} (${cleanYear}) trọn bộ ${qualityLabel} ${langLabel} miễn phí không giật lag.${actorText}${descSnippet} Xem ngay tại APhim.`;
        const metaDescription = formatMetaDescription(rawDesc, 155);
        const metaKeywords = trendsControl.buildTrendingSeoKeywords({
            limit: 12,
            movieName: cleanName,
            originName: originParen ? originParen.slice(2, -1) : '',
            category: cleanCategories[0] || '',
            country: cleanCountries[0] || '',
            year: cleanYear
        });

        const ogImage = normalizeSeoImageUrl(meta.poster_url || meta.thumb_url) || 'https://aphim.store/android-chrome-512x512.png';
        const canonicalUrl = `https://aphim.store/phim/${slug}`;
        const mainCategory = cleanCategories[0] || 'Phim Mới';
        const mainCategorySlug = findCategorySlugByName(mainCategory);
        const mainCategoryUrl = mainCategorySlug
            ? `https://aphim.store/the-loai/${encodeURIComponent(mainCategorySlug)}`
            : 'https://aphim.store/the-loai';
        const seoRating = getSeoRating(meta, slug);
        const pageUpdatedIso = new Date(Date.now() + 7 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, '+07:00');
        res.setHeader('Last-Modified', new Date().toUTCString());

        const mainEntitySchema = {
            "@type": isSeries ? "TVSeries" : "Movie",
            "name": cleanName,
            "url": canonicalUrl,
            "image": ogImage,
            "description": cleanContent || metaDescription,
            "dateCreated": `${cleanYear}-01-01`,
            "dateModified": pageUpdatedIso,
            "genre": cleanCategories.length ? cleanCategories : ['Phim Hay'],
            "aggregateRating": {
                "@type": "AggregateRating",
                "ratingValue": seoRating.ratingValue,
                "bestRating": "10",
                "worstRating": "1",
                "ratingCount": seoRating.ratingCount
            }
        };
        if (originParen) mainEntitySchema.alternateName = originParen.slice(2, -1);
        if (cleanDirectors.length) mainEntitySchema.director = cleanDirectors.map(d => ({ "@type": "Person", "name": d }));
        if (cleanActors.length) mainEntitySchema.actor = cleanActors.map(a => ({ "@type": "Person", "name": a }));
        if (cleanCountries.length) mainEntitySchema.countryOfOrigin = cleanCountries.map(c => ({ "@type": "Country", "name": c }));

        const schemaData = {
            "@context": "https://schema.org",
            "@graph": [
                mainEntitySchema,
                {
                    "@type": "BreadcrumbList",
                    "itemListElement": [
                        {
                            "@type": "ListItem",
                            "position": 1,
                            "name": "Trang Chủ",
                            "item": "https://aphim.store/"
                        },
                        {
                            "@type": "ListItem",
                            "position": 2,
                            "name": mainCategory,
                            "item": mainCategoryUrl
                        },
                        {
                            "@type": "ListItem",
                            "position": 3,
                            "name": cleanName,
                            "item": canonicalUrl
                        }
                    ]
                }
            ]
        };

        // 2. Tối ưu dung lượng HTML: Tách movie và episodes để không bị JSON stringify lặp lại 2 lần
        const movieWithoutEpisodes = { ...meta };
        delete movieWithoutEpisodes.episodes;
        if (movieWithoutEpisodes.poster_url) movieWithoutEpisodes.poster_url = normalizeSeoImageUrl(movieWithoutEpisodes.poster_url);
        if (movieWithoutEpisodes.thumb_url) movieWithoutEpisodes.thumb_url = normalizeSeoImageUrl(movieWithoutEpisodes.thumb_url);

        const detailEpisodes = (meta.episodes || []).map(server => ({
            server_name: server.server_name,
            original_server_name: server.original_server_name || server.server_name,
            server_data: (server.server_data || []).map(ep => ({
                name: ep.name,
                slug: ep.slug,
                link_m3u8: ep.link_m3u8 || '',
                link_embed: ep.link_embed || '',
                subtitles: ep.subtitles || []
            }))
        }));

        // ⚡ IndexNow: Đưa vào hàng đợi micro-batch không chặn request (tránh spam 429)
        queueUrlsForIndexNow([canonicalUrl]);

        return res.render('phim', {
            slug: slug,
            reqVersion: req.query.version || '',
            movie: movieWithoutEpisodes,
            episodes: detailEpisodes,
            title: title,
            metaDescription: metaDescription,
            metaKeywords: metaKeywords,
            ogImage: ogImage,
            ogType: 'website',
            canonicalUrl: canonicalUrl,
            seoUpdatedIso: pageUpdatedIso,
            seoRating: seoRating,
            relatedMovies: getRelatedSeoMovies(slug, 12),
            schemaData: schemaData
        });
    }

    // Slug không tồn tại trong cả API lẫn kho 25.990 phim -> Trả mã 404 + noindex để chống lỗi Soft-404 trên Google Search Console
    clearPublicEdgeCache(res);
    res.setHeader('X-Robots-Tag', 'noindex, follow');
    res.status(404);
    const formattedName = slug ? slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : 'Không Tìm Thấy';
    res.render('phim', {
        slug: slug,
        movie: null,
        episodes: [],
        noindex: true,
        robotsMeta: 'noindex, follow',
        relatedMovies: getRelatedSeoMovies(slug, 12),
        title: formatSeoTitle(`Phim ${formattedName} - Không Tìm Thấy - APhim`, 65),
        metaDescription: formatMetaDescription(`Xem thông tin, lịch chiếu và danh sách tập phim ${formattedName} Vietsub Thuyết Minh Full HD tại APhim.`, 155),
        metaKeywords: trendsControl.buildTrendingSeoKeywords({ movieName: formattedName, limit: 8 }),
        canonicalUrl: `https://aphim.store/phim/${slug}`
    });
});

// Helper: Chuẩn hóa tham số tập & biến thể ngôn ngữ (Vietsub, Thuyết Minh, Lồng Tiếng)
function parseWatchParams(rawEp = '', rawVariant = '', queryServer = '', queryVersion = '', movieEpisodes = []) {
    let cleanEp = rawEp ? String(rawEp).trim() : '';
    let variant = rawVariant ? String(rawVariant).toLowerCase().trim() : '';
    let serverIndex = (queryServer !== '' && !isNaN(queryServer)) ? parseInt(queryServer) : null;

    if (queryVersion) {
        variant = String(queryVersion).toLowerCase().trim();
    }

    // 1. Nếu rawEp là biến thể ngôn ngữ (ví dụ /xem-phim/:slug/thuyet-minh hoặc /xem-phim/:slug/vietsub hoặc /xem-phim/:slug/song-ngu)
    const knownVariants = ['thuyet-minh', 'long-tieng', 'vietsub', 'song-ngu', 'ban-cam', 'raw'];
    if (knownVariants.includes(cleanEp.toLowerCase())) {
        variant = cleanEp.toLowerCase();
        cleanEp = '';
    }

    // 2. Nếu rawEp chứa đuôi biến thể (ví dụ: tap-1-thuyet-minh, tap-full-long-tieng, tap-01-vietsub, tap-1-song-ngu)
    const variantSuffixes = [
        { suffix: '-thuyet-minh', key: 'thuyet-minh' },
        { suffix: '-long-tieng', key: 'long-tieng' },
        { suffix: '-vietsub', key: 'vietsub' },
        { suffix: '-song-ngu', key: 'song-ngu' },
        { suffix: '-ban-cam', key: 'ban-cam' }
    ];
    for (const v of variantSuffixes) {
        if (cleanEp.toLowerCase().endsWith(v.suffix)) {
            variant = v.key;
            cleanEp = cleanEp.slice(0, -v.suffix.length);
            break;
        }
    }

    // 3. Chuẩn hóa tên tập (bỏ mọi prefix lặp 'tap-' như tap-tap-10)
    cleanEp = cleanEp.replace(/^(?:tap-)+/i, '');

    // 4. Nếu chưa có biến thể rõ ràng nhưng có query server=X, kiểm tra tên máy chủ tương ứng trong mảng episodes
    if (!variant && serverIndex !== null && Array.isArray(movieEpisodes) && movieEpisodes[serverIndex]) {
        const sName = `${movieEpisodes[serverIndex].server_name || ''} ${movieEpisodes[serverIndex].original_server_name || ''}`.toLowerCase();
        if (sName.includes('song ngữ') || sName.includes('song ngu') || sName.includes('bilingual')) variant = 'song-ngu';
        else if (sName.includes('thuyết minh') || sName.includes('thuyet minh')) variant = 'thuyet-minh';
        else if (sName.includes('lồng tiếng') || sName.includes('long tieng')) variant = 'long-tieng';
        else if (sName.includes('vietsub')) variant = 'vietsub';
    }

    // 5. 🛡️ Nếu có biến thể rõ ràng từ URL (thuyết minh, lồng tiếng, song ngữ), chọn máy chủ nhanh nhất khớp biến thể đó
    if (variant && variant !== 'vietsub' && Array.isArray(movieEpisodes) && movieEpisodes.length > 0 && serverIndex === null) {
        const matchesVariant = (s) => {
            const sName = `${s.server_name || ''} ${s.original_server_name || ''}`.toLowerCase();
            if (variant === 'thuyet-minh') return sName.includes('thuyết minh') || sName.includes('thuyet minh');
            if (variant === 'long-tieng') return sName.includes('lồng tiếng') || sName.includes('long tieng');
            if (variant === 'song-ngu') return sName.includes('song ngữ') || sName.includes('song ngu') || sName.includes('bilingual');
            return false;
        };
        const epMatchingIdx = cleanEp
            ? movieEpisodes.findIndex(s => matchesVariant(s) && serverHasRequestedEpisode(s, cleanEp))
            : -1;
        const anyMatchingIdx = movieEpisodes.findIndex(matchesVariant);
        const matchingIdx = epMatchingIdx !== -1 ? epMatchingIdx : anyMatchingIdx;
        if (matchingIdx !== -1) {
            serverIndex = matchingIdx;
        }
    }

    // 6. 🚀 MẶC ĐỊNH KHI VÀO PHIM: Chọn index 0 (máy chủ tốc độ cao nhất đã xếp hạng Tier 0 R2 > Tier 1 VSMov/ViCDN > Tier 3 KKPhim)
    // KHÔNG BAO GIỜ nhảy qua Tier 1 (VSMov / ViCDN / Song Ngữ) để ép sang KKPhim chậm!
    if (serverIndex === null && Array.isArray(movieEpisodes) && movieEpisodes.length > 0) {
        const epMatchFastIdx = cleanEp
            ? movieEpisodes.findIndex(s => serverHasRequestedEpisode(s, cleanEp))
            : -1;
        serverIndex = epMatchFastIdx !== -1 ? epMatchFastIdx : 0;
    }

    const isExplicitVariant = Boolean(variant && knownVariants.includes(variant));

    return {
        cleanEp,
        variant: variant || 'vietsub',
        isExplicitVariant,
        serverIndex
    };
}

// ==========================================
// 🚀 301 PERMANENT REDIRECTS (LEGACY .HTML -> CLEAN SEO ROUTING)
// ==========================================

// 1. Chuyển hướng /movie-detail.html sang /phim/:slug
app.get('/movie-detail.html', (req, res) => {
    const slug = (req.query.slug || '').trim();
    if (slug) {
        return res.redirect(301, `/phim/${encodeURIComponent(slug)}`);
    }
    return res.redirect(301, '/');
});

// 2. Chuyển hướng /watch.html hoặc /watch sang /xem-phim/:slug/:episode
app.get(['/watch.html', '/watch'], (req, res) => {
    const slug = (req.query.slug || '').trim();
    if (!slug) return res.redirect(301, '/');

    let target = `/xem-phim/${encodeURIComponent(slug)}`;
    if (req.query.episode) {
        let ep = String(req.query.episode).trim();
        if (!ep.startsWith('tap-') && ep.toLowerCase() !== 'full') {
            ep = `tap-${ep}`;
        }
        target += `/${encodeURIComponent(ep)}`;
    }
    const server = req.query.server;
    if (server && parseInt(server, 10) > 0) {
        target += `?server=${parseInt(server, 10)}`;
    }
    return res.redirect(301, target);
});

// 3. Chuyển hướng legacy route /watch/:slug
app.get([
    '/watch/:slug',
    '/watch/:slug/:episode',
    '/watch/:slug/:episode/:variant'
], (req, res) => {
    const slug = req.params.slug;
    let target = `/xem-phim/${encodeURIComponent(slug)}`;
    if (req.params.episode) {
        target += `/${encodeURIComponent(req.params.episode)}`;
        if (req.params.variant) {
            target += `/${encodeURIComponent(req.params.variant)}`;
        }
    }
    const query = new URLSearchParams(req.query).toString();
    if (query) {
        target += `?${query}`;
    }
    return res.redirect(301, target);
});

// 4. Chuyển hướng các trang tĩnh .html khác sang clean routes (1 hop duy nhất)
app.get('/index.html', (req, res) => res.redirect(301, '/'));
app.get('/danh-sach.html', (req, res) => {
    const rawList = String(req.query.list || req.query.type || '').trim().toLowerCase();
    const mapped = resolveCleanListSlug(rawList);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const suffix = page > 1 ? `?page=${page}` : '';
    if (mapped) return res.redirect(301, `/${mapped}${suffix}`);
    return res.redirect(301, `/danh-sach${suffix}`);
});
app.get('/categories.html', (req, res) => {
    const catSlug = String(req.query.category || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const suffix = page > 1 ? `?page=${page}` : '';
    return res.redirect(301, catSlug ? `/the-loai/${encodeURIComponent(catSlug)}${suffix}` : `/the-loai${suffix}`);
});
app.get('/phim-theo-quoc-gia.html', (req, res) => {
    const countrySlug = String(req.query.country || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const suffix = page > 1 ? `?page=${page}` : '';
    return res.redirect(301, countrySlug ? `/quoc-gia/${encodeURIComponent(countrySlug)}${suffix}` : `/quoc-gia${suffix}`);
});
app.get('/search.html', (req, res) => {
    const qs = new URLSearchParams(req.query).toString();
    res.redirect(301, `/search${qs ? '?' + qs : ''}`);
});
app.get('/profile.html', (req, res) => {
    const qs = new URLSearchParams(req.query).toString();
    res.redirect(301, `/profile${qs ? '?' + qs : ''}`);
});

// 3. Watch Video Player Route: Hỗ trợ đa tầng URL SEO cho từng Tập phim và từng Phiên bản (Vietsub / Thuyết minh / Lồng tiếng)
app.get([
    '/xem-phim/:slug',
    '/xem-phim/:slug/:episode',
    '/xem-phim/:slug/:episode/:variant'
], checkBlockedSlug, async (req, res) => {
    setPublicEdgeCache(res, { browserSec: 300, edgeSec: 1800, swrSec: 3600 });
    const rawSlug = req.params.slug || req.query.slug || '';
    const slug = rawSlug.trim().toLowerCase();
    const rawEpisode = req.params.episode || req.query.episode || '';
    const rawVariant = req.params.variant || '';
    const queryServer = req.query.server || '';
    const queryVersion = req.query.version || '';

    // 🔀 SEO: 301 Permanent Redirect nếu slug là alias customStreams / ChoPhim hoặc viết hoa → canonical slug chính
    try {
        if (slug === 'cuoc-phieu-luu' && (queryVersion === 'song-ngu' || (rawEpisode && rawEpisode.includes('song-ngu')))) {
            return res.redirect(301, req.originalUrl.replace(`/xem-phim/${rawSlug}`, '/xem-phim/the-odyssey'));
        }
        const customCanonicalSlug = customStreams.getCanonicalSlug(slug);
        if (customCanonicalSlug && customCanonicalSlug !== slug) {
            const target = req.originalUrl.replace(`/xem-phim/${rawSlug}`, `/xem-phim/${customCanonicalSlug}`);
            console.log(`[Custom 301] /xem-phim/${rawSlug} → /xem-phim/${customCanonicalSlug}`);
            return res.redirect(301, target);
        }
        const { getCanonicalSlug } = require('./lib/bilingual.service');
        const canonicalSlug = getCanonicalSlug(slug);
        if (canonicalSlug && canonicalSlug !== slug) {
            const target = req.originalUrl.replace(`/xem-phim/${rawSlug}`, `/xem-phim/${canonicalSlug}`);
            console.log(`[SEO 301] /xem-phim/${rawSlug} → /xem-phim/${canonicalSlug}`);
            return res.redirect(301, target);
        }
        if (rawSlug !== slug) {
            return res.redirect(301, req.originalUrl.replace(`/xem-phim/${rawSlug}`, `/xem-phim/${slug}`));
        }
    } catch (_e) {}

    let meta = await fetchMovieMetadata(slug);
    let isWatchCatalogFallback = false;
    const currentYear = Math.max(2026, new Date().getFullYear());
    if (!meta && seoCatalogMap.has(slug)) {
        const catItem = seoCatalogMap.get(slug);
        isWatchCatalogFallback = true;
        meta = {
            slug: slug,
            name: catItem.name || slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
            origin_name: '',
            year: currentYear,
            quality: 'Full HD',
            lang: 'Vietsub',
            time: 'Full HD',
            episode_current: catItem.isSingle ? 'Full' : 'Tập 1',
            episode_total: catItem.isSingle ? '1' : '',
            type: catItem.isSingle ? 'single' : 'series',
            poster_url: catItem.poster_url || catItem.thumb_url || '',
            thumb_url: catItem.thumb_url || catItem.poster_url || '',
            content: `Xem phim ${catItem.name || slug} chất lượng cao Full HD Vietsub Thuyết Minh miễn phí tại APhim.`,
            category: ['Phim Mới'],
            country: ['Quốc Tế'],
            actor: [],
            director: [],
            episodes: []
        };
    }
    const rawMovieEpisodes = meta?.episodes || [];
    const baseEnrichedEpisodes = streamRanker.enrichVsmovEpisodes(rawMovieEpisodes);
    const ssrFocusEp = rawEpisode || '';
    let movieEpisodes = overlayAndRankCachedEpisodes(baseEnrichedEpisodes, { preserveCustom: Boolean(meta?.is_custom) });
    if (!meta?.is_custom && vsmovSubtitleService.needsVsmovHydration(movieEpisodes, ssrFocusEp)) {
        movieEpisodes = await hydrateAndRankWebEpisodes(movieEpisodes, {
            focusEpSlug: ssrFocusEp,
            maxSyncEpisodes: 10,
            budgetMs: 950
        });
    }
    try {
        movieEpisodes = customStreams.mergeAliasEpisodes(slug, movieEpisodes);
        movieEpisodes = customStreams.applyDefaultSourcePreference(slug, movieEpisodes);
    } catch (_) {}

    const rawType = String(meta?.type || '').trim().toLowerCase();
    const epTotal = String(meta?.episode_total || '').trim().toLowerCase();
    const epCurrent = String(meta?.episode_current || '').trim().toLowerCase();
    const catList = Array.isArray(meta?.category)
        ? meta.category.map(c => (typeof c === 'string' ? c : (c.name || c.slug || '')).toLowerCase())
        : [];

    const parsedTotal = parseInt(epTotal.replace(/[^0-9]/g, ''), 10);
    const isMultiTotal = !isNaN(parsedTotal) && parsedTotal > 1;
    const hasSeriesCategory = catList.some(c => c.includes('phim bộ') || c.includes('phim-bo') || c.includes('tv series') || c.includes('tv-series'));
    const isExplicitSeriesType = rawType === 'series' || rawType === 'tvshows';
    const isOngoingSeriesEpisode = /tập\s*\d+/i.test(epCurrent) && !epCurrent.includes('full') && !epCurrent.includes('trọn bộ') && !epCurrent.includes('hoàn tất');

    // Chặn triệt để bẫy nhận diện sai phim bộ mới ra Tập 1 thành Phim Lẻ
    const isDefinitelySeries = isExplicitSeriesType || isMultiTotal || isOngoingSeriesEpisode || hasSeriesCategory;

    const isSingleMovie = Boolean(meta && !isDefinitelySeries && (
        rawType === 'single' ||
        rawType === 'movie' ||
        meta.chieu_rap === true ||
        meta.is_cinema === true ||
        epTotal === '1' ||
        epTotal === '01' ||
        epCurrent.includes('full') ||
        epCurrent.includes('chiếu rạp') ||
        catList.some(c => c.includes('chiếu rạp') || c.includes('phim lẻ'))
    ));

    const { cleanEp, variant, isExplicitVariant, serverIndex } = parseWatchParams(
        rawEpisode,
        rawVariant,
        queryServer,
        queryVersion,
        movieEpisodes
    );

    // ==========================================
    // 🚀 301 PERMANENT REDIRECTS: CHUẨN HÓA SLUG PHIM LẺ VS PHIM BỘ
    // ==========================================
    const variantSuffix = (isExplicitVariant && variant !== 'vietsub') ? `-${variant}` : '';
    const qs = req.query.server ? `?server=${parseInt(req.query.server, 10)}` : '';

    if (isSingleMovie) {
        // Phim Lẻ: Định dạng URL chuẩn Top 1 Google là /xem-phim/:slug/full (hoặc /full-:variant)
        const targetSinglePath = `/xem-phim/${slug}/full${variantSuffix}`;
        const currentReqPath = req.path.toLowerCase().replace(/\/+$/, '');

        // Nếu truy cập /xem-phim/:slug (thiếu /full) hoặc truy cập các đuôi cũ: /tap-1, /tap-01, /tap-full...
        const isLegacySingleUrl = !rawEpisode ||
            /^tap-0*1(-.*)?$/i.test(rawEpisode) ||
            /^tap-full(-.*)?$/i.test(rawEpisode) ||
            rawEpisode === '1' ||
            rawEpisode === '01' ||
            (rawEpisode !== 'full' && !rawEpisode.startsWith('full-') && !isExplicitVariant);

        if (isLegacySingleUrl || currentReqPath !== targetSinglePath.toLowerCase()) {
            return res.redirect(301, `${targetSinglePath}${qs}`);
        }
    } else {
        // Phim Bộ: Chặn URL rác (.html, tap-tap-10, tap-01, số tập trần, thiếu tập) -> 301 về canonical duy nhất
        const rawEpLower = String(rawEpisode || '').toLowerCase();
        if (rawEpLower.endsWith('.html')) {
            const legacySlug = String(req.query.slug || '').trim().toLowerCase();
            if (legacySlug && /^[a-z0-9-]+$/.test(legacySlug)) {
                return res.redirect(301, `/phim/${encodeURIComponent(legacySlug)}`);
            }
            return res.redirect(301, `/xem-phim/${slug}/tap-1${variantSuffix}${qs}`);
        }
        const seriesKnownVariants = ['thuyet-minh', 'long-tieng', 'vietsub', 'song-ngu', 'ban-cam', 'raw'];
        const rawSeriesEpForRedirect = cleanEp || '1';
        const normalizedSeriesEpForRedirect = /^\d+$/.test(rawSeriesEpForRedirect)
            ? String(parseInt(rawSeriesEpForRedirect, 10))
            : rawSeriesEpForRedirect.toLowerCase();
        const targetSeriesPath = `/xem-phim/${slug}/tap-${normalizedSeriesEpForRedirect}${variantSuffix}`;
        const currentReqPath = req.path.toLowerCase().replace(/\/+$/, '');
        if (
            !rawEpisode ||
            /^tap-tap-/i.test(rawEpisode) ||
            /^tap-0\d/i.test(rawEpisode) ||
            /^\d+$/.test(rawEpisode) ||
            (normalizedSeriesEpForRedirect !== 'full' && !rawVariant && currentReqPath !== targetSeriesPath.toLowerCase() && !seriesKnownVariants.includes(rawEpLower))
        ) {
            if (currentReqPath !== targetSeriesPath.toLowerCase()) {
                return res.redirect(301, `${targetSeriesPath}${qs}`);
            }
        }
    }

    let epLabel = '';
    const epNumber = cleanEp || (isSingleMovie ? 'full' : '1');
    if (isSingleMovie) {
        epLabel = 'Bản Full';
    } else if (cleanEp) {
        epLabel = cleanEp.toLowerCase() === 'full' ? 'Bản Full' : `Tập ${cleanEp}`;
    } else {
        epLabel = 'Tập 1';
    }

    if (meta) {
        // Dynamic SEO Branding theo từng biến thể ngôn ngữ và server phát
        let variantBadge = '';
        let variantDescText = '';
        let subtitleSchema = null;
        let audioSchema = null;

        if (variant === 'song-ngu') {
            variantBadge = '[Song Ngữ]';
            variantDescText = 'phụ đề kép Song Ngữ chất lượng cao';
            subtitleSchema = { "@type": "Text", "name": "Phụ đề Song Ngữ" };
        } else if (variant === 'thuyet-minh') {
            variantBadge = '[Thuyết Minh]';
            variantDescText = 'bản Thuyết Minh tiếng Việt giọng đọc rõ nét, âm thanh sống động';
            audioSchema = { "@type": "AudioObject", "name": "Thuyết Minh Tiếng Việt" };
        } else if (variant === 'long-tieng') {
            variantBadge = '[Lồng Tiếng]';
            variantDescText = 'bản Lồng Tiếng tiếng Việt trọn bộ âm thanh nổi sắc nét';
            audioSchema = { "@type": "AudioObject", "name": "Lồng Tiếng Tiếng Việt" };
        } else if (variant === 'ban-cam') {
            variantBadge = '[Bản Cam]';
            variantDescText = 'bản chiếu sớm kèm phụ đề tiếng Việt';
        } else if (isExplicitVariant || variant === 'vietsub') {
            variantBadge = '[Vietsub]';
            variantDescText = 'phụ đề Vietsub tiếng Việt chuẩn, dịch sát nghĩa';
            subtitleSchema = { "@type": "Text", "name": "Phụ đề Tiếng Việt (Vietsub)" };
        }

        const cleanYear = sanitizeSeoYear(meta.year, currentYear);
        const { name: cleanName, originParen } = buildDistinctMovieNamePair(meta.name || slug, meta.origin_name);
        const cleanNameNoPhim = cleanName.replace(/^phim\s+/i, '').trim() || cleanName;
        const watchNameWithYear = normalizeTitleWithYear(cleanName, cleanYear);

        // Tạo Title tối ưu CTR chuẩn SEO Top 1 Google (<= 65 ký tự, 0 khoảng trắng kép, 0 lặp Full HD)
        const watchTitleCandidates = isSingleMovie
            ? [
                `Xem Phim ${watchNameWithYear} Bản Full HD ${variantBadge} - APhim`,
                `Xem Phim ${cleanName} Bản Full ${variantBadge} - APhim`,
                `Phim ${cleanNameNoPhim} Full HD ${variantBadge} - APhim`,
                `Xem Phim ${cleanName} Full HD - APhim`
            ]
            : [
                `Xem Phim ${cleanName} ${epLabel} ${variantBadge} Full HD - APhim`,
                `Xem Phim ${cleanName} ${epLabel} ${variantBadge} - APhim`,
                `Phim ${cleanNameNoPhim} ${epLabel} ${variantBadge} - APhim`,
                `Xem Phim ${cleanName} ${epLabel} - APhim`
            ];
        const title = formatSeoTitle(
            watchTitleCandidates.find(c => c.replace(/\s+/g, ' ').trim().length <= 65) || watchTitleCandidates[watchTitleCandidates.length - 1],
            65
        );

        const rawWatchDesc = isSingleMovie
            ? `Xem phim ${cleanName}${originParen} (${cleanYear}) bản Full HD ${variantDescText || 'Vietsub Thuyết Minh'}. Phim lẻ chiếu rạp tốc độ cao không giật lag tại APhim.`
            : `Xem phim ${cleanName}${originParen} ${epLabel} (${cleanYear}) Full HD ${variantDescText || 'Vietsub Thuyết Minh'} tốc độ cao, cập nhật tập mới nhanh nhất tại APhim.`;
        const metaDescription = formatMetaDescription(rawWatchDesc, 155);
        const ogImage = normalizeSeoImageUrl(meta.thumb_url || meta.poster_url) || 'https://aphim.store/android-chrome-512x512.png';

        const seoRating = getSeoRating(meta, slug);
        const metaKeywords = trendsControl.buildTrendingSeoKeywords({
            limit: 12,
            movieName: cleanName,
            originName: originParen ? originParen.slice(2, -1) : '',
            category: Array.isArray(meta.category) ? meta.category[0] : '',
            country: Array.isArray(meta.country) ? meta.country[0] : '',
            year: cleanYear,
            baseKeywords: [
                `${cleanName} ${isSingleMovie ? 'Bản Full HD' : `Tập ${epNumber === 'full' ? '1' : epNumber}`}`,
                `${cleanName} ${variant === 'thuyet-minh' ? 'Thuyết Minh' : variant === 'long-tieng' ? 'Lồng Tiếng' : variant === 'song-ngu' ? 'Song Ngữ' : 'Vietsub'}`
            ]
        });

        if (isWatchCatalogFallback) {
            clearPublicEdgeCache(res);
        }
        // Smart Canonical URL: Tuyệt đối chính xác theo Phim Lẻ (/full) vs Phim Bộ (/tap-:ep, chuẩn hóa bỏ số 0 ở đầu tap-01 -> tap-1)
        let canonicalUrl = `https://aphim.store/xem-phim/${slug}/full${variantSuffix}`;
        if (!isSingleMovie) {
            const rawSeriesEp = cleanEp || '1';
            const normalizedSeriesEp = /^\d+$/.test(rawSeriesEp) ? String(parseInt(rawSeriesEp, 10)) : rawSeriesEp.toLowerCase();
            canonicalUrl = `https://aphim.store/xem-phim/${slug}/tap-${normalizedSeriesEp}${variantSuffix}`;
        }

        const cleanWatchCats = Array.isArray(meta.category) ? meta.category.map(c => decodeHtmlEntitiesForSeo(c)).filter(Boolean) : [];
        const cleanWatchActors = Array.isArray(meta.actor) ? meta.actor.map(a => decodeHtmlEntitiesForSeo(a)).filter(Boolean) : [];
        const cleanWatchDirectors = Array.isArray(meta.director) ? meta.director.map(d => decodeHtmlEntitiesForSeo(d)).filter(Boolean) : [];
        const mainCategory = isSingleMovie ? 'Phim Lẻ' : (cleanWatchCats[0] || 'Phim Bộ');
        const mainCategoryUrl = isSingleMovie
            ? 'https://aphim.store/phim-le'
            : (findCategorySlugByName(mainCategory) ? `https://aphim.store/the-loai/${encodeURIComponent(findCategorySlugByName(mainCategory))}` : 'https://aphim.store/phim-bo');

        const videoThumbnails = [normalizeSeoImageUrl(meta.thumb_url), normalizeSeoImageUrl(meta.poster_url)].filter(Boolean);
        if (!videoThumbnails.length) videoThumbnails.push('https://aphim.store/android-chrome-512x512.png');

        // Chuẩn hóa uploadDate theo ISO 8601 kèm múi giờ +07:00 (chuẩn Google Video Search)
        const uploadDate = (() => {
            let dateObj = meta.modified?.time ? new Date(meta.modified.time) : new Date(`${cleanYear}-01-01T00:00:00+07:00`);
            if (isNaN(dateObj.getTime())) dateObj = new Date();
            const pad = n => String(n).padStart(2, '0');
            return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}:${pad(dateObj.getSeconds())}+07:00`;
        })();

        let videoDuration = undefined;
        if (meta.time) {
            const mins = parseInt(String(meta.time).replace(/[^0-9]/g, ''), 10);
            if (!isNaN(mins) && mins > 0) videoDuration = `PT${mins}M`;
        }

        const videoObject = {
            "@type": "VideoObject",
            "name": title,
            "description": metaDescription,
            "thumbnailUrl": videoThumbnails,
            "uploadDate": uploadDate,
            "embedUrl": canonicalUrl,
            "inLanguage": "vi"
        };

        if (videoDuration) videoObject.duration = videoDuration;
        if (subtitleSchema) videoObject.subtitle = subtitleSchema;
        if (audioSchema) videoObject.audio = audioSchema;

        // Phân tách Schema chuyên sâu: Phim Lẻ dùng Movie + VideoObject; Phim Bộ dùng TVEpisode + VideoObject
        const mainSchemaItem = isSingleMovie
            ? {
                "@type": "Movie",
                "name": cleanName,
                "alternateName": originParen ? originParen.slice(2, -1) : undefined,
                "description": metaDescription,
                "image": videoThumbnails,
                "dateCreated": `${cleanYear}-01-01T00:00:00Z`,
                "genre": cleanWatchCats,
                "director": cleanWatchDirectors.length ? cleanWatchDirectors.map(d => ({ "@type": "Person", "name": d })) : undefined,
                "actor": cleanWatchActors.length ? cleanWatchActors.map(a => ({ "@type": "Person", "name": a })) : undefined,
                "aggregateRating": {
                    "@type": "AggregateRating",
                    "ratingValue": seoRating.ratingValue,
                    "bestRating": "10",
                    "worstRating": "1",
                    "ratingCount": seoRating.ratingCount
                }
            }
            : {
                "@type": "TVEpisode",
                "name": `${cleanName} - ${epLabel}`,
                "episodeNumber": epNumber === 'full' ? '1' : epNumber,
                "description": metaDescription,
                "partOfSeries": {
                    "@type": "TVSeries",
                    "name": cleanName,
                    "url": `https://aphim.store/phim/${slug}`,
                    "aggregateRating": {
                        "@type": "AggregateRating",
                        "ratingValue": seoRating.ratingValue,
                        "bestRating": "10",
                        "worstRating": "1",
                        "ratingCount": seoRating.ratingCount
                    }
                }
            };

        const schemaData = {
            "@context": "https://schema.org",
            "@graph": [
                mainSchemaItem,
                videoObject,
                {
                    "@type": "BreadcrumbList",
                    "itemListElement": [
                        {
                            "@type": "ListItem",
                            "position": 1,
                            "name": "Trang Chủ",
                            "item": "https://aphim.store/"
                        },
                        {
                            "@type": "ListItem",
                            "position": 2,
                            "name": mainCategory,
                            "item": mainCategoryUrl
                        },
                        {
                            "@type": "ListItem",
                            "position": 3,
                            "name": cleanName,
                            "item": `https://aphim.store/phim/${slug}`
                        },
                        {
                            "@type": "ListItem",
                            "position": 4,
                            "name": isSingleMovie ? `Xem Phim Bản Full HD ${variantBadge}`.trim() : `Xem Phim ${epLabel} ${variantBadge}`.trim(),
                            "item": canonicalUrl
                        }
                    ]
                }
            ]
        };

        // Tối ưu hóa dung lượng HTML: Tách movie và episodes để không bị JSON stringify 2 lần
        const movieWithoutEpisodes = { ...meta };
        delete movieWithoutEpisodes.episodes;
        if (movieWithoutEpisodes.poster_url) movieWithoutEpisodes.poster_url = normalizeSeoImageUrl(movieWithoutEpisodes.poster_url);
        if (movieWithoutEpisodes.thumb_url) movieWithoutEpisodes.thumb_url = normalizeSeoImageUrl(movieWithoutEpisodes.thumb_url);

        const sanitizedEpisodes = (movieEpisodes || []).map(server => {
            const isSofaSrv = Boolean(server.is_sofaflix || server.source_tag === 'SofaFlix' || /sofaflix/i.test(`${server.server_name || ''} ${server.original_server_name || ''}`));
            const isPreferEmbedSrv = Boolean(server.prefer_embed === true);
            return {
                server_name: server.server_name,
                original_server_name: server.original_server_name || server.server_name,
                ...(isSofaSrv ? { is_sofaflix: true, source_tag: server.source_tag || 'SofaFlix' } : {}),
                ...(isPreferEmbedSrv ? { prefer_embed: true } : {}),
                ...(server.is_4k ? { is_4k: true } : {}),
                ...(server.is_admin_default ? { is_admin_default: true } : {}),
                ...(server.is_custom ? { is_custom: true } : {}),
                has_hardsub: Boolean(server.has_hardsub),
                has_vietsub: Boolean(server.has_vietsub),
                subtitle_status: server.subtitle_status || (server.has_hardsub ? 'hardsub' : 'unverified'),
                server_data: (server.server_data || []).map(ep => ({
                    name: isSingleMovie && (ep.name === '1' || ep.slug === '1' || ep.slug === 'tap-1' || ep.slug === 'tap-full' || ep.slug === 'tap-01' || ep.name === '01') ? 'Full' : ep.name,
                    slug: isSingleMovie && (ep.slug === '1' || ep.slug === 'tap-1' || ep.slug === 'tap-full' || ep.slug === 'tap-01' || ep.slug === '01' || ep.name === '1' || ep.name === 'Full') ? 'full' : ep.slug,
                    link_m3u8: ep.link_m3u8 || '',
                    link_embed: ep.link_embed || '',
                    ...(isPreferEmbedSrv || ep.prefer_embed === true ? { prefer_embed: true } : {}),
                    ...(ep.episode_id ? { episode_id: String(ep.episode_id).trim() } : {}),
                    subtitles: ep.subtitles || [],
                    has_hardsub: Boolean(ep.has_hardsub),
                    has_vietsub: ep.has_vietsub === true,
                    subtitle_status: ep.subtitle_status || (ep.has_hardsub ? 'hardsub' : ((Array.isArray(ep.subtitles) && ep.subtitles.length > 0) ? 'vtt' : 'unverified'))
                }))
            };
        });

        // ⚡ Tính toán primaryStreamOrigin (cho <link rel="preconnect">) và ssrMergedComplete (báo client đã có Tier 0/1 chưa)
        let primaryStreamOrigin = '';
        try {
            const activeSrvIdx = (typeof serverIndex === 'number' && serverIndex >= 0 && serverIndex < sanitizedEpisodes.length) ? serverIndex : 0;
            const activeSrv = sanitizedEpisodes[activeSrvIdx] || sanitizedEpisodes[0] || null;
            const activeEp = findMatchingEpisode(activeSrv?.server_data, cleanEp) || activeSrv?.server_data?.[0] || null;
            const rawM3u8 = unwrapProxyTargetUrl(activeEp?.link_m3u8 || '');
            const rawEmbed = unwrapProxyTargetUrl(activeEp?.link_embed || '');
            if (/^https:\/\//i.test(rawM3u8)) {
                const parsedM3u8 = new URL(rawM3u8);
                if (!/aphim\.(?:store|io\.vn)$/i.test(parsedM3u8.hostname)) {
                    primaryStreamOrigin = parsedM3u8.origin;
                }
            } else if (/streamvsmov\.com|vsmov\.com/i.test(rawEmbed)) {
                primaryStreamOrigin = 'https://p25.streamvsmov.com';
            } else if (/^https:\/\//i.test(rawEmbed)) {
                const parsedEmbed = new URL(rawEmbed);
                if (!/aphim\.(?:store|io\.vn)$/i.test(parsedEmbed.hostname)) {
                    primaryStreamOrigin = parsedEmbed.origin;
                }
            }
        } catch (_) {}

        const ssrMergedComplete = Boolean(
            meta.is_custom ||
            sanitizedEpisodes.some(s => streamRanker.getServerSpeedTier(s) <= 1)
        );

        // ⚡ IndexNow: Đưa vào hàng đợi micro-batch không chặn request
        queueUrlsForIndexNow([canonicalUrl]);
        const watchUpdatedIso = new Date(Date.now() + 7 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, '+07:00');
        res.setHeader('Last-Modified', new Date().toUTCString());
        setEarlyHintsLinks(res, ['https://p25.streamvsmov.com', primaryStreamOrigin]);
        videoObject.dateModified = watchUpdatedIso;
        mainSchemaItem.dateModified = watchUpdatedIso;

        return res.render('watch', {
            slug: slug,
            episodeParam: rawEpisode || (isSingleMovie ? 'full' : 'tap-1'),
            activeVariant: variant,
            requestedServerIndex: serverIndex,
            movie: movieWithoutEpisodes,
            episodes: sanitizedEpisodes,
            primaryStreamOrigin: primaryStreamOrigin,
            ssrMergedComplete: ssrMergedComplete,
            isSingleMovie: isSingleMovie,
            title: title,
            metaDescription: metaDescription,
            metaKeywords: metaKeywords,
            ogImage: ogImage,
            ogType: isSingleMovie ? 'video.movie' : 'video.tv_show',
            canonicalUrl: canonicalUrl,
            seoUpdatedIso: watchUpdatedIso,
            relatedMovies: getRelatedSeoMovies(slug, 12),
            schemaData: schemaData
        });
    }

    clearPublicEdgeCache(res);
    res.setHeader('X-Robots-Tag', 'noindex, follow');
    res.status(404);
    const formattedName = slug ? slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : 'Không Tìm Thấy';
    const fallbackIsSingle = true;
    res.render('watch', {
        slug: slug,
        episodeParam: rawEpisode || 'full',
        activeVariant: variant,
        requestedServerIndex: serverIndex,
        movie: null,
        episodes: [],
        primaryStreamOrigin: '',
        ssrMergedComplete: false,
        noindex: true,
        robotsMeta: 'noindex, follow',
        relatedMovies: getRelatedSeoMovies(slug, 12),
        isSingleMovie: fallbackIsSingle,
        title: formatSeoTitle(`Xem Phim ${formattedName} - Không Tìm Thấy - APhim`, 65),
        metaDescription: formatMetaDescription(`Xem phim ${formattedName} Vietsub Thuyết Minh mới nhất Full HD mượt mà trên APhim.`, 155),
        metaKeywords: trendsControl.buildTrendingSeoKeywords({ movieName: formattedName, limit: 8 }),
        canonicalUrl: `https://aphim.store/xem-phim/${slug}/full`
    });
});

// ==========================================
// 🚀 CLEAN DIRECTORY TAXONOMY URLS, VIRAL TOPIC HUBS, RELEASE YEARS & A–Z INDEX
// ==========================================
const CLEAN_LIST_SLUGS = new Set([
    'phim-bo', 'phim-le', 'phim-chieu-rap', 'phim-moi-cap-nhat', 'phim-hot',
    'phim-thuyet-minh', 'phim-long-tieng', 'phim-vietsub', 'hoat-hinh', 'tv-shows',
    'phim-bo-dang-chieu', 'phim-bo-da-xong', 'phim-sap-chieu', 'subteam', 'phim-song-ngu'
]);

const CLEAN_LIST_DIRECT_ROUTES = [
    '/phim-bo', '/phim-le', '/phim-chieu-rap', '/phim-moi-cap-nhat', '/phim-hot',
    '/phim-thuyet-minh', '/phim-long-tieng', '/phim-vietsub', '/hoat-hinh', '/tv-shows',
    '/phim-bo-dang-chieu', '/phim-bo-da-xong', '/phim-sap-chieu', '/subteam'
];

function resolveCleanListSlug(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean) return '';
    if (clean === 'phim-moi') return 'phim-moi-cap-nhat';
    if (clean === 'truyen-hinh') return 'tv-shows';
    if (clean === 'phim-chieu') return 'phim-chieu-rap';
    return CLEAN_LIST_SLUGS.has(clean) ? clean : '';
}

function buildPaginatedCanonical(basePath, page) {
    const cleanPath = basePath.startsWith('/') ? basePath : `/${basePath}`;
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    return `https://aphim.store${cleanPath}${safePage > 1 ? `?page=${safePage}` : ''}`;
}

function getListHeading(listType, currentYear) {
    switch (listType) {
        case 'phim-bo': return `Phim Bộ Mới Nhất ${currentYear}`;
        case 'phim-le': return `Phim Lẻ Chiếu Rạp Mới Nhất ${currentYear}`;
        case 'phim-moi-cap-nhat': return `Phim Mới Cập Nhật ${currentYear}`;
        case 'hoat-hinh': return `Phim Hoạt Hình Anime Mới Nhất ${currentYear}`;
        case 'tv-shows': return `TV Shows & Chương Trình Truyền Hình ${currentYear}`;
        case 'phim-chieu-rap': return `Phim Chiếu Rạp Mới Nhất ${currentYear}`;
        case 'phim-thuyet-minh': return `Phim Thuyết Minh Tiếng Việt Hay Nhất ${currentYear}`;
        case 'phim-long-tieng': return `Phim Lồng Tiếng Hay Nhất ${currentYear}`;
        case 'phim-vietsub': return `Phim Vietsub Mới Nhất ${currentYear}`;
        case 'phim-hot': return `Phim Hot Thịnh Hành Nhất ${currentYear}`;
        case 'phim-song-ngu': return 'Phim Song Ngữ Chất Lượng Cao';
        case 'phim-bo-dang-chieu': return `Phim Bộ Đang Chiếu Mới Nhất ${currentYear}`;
        case 'phim-bo-da-xong': return `Phim Bộ Đã Hoàn Thành Trọn Bộ ${currentYear}`;
        case 'phim-sap-chieu': return `Phim Sắp Chiếu Mới Nhất ${currentYear}`;
        case 'subteam': return `Phim Subteam Vietsub Tuyển Chọn ${currentYear}`;
        default: return `Tất Cả Phim Mới Cập Nhật ${currentYear}`;
    }
}

const NON_INDEXABLE_LIST_QUERY_PARAMS = new Set([
    'country', 'year', 'lang', 'status', 'sort', 'q', 'keyword', 'list', 'type', 'category'
]);

function hasNonIndexableListFilter(query) {
    if (!query || typeof query !== 'object') return false;
    for (const key of Object.keys(query)) {
        if (NON_INDEXABLE_LIST_QUERY_PARAMS.has(String(key).toLowerCase())) {
            return true;
        }
    }
    return false;
}

async function renderListDirectory(req, res, listType, canonicalBasePath) {
    setPublicEdgeCache(res, { browserSec: 300, edgeSec: 900, swrSec: 3600 });
    setEarlyHintsLinks(res);
    const hasFilterQuery = hasNonIndexableListFilter(req.query);
    if (hasFilterQuery) {
        res.setHeader('X-Robots-Tag', 'noindex, follow');
    }
    const currentYear = Math.max(2026, new Date().getFullYear());
    const safeListType = listType || 'phim-moi-cap-nhat';
    const isSongNgu = safeListType === 'phim-song-ngu';
    const reqPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const ssrLimit = isSongNgu ? 16 : 24;
    const ssrData = await getSsrListingData({
        listType: safeListType,
        page: reqPage,
        limit: ssrLimit
    });
    const ssrMovies = ssrData.items || [];
    const listTitle = getListHeading(listType, currentYear);
    const canonicalUrl = buildPaginatedCanonical(canonicalBasePath, reqPage);
    const pageSuffix = reqPage > 1 ? ` - Trang ${reqPage}` : '';
    const pageTitle = isSongNgu
        ? formatSeoTitle(`Phim Song Ngữ Anh Việt Hay Nhất ${currentYear} Full HD${pageSuffix} - APhim`, 65)
        : (listType === 'phim-vietsub'
            ? formatSeoTitle(`${listTitle} Full HD${pageSuffix} - APhim`, 65)
            : formatSeoTitle(`${listTitle} Vietsub Full HD${pageSuffix} - APhim`, 65));
    const pageDesc = isSongNgu
        ? formatMetaDescription(`Tuyển tập phim song ngữ Anh - Việt, Hàn - Việt, Trung - Việt Full HD phụ đề kép Vietsub Thuyết Minh cập nhật mỗi ngày tại APhim.`, 155)
        : formatMetaDescription(`Xem danh sách ${listTitle.toLowerCase()} Vietsub, Thuyết Minh, Lồng Tiếng, Song Ngữ 4K Full HD cập nhật liên tục mỗi ngày tại APhim.`, 155);
    const pageKeywords = trendsControl.buildTrendingSeoKeywords({
        limit: 12,
        year: currentYear,
        baseKeywords: isSongNgu
            ? ['phim song ngữ', 'phim phụ đề kép', 'phim song ngữ Anh Việt', 'phim học tiếng Anh Full HD']
            : [listTitle, `${listTitle} Vietsub`, `${listTitle} Thuyết Minh`]
    });

    return res.render('danh-sach', {
        title: pageTitle,
        metaDescription: pageDesc,
        metaKeywords: pageKeywords,
        canonicalUrl: canonicalUrl,
        ...(hasFilterQuery ? { noindex: true, robotsMeta: 'noindex, follow' } : {}),
        activePage: isSongNgu ? 'phim-song-ngu' : safeListType,
        listTitle: listTitle,
        listType: safeListType,
        seoRouteContext: { list: safeListType, page: reqPage },
        ssrMovies: ssrMovies,
        ssrPagination: ssrData.pagination,
        ssrPage: ssrData.pagination?.currentPage || reqPage,
        schemaData: {
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            "name": pageTitle,
            "description": pageDesc,
            "url": canonicalUrl,
            "inLanguage": "vi-VN",
            "mainEntity": {
                "@type": "ItemList",
                "numberOfItems": ssrMovies.length,
                "itemListElement": ssrMovies.slice(0, 24).map((m, idx) => ({
                    "@type": "ListItem",
                    "position": idx + 1,
                    "name": m.name,
                    "url": `https://aphim.store/phim/${m.slug}`
                }))
            }
        }
    });
}

// 3. Clean Directory List Routes (HTTP 200 trực tiếp — KHÔNG 301 ngược!)
app.get(CLEAN_LIST_DIRECT_ROUTES, async (req, res) => {
    const slug = req.path.replace(/^\/+|\/+$/g, '').toLowerCase();
    return renderListDirectory(req, res, slug, `/${slug}`);
});

// 3.1 Phim Song Ngữ Dedicated Page: /phim-song-ngu
app.get('/phim-song-ngu', async (req, res) => {
    return renderListDirectory(req, res, 'phim-song-ngu', '/phim-song-ngu');
});

// 3.2 Legacy /danh-sach/:slug -> Single-hop 301 trực tiếp tới Clean URL
app.get('/danh-sach/:slug', (req, res) => {
    const rawSlug = String(req.params.slug || '').trim().toLowerCase();
    const mapped = resolveCleanListSlug(rawSlug);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const suffix = page > 1 ? `?page=${page}` : '';
    if (mapped) {
        return res.redirect(301, `/${mapped}${suffix}`);
    }
    return res.redirect(301, `/danh-sach${suffix}`);
});

// 3.3 /danh-sach & /tat-ca: 301 nếu có ?list=<mapped>, HTTP 200 sạch khi không có ?list
app.get(['/danh-sach', '/tat-ca'], async (req, res) => {
    const rawListType = String(req.query.list || req.query.type || '').trim().toLowerCase();
    const mapped = resolveCleanListSlug(rawListType);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    if (mapped) {
        return res.redirect(301, `/${mapped}${page > 1 ? `?page=${page}` : ''}`);
    }
    return renderListDirectory(req, res, '', '/danh-sach');
});

// 3.4 Legacy Alias 301 Redirects (Single-hop -> Clean URLs, ZERO loops!)
app.get(['/phim', '/xem-phim'], (req, res) => res.redirect(301, '/danh-sach'));
app.get('/phim-moi', (req, res) => res.redirect(301, '/phim-moi-cap-nhat'));
app.get('/truyen-hinh', (req, res) => res.redirect(301, '/tv-shows'));
app.get('/phim-chieu', (req, res) => res.redirect(301, '/phim-chieu-rap'));
app.get('/thuvi', (req, res) => res.redirect(301, '/profile?tab=favorites'));
app.get('/mua-vip', (req, res) => res.redirect(301, '/profile?tab=shop'));
app.get(['/dien-vien', '/dang-chieu', '/lich-chieu', '/ghep-phim'], (req, res) => res.redirect(301, '/danh-sach'));

// 3.5 Account & Profile Routes: /profile, /tai-khoan, /tai-khoan/:tab
const ALLOWED_PROFILE_TABS = new Set(['account', 'shop', 'favorites', 'history', 'watchlist', 'cinema', 'achievements', 'settings', 'notifications', 'password', 'matkhau']);
app.get(['/profile', '/tai-khoan', '/tai-khoan/:tab'], (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    let rawTab = String(req.params.tab || req.query.tab || 'account').trim().toLowerCase();
    if (rawTab === 'lich-su') rawTab = 'history';
    else if (rawTab === 'yeu-thich') rawTab = 'favorites';
    else if (rawTab === 'cua-hang') rawTab = 'shop';
    else if (rawTab === 'thong-bao') rawTab = 'notifications';
    else if (rawTab === 'thanh-tuu') rawTab = 'achievements';
    else if (rawTab === 'cai-dat') rawTab = 'settings';
    else if (rawTab === 'rap-phim') rawTab = 'cinema';
    else if (rawTab === 'xem-sau') rawTab = 'watchlist';
    const tab = ALLOWED_PROFILE_TABS.has(rawTab) ? rawTab : 'account';
    res.render('profile', {
        title: formatSeoTitle('Quản Lý Tài Khoản Thành Viên - APhim', 65),
        metaDescription: formatMetaDescription('Quản lý thông tin tài khoản, danh sách phim yêu thích, lịch sử xem và cài đặt cá nhân tại APhim.', 155),
        canonicalUrl: 'https://aphim.store/profile',
        noindex: true,
        robotsMeta: 'noindex, nofollow',
        activeTab: tab,
        pageType: 'profile',
        activePage: 'profile',
        isProfilePage: true
    });
});

// 4. Search Clean Route: /search (và alias /tim-kiem) — noindex cho cả trang tìm kiếm rỗng và có từ khóa
app.get('/tim-kiem', (req, res) => {
    const qStr = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
    res.redirect(301, `/search${qStr}`);
});

app.get('/search', async (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, follow');
    setPublicEdgeCache(res, { browserSec: 60, edgeSec: 300, swrSec: 600 });
    setEarlyHintsLinks(res);
    const keyword = decodeHtmlEntitiesForSeo(req.query.keyword || req.query.q || '').trim();
    const titleText = keyword ? `Tìm Kiếm Phim: ${keyword}` : 'Tìm Kiếm Phim Online Full HD';
    const ssrData = await getSsrListingData({ keyword, limit: keyword ? 24 : 16 });
    const ssrMovies = ssrData.items || [];
    res.render('search', {
        keyword: keyword,
        noindex: true,
        robotsMeta: 'noindex, follow',
        ssrMovies: ssrMovies,
        ssrPagination: ssrData.pagination,
        ssrPage: ssrData.pagination?.currentPage || 1,
        ssrIsSearchResult: Boolean(keyword && !ssrData.isFallback),
        title: formatSeoTitle(`${titleText} - APhim`, 65),
        metaDescription: formatMetaDescription(`Tìm kiếm và xem phim ${keyword || 'mới nhất'} Vietsub, Thuyết Minh chất lượng Full HD mượt mà tại APhim.`, 155),
        metaKeywords: trendsControl.buildTrendingSeoKeywords({ movieName: keyword, limit: 10 }),
        canonicalUrl: 'https://aphim.store/search'
    });
});

// 5. Category Clean Directory Routes: /the-loai & /the-loai/:slug (HTTP 200) + Legacy 301 /categories
async function renderCategoryDirectory(req, res, rawCatSlug) {
    setPublicEdgeCache(res, { browserSec: 300, edgeSec: 900, swrSec: 3600 });
    setEarlyHintsLinks(res);
    const hasFilterQuery = hasNonIndexableListFilter(req.query);
    if (hasFilterQuery) {
        res.setHeader('X-Robots-Tag', 'noindex, follow');
    }
    const currentYear = Math.max(2026, new Date().getFullYear());
    const catSlug = String(rawCatSlug || '').trim().toLowerCase();
    const extraCountry = String(req.query.country || '').trim().toLowerCase();
    const extraQuery = String(req.query.q || req.query.keyword || '').trim();
    const reqPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const catName = CATEGORY_NAMES_MAP[catSlug] || (catSlug ? catSlug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : '');
    const titleText = catName ? `Phim ${catName} Hay Nhất ${currentYear}` : `Khám Phá Thể Loại Phim Hay ${currentYear}`;
    const basePath = catSlug ? `/the-loai/${encodeURIComponent(catSlug)}` : '/the-loai';
    const canonicalUrl = buildPaginatedCanonical(basePath, reqPage);
    const ssrData = await getSsrListingData({ category: catSlug || 'chinh-kich', page: reqPage, limit: 24 });
    const ssrMovies = ssrData.items || [];
    const pageSuffix = reqPage > 1 ? ` - Trang ${reqPage}` : '';
    const pageTitle = formatSeoTitle(`${titleText} Vietsub Full HD${pageSuffix} - APhim`, 65);
    const pageDesc = formatMetaDescription(`Tổng hợp kho phim ${catName ? catName.toLowerCase() : 'đa dạng thể loại'} hay mới nhất ${currentYear} Vietsub, Thuyết Minh, Lồng Tiếng, Song Ngữ 4K siêu mượt tại APhim.`, 155);

    return res.render('categories', {
        title: pageTitle,
        metaDescription: pageDesc,
        metaKeywords: trendsControl.buildTrendingSeoKeywords({ category: catName, limit: 12, year: currentYear }),
        canonicalUrl: canonicalUrl,
        ...(hasFilterQuery ? { noindex: true, robotsMeta: 'noindex, follow' } : {}),
        categorySlug: catSlug,
        categoryHeading: titleText,
        seoRouteContext: { category: catSlug, country: extraCountry, keyword: extraQuery, page: reqPage },
        ssrMovies: ssrMovies,
        ssrPagination: ssrData.pagination,
        ssrPage: ssrData.pagination?.currentPage || reqPage,
        schemaData: {
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            "name": pageTitle,
            "description": pageDesc,
            "url": canonicalUrl,
            "inLanguage": "vi-VN",
            "mainEntity": {
                "@type": "ItemList",
                "numberOfItems": ssrMovies.length,
                "itemListElement": ssrMovies.slice(0, 24).map((m, idx) => ({
                    "@type": "ListItem",
                    "position": idx + 1,
                    "name": m.name,
                    "url": `https://aphim.store/phim/${m.slug}`
                }))
            }
        }
    });
}

app.get(['/the-loai', '/the-loai/:slug'], async (req, res) => {
    const rawSlug = String(req.params.slug || '').trim();
    const cleanSlug = rawSlug.toLowerCase();
    if (rawSlug && rawSlug !== cleanSlug) {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        return res.redirect(301, `/the-loai/${encodeURIComponent(cleanSlug)}${page > 1 ? `?page=${page}` : ''}`);
    }
    return renderCategoryDirectory(req, res, cleanSlug);
});

app.get('/categories', (req, res) => {
    const catSlug = String(req.query.category || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const keepParams = new URLSearchParams();
    if (page > 1) keepParams.set('page', String(page));
    if (req.query.country) keepParams.set('country', String(req.query.country).trim().toLowerCase());
    if (req.query.q) keepParams.set('q', String(req.query.q).trim());
    const qs = keepParams.toString();
    const target = catSlug ? `/the-loai/${encodeURIComponent(catSlug)}` : '/the-loai';
    return res.redirect(301, `${target}${qs ? `?${qs}` : ''}`);
});

// 6. Country Clean Directory Routes: /quoc-gia & /quoc-gia/:slug (HTTP 200) + Legacy 301 /phim-theo-quoc-gia
async function renderCountryDirectory(req, res, rawCountrySlug) {
    setPublicEdgeCache(res, { browserSec: 300, edgeSec: 900, swrSec: 3600 });
    setEarlyHintsLinks(res);
    const hasFilterQuery = hasNonIndexableListFilter(req.query);
    if (hasFilterQuery) {
        res.setHeader('X-Robots-Tag', 'noindex, follow');
    }
    const currentYear = Math.max(2026, new Date().getFullYear());
    const countrySlug = String(rawCountrySlug || '').trim().toLowerCase();
    const reqPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const countryName = COUNTRY_NAMES_MAP[countrySlug] || (countrySlug ? countrySlug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : '');
    const titleText = countryName ? `Phim ${countryName} Mới Nhất ${currentYear}` : `Phim Theo Quốc Gia Hay Nhất ${currentYear}`;
    const basePath = countrySlug ? `/quoc-gia/${encodeURIComponent(countrySlug)}` : '/quoc-gia';
    const canonicalUrl = buildPaginatedCanonical(basePath, reqPage);
    const ssrData = await getSsrListingData({ country: countrySlug || 'viet-nam', page: reqPage, limit: 24 });
    const ssrMovies = ssrData.items || [];
    const pageSuffix = reqPage > 1 ? ` - Trang ${reqPage}` : '';
    const pageTitle = formatSeoTitle(`${titleText} Vietsub Full HD${pageSuffix} - APhim`, 65);
    const pageDesc = formatMetaDescription(`Kho phim ${countryName || 'Hàn Quốc, Trung Quốc, Âu Mỹ, Việt Nam'} mới nhất ${currentYear} Vietsub, Thuyết Minh, Lồng Tiếng, Song Ngữ 4K tốc độ cao tại APhim.`, 155);

    return res.render('phim-theo-quoc-gia', {
        title: pageTitle,
        metaDescription: pageDesc,
        metaKeywords: trendsControl.buildTrendingSeoKeywords({ country: countryName, limit: 12, year: currentYear }),
        canonicalUrl: canonicalUrl,
        ...(hasFilterQuery ? { noindex: true, robotsMeta: 'noindex, follow' } : {}),
        countrySlug: countrySlug,
        countryHeading: titleText,
        seoRouteContext: { country: countrySlug, page: reqPage },
        ssrMovies: ssrMovies,
        ssrPagination: ssrData.pagination,
        ssrPage: ssrData.pagination?.currentPage || reqPage,
        schemaData: {
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            "name": pageTitle,
            "description": pageDesc,
            "url": canonicalUrl,
            "inLanguage": "vi-VN",
            "mainEntity": {
                "@type": "ItemList",
                "numberOfItems": ssrMovies.length,
                "itemListElement": ssrMovies.slice(0, 24).map((m, idx) => ({
                    "@type": "ListItem",
                    "position": idx + 1,
                    "name": m.name,
                    "url": `https://aphim.store/phim/${m.slug}`
                }))
            }
        }
    });
}

app.get(['/quoc-gia', '/quoc-gia/:slug'], async (req, res) => {
    const rawSlug = String(req.params.slug || '').trim();
    const cleanSlug = rawSlug.toLowerCase();
    if (rawSlug && rawSlug !== cleanSlug) {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        return res.redirect(301, `/quoc-gia/${encodeURIComponent(cleanSlug)}${page > 1 ? `?page=${page}` : ''}`);
    }
    return renderCountryDirectory(req, res, cleanSlug);
});

app.get('/phim-theo-quoc-gia', (req, res) => {
    const countrySlug = String(req.query.country || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const suffix = page > 1 ? `?page=${page}` : '';
    const target = countrySlug ? `/quoc-gia/${encodeURIComponent(countrySlug)}` : '/quoc-gia';
    return res.redirect(301, `${target}${suffix}`);
});

// 6.2 Release Year SEO Hub: /nam-phat-hanh & /nam-phat-hanh/:year (2000..2027 — Express 5 safe!)
const RELEASE_YEAR_MIN = 2000;
const RELEASE_YEAR_MAX = 2027;
const RELEASE_YEARS_LIST = Array.from({ length: RELEASE_YEAR_MAX - RELEASE_YEAR_MIN + 1 }, (_, i) => RELEASE_YEAR_MAX - i);

app.get(['/nam-phat-hanh', '/nam-phat-hanh/:year'], async (req, res) => {
    const rawYear = req.params.year !== undefined ? String(req.params.year).trim() : '';
    const hasExplicitYear = rawYear.length > 0;
    if (hasExplicitYear) {
        if (!/^\d{4}$/.test(rawYear)) {
            clearPublicEdgeCache(res);
            res.setHeader('X-Robots-Tag', 'noindex, follow');
            return res.status(404).render('nam-phat-hanh', {
                title: formatSeoTitle('Không Tìm Thấy Năm Phát Hành - APhim', 65),
                metaDescription: formatMetaDescription('Khám phá kho phim mới phát hành theo từng năm từ 2000 đến 2027 Full HD Vietsub, Thuyết Minh tại APhim.', 155),
                canonicalUrl: 'https://aphim.store/nam-phat-hanh',
                noindex: true,
                robotsMeta: 'noindex, follow',
                selectedYear: '',
                displayYear: 2026,
                yearsList: RELEASE_YEARS_LIST,
                yearHeading: 'Không Tìm Thấy Năm Phát Hành',
                yearIntro: 'Năm phát hành bạn tìm không hợp lệ. Vui lòng chọn năm phát hành từ 2000 đến 2027 bên dưới.',
                ssrMovies: [],
                ssrPagination: { currentPage: 1, totalPages: 1, totalItems: 0 },
                ssrPage: 1,
                seoRouteContext: { year: '' }
            });
        }
        const parsedY = parseInt(rawYear, 10);
        if (parsedY < RELEASE_YEAR_MIN || parsedY > RELEASE_YEAR_MAX) {
            clearPublicEdgeCache(res);
            res.setHeader('X-Robots-Tag', 'noindex, follow');
            return res.status(404).render('nam-phat-hanh', {
                title: formatSeoTitle(`Phim Năm ${rawYear} - Không Tìm Thấy - APhim`, 65),
                metaDescription: formatMetaDescription('Khám phá kho phim theo năm phát hành từ 2000 đến 2027 Full HD Vietsub, Thuyết Minh tại APhim.', 155),
                canonicalUrl: 'https://aphim.store/nam-phat-hanh',
                noindex: true,
                robotsMeta: 'noindex, follow',
                selectedYear: '',
                displayYear: 2026,
                yearsList: RELEASE_YEARS_LIST,
                yearHeading: `Không Có Dữ Liệu Phim Năm ${rawYear}`,
                yearIntro: 'APhim hiện lưu trữ tuyển tập phim phát hành từ năm 2000 đến 2027. Chọn năm bạn muốn khám phá ngay bên dưới.',
                ssrMovies: [],
                ssrPagination: { currentPage: 1, totalPages: 1, totalItems: 0 },
                ssrPage: 1,
                seoRouteContext: { year: '' }
            });
        }
    }

    setPublicEdgeCache(res, { browserSec: 300, edgeSec: 1800, swrSec: 7200 });
    const currentYear = Math.max(2026, new Date().getFullYear());
    const targetYear = hasExplicitYear ? parseInt(rawYear, 10) : currentYear;
    const reqPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const ssrData = await getSsrListingData({ year: String(targetYear), page: reqPage, limit: 24 });
    const ssrMovies = ssrData.items || [];
    const basePath = hasExplicitYear ? `/nam-phat-hanh/${targetYear}` : '/nam-phat-hanh';
    const canonicalUrl = buildPaginatedCanonical(basePath, reqPage);
    const pageSuffix = reqPage > 1 ? ` - Trang ${reqPage}` : '';
    const isUpcomingYear = targetYear >= 2027;
    const yearHeading = hasExplicitYear
        ? (isUpcomingYear ? `Phim Mới ${targetYear} & Phim Chiếu Rạp Sắp Ra Mắt ${targetYear}` : `Phim Mới ${targetYear} Hay Nhất Full HD`)
        : `Phim Theo Năm Phát Hành (${RELEASE_YEAR_MAX} – ${RELEASE_YEAR_MIN})`;
    const pageTitle = hasExplicitYear
        ? formatSeoTitle(`${isUpcomingYear ? `Phim Chiếu Rạp & Phim Mới ${targetYear}` : `Phim Mới ${targetYear} Hay Nhất`} Vietsub Full HD${pageSuffix} - APhim`, 65)
        : formatSeoTitle(`Phim Theo Năm Phát Hành 2027, 2026 Full HD${pageSuffix} - APhim`, 65);
    const pageDesc = hasExplicitYear
        ? formatMetaDescription(
            isUpcomingYear
                ? `Cập nhật sớm nhất danh sách phim mới ${targetYear}, phim chiếu rạp ${targetYear} bom tấn sắp ra mắt Vietsub, Thuyết Minh, Lồng Tiếng, Song Ngữ 4K tại APhim.`
                : `Tuyển tập phim mới ${targetYear} hay nhất gồm phim chiếu rạp, phim bộ, phim lẻ, anime ${targetYear} Vietsub, Thuyết Minh, Lồng Tiếng, Song Ngữ Full HD 4K tại APhim.`,
            155
        )
        : formatMetaDescription(`Khám phá kho phim online theo từng năm phát hành từ 2027, 2026 đến 2000. Phim mới, phim chiếu rạp Vietsub, Thuyết Minh, Song Ngữ 4K miễn phí tại APhim.`, 155);
    const yearIntro = hasExplicitYear
        ? (isUpcomingYear
            ? `Đón đầu danh sách phim mới ${targetYear} và các siêu phẩm phim chiếu rạp ${targetYear} đáng mong chờ nhất năm. APhim cập nhật liên tục lịch phát sóng, trailer và bản đẹp Full HD 4K Vietsub, Thuyết Minh, Lồng Tiếng & Song Ngữ sớm nhất ngay khi ra mắt.`
            : `Tổng hợp đầy đủ kho phim phát hành năm ${targetYear} hay nhất từ điện ảnh Hàn Quốc, Trung Quốc, Âu Mỹ, Nhật Bản đến phim Việt Nam chiếu rạp. Hỗ trợ xem mượt mà chuẩn Full HD 4K Vietsub, Thuyết Minh, Lồng Tiếng và Song Ngữ miễn phí tại APhim.`)
        : `Tra cứu nhanh kho phim đồ sộ theo từng năm phát hành từ bom tấn phim mới 2026, phim chiếu rạp 2027 sắp ra mắt cho đến những kiệt tác điện ảnh kinh điển giai đoạn 2000–2025.`;

    const breadcrumbItems = [
        { "@type": "ListItem", "position": 1, "name": "Trang Chủ", "item": "https://aphim.store/" },
        { "@type": "ListItem", "position": 2, "name": "Năm Phát Hành", "item": "https://aphim.store/nam-phat-hanh" }
    ];
    if (hasExplicitYear) {
        breadcrumbItems.push({ "@type": "ListItem", "position": 3, "name": `Phim Năm ${targetYear}`, "item": canonicalUrl });
    }

    return res.render('nam-phat-hanh', {
        title: pageTitle,
        metaDescription: pageDesc,
        metaKeywords: trendsControl.buildTrendingSeoKeywords({
            limit: 12,
            year: targetYear,
            baseKeywords: [`phim mới ${targetYear}`, `phim chiếu rạp ${targetYear}`, `phim hay ${targetYear}`, `phim bộ ${targetYear}`]
        }),
        canonicalUrl,
        selectedYear: hasExplicitYear ? String(targetYear) : '',
        displayYear: targetYear,
        yearsList: RELEASE_YEARS_LIST,
        yearHeading,
        yearIntro,
        ssrMovies,
        ssrPagination: ssrData.pagination,
        ssrPage: ssrData.pagination?.currentPage || reqPage,
        seoRouteContext: { year: hasExplicitYear ? String(targetYear) : '', page: reqPage },
        schemaData: {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "CollectionPage",
                    "name": pageTitle,
                    "description": pageDesc,
                    "url": canonicalUrl,
                    "inLanguage": "vi-VN",
                    "mainEntity": {
                        "@type": "ItemList",
                        "numberOfItems": ssrMovies.length,
                        "itemListElement": ssrMovies.slice(0, 24).map((m, idx) => ({
                            "@type": "ListItem",
                            "position": idx + 1,
                            "name": m.name,
                            "url": `https://aphim.store/phim/${m.slug}`
                        }))
                    }
                },
                {
                    "@type": "BreadcrumbList",
                    "itemListElement": breadcrumbItems
                }
            ]
        }
    });
});

// 6.3 Curated Viral Topic Hubs: /chu-de & /chu-de/:slug (12 Canonical Slugs đồng bộ 100% với sitemap)
const VIRAL_TOPIC_HUBS = [
    {
        slug: 'hot-ran-ran',
        title: 'Phim Hot Rần Rần Đang Gây Bão',
        shortName: 'Hot Rần Rần',
        badge: 'Xu Hướng',
        accent: 'from-rose-500/25 via-orange-500/20 to-amber-500/10',
        borderAccent: 'border-rose-400/30',
        intro: 'Tuyển tập những bộ phim hot rần rần đang làm mưa làm gió khắp mạng xã hội, dẫn đầu xu hướng tìm kiếm mỗi ngày. Từ phim bộ Hàn Quốc, Trung Quốc gây sốt đến bom tấn Âu Mỹ Full HD 4K Vietsub, Thuyết Minh và Song Ngữ.',
        keywords: ['phim hot rần rần', 'phim đang gây bão 2026', 'phim thịnh hành nhất', 'top phim hot'],
        source: { listType: 'phim-moi-cap-nhat' }
    },
    {
        slug: 'chua-lanh-tam-hon',
        title: 'Phim Chữa Lành Tâm Hồn Nhẹ Nhàng',
        shortName: 'Chữa Lành Tâm Hồn',
        badge: 'Healing',
        accent: 'from-emerald-500/25 via-teal-500/20 to-cyan-500/10',
        borderAccent: 'border-emerald-400/30',
        intro: 'Dành cho những ngày mệt mỏi cần một góc bình yên: kho phim chữa lành tâm hồn nhẹ nhàng, giàu cảm xúc về gia đình, tình bạn, tuổi trẻ và hành trình tìm lại niềm vui sống, đầy đủ Vietsub, Thuyết Minh và Song Ngữ.',
        keywords: ['phim chữa lành', 'phim healing nhẹ nhàng', 'phim tâm lý gia đình hay', 'phim ấm áp'],
        source: { category: 'gia-dinh' },
        catalogPatterns: [/chua-lanh|gia-dinh|mua-he|binh-yen|am-ap|hanh-phuc|ngay-nang|khu-vuon/i]
    },
    {
        slug: 'thanh-xuan-vuon-truong',
        title: 'Phim Thanh Xuân Vườn Trường Học Đường',
        shortName: 'Thanh Xuân Vườn Trường',
        badge: 'Học Đường',
        accent: 'from-sky-500/25 via-blue-500/20 to-indigo-500/10',
        borderAccent: 'border-sky-400/30',
        intro: 'Sống lại những năm tháng rực rỡ nhất với tuyển tập phim thanh xuân vườn trường, tình đầu ngây ngô, tình bạn học trò cực cuốn từ Hàn Quốc, Trung Quốc, Thái Lan và Nhật Bản Full HD Vietsub & Thuyết Minh.',
        keywords: ['phim thanh xuân vườn trường', 'phim học đường hay', 'phim tình cảm học sinh', 'thanh xuân 2026'],
        source: { category: 'hoc-duong' },
        catalogPatterns: [/thanh-xuan|vuon-truong|hoc-duong|tuoi-18|tuoi-tre|lop-hoc|nam-ay|tinh-dau/i]
    },
    {
        slug: 'cay-hoai-khong-chan',
        title: 'Phim Cày Hoài Không Chán Đỉnh Cao',
        shortName: 'Cày Hoài Không Chán',
        badge: 'Binge-Watch',
        accent: 'from-amber-500/25 via-yellow-500/20 to-orange-500/10',
        borderAccent: 'border-amber-400/30',
        intro: 'Những siêu phẩm phim bộ dài tập và series đỉnh cao kịch bản chặt chẽ, càng xem càng cuốn khiến bạn cày xuyên đêm không muốn dừng. Trọn bộ Full HD Vietsub, Thuyết Minh, Lồng Tiếng mượt mà tại APhim.',
        keywords: ['phim cày hoài không chán', 'phim bộ hay nhất', 'phim bộ trọn bộ vietsub', 'series đỉnh cao'],
        source: { listType: 'phim-bo' }
    },
    {
        slug: 'chuyen-the-tu-van-hoc',
        title: 'Phim Chuyển Thể Từ Tiểu Thuyết & Văn Học',
        shortName: 'Chuyển Thể Văn Học',
        badge: 'Nguyên Tác',
        accent: 'from-violet-500/25 via-purple-500/20 to-fuchsia-500/10',
        borderAccent: 'border-violet-400/30',
        intro: 'Khám phá những tác phẩm điện ảnh và phim bộ chuyển thể xuất sắc từ tiểu thuyết ngôn tình, trinh thám, kỳ ảo và kiệt tác văn học kinh điển. Hình ảnh trau chuốt, nội dung sâu sắc chuẩn Full HD 4K.',
        keywords: ['phim chuyển thể tiểu thuyết', 'phim chuyển thể văn học', 'phim ngôn tình chuyển thể', 'chính kịch hay'],
        source: { category: 'chinh-kich' }
    },
    {
        slug: 'co-trang-huyen-huyen',
        title: 'Phim Cổ Trang Huyền Huyễn Tiên Hiệp',
        shortName: 'Cổ Trang Huyền Huyễn',
        badge: 'Tiên Hiệp',
        accent: 'from-cyan-500/25 via-teal-500/20 to-emerald-500/10',
        borderAccent: 'border-cyan-400/30',
        intro: 'Đắm chìm vào thế giới tiên hiệp kỳ ảo, kiếm hiệp giang hồ, cung đấu quyền mưu và huyền huyễn mãn nhãn kỹ xảo 4K. Tuyển tập phim cổ trang Trung Quốc, Hàn Quốc mới nhất Vietsub & Thuyết Minh.',
        keywords: ['phim cổ trang huyền huyễn', 'phim tiên hiệp hay', 'phim cổ trang trung quốc 2026', 'kiếm hiệp 4k'],
        source: { category: 'co-trang' },
        catalogPatterns: [/tien-hiep|huyen-huyen|co-trang|kiem-hiep|truong-an|vo-lam|tu-tien|thien-ha/i]
    },
    {
        slug: 'dam-my-bl',
        title: 'Phim Đam Mỹ BL — Tài Liệu Ngành Y BL',
        shortName: 'Đam Mỹ BL',
        badge: 'BL Series',
        accent: 'from-blue-500/25 via-indigo-500/20 to-violet-500/10',
        borderAccent: 'border-blue-400/30',
        intro: 'Tuyển chọn kho phim Đam Mỹ BL (Boys Love) đình đám từ Thái Lan, Hàn Quốc, Đài Loan, Nhật Bản và Trung Quốc — những câu chuyện tình cảm ngọt ngào, sâu lắng và giàu chemistry nhất, cập nhật Vietsub Full HD liên tục.',
        keywords: ['phim đam mỹ bl', 'phim bl thái lan', 'phim boy love vietsub', 'tài liệu ngành y bl'],
        source: { category: 'tinh-cam' },
        catalogPatterns: [/dam-my|boy-love|\bbl\b|tinh-anh-em|nam-than|song-nam|tinh-yeu-cua-anh|chang-trai/i]
    },
    {
        slug: 'bach-hop-gl',
        title: 'Phim Bách Hợp GL — Tài Liệu Ngành Y GL',
        shortName: 'Bách Hợp GL',
        badge: 'GL Series',
        accent: 'from-pink-500/25 via-rose-500/20 to-fuchsia-500/10',
        borderAccent: 'border-pink-400/30',
        intro: 'Kho phim Bách Hợp GL (Girls Love) tuyển chọn tinh tế từ điện ảnh Thái Lan, Hàn Quốc, Nhật Bản, Âu Mỹ với những thước phim lãng mạn, thẩm mỹ cao và kịch bản lôi cuốn nhất, đầy đủ phụ đề Vietsub & Song Ngữ.',
        keywords: ['phim bách hợp gl', 'phim gl thái lan', 'phim girl love vietsub', 'tài liệu ngành y gl'],
        source: { category: 'tinh-cam' },
        catalogPatterns: [/bach-hop|girl-love|\bgl\b|co-nang|nu-chinh|cong-chua|tinh-yeu-nu|chi-dep/i]
    },
    {
        slug: 'phim-4k-sieu-net',
        title: 'Phim 4K Siêu Nét Chiếu Rạp Full HD',
        shortName: 'Phim 4K Siêu Nét',
        badge: 'Ultra 4K',
        accent: 'from-amber-400/25 via-yellow-500/20 to-amber-600/10',
        borderAccent: 'border-amber-300/35',
        intro: 'Trải nghiệm hình ảnh sắc nét từng khung hình với kho phim 4K Ultra HD & Full HD 1080p bitrate cao, âm thanh sống động chuẩn rạp chiếu ngay trên TV, PC và điện thoại, tốc độ tải siêu nhanh không giật lag.',
        keywords: ['phim 4k siêu nét', 'phim chiếu rạp 4k', 'xem phim full hd 1080p', 'phim chất lượng cao'],
        source: { listType: 'phim-chieu-rap' }
    },
    {
        slug: 'kinh-di-am-anh',
        title: 'Phim Kinh Dị Ám Ảnh Ma Quái Hay Nhất',
        shortName: 'Kinh Dị Ám Ảnh',
        badge: 'Kinh Dị',
        accent: 'from-red-600/25 via-rose-700/20 to-zinc-800/30',
        borderAccent: 'border-red-500/35',
        intro: 'Thử thách lòng can đảm với danh sách phim kinh dị ám ảnh, tâm linh ma quái, trừ tà và sinh tồn nghẹt thở nhất từ Thái Lan, Hàn Quốc, Indonesia, Hollywood đến Việt Nam — bản Full HD không che mờ, Vietsub & Thuyết Minh.',
        keywords: ['phim kinh dị ám ảnh', 'phim ma thái lan hay', 'phim kinh dị tâm linh 2026', 'phim kinh dị vietsub'],
        source: { category: 'kinh-di' },
        catalogPatterns: [/kinh-di|ma-quai|quy-du|linh-hon|am-anh|xac-song|tru-ta|ngoi-nha-ma/i]
    },
    {
        slug: 'chieu-rap-bom-tan',
        title: 'Phim Chiếu Rạp Bom Tấn Mới Nhất',
        shortName: 'Chiếu Rạp Bom Tấn',
        badge: 'Box Office',
        accent: 'from-orange-500/25 via-red-500/20 to-amber-500/10',
        borderAccent: 'border-orange-400/35',
        intro: 'Cập nhật nhanh nhất các siêu phẩm phim chiếu rạp bom tấn phòng vé Hollywood, Hàn Quốc, Trung Quốc và Việt Nam bản đẹp sắc nét Full HD 4K, hỗ trợ Vietsub, Thuyết Minh, Lồng Tiếng và Song Ngữ.',
        keywords: ['phim chiếu rạp bom tấn', 'phim chiếu rạp mới nhất 2026', 'bom tấn hollywood full hd', 'phim lẻ rạp'],
        source: { category: 'hanh-dong' }
    },
    {
        slug: 'xuyen-khong-trong-sinh',
        title: 'Phim Xuyên Không Trọng Sinh Hấp Dẫn',
        shortName: 'Xuyên Không Trọng Sinh',
        badge: 'Xuyên Không',
        accent: 'from-indigo-500/25 via-purple-500/20 to-cyan-500/10',
        borderAccent: 'border-indigo-400/35',
        intro: 'Những màn xuyên không về cổ đại, du hành thời gian, trọng sinh báo thù và thay đổi vận mệnh cực sảng khoái. Tuyển tập phim xuyên không, trọng sinh hay nhất từ phim bộ Hoa ngữ, Hàn Quốc đến Anime Isekai.',
        keywords: ['phim xuyên không trọng sinh', 'phim xuyên không cổ đại', 'phim trọng sinh báo thù', 'anime isekai'],
        source: { category: 'gia-tuong' },
        catalogPatterns: [/xuyen-khong|trong-sinh|du-hanh-thoi-gian|tro-ve-qua-khu|isekai|tai-sinh|hoan-hon/i]
    }
];

const VIRAL_TOPIC_MAP = new Map(VIRAL_TOPIC_HUBS.map(t => [t.slug, t]));

async function fetchTopicHubMovies(topic, page = 1, limit = 24) {
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const primary = await getSsrListingData({
        listType: topic.source?.listType || '',
        category: topic.source?.category || '',
        country: topic.source?.country || '',
        page: safePage,
        limit
    });
    const baseItems = Array.isArray(primary.items) ? primary.items : [];
    if (safePage === 1 && Array.isArray(topic.catalogPatterns) && topic.catalogPatterns.length > 0) {
        const curatedHits = matchCatalogByKeywords(topic.catalogPatterns, 12, 1);
        if (curatedHits.length > 0) {
            const seen = new Set();
            const merged = [];
            for (const m of [...curatedHits, ...baseItems]) {
                if (m && m.slug && !seen.has(m.slug)) {
                    seen.add(m.slug);
                    merged.push(m);
                    if (merged.length >= limit) break;
                }
            }
            await healCatalogPosters(merged, { maxBudgetMs: 1200, concurrency: 8, perReqTimeoutMs: 1000 });
            return { items: merged, pagination: primary.pagination };
        }
    }
    return { items: baseItems, pagination: primary.pagination };
}

app.get(['/chu-de', '/chu-de/:slug'], async (req, res) => {
    const rawSlug = req.params.slug !== undefined ? String(req.params.slug).trim() : '';
    const cleanSlug = rawSlug.toLowerCase();
    const currentYear = Math.max(2026, new Date().getFullYear());
    const reqPage = Math.max(1, parseInt(req.query.page, 10) || 1);

    if (rawSlug && rawSlug !== cleanSlug) {
        return res.redirect(301, `/chu-de/${encodeURIComponent(cleanSlug)}${reqPage > 1 ? `?page=${reqPage}` : ''}`);
    }

    // Index hub: /chu-de
    if (!cleanSlug) {
        setPublicEdgeCache(res, { browserSec: 300, edgeSec: 1800, swrSec: 7200 });
        const ssrData = await getSsrListingData({ listType: 'phim-moi-cap-nhat', page: reqPage, limit: 24 });
        const ssrMovies = ssrData.items || [];
        const canonicalUrl = buildPaginatedCanonical('/chu-de', reqPage);
        const pageSuffix = reqPage > 1 ? ` - Trang ${reqPage}` : '';
        const pageTitle = formatSeoTitle(`Chủ Đề Phim Hot Tuyển Chọn Hay Nhất ${currentYear}${pageSuffix} - APhim`, 65);
        const pageDesc = formatMetaDescription(`Khám phá 12 chủ đề phim hot rần rần ${currentYear}: Chữa lành, Thanh xuân, Cổ trang huyền huyễn, Đam mỹ BL, Bách hợp GL, Xuyên không, 4K siêu nét tại APhim.`, 155);
        return res.render('chu-de', {
            title: pageTitle,
            metaDescription: pageDesc,
            metaKeywords: trendsControl.buildTrendingSeoKeywords({
                limit: 12,
                year: currentYear,
                baseKeywords: ['chủ đề phim hay', 'phim hot rần rần', 'phim chữa lành', 'phim cổ trang huyền huyễn', 'phim xuyên không trọng sinh']
            }),
            canonicalUrl,
            isTopicIndex: true,
            activeTopic: null,
            topics: VIRAL_TOPIC_HUBS,
            topicHeading: `Chủ Đề Phim Hot Tuyển Chọn ${currentYear}`,
            topicIntro: `Khám phá 12 bộ sưu tập chủ đề phim tuyển chọn kỹ lưỡng theo cảm xúc và gu xem phim của khán giả Việt: từ phim hot rần rần, chữa lành tâm hồn, thanh xuân vườn trường đến cổ trang huyền huyễn, xuyên không trọng sinh và phim 4K siêu nét.`,
            ssrMovies,
            ssrPagination: ssrData.pagination,
            ssrPage: ssrData.pagination?.currentPage || reqPage,
            seoRouteContext: { topic: '', page: reqPage },
            schemaData: {
                "@context": "https://schema.org",
                "@graph": [
                    {
                        "@type": "CollectionPage",
                        "name": pageTitle,
                        "description": pageDesc,
                        "url": canonicalUrl,
                        "inLanguage": "vi-VN",
                        "mainEntity": {
                            "@type": "ItemList",
                            "numberOfItems": VIRAL_TOPIC_HUBS.length,
                            "itemListElement": VIRAL_TOPIC_HUBS.map((t, idx) => ({
                                "@type": "ListItem",
                                "position": idx + 1,
                                "name": t.title,
                                "url": `https://aphim.store/chu-de/${t.slug}`
                            }))
                        }
                    },
                    {
                        "@type": "BreadcrumbList",
                        "itemListElement": [
                            { "@type": "ListItem", "position": 1, "name": "Trang Chủ", "item": "https://aphim.store/" },
                            { "@type": "ListItem", "position": 2, "name": "Chủ Đề Phim", "item": "https://aphim.store/chu-de" }
                        ]
                    }
                ]
            }
        });
    }

    const topic = VIRAL_TOPIC_MAP.get(cleanSlug);
    if (!topic) {
        clearPublicEdgeCache(res);
        res.setHeader('X-Robots-Tag', 'noindex, follow');
        return res.status(404).render('chu-de', {
            title: formatSeoTitle('Không Tìm Thấy Chủ Đề Phim - APhim', 65),
            metaDescription: formatMetaDescription('Khám phá 12 chủ đề phim tuyển chọn Full HD Vietsub, Thuyết Minh, Song Ngữ tại APhim.', 155),
            canonicalUrl: 'https://aphim.store/chu-de',
            noindex: true,
            robotsMeta: 'noindex, follow',
            isTopicIndex: true,
            activeTopic: null,
            topics: VIRAL_TOPIC_HUBS,
            topicHeading: 'Không Tìm Thấy Chủ Đề Phim',
            topicIntro: 'Chủ đề bạn tìm không tồn tại. Hãy khám phá 12 chủ đề phim tuyển chọn đang hot nhất bên dưới.',
            ssrMovies: [],
            ssrPagination: { currentPage: 1, totalPages: 1, totalItems: 0 },
            ssrPage: 1,
            seoRouteContext: { topic: '' }
        });
    }

    setPublicEdgeCache(res, { browserSec: 300, edgeSec: 1800, swrSec: 7200 });
    const topicData = await fetchTopicHubMovies(topic, reqPage, 24);
    const ssrMovies = topicData.items || [];
    const canonicalUrl = buildPaginatedCanonical(`/chu-de/${topic.slug}`, reqPage);
    const pageSuffix = reqPage > 1 ? ` - Trang ${reqPage}` : '';
    const pageTitle = formatSeoTitle(`${topic.title} ${currentYear}${pageSuffix} - APhim`, 65);
    const pageDesc = formatMetaDescription(`${topic.title} mới nhất ${currentYear} Full HD 4K Vietsub, Thuyết Minh, Lồng Tiếng, Song Ngữ miễn phí mượt mà tại APhim.`, 155);

    return res.render('chu-de', {
        title: pageTitle,
        metaDescription: pageDesc,
        metaKeywords: trendsControl.buildTrendingSeoKeywords({
            limit: 12,
            year: currentYear,
            baseKeywords: topic.keywords
        }),
        canonicalUrl,
        isTopicIndex: false,
        activeTopic: topic,
        topics: VIRAL_TOPIC_HUBS,
        topicHeading: topic.title,
        topicIntro: topic.intro,
        ssrMovies,
        ssrPagination: topicData.pagination,
        ssrPage: topicData.pagination?.currentPage || reqPage,
        seoRouteContext: { topic: topic.slug, page: reqPage },
        schemaData: {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "CollectionPage",
                    "name": pageTitle,
                    "description": pageDesc,
                    "url": canonicalUrl,
                    "inLanguage": "vi-VN",
                    "mainEntity": {
                        "@type": "ItemList",
                        "numberOfItems": ssrMovies.length,
                        "itemListElement": ssrMovies.slice(0, 24).map((m, idx) => ({
                            "@type": "ListItem",
                            "position": idx + 1,
                            "name": m.name,
                            "url": `https://aphim.store/phim/${m.slug}`
                        }))
                    }
                },
                {
                    "@type": "BreadcrumbList",
                    "itemListElement": [
                        { "@type": "ListItem", "position": 1, "name": "Trang Chủ", "item": "https://aphim.store/" },
                        { "@type": "ListItem", "position": 2, "name": "Chủ Đề Phim", "item": "https://aphim.store/chu-de" },
                        { "@type": "ListItem", "position": 3, "name": topic.title, "item": canonicalUrl }
                    ]
                }
            ]
        }
    });
});

// 6.4 Fast SSR A–Z Movie Directory: /az-list & /az-list/:letter (0ms RAM Catalog + Poster Auto-Heal)
app.get(['/az-list', '/az-list/:letter'], async (req, res) => {
    const rawLetter = req.params.letter !== undefined ? String(req.params.letter).trim() : '';
    const reqPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSuffixQuery = reqPage > 1 ? `?page=${reqPage}` : '';

    if (rawLetter) {
        const lower = rawLetter.toLowerCase();
        if (lower === 'all') {
            return res.redirect(301, `/az-list${pageSuffixQuery}`);
        }
        if (lower === '#') {
            return res.redirect(301, `/az-list/0-9${pageSuffixQuery}`);
        }
        if (rawLetter !== lower && AZ_LETTER_SET.has(lower)) {
            return res.redirect(301, `/az-list/${lower}${pageSuffixQuery}`);
        }
        if (!AZ_LETTER_SET.has(lower)) {
            clearPublicEdgeCache(res);
            res.setHeader('X-Robots-Tag', 'noindex, follow');
            return res.status(404).render('az-list', {
                title: formatSeoTitle('Danh Sách Phim A–Z - Không Tìm Thấy - APhim', 65),
                metaDescription: formatMetaDescription('Tra cứu toàn bộ kho phim online theo bảng chữ cái A đến Z tại APhim.', 155),
                canonicalUrl: 'https://aphim.store/az-list',
                noindex: true,
                robotsMeta: 'noindex, follow',
                activeLetter: '',
                letters: AZ_LETTERS,
                azHeading: 'Không Tìm Thấy Mục Chữ Cái',
                ssrMovies: [],
                ssrPagination: { currentPage: 1, totalPages: 1, totalItems: 0 },
                ssrPage: 1,
                seoRouteContext: { az: '' }
            });
        }
    }

    setPublicEdgeCache(res, { browserSec: 300, edgeSec: 1800, swrSec: 7200 });
    const letterKey = rawLetter ? rawLetter.toLowerCase() : 'all';
    const currentYear = Math.max(2026, new Date().getFullYear());
    const azData = getAzCatalogPage(letterKey, reqPage, 48);
    const ssrMovies = azData.items || [];
    try {
        await healCatalogPosters(ssrMovies, { maxBudgetMs: 1400, concurrency: 10, perReqTimeoutMs: 1100 });
    } catch (_) {}
    const curPage = azData.pagination.currentPage;
    const basePath = letterKey === 'all' ? '/az-list' : `/az-list/${letterKey}`;
    const canonicalUrl = buildPaginatedCanonical(basePath, curPage);
    const letterDisplay = letterKey === 'all' ? 'A–Z' : (letterKey === '0-9' ? '0–9' : letterKey.toUpperCase());
    const pageSuffix = curPage > 1 ? ` - Trang ${curPage}` : '';
    const azHeading = letterKey === 'all'
        ? `Danh Sách Phim A–Z Đầy Đủ Nhất (${azData.pagination.totalItems.toLocaleString('vi-VN')}+ Phim)`
        : `Danh Sách Phim Bắt Đầu Bằng "${letterDisplay}" (${azData.pagination.totalItems.toLocaleString('vi-VN')} Phim)`;
    const pageTitle = letterKey === 'all'
        ? formatSeoTitle(`Danh Sách Phim A-Z Đầy Đủ Nhất ${currentYear}${pageSuffix} - APhim`, 65)
        : formatSeoTitle(`Danh Sách Phim Chữ ${letterDisplay} Full HD${pageSuffix} - APhim`, 65);
    const pageDesc = letterKey === 'all'
        ? formatMetaDescription(`Tra cứu nhanh hơn ${azData.pagination.totalItems.toLocaleString('vi-VN')} tựa phim bộ, phim lẻ, phim chiếu rạp, anime theo bảng chữ cái A–Z Full HD Vietsub, Thuyết Minh tại APhim.`, 155)
        : formatMetaDescription(`Tuyển tập ${azData.pagination.totalItems.toLocaleString('vi-VN')} bộ phim bắt đầu bằng "${letterDisplay}" chuẩn Full HD Vietsub, Thuyết Minh, Lồng Tiếng, Song Ngữ tại APhim.`, 155);

    const bcItems = [
        { "@type": "ListItem", "position": 1, "name": "Trang Chủ", "item": "https://aphim.store/" },
        { "@type": "ListItem", "position": 2, "name": "Danh Sách Phim A–Z", "item": "https://aphim.store/az-list" }
    ];
    if (letterKey !== 'all') {
        bcItems.push({ "@type": "ListItem", "position": 3, "name": `Chữ ${letterDisplay}`, "item": canonicalUrl });
    }

    return res.render('az-list', {
        title: pageTitle,
        metaDescription: pageDesc,
        metaKeywords: trendsControl.buildTrendingSeoKeywords({
            limit: 10,
            year: currentYear,
            baseKeywords: ['danh sách phim a-z', `phim chữ ${letterDisplay}`, 'kho phim đầy đủ aphim']
        }),
        canonicalUrl,
        activeLetter: letterKey,
        letterDisplay,
        letters: AZ_LETTERS,
        azHeading,
        ssrMovies,
        ssrPagination: azData.pagination,
        ssrPage: curPage,
        seoRouteContext: { az: letterKey, page: curPage },
        schemaData: {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "CollectionPage",
                    "name": pageTitle,
                    "description": pageDesc,
                    "url": canonicalUrl,
                    "inLanguage": "vi-VN",
                    "mainEntity": {
                        "@type": "ItemList",
                        "numberOfItems": ssrMovies.length,
                        "itemListElement": ssrMovies.slice(0, 48).map((m, idx) => ({
                            "@type": "ListItem",
                            "position": idx + 1,
                            "name": m.name,
                            "url": `https://aphim.store/phim/${m.slug}`
                        }))
                    }
                },
                {
                    "@type": "BreadcrumbList",
                    "itemListElement": bcItems
                }
            ]
        }
    });
});

// 7. Hỏi - Đáp Route: /hoi-dap
app.get(['/hoi-dap', '/faq'], (req, res) => {
    if (req.path === '/faq') return res.redirect(301, '/hoi-dap');
    setPublicEdgeCache(res, { browserSec: 600, edgeSec: 3600, swrSec: 86400 });
    const title = formatSeoTitle('Hỏi Đáp & Hướng Dẫn Xem Phim Online Full HD - APhim', 65);
    const metaDescription = formatMetaDescription('Giải đáp mọi thắc mắc khi xem phim online Full HD Vietsub, Thuyết Minh, Lồng Tiếng, Song Ngữ và cách khắc phục lỗi phát tại APhim.', 155);
    res.render('hoi-dap', {
        title,
        metaDescription,
        canonicalUrl: 'https://aphim.store/hoi-dap',
        schemaData: {
            "@context": "https://schema.org",
            "@type": "WebPage",
            "name": title,
            "description": metaDescription,
            "url": "https://aphim.store/hoi-dap",
            "inLanguage": "vi-VN"
        }
    });
});

// 8. Chính Sách Bảo Mật Route: /chinh-sach-bao-mat
app.get('/chinh-sach-bao-mat', (req, res) => {
    setPublicEdgeCache(res, { browserSec: 600, edgeSec: 3600, swrSec: 86400 });
    const title = formatSeoTitle('Chính Sách Bảo Mật Thông Tin Người Dùng - APhim', 65);
    const metaDescription = formatMetaDescription('Cam kết bảo mật thông tin cá nhân, cookie và quyền riêng tư của thành viên khi xem phim trực tuyến miễn phí tại APhim.', 155);
    res.render('chinh-sach-bao-mat', {
        title,
        metaDescription,
        canonicalUrl: 'https://aphim.store/chinh-sach-bao-mat',
        schemaData: {
            "@context": "https://schema.org",
            "@type": "WebPage",
            "name": title,
            "description": metaDescription,
            "url": "https://aphim.store/chinh-sach-bao-mat",
            "inLanguage": "vi-VN"
        }
    });
});

// 9. Điều Khoản Sử Dụng Route: /dieu-khoan-su-dung
app.get('/dieu-khoan-su-dung', (req, res) => {
    setPublicEdgeCache(res, { browserSec: 600, edgeSec: 3600, swrSec: 86400 });
    const title = formatSeoTitle('Điều Khoản Sử Dụng Dịch Vụ Xem Phim Online - APhim', 65);
    const metaDescription = formatMetaDescription('Quy định, điều khoản sử dụng dịch vụ xem phim online Full HD và trách nhiệm bản quyền nội dung tại website APhim.', 155);
    res.render('dieu-khoan-su-dung', {
        title,
        metaDescription,
        canonicalUrl: 'https://aphim.store/dieu-khoan-su-dung',
        schemaData: {
            "@context": "https://schema.org",
            "@type": "WebPage",
            "name": title,
            "description": metaDescription,
            "url": "https://aphim.store/dieu-khoan-su-dung",
            "inLanguage": "vi-VN"
        }
    });
});

// 10. Giới Thiệu Route: /gioi-thieu
app.get('/gioi-thieu', (req, res) => {
    setPublicEdgeCache(res, { browserSec: 600, edgeSec: 3600, swrSec: 86400 });
    const title = formatSeoTitle('Giới Thiệu APhim - Xem Phim Online Full HD 4K Vietsub', 65);
    const metaDescription = formatMetaDescription('Khám phá APhim - Nền tảng xem phim online miễn phí chất lượng cao Full HD 4K Vietsub, Thuyết Minh, Lồng Tiếng và Song Ngữ mượt mà.', 155);
    res.render('gioi-thieu', {
        title,
        metaDescription,
        canonicalUrl: 'https://aphim.store/gioi-thieu',
        schemaData: {
            "@context": "https://schema.org",
            "@type": "AboutPage",
            "name": title,
            "description": metaDescription,
            "url": "https://aphim.store/gioi-thieu",
            "inLanguage": "vi-VN",
            "mainEntity": {
                "@type": "Organization",
                "name": "APhim",
                "url": "https://aphim.store/"
            }
        }
    });
});

// 10B. Tải Ứng Dụng & Smart TV Route: /tai-app (đồng bộ trực tiếp từ Admin Smart TV Tab 4)
app.get(['/smart-tv', '/tai-ung-dung', '/ung-dung', '/download-app'], (req, res) => {
    return res.redirect(301, '/tai-app');
});

const TAI_APP_QR_CACHE_MAX_ENTRIES = 20;
let _taiAppQrLib = undefined;
const _taiAppQrSvgCache = new Map();

global.invalidateTaiAppCache = () => {
    _taiAppQrSvgCache.clear();
    cachedHomepageHtml = null;
    cachedHomepageTime = 0;
    cachedHomepageLastModified = new Date().toUTCString();
};

try {
    if (tvFleet && typeof tvFleet.registerConfigUpdatedHook === 'function') {
        tvFleet.registerConfigUpdatedHook(() => {
            if (typeof global.invalidateTaiAppCache === 'function') {
                global.invalidateTaiAppCache();
            }
        });
    }
} catch (_) {}

async function getTaiAppQrSvg(targetUrl) {
    const cleanUrl = String(targetUrl || '').trim();
    if (!cleanUrl) return '';
    if (_taiAppQrLib === undefined) {
        try { _taiAppQrLib = require('qrcode'); } catch (_) { _taiAppQrLib = null; }
    }
    if (!_taiAppQrLib || typeof _taiAppQrLib.toString !== 'function') return '';
    if (_taiAppQrSvgCache.has(cleanUrl)) {
        const cached = _taiAppQrSvgCache.get(cleanUrl);
        // Refresh recency (LRU)
        _taiAppQrSvgCache.delete(cleanUrl);
        _taiAppQrSvgCache.set(cleanUrl, cached);
        return cached;
    }
    try {
        const svg = await _taiAppQrLib.toString(cleanUrl, { type: 'svg', margin: 1, width: 168 });
        if (_taiAppQrSvgCache.size >= TAI_APP_QR_CACHE_MAX_ENTRIES) {
            const oldestKey = _taiAppQrSvgCache.keys().next().value;
            if (oldestKey !== undefined) _taiAppQrSvgCache.delete(oldestKey);
        }
        _taiAppQrSvgCache.set(cleanUrl, svg);
        return svg;
    } catch (_) {
        return '';
    }
}

const ALLOWED_TAI_APP_TABS = new Set(['android-tv', 'ios', 'samsung-lg', 'android-phone']);

app.get('/tai-app', async (req, res) => {
    try {
        const siteUrl = 'https://aphim.store';
        const fallbackTvWebOrigin = String(process.env.TV_WEB_ORIGIN || 'https://tv.aphim.store').trim().replace(/\/+$/, '');
        const originInfo = iosAppRoutes.resolveWebClipOriginInfo(req, { allowQueryOrigin: false });
        const isLocalOrLan = Boolean(originInfo.isLocal || originInfo.isLan);
        const iosProfilePath = '/tai-app/aphim-ios.mobileconfig';

        let lanBaseUrl = '';
        let lanTaiAppIosUrl = '';
        let lanIosProfileUrl = '';
        if (isLocalOrLan) {
            const detectedLanIp = originInfo.isLan ? originInfo.hostOnly : iosAppRoutes.getPrimaryLanIpv4();
            if (detectedLanIp) {
                const lanPort = originInfo.port || String(PORT || 3005);
                const includePort = lanPort && lanPort !== '80' && lanPort !== '443';
                lanBaseUrl = `http://${detectedLanIp}${includePort ? ':' + lanPort : ''}`;
                lanTaiAppIosUrl = `${lanBaseUrl}/tai-app?tab=ios#chon-thiet-bi`;
                lanIosProfileUrl = `${lanBaseUrl}${iosProfilePath}`;
            }
        }

        const iosLaunchUrl = originInfo.isLocal
            ? (lanBaseUrl || originInfo.origin)
            : originInfo.origin;
        const iosProfileQrTargetUrl = isLocalOrLan
            ? (lanIosProfileUrl || `${originInfo.origin}${iosProfilePath}`)
            : `${siteUrl}${iosProfilePath}`;
        const siteHostDisplay = isLocalOrLan
            ? (lanBaseUrl || originInfo.origin).replace(/^https?:\/\//i, '')
            : originInfo.hostOnly;

        const [tvRemote, tvPolicy] = await Promise.all([
            tvFleet.getTvRemoteConfig().catch(() => tvFleet.DEFAULT_TV_REMOTE_CONFIG),
            tvFleet.getTvPolicy().catch(() => tvFleet.DEFAULT_TV_POLICY)
        ]);
        const resolvedTvRemote = tvRemote || tvFleet.DEFAULT_TV_REMOTE_CONFIG;
        const resolvedTvPolicy = tvPolicy || tvFleet.DEFAULT_TV_POLICY;

        const tvWebOrigin = String(resolvedTvRemote?.tvWebOrigin || fallbackTvWebOrigin).trim().replace(/\/+$/, '');
        const pauseTaiAppDownload = Boolean(resolvedTvRemote?.pauseTaiAppDownload);
        const tvMaintenanceMode = Boolean(process.env.TV_DISABLED === '1' || resolvedTvRemote?.maintenanceMode === true);
        if (pauseTaiAppDownload || tvMaintenanceMode || isLocalOrLan) {
            clearPublicEdgeCache(res);
        } else {
            setPublicEdgeCache(res, { browserSec: 60, edgeSec: 120, swrSec: 600 });
        }
        const downloaderCode = String(resolvedTvRemote?.downloaderCode || '').trim();
        const apkSha256 = String(resolvedTvRemote?.apkSha256 || '').trim();
        const apkSizeMb = String(resolvedTvRemote?.apkSizeMb || '').trim();
        const taiAppBanner = String(resolvedTvRemote?.taiAppBanner || '').trim();
        const rawEnabledTabs = (resolvedTvRemote && typeof resolvedTvRemote.taiAppEnabledTabs === 'object' && resolvedTvRemote.taiAppEnabledTabs)
            ? resolvedTvRemote.taiAppEnabledTabs
            : {};
        const taiAppEnabledTabs = {
            androidTv: rawEnabledTabs.androidTv !== false,
            smartTv: rawEnabledTabs.smartTv !== false,
            ios: rawEnabledTabs.ios !== false,
            androidPhone: rawEnabledTabs.androidPhone !== false
        };
        const rawRequestedTab = String(req.query?.tab || '').trim().toLowerCase();
        const requestedTab = ALLOWED_TAI_APP_TABS.has(rawRequestedTab) ? rawRequestedTab : '';
        const isRequestedTabEnabled = (
            (requestedTab === 'android-tv' && taiAppEnabledTabs.androidTv) ||
            (requestedTab === 'ios' && taiAppEnabledTabs.ios) ||
            (requestedTab === 'samsung-lg' && taiAppEnabledTabs.smartTv) ||
            (requestedTab === 'android-phone' && taiAppEnabledTabs.androidPhone)
        );
        const initialTaiAppTab = isRequestedTabEnabled ? requestedTab : '';

        const rawApkUrl = String(resolvedTvRemote?.apkDownloadUrl || '').trim();
        const activeApkDownloadUrl = (!pauseTaiAppDownload && /^https?:\/\//i.test(rawApkUrl)) ? rawApkUrl : '';

        const [qrTvSvg, qrApkSvg, qrActivateSvg, qrSiteSvg, qrIosProfileSvg, qrLanTaiAppSvg] = await Promise.all([
            getTaiAppQrSvg(tvWebOrigin),
            activeApkDownloadUrl ? getTaiAppQrSvg(activeApkDownloadUrl) : Promise.resolve(''),
            getTaiAppQrSvg(`${siteUrl}/tv-activate`),
            getTaiAppQrSvg(siteUrl),
            getTaiAppQrSvg(iosProfileQrTargetUrl),
            lanTaiAppIosUrl ? getTaiAppQrSvg(lanTaiAppIosUrl) : Promise.resolve('')
        ]);

        const tvPreviewStats = {
            totalMoviesLabel: (seoCatalogList.length > 0 ? Math.floor(seoCatalogList.length / 1000) + '.000+' : '25.000+'),
            appVersion: String(resolvedTvRemote?.latestAppVersion || '1.1.0')
        };
        const r2PublicBase = String(process.env.R2_PUBLIC_DOMAIN || '').trim().replace(/\/+$/, '');
        const taiAppAsset = (r2Key, localPath) => (r2PublicBase ? `${r2PublicBase}/${r2Key}` : localPath);
        const taiAppAssets = {
            heroTv: taiAppAsset('brand/tai-app/cutout-hero-tv-v2.webp', '/images/tai-app/cutout-hero-tv.webp'),
            heroDevices: taiAppAsset('brand/tai-app/cutout-hero-devices-v2.webp', '/images/tai-app/cutout-hero-devices.webp'),
            mobileTrio: taiAppAsset('brand/tai-app/cutout-mobile-trio-v2.webp', '/images/tai-app/cutout-mobile-trio.webp'),
            tvSolo: taiAppAsset('brand/tai-app/cutout-tv-solo-v2.webp', '/images/tai-app/cutout-tv-solo.webp'),
            laptopPhone: taiAppAsset('brand/tai-app/cutout-laptop-phone-v2.webp', '/images/tai-app/cutout-laptop-phone.webp'),
            cinemaWall: taiAppAsset('brand/tai-app/cutout-cinema-wall-v6.webp', '/images/tai-app/cutout-cinema-wall.webp')
        };
        const title = formatSeoTitle('Tải App APhim Smart TV & Điện Thoại (Android TV APK 4K)', 65);
        const metaDescription = formatMetaDescription('Tải ứng dụng APhim cho Android TV, TV Box, Samsung Tizen, LG webOS, iPhone và Android. Xem phim 4K miễn phí, điều khiển Remote mượt mà, đồng bộ qua mã QR.', 155);
        const canonicalUrl = 'https://aphim.store/tai-app';
        return res.render('tai-app', {
            activePage: 'tai-app',
            title,
            metaDescription,
            canonicalUrl,
            siteUrl,
            tvRemote: resolvedTvRemote,
            tvPolicy: resolvedTvPolicy,
            tvWebOrigin,
            tvWebUrl: tvWebOrigin,
            pauseTaiAppDownload,
            downloaderCode,
            apkSha256,
            apkSizeMb,
            taiAppBanner,
            taiAppEnabledTabs,
            initialTaiAppTab,
            iosProfilePath,
            iosLaunchUrl,
            lanBaseUrl,
            lanTaiAppIosUrl,
            lanIosProfileUrl,
            siteHostDisplay,
            siteLogoUrl: '/logo-aphim1.webp',
            taiAppAssets,
            tvPreviewStats,
            qrTvSvg,
            qrApkSvg,
            qrActivateSvg,
            qrSiteSvg,
            qrIosProfileSvg,
            qrLanTaiAppSvg,
            qrMobileSvg: qrSiteSvg || qrActivateSvg,
            tvWebQrSvg: qrTvSvg,
            tvActivateQrSvg: qrActivateSvg,
            schemaData: {
                "@context": "https://schema.org",
                "@graph": [
                    {
                        "@type": "SoftwareApplication",
                        "name": "APhim Smart TV",
                        "operatingSystem": "Android TV, Google TV, Samsung Tizen, LG webOS, iOS, Android",
                        "applicationCategory": "EntertainmentApplication",
                        "softwareVersion": tvPreviewStats.appVersion,
                        "offers": {
                            "@type": "Offer",
                            "price": "0",
                            "priceCurrency": "VND"
                        },
                        "url": canonicalUrl
                    },
                    {
                        "@type": "BreadcrumbList",
                        "itemListElement": [
                            { "@type": "ListItem", "position": 1, "name": "Trang Chủ", "item": "https://aphim.store/" },
                            { "@type": "ListItem", "position": 2, "name": "Tải App & Smart TV", "item": canonicalUrl }
                        ]
                    }
                ]
            }
        });
    } catch (err) {
        console.error('[GET /tai-app] Error:', err?.message || err);
        clearPublicEdgeCache(res);
        return res.status(500).type('html').send('<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>Tạm thời gián đoạn — APhim</title></head><body style="background:#07080C;color:#fff;font-family:sans-serif;padding:40px;text-align:center;"><h2>Không thể tải trang Tải Ứng Dụng APhim</h2><p>Hệ thống đang cập nhật, vui lòng tải lại sau ít giây.</p><p><a href="/" style="color:#F5C451;">Quay về trang chủ APhim</a></p></body></html>');
    }
});

// 11. Liên Hệ Route: /lien-he
app.get('/lien-he', (req, res) => {
    setPublicEdgeCache(res, { browserSec: 600, edgeSec: 3600, swrSec: 86400 });
    const title = formatSeoTitle('Liên Hệ Hỗ Trợ & Báo Lỗi Phim 24/7 - APhim', 65);
    const metaDescription = formatMetaDescription('Liên hệ đội ngũ hỗ trợ kỹ thuật 24/7, yêu cầu phim mới, báo lỗi tập phim hoặc hợp tác quảng cáo cùng nền tảng APhim.', 155);
    res.render('lien-he', {
        title,
        metaDescription,
        canonicalUrl: 'https://aphim.store/lien-he',
        schemaData: {
            "@context": "https://schema.org",
            "@type": "ContactPage",
            "name": title,
            "description": metaDescription,
            "url": "https://aphim.store/lien-he",
            "inLanguage": "vi-VN"
        }
    });
});

// 11b. Đặt Lại Mật Khẩu Route: /reset-password
app.get('/reset-password', (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.render('reset-password', {
        title: formatSeoTitle('Đặt Lại Mật Khẩu Tài Khoản - APhim', 65),
        metaDescription: formatMetaDescription('Khôi phục và tạo mới mật khẩu tài khoản thành viên an toàn tại APhim.', 155),
        canonicalUrl: 'https://aphim.store/reset-password',
        noindex: true,
        robotsMeta: 'noindex, nofollow'
    });
});

// 12. Feedback & Error Report API (Tích hợp Google Apps Script Webhook & Lưu trữ)
let GOOGLE_SHEET_WEBAPP_URL = process.env.GOOGLE_SHEET_WEBAPP_URL || 'https://script.google.com/macros/s/AKfycbxFermBx2LDFVFBCr6fmTyL0KmYbmo1ZQD8mHZH5UZrrED2d60s8V0QNqxlf-2hOE4GpQ/exec';

app.post('/api/feedback', async (req, res) => {
    try {
        const payload = req.body || {};
        const {
            type = 'report_movie',
            movieName = '',
            movieSlug = '',
            episode = '',
            server = '',
            issueType = '',
            description = '',
            userName = 'Khách vãng lai',
            userEmail = '',
            currentUrl = ''
        } = payload;

        console.log(`📥 [Feedback/Report] Đã nhận phản hồi loại: ${type} từ ${userName} (${userEmail || 'N/A'}) - Phim: ${movieName}`);

        // Forward to Google Apps Script Web App nếu đã cấu hình
        if (GOOGLE_SHEET_WEBAPP_URL) {
            try {
                // 1. Thử gửi POST payload
                fetch(GOOGLE_SHEET_WEBAPP_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify(payload),
                    redirect: 'follow'
                }).then(async r => {
                    const text = await r.text();
                    console.log('📤 [Feedback] Google Apps Script POST response:', text.slice(0, 100));
                }).catch(async err => {
                    // 2. Fallback sang GET query params nếu POST bị mạng chặn
                    try {
                        const params = new URLSearchParams({
                            type: payload.type || '',
                            movieName: payload.movieName || '',
                            episode: payload.episode || '',
                            issueType: payload.issueType || '',
                            description: payload.description || '',
                            userName: payload.userName || '',
                            userEmail: payload.userEmail || '',
                            currentUrl: payload.currentUrl || ''
                        });
                        const getUrl = `${GOOGLE_SHEET_WEBAPP_URL}?${params.toString()}`;
                        const r = await fetch(getUrl, { method: 'GET', redirect: 'follow' });
                        const text = await r.text();
                        console.log('📤 [Feedback] Google Apps Script GET fallback response:', text.slice(0, 100));
                    } catch (e) { }
                });
            } catch (err) {
                console.warn('[Feedback] Error sending to Google Sheet:', err.message);
            }
        }



        // 3. Lưu trữ bản sao vĩnh viễn trên Server (data/feedbacks.json)
        try {
            const fs = require('fs');
            const path = require('path');
            const dataDir = path.join(__dirname, 'data');
            if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
            const filePath = path.join(dataDir, 'feedbacks.json');
            let list = [];
            if (fs.existsSync(filePath)) {
                try { list = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { list = []; }
            }
            list.unshift({
                ...payload,
                createdAt: new Date().toISOString()
            });
            fs.writeFileSync(filePath, JSON.stringify(list.slice(0, 500), null, 2), 'utf8');
        } catch (e) {
            console.warn('[Feedback] Lưu file backup lỗi:', e.message);
        }

        return res.json({
            success: true,
            message: 'Đã tiếp nhận phản hồi thành công! Cảm ơn sự đóng góp của bạn.'
        });

    } catch (e) {
        console.error('[Feedback] Handler error:', e);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tiếp nhận phản hồi' });
    }
});

// Xem danh sách phản hồi và báo lỗi đã thu thập trên server (Chỉ Admin)
app.get('/api/feedbacks', requireAdmin, (req, res) => {
    try {
        const fs = require('fs');
        const path = require('path');
        const filePath = path.join(__dirname, 'data', 'feedbacks.json');
        if (fs.existsSync(filePath)) {
            const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            return res.json({ success: true, count: data.length, data });
        }
        return res.json({ success: true, count: 0, data: [] });
    } catch (e) {
        return res.json({ success: false, data: [] });
    }
});

app.post('/api/admin/set-google-sheet-url', requireAdmin, (req, res) => {
    const { url } = req.body || {};
    if (url && typeof url === 'string' && /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/i.test(url.trim())) {
        GOOGLE_SHEET_WEBAPP_URL = url.trim();
        console.log('✅ Đã cập nhật GOOGLE_SHEET_WEBAPP_URL:', GOOGLE_SHEET_WEBAPP_URL);
        return res.json({ success: true, url: GOOGLE_SHEET_WEBAPP_URL });
    }
    return res.status(400).json({ success: false, message: 'URL Google Apps Script không hợp lệ' });
});




// ==========================================
// 🚀 Dynamic SEO Sitemaps & Robots.txt đã được chuyển sang routes/seo.routes.js
// ==========================================

// ==========================================
// 🛡️ APHIM SUPER ENTERPRISE ADMIN SUITE ROUTES (SECRET PATH: /aphim-quan-tri-2026)
// ==========================================

// Global adminPrefix for views
app.use((req, res, next) => {
    res.locals.adminPrefix = ADMIN_SECRET_PATH;
    next();
});

// 1. Admin Dashboard (Overview & Realtime KPI)
app.get([ADMIN_SECRET_PATH, `${ADMIN_SECRET_PATH}/dashboard`], (req, res) => {
    res.render('admin/dashboard', {
        title: 'Bảng Điều Khiển KPI & Doanh Thu',
        activePage: 'dashboard',
        pageTitle: 'Bảng Điều Khiển KPI',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 2. Admin Movies Management
app.get(`${ADMIN_SECRET_PATH}/movies`, (req, res) => {
    res.render('admin/movies', {
        title: 'Quản Lý Kho Phim & API Stream',
        activePage: 'movies',
        pageTitle: 'Kho Phim API',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 3. Admin Users & Gamification (Xu/XP, Streaks)
app.get(`${ADMIN_SECRET_PATH}/users`, (req, res) => {
    res.render('admin/users', {
        title: 'Quản Lý Thành Viên & Gamification',
        activePage: 'users',
        pageTitle: 'Thành Viên & Xu/XP',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 4. Admin Subscriptions (VIP tiers & Transactions)
app.get(`${ADMIN_SECRET_PATH}/subscriptions`, (req, res) => {
    res.render('admin/subscriptions', {
        title: 'Gói VIP, Bảng Giá & Doanh Thu',
        activePage: 'subscriptions',
        pageTitle: 'Gói VIP & Doanh Thu',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 5. Admin Banners & Hero Slider
app.get(`${ADMIN_SECRET_PATH}/banners`, (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    clearPublicEdgeCache(res);
    res.render('admin/banners', {
        title: 'Quản Lý Banners & Slider',
        activePage: 'banners',
        pageTitle: 'Banners & Slider',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 5B. Admin Web Notifications Studio
app.get(`${ADMIN_SECRET_PATH}/notifications`, (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    clearPublicEdgeCache(res);
    res.render('admin/notifications', {
        title: 'Trung Tâm Thông Báo Web — APhim Admin',
        activePage: 'notifications',
        pageTitle: 'Thông Báo Web',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 6. Admin Comments & Live Chat Moderation
app.get(`${ADMIN_SECRET_PATH}/comments`, (req, res) => {
    res.render('admin/comments', {
        title: 'Kiểm Duyệt Bình Luận & Phòng Chat',
        activePage: 'comments',
        pageTitle: 'Bình Luận & Chat',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 7. Admin Settings & Security
app.get(`${ADMIN_SECRET_PATH}/settings`, (req, res) => {
    res.render('admin/settings', {
        title: 'Cài Đặt Hệ Thống & Bảo Mật Enterprise',
        activePage: 'settings',
        pageTitle: 'Cấu Hình & Security',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 7B. Admin Security Audit & Intrusion Monitor
app.get([`${ADMIN_SECRET_PATH}/security`, `${ADMIN_SECRET_PATH}/security-audit`, `${ADMIN_SECRET_PATH}/security-logs`], (req, res) => {
    res.render('admin/security', {
        title: 'Giám Sát An Ninh & Cảnh Báo Xâm Nhập Enterprise',
        activePage: 'security',
        pageTitle: 'Giám Sát An Ninh',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 8. Admin Google Trends 24h Management
app.get(`${ADMIN_SECRET_PATH}/trends`, (req, res) => {
    res.render('admin/trends', {
        title: 'Quản Lý Google Trends 24h & Đề Cử',
        activePage: 'trends',
        pageTitle: 'Google Trends 24h',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 9. Admin Social Studio (Marketing Fanpage AI)
app.get(`${ADMIN_SECRET_PATH}/social-studio`, (req, res) => {
    res.render('admin/social-studio', {
        title: 'Social Studio — Marketing Fanpage AI',
        activePage: 'social-studio',
        pageTitle: 'Social Studio AI',
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 9B. Admin Smart TV & Fleet Management (Sub-route SSR per tab)
const SMART_TV_TAB_MAP = {
    '': { tab: 'overview', subTitle: 'Tổng Quan & Phân Tích' },
    'tong-quan': { tab: 'overview', subTitle: 'Tổng Quan & Phân Tích' },
    'overview': { tab: 'overview', subTitle: 'Tổng Quan & Phân Tích' },
    'thiet-bi': { tab: 'devices', subTitle: 'Thiết Bị TV' },
    'devices': { tab: 'devices', subTitle: 'Thiết Bị TV' },
    'nhat-ky-qr': { tab: 'pair-logs', subTitle: 'Nhật Ký Ghép Mã QR' },
    'pair-logs': { tab: 'pair-logs', subTitle: 'Nhật Ký Ghép Mã QR' },
    'cau-hinh': { tab: 'config', subTitle: 'Cấu Hình & Phát Hành APK' },
    'config': { tab: 'config', subTitle: 'Cấu Hình & Phát Hành APK' },
    'audit-logs': { tab: 'audit-logs', subTitle: 'Nhật Ký & Xuất Dữ Liệu' },
    'audit': { tab: 'audit-logs', subTitle: 'Nhật Ký & Xuất Dữ Liệu' },
    'nhat-ky': { tab: 'audit-logs', subTitle: 'Nhật Ký & Xuất Dữ Liệu' }
};

app.get([`${ADMIN_SECRET_PATH}/smart-tv`, `${ADMIN_SECRET_PATH}/smart-tv/:subTab`], (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    clearPublicEdgeCache(res);

    // Server-side admin cookie guard (fast local HMAC check; compatible with Admin PJAX & /login bootstrap redirect)
    const cookieHeader = String(req.headers.cookie || '');
    const sessionCookie = extractCookieValue(cookieHeader, 'aphim_admin_session');
    const tokenCookie = extractCookieValue(cookieHeader, 'aphim_admin_token');
    const hasValidAdminCookie = Boolean(
        (sessionCookie && verifyAdminSessionToken(sessionCookie)) ||
        (tokenCookie && verifyAdminSessionToken(tokenCookie))
    );
    if (!hasValidAdminCookie) {
        const safeRedirect = (req.originalUrl && req.originalUrl.startsWith(ADMIN_SECRET_PATH))
            ? req.originalUrl
            : `${ADMIN_SECRET_PATH}/smart-tv`;
        return res.redirect(302, `${ADMIN_SECRET_PATH}/login?redirect=${encodeURIComponent(safeRedirect)}`);
    }

    const rawSubTab = typeof req.params.subTab === 'string' ? req.params.subTab.trim().toLowerCase() : '';
    if (rawSubTab && !Object.prototype.hasOwnProperty.call(SMART_TV_TAB_MAP, rawSubTab)) {
        return res.redirect(302, `${ADMIN_SECRET_PATH}/smart-tv`);
    }

    const rawQueryTab = !rawSubTab && typeof req.query.tab === 'string' ? req.query.tab.trim().toLowerCase() : '';
    const resolved = (rawSubTab && SMART_TV_TAB_MAP[rawSubTab])
        || (rawQueryTab && Object.prototype.hasOwnProperty.call(SMART_TV_TAB_MAP, rawQueryTab) ? SMART_TV_TAB_MAP[rawQueryTab] : null)
        || SMART_TV_TAB_MAP[''];

    const activeTvTab = resolved.tab;
    const subTitle = resolved.subTitle;

    res.render('admin/smart-tv', {
        title: `${subTitle} — Smart TV & Thiết Bị`,
        activePage: 'smart-tv',
        pageTitle: activeTvTab === 'overview' ? 'Smart TV & Thiết Bị' : `Smart TV · ${subTitle}`,
        activeTvTab,
        tvSubTitle: subTitle,
        adminPrefix: ADMIN_SECRET_PATH,
        adminPath: ADMIN_SECRET_PATH
    });
});

// 10. Admin Login Portal
app.get(`${ADMIN_SECRET_PATH}/login`, (req, res) => {
    const isSecureReq = process.env.NODE_ENV === 'production' || req.secure || req.headers['x-forwarded-proto'] === 'https';

    // Nếu bị đá về từ phiên hết hạn / đăng xuất -> server chủ động xóa sạch cả cookie HttpOnly & Secure để chặn tuyệt đối vòng lặp redirect
    if (req.query.expired === '1' || req.query.logged_out === '1') {
        const clearOpts = { path: '/', sameSite: 'Lax', secure: isSecureReq };
        res.clearCookie('aphim_admin_token', { ...clearOpts, httpOnly: false });
        res.clearCookie('aphim_admin_token', { path: '/' });
        res.clearCookie('aphim_admin_session', { ...clearOpts, httpOnly: true });
        res.clearCookie('aphim_admin_session', { path: '/' });
        res.clearCookie('cinestream_admin_token', { ...clearOpts, httpOnly: false });
        res.clearCookie('cinestream_admin_token', { path: '/' });
        res.clearCookie('adminToken', { ...clearOpts, httpOnly: false });
        res.clearCookie('adminToken', { path: '/' });
    }

    // Generate secure CSRF token for this admin login session
    const crypto = require('crypto');
    const csrfToken = crypto.randomBytes(24).toString('hex');
    res.cookie('aphim_csrf_login', csrfToken, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: isSecureReq,
        maxAge: 30 * 60 * 1000 // 30 phút
    });

    res.render('admin/login', {
        title: 'Đăng Nhập Quản Trị Viên',
        activePage: 'login',
        pageTitle: 'Đăng Nhập',
        turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '0x4AAAAAAFg_6li9AZQECDb9',
        csrfToken: csrfToken,
        adminPrefix: ADMIN_SECRET_PATH
    });
});

// 🛑 HONEYPOT & PROBE BLOCKER FOR LEGACY /admin PATHS
// Trả về 404 thuần túy để bot/kẻ tấn công tưởng rằng không hề tồn tại trang admin trên máy chủ
app.use('/admin', (req, res) => {
    const clientIp = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress;
    console.warn(`[SHIELD BLOCKED] 404 Fake Admin Probe: ${req.method} ${req.originalUrl} from IP: ${clientIp}`);
    res.status(404).type('html').send(`<!DOCTYPE html>
<html>
<head><title>404 Not Found</title></head>
<body>
<h1>404 Not Found</h1>
<p>The requested URL was not found on this server.</p>
<hr>
<address>APhim Server at ${req.headers.host || 'aphim.store'}</address>
</body>
</html>`);
});

// ==========================================
// 🗑️ MOCK APIs ĐÃ BỊ XÓA
// Tất cả APIs thật đã được mount ở phần đầu file
// qua các routes files riêng biệt
// ==========================================

// API: Clear Cache (giữ lại để backward compat)
app.post('/api/admin/cache/clear', requireAdmin, (req, res) => {
    vsmovCache.clear();
    nguoncCache.clear();
    sofaflixFastCache.clear();
    mergedCache.clear();
    tmdbCache.clear();
    movieMetadataCache.clear();
    bilingualNegativeMissCache.clear();
    ssrListingCache.clear();
    invalidateMovieCommentsCache();
    invalidateHomeShowcaseCommentsCache();
    if (typeof global.clearUserProfileCache === 'function') global.clearUserProfileCache();
    if (typeof global.clearCommentProfileCache === 'function') global.clearCommentProfileCache();
    if (typeof global.invalidateCommunityHubCache === 'function') global.invalidateCommunityHubCache();
    if (typeof global.clearLeaderboardMetaCache === 'function') global.clearLeaderboardMetaCache();
    if (typeof adminRoutes.invalidateAdminCache === 'function') adminRoutes.invalidateAdminCache();
    if (typeof global.invalidateHiddenListCache === 'function') global.invalidateHiddenListCache();
    if (typeof seoRoutes.clearSitemapCache === 'function') {
        seoRoutes.clearSitemapCache();
    }
    if (typeof global.invalidateHeroCache === 'function') global.invalidateHeroCache();
    if (typeof global.invalidateInterestsCache === 'function') global.invalidateInterestsCache();
    if (typeof global.invalidateMobile3DShowcaseCache === 'function') global.invalidateMobile3DShowcaseCache();
    if (typeof global.invalidateSettingsRouteCache === 'function') global.invalidateSettingsRouteCache();
    try { global.invalidateTvCatalogCaches?.(); } catch (_) {}
    try { global.invalidateStreamHiddenCache?.(); } catch (_) {}
    try { global.invalidateTaiAppCache?.(); } catch (_) {}
    try { liveTvService.invalidateCache(); _ssrHubHtmlCache.delete('live-tv:home'); } catch (_) {}
    try { phimNganService.clearAllCaches(); for (const k of _ssrHubHtmlCache.keys()) if (k.startsWith('phim-ngan:')) _ssrHubHtmlCache.delete(k); } catch (_) {}
    try { tvFleet.publishCatalogCacheInvalidation?.({ scope: 'all' }); } catch (_) {}
    console.log('🧹 [ADMIN] Đã xóa cache hệ thống!');
    res.json({ success: true, message: 'Đã xóa cache thành công!' });
});

// Start Server
server.listen(PORT, () => {
    console.log(`🚀 APhim Super đang chạy tại: http://localhost:${PORT} [role=${TV_NODE_ROLE}]`);
    console.log(`🔵 Supabase: ${process.env.SUPABASE_URL ? '✅ Đã cấu hình' : '❌ Chưa cấu hình'}`);
    console.log(`🟠 MongoDB : ${process.env.MONGODB_URI && !process.env.MONGODB_URI.includes('<YOUR_MONGODB_PASSWORD>') ? '✅ Đang kết nối...' : '❌ Chưa cấu hình password'}`);
    console.log(`🟢 Firebase: ✅ Client-side (aphim-super-new)`);

    // 🔁 Khởi chạy Redis Pub/Sub Bus đồng bộ Smart TV đa VPS (tự bỏ qua nếu chưa cấu hình REDIS_URL)
    try {
        const busState = tvFleet.initRedisFleetBus();
        console.log(`🟣 TV Redis Bus: ${busState.enabled ? `Đang kết nối (node=${busState.nodeId})` : 'Chế độ 1 VPS (chưa bật REDIS_URL)'}`);
    } catch (e) {
        console.warn('[TV Redis Bus] ⚠️ Không thể khởi tạo:', e.message);
    }

    if (IS_TV_API_NODE) {
        console.log('📺 [TV-API Node] Chạy chế độ chuyên dụng Smart TV Gateway — đã tắt toàn bộ crawler/SSR/IndexNow để tối ưu RAM/CPU.');
        setTimeout(() => {
            if (typeof global.prewarmPublicSettingsCache === 'function') {
                global.prewarmPublicSettingsCache();
            }
        }, 300);
        // Giữ đồng bộ Supabase Realtime cho hồ sơ VIP/Khóa tài khoản trên TV-API node
        setTimeout(() => {
            try {
                initCrossInstanceProfileRealtime();
            } catch (_) {}
        }, 1200);
        return;
    }

    console.log(`⚡ IndexNow: ✅ Tự động lập chỉ mục Bing & Yandex`);

    // ⚡ Làm nóng ngay SSR HTML trang chủ + /api/settings/public sau 150ms khi khởi động server
    // Bảo đảm khách đầu tiên từ Google Search bấm vào luôn gặp X-SSR-Cache: HIT (~0ms SSR)
    setTimeout(() => {
        if (typeof global.prewarmPublicSettingsCache === 'function') {
            global.prewarmPublicSettingsCache();
        }
        tvFleet.getTvRemoteConfig().catch(() => {});
        refreshHomepageCacheBackground();
    }, 150);

    // ⚡ Cross-instance Supabase Realtime bridge (optional, fail-silent if Realtime publication disabled)
    setTimeout(() => {
        try {
            initCrossInstanceProfileRealtime();
        } catch (_) {}
    }, 1200);

    // 🔄 TỰ ĐỘNG ĐỒNG BỘ DANH MỤC PHIM SONG NGỮ (tránh catalog bị lỗi thời)
    // Lần 1: sau 30 giây kể từ khi server khởi động (tránh làm nặng lúc start)
    setTimeout(async () => {
        try {
            const { syncBilingualCatalog } = require('./lib/bilingual.service');
            const count = await syncBilingualCatalog();
            console.log(`[Auto Sync Bilingual] ✅ Đồng bộ lần đầu thành công: ${count} phim song ngữ.`);
        } catch (e) {
            console.warn('[Auto Sync Bilingual] ⚠️ Lỗi đồng bộ lần đầu:', e.message);
        }
    }, 30 * 1000);

    // ⚡ WARM-UP CACHE: Preload metadata cho Hero (Desktop & Mobile), Đề Cử và 24 phim Song Ngữ đầu trang
    // Giúp click vào bất kỳ phim nào ở các mục phía trên trang chủ đều phản hồi tức thì (~30-40ms)
    const _warmingQueue = [];
    const _warmingInFlight = new Set();
    let _warmingActive = false;

    async function drainWarmQueue() {
        if (_warmingActive) return;
        _warmingActive = true;
        try {
            while (_warmingQueue.length > 0) {
                const batch = _warmingQueue.splice(0, 3);
                await Promise.all(batch.map(async (slug) => {
                    try {
                        const existing = movieMetadataCache.get(slug);
                        if (!existing || (Date.now() - existing.ts > MOVIE_CACHE_TTL)) {
                            await fetchMovieMetadata(slug);
                        }
                    } catch (_) {
                    } finally {
                        _warmingInFlight.delete(slug);
                    }
                }));
                if (_warmingQueue.length > 0) {
                    await new Promise(r => setTimeout(r, 150));
                }
            }
        } finally {
            _warmingActive = false;
        }
    }

    global.warmMovieMetadataSlugs = function (slugs) {
        if (!Array.isArray(slugs)) return;
        let added = false;
        try {
            const { getCanonicalSlug } = require('./lib/bilingual.service');
            for (const raw of slugs) {
                if (!raw) continue;
                const clean = String(getCanonicalSlug(raw) || raw).trim().toLowerCase();
                if (!clean || _warmingInFlight.has(clean)) continue;
                const existing = movieMetadataCache.get(clean);
                if (existing && (Date.now() - existing.ts < MOVIE_CACHE_TTL)) continue;
                _warmingInFlight.add(clean);
                _warmingQueue.push(clean);
                added = true;
            }
        } catch (_) {}
        if (added) drainWarmQueue();
    };

    setTimeout(async () => {
        try {
            const [heroSlides, mobileShowcase] = await Promise.all([
                getDesktopHeroSlides().catch(() => null),
                getMobile3DShowcase().catch(() => null)
            ]);
            const prioritySlugs = [];
            if (Array.isArray(heroSlides)) {
                heroSlides.forEach(s => { if (s && (s.movieSlug || s.slug)) prioritySlugs.push(s.movieSlug || s.slug); });
            }
            if (Array.isArray(mobileShowcase)) {
                mobileShowcase.forEach(s => { if (s && (s.movieSlug || s.slug)) prioritySlugs.push(s.movieSlug || s.slug); });
            }
            const PINNED_SLUGS = [
                'nhat-au-xuan', 'minecraft', 'quat-mo-trung-ma', 'deadpool-va-wolverine',
                'viec-ma-luong-quai', 'bac-si-x', '100-ngay-lua-doi',
                'buoc-vao-tim-em', 'giua-nhung-buoc-chan', 'nap-day-trai-tim',
                'keo-ngot-tinh-yeu', 'tai-phiet-va-canh-sat-phan-2', 'sep-chinh-la-than-tuong',
                'trung-so-doc-dac-van-phai-di-lam', 'ga-kim-thoa', 'thuong-cong-chua',
                'mi-anh-than-bo', 'ban-gai-thien-tai', 'khong-the-thay-the-2026',
                'tieu-thanh-luong-phuong', 'ngu-dinh-dao', 'vision-truy-tim-ban-nga',
                'vung-dat-quy-du-2026', 'quy-quyet-ranh-gioi-vo-dinh', 'carrie-2026',
                'tau-buon-nguoi-2026', 'tieng-yeu-nay-anh-dich-duoc-khong',
                'dac-vu-kim-tai-khoi-dong', 'tinh-yeu-doc-nhat'
            ];
            global.warmMovieMetadataSlugs([...prioritySlugs, ...PINNED_SLUGS]);
        } catch (_) {}
    }, 2000); // Bắt đầu ngay sau 2 giây theo lô song song 3 phim/lượt

    // Lần tiếp theo: mỗi 12 tiếng (giữ catalog luôn mới nhất)
    setInterval(async () => {
        try {
            const { syncBilingualCatalog } = require('./lib/bilingual.service');
            const count = await syncBilingualCatalog();
            console.log(`[Auto Sync Bilingual] 🔄 Cập nhật định kỳ: ${count} phim song ngữ.`);
        } catch (e) {
            console.warn('[Auto Sync Bilingual] ⚠️ Lỗi cập nhật định kỳ:', e.message);
        }
    }, 12 * 60 * 60 * 1000);

    // ⚡ IndexNow Engine: Tự động thu thập và gửi 50-100 URL phim/tập mới nhất đến Bing & Yandex
    // Lần đầu chạy sau 2 phút để không nghẽn tài nguyên khởi động server
    setTimeout(async () => {
        try {
            const res = await autoSubmitRecentMovies();
            if (res && res.success) {
                console.log(`[IndexNow Startup] ⚡ Đã tự động ping ${res.count || 0} URL mới lên Bing & Yandex.`);
            }
        } catch (e) {
            console.warn('[IndexNow Startup] ⚠️ Lỗi ping IndexNow lần đầu:', e.message);
        }
    }, 2 * 60 * 1000);

    // Định kỳ mỗi 60 phút quét và ping tự động
    setInterval(async () => {
        try {
            const res = await autoSubmitRecentMovies();
            if (res && res.success) {
                console.log(`[IndexNow Interval] ⚡ Đã tự động ping định kỳ ${res.count || 0} URL lên Bing & Yandex.`);
            }
        } catch (e) {
            console.warn('[IndexNow Interval] ⚠️ Lỗi ping IndexNow định kỳ:', e.message);
        }
    }, 60 * 60 * 1000);

});

server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.error(`❌ Cổng ${PORT} đã bị dùng! Hãy tắt tiến trình khác.`);
    } else {
        console.error('❌ Lỗi server:', err);
    }
});

// ==========================================
// 🛡️ GRACEFUL SHUTDOWN (SIGTERM / SIGINT) & UNHANDLED REJECTION LOGGING (P1-5)
// ==========================================
process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    console.error('⚠️ [UnhandledRejection]', msg);
    try {
        if (reason instanceof Error) {
            logger.error(reason);
        } else {
            logger.error(`UnhandledRejection: ${msg}`);
        }
    } catch (_) {}
});

let isShuttingDown = false;
async function gracefulShutdown(signal) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`🛑 [Shutdown] Nhận tín hiệu ${signal}, bắt đầu đóng kết nối an toàn...`);

    const forceExitTimer = setTimeout(() => {
        console.warn('⚠️ [Shutdown] Hết 10s chờ đóng kết nối, thoát tiến trình.');
        process.exit(0);
    }, 10000);
    if (typeof forceExitTimer.unref === 'function') {
        forceExitTimer.unref();
    }

    try {
        if (_serverHealthMonitorTimer) clearInterval(_serverHealthMonitorTimer);
        if (_eventLoopHistogram && typeof _eventLoopHistogram.disable === 'function') {
            _eventLoopHistogram.disable();
        }
    } catch (_) {}

    // 1. Đóng toàn bộ TV/Admin SSE và flush presence dirty vào MongoDB
    try {
        if (tvFleet && typeof tvFleet.shutdownTvSseAndFlush === 'function') {
            const tvShutdownResult = await tvFleet.shutdownTvSseAndFlush();
            console.log('📺 [Shutdown] TV SSE & presence flushed:', tvShutdownResult);
        }
    } catch (tvErr) {
        console.warn('⚠️ [Shutdown] shutdownTvSseAndFlush warning:', tvErr?.message || tvErr);
    }

    // 2. Đóng Socket.IO (nếu có)
    try {
        if (io && typeof io.close === 'function') {
            await new Promise((resolve) => {
                try { io.close(() => resolve()); } catch (_) { resolve(); }
            });
        }
    } catch (_) {}

    // 3. Đóng HTTP server
    try {
        await new Promise((resolve) => {
            if (!server || !server.listening) return resolve();
            try {
                server.close(() => resolve());
                if (typeof server.closeIdleConnections === 'function') {
                    server.closeIdleConnections();
                }
            } catch (_) {
                resolve();
            }
        });
    } catch (_) {}

    clearTimeout(forceExitTimer);
    console.log('✅ [Shutdown] Đã đóng server hoàn tất.');
    process.exit(0);
}

process.on('SIGTERM', () => { gracefulShutdown('SIGTERM'); });
process.on('SIGINT', () => { gracefulShutdown('SIGINT'); });

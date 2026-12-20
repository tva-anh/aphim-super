/**
 * routes/tv.routes.js
 * Isolated Smart TV Backend Bridge cho APhim TV (tv.aphim.store & Android TV / Tizen / webOS)
 * Chia sẻ 100% kho phim thật, Custom R2/M3U8/VIP streams, Song Ngữ subtitles, 4K catalog,
 * Supabase Auth/VIP và MongoDB WatchHistory/Favorites/Gamification.
 */
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const dns = require('dns');
const net = require('net');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const axios = require('axios');
const rateLimit = require('express-rate-limit');

const { requireAuth, signTvSessionToken, verifyTvSessionToken } = require('../middleware/auth.middleware');
const { supabaseAdmin, createStatelessSupabaseClient } = require('../lib/supabase');
const TvPairSession = require('../models/TvPairSession');
const TvDeviceSession = require('../models/TvDeviceSession');
const WatchHistory = require('../models/WatchHistory');
const Gamification = require('../models/Gamification');
const MovieOverride = require('../models/MovieOverride');
const SiteSetting = require('../models/SiteSetting');
const SecurityLog = require('../models/SecurityLog');
const DeletedAccount = require('../models/DeletedAccount');
const customStreams = require('../lib/customStreams');
const bilingualService = require('../lib/bilingual.service');
const trendsControl = require('../lib/trendsControl');
const communityHub = require('../lib/communityHub.service');
const tvFleet = require('../lib/tvFleet.service');
const { trustUpstreamHost, signProxyUrl, isPrivateOrReservedIp } = require('../lib/securityShield');
const upstreamBreaker = require('../lib/upstreamBreaker');
const streamRanker = require('../lib/streamRanker');
const liveTvService = require('../lib/liveTv.service');
const movieRoutes = require('./movie.routes');
const feedbackRoutes = require('./feedback.routes');

let moviesControl = null;
try {
    moviesControl = require('../lib/moviesControl');
} catch (_) {
    moviesControl = null;
}

let framesNameMap = {};
try {
    framesNameMap = require('../public/js/admin/frames-map.json') || {};
} catch (_) {
    framesNameMap = {};
}

function resolveTvUserFrame(profile, gamif, meta) {
    const p = profile || {};
    const g = gamif || {};
    const m = meta || {};
    let resolved = { equippedFrame: '', equippedFrameUrl: '', equippedFrameClass: '' };
    try {
        if (communityHub && communityHub._internal && typeof communityHub._internal.resolveUserFrame === 'function') {
            resolved = communityHub._internal.resolveUserFrame(p, {}, {
                gamifEquippedFrame: typeof g.equipped_frame === 'string' ? g.equipped_frame.trim() : '',
                gamifEquippedFrameUrl: typeof g.equipped_frame_url === 'string' ? g.equipped_frame_url.trim() : '',
                gamifEquippedFrameClass: typeof g.equipped_frame_class === 'string' ? g.equipped_frame_class.trim() : '',
                equippedFrame: String(m.equipped_frame ?? m.equippedFrame ?? '').trim(),
                equippedFrameUrl: String(m.equipped_frame_url ?? m.equippedFrameUrl ?? '').trim(),
                equippedFrameClass: String(m.equipped_frame_class ?? m.equippedFrameClass ?? '').trim()
            }) || resolved;
        }
    } catch (_) {}

    const frameId = String(resolved.equippedFrame || '').trim();
    if (!frameId || frameId === 'frame_none' || frameId === 'none') {
        const directUrl = String(resolved.equippedFrameUrl || '').trim();
        const directClass = directUrl ? '' : String(resolved.equippedFrameClass || '').trim();
        return {
            equippedFrame: frameId === 'frame_none' ? 'frame_none' : '',
            equippedFrameUrl: directUrl,
            equippedFrameClass: directClass,
            equippedFrameName: ''
        };
    }

    const frameUrl = String(resolved.equippedFrameUrl || '').trim();
    const frameClass = frameUrl ? '' : String(resolved.equippedFrameClass || '').trim();
    const frameName = framesNameMap[frameId] || (frameId.startsWith('disc_frame_') ? 'Khung VIP' : '');
    return {
        equippedFrame: frameId,
        equippedFrameUrl: frameUrl,
        equippedFrameClass: frameClass,
        equippedFrameName: frameName
    };
}

const PUBLIC_SITE_ORIGIN = String(
    process.env.PUBLIC_SITE_ORIGIN || process.env.SITE_PUBLIC_URL || 'https://aphim.store'
).trim().replace(/\/+$/, '');
const TV_ACTIVATE_ORIGIN = String(
    process.env.TV_ACTIVATE_BASE_URL || process.env.PUBLIC_SITE_ORIGIN || 'https://aphim.store'
).trim().replace(/\/+$/, '');

const ALLOWED_TV_API_HOSTS = new Set([
    'aphim.store',
    'www.aphim.store',
    'tv.aphim.store',
    'tv-api.aphim.store'
]);
try {
    const tvApiOrigin = String(process.env.TV_API_PUBLIC_ORIGIN || '').trim();
    if (tvApiOrigin) {
        const parsedTvApi = new URL(tvApiOrigin);
        if (parsedTvApi.host) ALLOWED_TV_API_HOSTS.add(parsedTvApi.host.toLowerCase());
    }
} catch (_) {}
try {
    const parsedPublic = new URL(PUBLIC_SITE_ORIGIN);
    if (parsedPublic.host) ALLOWED_TV_API_HOSTS.add(parsedPublic.host.toLowerCase());
} catch (_) {}
try {
    const parsedActivate = new URL(TV_ACTIVATE_ORIGIN);
    if (parsedActivate.host) ALLOWED_TV_API_HOSTS.add(parsedActivate.host.toLowerCase());
} catch (_) {}

// ==========================================
// BOUNDED OUTBOUND HTTP AGENT & CONCURRENCY SEMAPHORE (P0-5)
// ==========================================
const TV_HTTP_HEADERS = {
    'Accept': 'application/json',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
};

const tvHttpsAgent = new https.Agent({
    keepAlive: true,
    maxSockets: 25,
    maxFreeSockets: 10,
    timeout: 10000
});

const tvAxios = axios.create({
    httpsAgent: tvHttpsAgent,
    headers: TV_HTTP_HEADERS
});

const MAX_TV_OUTBOUND = 6;
const MAX_TV_OUTBOUND_QUEUE = 24;
let _tvOutboundActive = 0;
const _tvOutboundWaiters = [];

async function withTvOutboundLimit(fn) {
    if (_tvOutboundActive >= MAX_TV_OUTBOUND) {
        if (_tvOutboundWaiters.length >= MAX_TV_OUTBOUND_QUEUE) {
            const err = new Error('TV outbound concurrency queue overloaded');
            err.code = 'TV_OUTBOUND_OVERLOADED';
            err.statusCode = 503;
            throw err;
        }
        await new Promise((resolve) => _tvOutboundWaiters.push(resolve));
    }
    _tvOutboundActive++;
    try {
        return await fn();
    } finally {
        _tvOutboundActive = Math.max(0, _tvOutboundActive - 1);
        const next = _tvOutboundWaiters.shift();
        if (next) next();
    }
}

// Dedicated lightweight outbound lane for /api/tv/search so search never stalls behind movie-detail fanout
const MAX_TV_SEARCH_OUTBOUND = 6;
const MAX_TV_SEARCH_OUTBOUND_QUEUE = 24;
let _tvSearchOutboundActive = 0;
const _tvSearchOutboundWaiters = [];

async function withTvSearchOutboundLimit(fn) {
    if (_tvSearchOutboundActive >= MAX_TV_SEARCH_OUTBOUND) {
        if (_tvSearchOutboundWaiters.length >= MAX_TV_SEARCH_OUTBOUND_QUEUE) {
            const err = new Error('TV search outbound concurrency queue overloaded');
            err.code = 'TV_SEARCH_OUTBOUND_OVERLOADED';
            err.statusCode = 503;
            throw err;
        }
        await new Promise((resolve) => _tvSearchOutboundWaiters.push(resolve));
    }
    _tvSearchOutboundActive++;
    try {
        return await fn();
    } finally {
        _tvSearchOutboundActive = Math.max(0, _tvSearchOutboundActive - 1);
        const next = _tvSearchOutboundWaiters.shift();
        if (next) next();
    }
}

// ==========================================
// PAIR CODE, RATE LIMITERS & SECURITY HELPERS
// ==========================================
const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (no 0/O/1/I)
const PAIR_TTL_SECONDS = 300;
const PAIR_TTL_MS = PAIR_TTL_SECONDS * 1000;

function tvIpKey(req) {
    const ip = tvFleet.extractClientIp(req) || req.ip || 'unknown';
    return typeof rateLimit.ipKeyGenerator === 'function' ? rateLimit.ipKeyGenerator(ip) : ip;
}

const pairLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 phút
    max: 40, // 40 requests / 5 phút / IP (dùng cho scanned/reject/confirm)
    keyGenerator: (req) => `pair:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        message: 'Quá nhiều yêu cầu ghép nối TV từ IP của bạn, vui lòng thử lại sau 5 phút.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const pairCreatePerTvLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 phút
    max: 60, // Trần cứng ngoài; giới hạn động policy.qrCreateLimitPer5mPerTv (mặc định 6) kiểm tra trong handler
    keyGenerator: (req) => {
        const ipPart = tvIpKey(req);
        const tvIdPart = String(req.body?.tvId || req.headers?.['x-tv-id'] || '').trim().slice(0, 64) || 'anon';
        return `create-tv:${ipPart}:${tvIdPart}`;
    },
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        code: 'PAIR_CREATE_RATE_LIMITED',
        message: 'Thiết bị TV này vừa tạo quá nhiều mã QR liên tiếp. Vui lòng đợi vài phút hoặc dùng mã hiện có.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const pairCreatePerIpLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 phút
    max: 200, // Trần cứng ngoài; giới hạn động policy.qrCreateLimitPer5mPerIp (mặc định 20) kiểm tra trong handler
    keyGenerator: (req) => `create-ip:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        code: 'PAIR_CREATE_IP_LIMITED',
        message: 'Quá nhiều yêu cầu tạo mã QR từ địa chỉ mạng này, vui lòng thử lại sau 5 phút.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const pairPollLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 phút
    max: 120, // 120 requests / 5 phút / IP (KHÔNG chứa req.params.code để chống lách brute-force mã 6 ký tự)
    keyGenerator: (req) => `poll-ip:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        message: 'Tần suất kiểm tra mã ghép nối quá cao, vui lòng đợi vài giây.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const pairPollPerTvLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 phút
    max: 100, // Giới hạn bổ sung theo IP + tvId
    keyGenerator: (req) => {
        const ipPart = tvIpKey(req);
        const tvIdPart = String(req.query?.tvId || req.headers?.['x-tv-id'] || '').trim().slice(0, 64) || 'anon';
        return `poll-tv:${ipPart}:${tvIdPart}`;
    },
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        message: 'Tần suất kiểm tra mã ghép nối từ thiết bị TV quá cao, vui lòng đợi vài giây.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const tvLoginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 phút
    max: 5, // 5 lần đăng nhập thất bại / 15 phút / (IP + email)
    skipSuccessfulRequests: true,
    keyGenerator: (req) => {
        const ipPart = tvIpKey(req);
        const emailLower = String(req.body?.email || '').trim().toLowerCase().slice(0, 120) || 'anon';
        return `tv-login:${ipPart}:${emailLower}`;
    },
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        code: 'TV_LOGIN_RATE_LIMITED',
        message: 'Quá nhiều lần đăng nhập sai mật khẩu. Vui lòng thử lại sau 15 phút.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const tvLoginIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 phút
    max: 30, // Trần IP chống dò mật khẩu rải nhiều email
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `tv-login-ip:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        code: 'TV_LOGIN_RATE_LIMITED',
        message: 'Quá nhiều lần đăng nhập thất bại từ địa chỉ mạng này. Vui lòng thử lại sau 15 phút.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const tvCatalogLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 phút
    max: 120,
    keyGenerator: (req) => `tv-cat:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        code: 'TV_RATE_LIMITED',
        message: 'Quá nhiều yêu cầu tải danh mục Smart TV, vui lòng đợi giây lát.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const tvSearchLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 phút
    max: 60,
    keyGenerator: (req) => `tv-search:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        code: 'TV_RATE_LIMITED',
        message: 'Quá nhiều yêu cầu tìm kiếm Smart TV, vui lòng đợi giây lát.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const tvCastLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 phút
    max: 30,
    keyGenerator: (req) => `tv-cast:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        code: 'TV_RATE_LIMITED',
        cast: [],
        directors: [],
        message: 'Quá nhiều yêu cầu tải thông tin diễn viên, vui lòng đợi giây lát.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const tvHeartbeatLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 phút
    max: 25,
    keyGenerator: (req) => `tv-hb:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        ok: false,
        code: 'TV_RATE_LIMITED',
        message: 'Tần suất nhịp tim Smart TV quá cao.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const tvStreamLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 phút
    max: 15,
    keyGenerator: (req) => `tv-sse:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        code: 'TV_STREAM_RATE_LIMITED',
        message: 'Quá nhiều lần kết nối luồng đồng bộ Smart TV, vui lòng thử lại sau ít giây.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

const tvLiveStreamProxyLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 phút — đủ cho live HLS manifest + segment fallback (~2s/segment)
    max: 240,
    keyGenerator: (req) => `tv-livetv-proxy:${tvIpKey(req)}`,
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        code: 'TV_LIVE_STREAM_RATE_LIMITED',
        message: 'Tần suất tải luồng Live TV dự phòng quá cao, vui lòng đợi giây lát.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

// Bounded RAM sliding-window counter for dynamic policy.qrCreateLimitPer5mPerTv & PerIp
const _qrCreateWindowMap = new Map();
const QR_CREATE_WINDOW_MS = 5 * 60 * 1000;
const QR_CREATE_WINDOW_MAP_MAX = 20000;

function checkAndCountDynamicWindow(key, maxAllowed, windowMs = QR_CREATE_WINDOW_MS) {
    const now = Date.now();
    let entry = _qrCreateWindowMap.get(key);
    if (!entry || (now - entry.start >= windowMs)) {
        if (!entry && _qrCreateWindowMap.size >= QR_CREATE_WINDOW_MAP_MAX) {
            for (const [k, v] of _qrCreateWindowMap.entries()) {
                if (!v || (now - v.start >= windowMs)) _qrCreateWindowMap.delete(k);
                if (_qrCreateWindowMap.size < QR_CREATE_WINDOW_MAP_MAX) break;
            }
            if (_qrCreateWindowMap.size >= QR_CREATE_WINDOW_MAP_MAX) {
                const oldest = _qrCreateWindowMap.keys().next().value;
                if (oldest !== undefined) _qrCreateWindowMap.delete(oldest);
            }
        }
        entry = { count: 0, start: now };
        _qrCreateWindowMap.set(key, entry);
    }
    if (entry.count >= maxAllowed) {
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - entry.start)) / 1000));
        return { allowed: false, count: entry.count, retryAfterSec };
    }
    return { allowed: true, entry };
}

function checkQrCreateDynamicLimits(clientIp, tvId, policy) {
    const perTvLimit = Math.max(2, Math.min(60, Number(policy?.qrCreateLimitPer5mPerTv) || 6));
    const perIpLimit = Math.max(5, Math.min(200, Number(policy?.qrCreateLimitPer5mPerIp) || 20));
    const ipKey = `ip:${String(clientIp || 'unknown').slice(0, 64)}`;
    const tvKey = `tv:${String(clientIp || 'unknown').slice(0, 64)}:${String(tvId || 'anon').slice(0, 64)}`;

    const tvCheck = checkAndCountDynamicWindow(tvKey, perTvLimit);
    if (!tvCheck.allowed) {
        return {
            allowed: false,
            code: 'PAIR_CREATE_RATE_LIMITED',
            retryAfterSec: tvCheck.retryAfterSec,
            message: 'Thiết bị TV này vừa tạo quá nhiều mã QR liên tiếp. Vui lòng đợi vài phút hoặc dùng mã hiện có.'
        };
    }
    const ipCheck = checkAndCountDynamicWindow(ipKey, perIpLimit);
    if (!ipCheck.allowed) {
        return {
            allowed: false,
            code: 'PAIR_CREATE_IP_LIMITED',
            retryAfterSec: ipCheck.retryAfterSec,
            message: 'Quá nhiều yêu cầu tạo mã QR từ địa chỉ mạng này, vui lòng thử lại sau 5 phút.'
        };
    }
    tvCheck.entry.count++;
    ipCheck.entry.count++;
    return { allowed: true };
}

async function checkTvIpBlocked(req, res, next) {
    try {
        const clientIp = tvFleet.extractClientIp(req);
        const blocked = await tvFleet.isTvIpBlocked(clientIp);
        if (blocked && blocked.blocked) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(403).json({
                success: false,
                code: 'TV_IP_BLOCKED',
                reason: blocked.reason || '',
                message: 'Địa chỉ IP tạm thời bị hạn chế kết nối Smart TV.'
            });
        }
        return next();
    } catch (_) {
        return next();
    }
}

function normalizeIpForRisk(ip) {
    const clean = String(ip || '').replace(/^::ffff:/i, '').trim().toLowerCase();
    if (clean === '::1' || clean === '127.0.0.1' || clean === 'localhost') return '127.0.0.1';
    return clean;
}

function extractIpSubnetPrefix(ip) {
    const clean = normalizeIpForRisk(ip);
    if (!clean) return '';
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) {
        const parts = clean.split('.');
        return `v4:${parts[0]}.${parts[1]}.${parts[2]}`;
    }
    if (clean.includes(':')) {
        const parts = clean.split(':').filter(Boolean);
        return `v6:${parts.slice(0, 3).join(':')}`;
    }
    return clean;
}

function computePairRiskSummary({ tvIp = '', phoneIp = '', tvCountry = '', phoneCountry = '' } = {}) {
    const normTvIp = normalizeIpForRisk(tvIp);
    const normPhoneIp = normalizeIpForRisk(phoneIp);
    const normTvCountry = String(tvCountry || '').trim().toUpperCase().slice(0, 8);
    const normPhoneCountry = String(phoneCountry || '').trim().toUpperCase().slice(0, 8);

    const ipMismatch = Boolean(normTvIp && normPhoneIp && normTvIp !== normPhoneIp);
    const subnetMismatch = Boolean(ipMismatch && extractIpSubnetPrefix(normTvIp) !== extractIpSubnetPrefix(normPhoneIp));
    const countryMismatch = Boolean(normTvCountry && normPhoneCountry && normTvCountry !== normPhoneCountry);

    let riskScore = 0;
    if (ipMismatch) riskScore += 10;
    if (subnetMismatch) riskScore += 20;
    if (countryMismatch) riskScore += 50;
    riskScore = Math.min(100, riskScore);

    let riskLevel = 'none';
    if (countryMismatch || riskScore >= 50) riskLevel = 'high';
    else if (subnetMismatch || riskScore >= 30) riskLevel = 'medium';
    else if (ipMismatch || riskScore > 0) riskLevel = 'low';

    return {
        ipMismatch,
        subnetMismatch,
        countryMismatch,
        riskScore,
        riskLevel
    };
}

function extractTvAuthToken(req) {
    if (!req || !req.headers) return { token: '', source: '' };
    const authHeader = String(req.headers.authorization || '');
    if (authHeader.startsWith('Bearer ')) {
        const bearer = authHeader.slice(7).trim();
        if (bearer && bearer !== 'null' && bearer !== 'undefined') {
            return { token: bearer, source: 'bearer' };
        }
    }
    if (req.headers.cookie) {
        const match = String(req.headers.cookie).match(/(?:^|;\s*)cinestream_token=([^;]+)/);
        if (match && match[1]) {
            try {
                const decoded = decodeURIComponent(match[1].trim());
                if (decoded && decoded !== 'null' && decoded !== 'undefined') {
                    return { token: decoded, source: 'cookie' };
                }
            } catch (_) {
                return { token: '', source: '' };
            }
        }
    }
    return { token: '', source: '' };
}

function isAllowedTvOriginHost(rawOrigin, reqHost = '') {
    if (!rawOrigin || typeof rawOrigin !== 'string') return false;
    let parsed;
    try {
        parsed = new URL(rawOrigin.trim());
    } catch (_) {
        return false;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const hostLower = parsed.host.toLowerCase();
    const hostnameLower = parsed.hostname.toLowerCase();

    if (hostnameLower === 'localhost' || hostnameLower === '127.0.0.1') {
        return true;
    }
    if (parsed.protocol !== 'https:') return false;
    if (ALLOWED_TV_API_HOSTS.has(hostLower) || ALLOWED_TV_API_HOSTS.has(hostnameLower)) {
        return true;
    }
    const cleanReqHost = String(reqHost || '').trim().toLowerCase();
    if (cleanReqHost && hostLower === cleanReqHost) {
        return true;
    }
    return false;
}

function checkCookieCsrfOrigin(req, res, next) {
    const { source } = extractTvAuthToken(req);
    if (source !== 'cookie') {
        return next();
    }
    const reqHost = req.get ? req.get('host') : (req.headers && req.headers.host);
    const originHeader = String(req.headers?.origin || '').trim();
    const refererHeader = String(req.headers?.referer || '').trim();
    const secFetchSite = String(req.headers?.['sec-fetch-site'] || '').trim().toLowerCase();

    if (secFetchSite === 'cross-site') {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(403).json({
            success: false,
            code: 'CSRF_ORIGIN_BLOCKED',
            message: 'Yêu cầu cross-origin không được phép khi xác thực bằng cookie.'
        });
    }
    if (originHeader) {
        if (!isAllowedTvOriginHost(originHeader, reqHost)) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(403).json({
                success: false,
                code: 'CSRF_ORIGIN_BLOCKED',
                message: 'Origin không được phép cho thao tác xác nhận Smart TV.'
            });
        }
        return next();
    }
    if (refererHeader && !isAllowedTvOriginHost(refererHeader, reqHost)) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(403).json({
            success: false,
            code: 'CSRF_ORIGIN_BLOCKED',
            message: 'Referer không hợp lệ cho thao tác xác nhận Smart TV.'
        });
    }
    return next();
}

async function verifyTvRequestAuthFast(req, { allowQueryToken = false } = {}) {
    let { token, source } = extractTvAuthToken(req);
    if (!token && allowQueryToken) {
        const qTok = String(req.query?.token || '').trim();
        if (qTok && qTok !== 'null' && qTok !== 'undefined') {
            token = qTok;
            source = 'query';
        }
    }
    if (!token) return null;

    const tvDecoded = verifyTvSessionToken(token);
    if (tvDecoded) {
        const headerHwId = String(req.headers?.['x-tv-hardware-id'] || req.query?.hardwareId || req.query?.hardware_id || '').trim();
        const sessionCheck = await tvFleet.getCachedTvSessionCheck(tvDecoded.sid, tvDecoded.tvId, headerHwId);
        if (sessionCheck.banned || sessionCheck.revoked) {
            return {
                valid: false,
                banned: Boolean(sessionCheck.banned),
                revoked: Boolean(sessionCheck.revoked),
                reason: sessionCheck.reason || ''
            };
        }
        return {
            valid: true,
            source,
            type: 'tv',
            userId: String(tvDecoded.sub || ''),
            email: String(tvDecoded.email || ''),
            sid: String(tvDecoded.sid || ''),
            tvId: String(tvDecoded.tvId || sessionCheck.doc?.tv_id || ''),
            hardwareId: String(sessionCheck.doc?.hardware_id || headerHwId || ''),
            role: ''
        };
    }

    try {
        const { data, error } = await supabaseAdmin.auth.getUser(token);
        if (!error && data?.user) {
            return {
                valid: true,
                source,
                type: 'supabase',
                userId: String(data.user.id || ''),
                email: String(data.user.email || ''),
                sid: '',
                tvId: String(req.body?.tvId || req.body?.tv_id || req.headers?.['x-tv-id'] || req.query?.tvId || '').trim().slice(0, 128),
                hardwareId: String(req.headers?.['x-tv-hardware-id'] || '').trim().slice(0, 128),
                role: ''
            };
        }
    } catch (_) {}

    return { valid: false, invalidToken: true };
}

// Bounded 5-min RAM cache for TV user tier (only queried on multi-stream check)
const _tvUserTierCache = new Map();
const TV_USER_TIER_CACHE_TTL_MS = 5 * 60 * 1000;
const TV_USER_TIER_CACHE_MAX = 10000;

global.clearTvUserTierCache = (userId) => {
    const key = String(userId || '').trim();
    if (key) {
        _tvUserTierCache.delete(key);
    } else {
        _tvUserTierCache.clear();
    }
};

function cacheTvUserTier(userId, info) {
    const key = String(userId || '').trim();
    if (!key || !info) return;
    if (_tvUserTierCache.has(key)) _tvUserTierCache.delete(key);
    else if (_tvUserTierCache.size >= TV_USER_TIER_CACHE_MAX) {
        const oldest = _tvUserTierCache.keys().next().value;
        if (oldest !== undefined) _tvUserTierCache.delete(oldest);
    }
    _tvUserTierCache.set(key, {
        isVip: Boolean(info.isVip),
        isAdmin: Boolean(info.isAdmin),
        vipPlan: String(info.vipPlan || ''),
        ts: Date.now()
    });
}

async function resolveTvUserTierCached(userId) {
    const cleanId = String(userId || '').trim();
    if (!cleanId) return { isVip: false, isAdmin: false, vipPlan: '' };
    const cached = _tvUserTierCache.get(cleanId);
    if (cached && (Date.now() - cached.ts < TV_USER_TIER_CACHE_TTL_MS)) {
        return cached;
    }
    try {
        const [profile, subRes] = await Promise.all([
            tvFleet.getCachedTvUserProfile(cleanId),
            supabaseAdmin
                .from('vip_subscriptions')
                .select('plan, status, expires_at')
                .eq('user_id', cleanId)
                .eq('status', 'active')
                .gt('expires_at', new Date().toISOString())
                .order('expires_at', { ascending: false })
                .limit(1)
                .maybeSingle()
                .then(({ data }) => data || null)
                .catch(() => null)
        ]);
        const role = String(profile?.role || '').trim().toLowerCase();
        const isAdmin = ['admin', 'superadmin', 'moderator'].includes(role);
        const activeSub = Boolean(
            subRes &&
            subRes.status === 'active' &&
            String(subRes.plan || 'VIP').toUpperCase() !== 'FREE' &&
            (!subRes.expires_at || new Date(subRes.expires_at).getTime() > Date.now())
        );
        const info = {
            isVip: Boolean(isAdmin || activeSub),
            isAdmin,
            vipPlan: activeSub ? String(subRes.plan || 'VIP') : (isAdmin ? 'ADMIN' : 'FREE')
        };
        cacheTvUserTier(cleanId, info);
        return info;
    } catch (_) {
        return { isVip: false, isAdmin: false, vipPlan: '' };
    }
}

function generatePairCode() {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
        code += PAIR_CODE_ALPHABET[bytes[i] & 31];
    }
    return code;
}

function normalizePairCode(raw) {
    const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(clean)) return null;
    return clean;
}

function hashPairCode(code) {
    const salt = process.env.JWT_SECRET || process.env.SUPABASE_SERVICE_KEY || 'aphim-tv-pair-salt-v1';
    return crypto.createHash('sha256').update(`${code}:${salt}`).digest('hex');
}

function getTvClientIp(req) {
    return tvFleet.extractClientIp(req);
}

function maskIpAddress(ip) {
    const raw = String(ip || '').trim();
    if (!raw || raw.toLowerCase() === 'unknown') return 'Ẩn danh';
    const clean = raw.replace(/^::ffff:/i, '');

    if (clean === '::1' || clean === '127.0.0.1') {
        return '127.0.*.*';
    }

    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) {
        const parts = clean.split('.');
        return `${parts[0]}.${parts[1]}.*.*`;
    }

    if (clean.includes(':')) {
        const parts = clean.split(':').filter(Boolean);
        if (parts.length >= 2) {
            return `${parts[0]}:${parts[1]}:*:*`;
        }
        return `${parts[0] || '::'}:*`;
    }

    return clean.slice(0, 12);
}

async function createTvDeviceSessionRecord({
    userId,
    userEmail = '',
    tvId,
    deviceName = 'Smart TV',
    req = null,
    ipAddress = '',
    pairedByIp = '',
    pairCodeHint = '',
    loginMethod = 'qr',
    deviceMeta = null
} = {}) {
    const sessionId = crypto.randomBytes(16).toString('hex');
    const cleanUserId = String(userId || '').trim();
    const cleanEmail = String(userEmail || '').trim().toLowerCase().slice(0, 160);
    const cleanTvId = String(tvId || '').trim() || `tv-${sessionId.slice(0, 8)}`;
    const parsedMeta = (deviceMeta && typeof deviceMeta === 'object')
        ? deviceMeta
        : tvFleet.parseTvDeviceMeta(req, req?.body?.device_meta);
    const cleanDeviceName = String(deviceName || parsedMeta.device_name || 'Smart TV').trim().slice(0, 80) || 'Smart TV';
    const resolvedIp = String(ipAddress || tvFleet.extractClientIp(req) || '').trim();
    const maskedIp = tvFleet.maskIp(resolvedIp);
    const tvUserAgent = String(parsedMeta.tv_user_agent || '').slice(0, 320);
    const userAgent = tvUserAgent || String(req?.headers?.['user-agent'] || '').slice(0, 300);
    const method = ['qr', 'password', 'activation_code'].includes(loginMethod) ? loginMethod : 'qr';
    const now = new Date();

    try {
        if (cleanUserId && cleanTvId) {
            const oldSessions = await TvDeviceSession.find(
                { user_id: cleanUserId, tv_id: cleanTvId, revoked: false }
            ).select('session_id').maxTimeMS(3000).lean().catch(() => []);

            await TvDeviceSession.updateMany(
                { user_id: cleanUserId, tv_id: cleanTvId, revoked: false },
                { $set: { revoked: true, revoked_at: now, revoked_reason: 'relogin_same_tv' } }
            ).maxTimeMS(3000);
            for (const old of oldSessions || []) {
                if (old?.session_id) tvFleet.invalidateSessionCache(old.session_id);
            }

            await TvDeviceSession.create({
                session_id: sessionId,
                user_id: cleanUserId,
                user_email: cleanEmail,
                tv_id: cleanTvId,
                hardware_id: String(parsedMeta.hardware_id || '').slice(0, 128),
                device_name: cleanDeviceName,
                platform: parsedMeta.platform || 'web-tv',
                brand: String(parsedMeta.brand || 'Unknown').slice(0, 60),
                model: String(parsedMeta.model || '').slice(0, 80),
                os_version: String(parsedMeta.os_version || '').slice(0, 48),
                app_version: String(parsedMeta.app_version || '1.1.0').slice(0, 32),
                app_build: Number(parsedMeta.app_build) || 1,
                screen_res: String(parsedMeta.screen_res || '').slice(0, 32),
                is_leanback: Boolean(parsedMeta.is_leanback),
                ip_address: resolvedIp,
                masked_ip: maskedIp,
                user_agent: userAgent,
                tv_user_agent: tvUserAgent,
                pair_code_hint: String(pairCodeHint || '').slice(0, 16),
                paired_by_ip: String(pairedByIp || resolvedIp || '').slice(0, 64),
                login_method: method,
                revoked: false,
                revoked_at: null,
                created_at: now,
                last_heartbeat_at: now,
                last_active_at: now
            });
        }
    } catch (err) {
        console.warn('[TV DeviceSession] Create warn (non-fatal):', err.message);
    }

    return sessionId;
}

// ==========================================
// URL & METADATA NORMALIZATION HELPERS
// ==========================================
function stripHtmlTags(str) {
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

function normalizeTvImageUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const u = rawUrl.trim();
    if (!u || /^data:image\/svg/i.test(u)) return '';
    if (/^https?:\/\//i.test(u)) {
        return u
            .replace(/^http:\/\/phimimg\.com/i, 'https://phimimg.com')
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
    if (clean.startsWith('uploads/') || clean.startsWith('upload/')) {
        return `https://phimimg.com/${clean}`;
    }
    if (/^\d{8}-\d+\//.test(clean)) {
        return `https://phimimg.com/upload/vod/${clean}`;
    }
    if (u.startsWith('/')) {
        return `${PUBLIC_SITE_ORIGIN}${u}`;
    }
    return `https://phimimg.com/uploads/movies/${clean}`;
}

function getApiOrigin(req) {
    if (process.env.TV_API_PUBLIC_ORIGIN && String(process.env.TV_API_PUBLIC_ORIGIN).trim()) {
        return String(process.env.TV_API_PUBLIC_ORIGIN).trim().replace(/\/+$/, '');
    }
    if (req) {
        const rawHost = req.get ? req.get('host') : (req.headers && req.headers.host);
        if (rawHost) {
            const host = String(rawHost).trim().toLowerCase();
            if (/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host)) {
                const proto = String(req.protocol || 'http').toLowerCase() === 'https' ? 'https' : 'http';
                return `${proto}://${host}`;
            }
            if (ALLOWED_TV_API_HOSTS.has(host)) {
                return `https://${host}`;
            }
        }
    }
    if (process.env.PUBLIC_SITE_ORIGIN && String(process.env.PUBLIC_SITE_ORIGIN).trim()) {
        return String(process.env.PUBLIC_SITE_ORIGIN).trim().replace(/\/+$/, '');
    }
    return PUBLIC_SITE_ORIGIN;
}

function resolveTvMediaUrl(rawUrl, apiOrigin) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const u = rawUrl.trim();
    if (!u) return '';
    if (/^https?:\/\//i.test(u)) return u;
    if (u.startsWith('//')) return `https:${u}`;
    if (u.startsWith('/')) return `${apiOrigin || PUBLIC_SITE_ORIGIN}${u}`;
    return u;
}

function parseYear(rawYear) {
    if (typeof rawYear === 'number' && rawYear >= 1900 && rawYear <= 2100) return rawYear;
    const m = String(rawYear || '').match(/\b(19\d{2}|20\d{2})\b/);
    return m ? parseInt(m[1], 10) : null;
}

function extractNamesList(arr) {
    if (!Array.isArray(arr)) {
        if (typeof arr === 'string' && arr.trim()) {
            return arr.split(',').map(s => s.trim()).filter(Boolean);
        }
        return [];
    }
    return arr
        .map(item => (typeof item === 'string' ? item.trim() : String(item?.name || '').trim()))
        .filter(Boolean);
}

// ==========================================
// IN-MEMORY CATALOG LOADERS (0ms RAM + Async fs.promises Background Refresh)
// ==========================================
const PHIM_4K_PATH = path.join(__dirname, '..', 'data', 'phim4k_catalog.json');
const BILINGUAL_CATALOG_PATH = path.join(__dirname, '..', 'data', 'bilingual_catalog.json');
const SITEMAP_CATALOG_PATH = path.join(__dirname, '..', 'data', 'sitemap-catalog.json');

let _4kCache = { items: [], slugSet: new Set(), mtimeMs: 0, checkedAt: 0 };
let _4kRefreshInFlight = null;

async function refresh4kCatalogAsync() {
    if (_4kRefreshInFlight) return _4kRefreshInFlight;
    const now = Date.now();
    _4kCache.checkedAt = now;
    _4kRefreshInFlight = (async () => {
        try {
            const stat = await fs.promises.stat(PHIM_4K_PATH);
            if (stat.mtimeMs !== _4kCache.mtimeMs || _4kCache.items.length === 0) {
                const raw = await fs.promises.readFile(PHIM_4K_PATH, 'utf8');
                const parsed = JSON.parse(raw);
                const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
                const slugSet = new Set();
                arr.forEach(it => {
                    if (it && it.slug) {
                        const clean = String(it.slug).toLowerCase().trim();
                        if (clean) {
                            slugSet.add(clean);
                            try {
                                const canonical = bilingualService.getCanonicalSlug(clean);
                                if (canonical) slugSet.add(String(canonical).toLowerCase().trim());
                            } catch (_) {}
                        }
                    }
                });
                _4kCache = { items: arr, slugSet, mtimeMs: stat.mtimeMs, checkedAt: Date.now() };
            }
        } catch (err) {
            if (err && err.code !== 'ENOENT') {
                console.warn('[TV Bridge] Lỗi đọc phim4k_catalog.json:', err.message);
            }
        } finally {
            _4kRefreshInFlight = null;
        }
        return _4kCache;
    })();
    return _4kRefreshInFlight;
}

function load4kCatalog() {
    const now = Date.now();
    if (!_4kCache.checkedAt || (now - _4kCache.checkedAt >= 60000)) {
        refresh4kCatalogAsync().catch(() => {});
    }
    return _4kCache;
}

let _bilingualSlugCache = { set: new Set(), ts: 0 };
function getBilingualSlugSet() {
    const now = Date.now();
    if (_bilingualSlugCache.set.size > 0 && (now - _bilingualSlugCache.ts < 5 * 60 * 1000)) {
        return _bilingualSlugCache.set;
    }
    const set = new Set();
    try {
        const list = bilingualService.getBilingualSlugs();
        if (Array.isArray(list)) {
            for (const s of list) {
                const clean = String(s || '').toLowerCase().trim();
                if (clean) set.add(clean);
            }
        }
    } catch (_) {}
    _bilingualSlugCache = { set, ts: now };
    return set;
}

let _bilingualCatalogCache = { items: [], mtimeMs: 0, checkedAt: 0 };
let _bilingualRefreshInFlight = null;

async function refreshBilingualCatalogAsync() {
    if (_bilingualRefreshInFlight) return _bilingualRefreshInFlight;
    const now = Date.now();
    _bilingualCatalogCache.checkedAt = now;
    _bilingualRefreshInFlight = (async () => {
        try {
            const stat = await fs.promises.stat(BILINGUAL_CATALOG_PATH);
            if (stat.mtimeMs !== _bilingualCatalogCache.mtimeMs || _bilingualCatalogCache.items.length === 0) {
                const raw = await fs.promises.readFile(BILINGUAL_CATALOG_PATH, 'utf8');
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    _bilingualCatalogCache = { items: parsed, mtimeMs: stat.mtimeMs, checkedAt: Date.now() };
                }
            }
        } catch (err) {
            if (err && err.code !== 'ENOENT') {
                console.warn('[TV Bridge] Lỗi đọc bilingual_catalog.json:', err.message);
            }
        } finally {
            _bilingualRefreshInFlight = null;
        }
        return _bilingualCatalogCache.items;
    })();
    return _bilingualRefreshInFlight;
}

function loadBilingualCatalogLocal() {
    const now = Date.now();
    if (!_bilingualCatalogCache.checkedAt || (now - _bilingualCatalogCache.checkedAt >= 60000)) {
        refreshBilingualCatalogAsync().catch(() => {});
    }
    return _bilingualCatalogCache.items;
}

let _localSeoIndex = [];
let _localSeoMtimeMs = 0;
let _localSeoCheckedAt = 0;
let _localSeoRefreshInFlight = null;

async function refreshLocalSeoCatalogAsync() {
    if (_localSeoRefreshInFlight) return _localSeoRefreshInFlight;
    const now = Date.now();
    _localSeoCheckedAt = now;
    _localSeoRefreshInFlight = (async () => {
        try {
            const stat = await fs.promises.stat(SITEMAP_CATALOG_PATH);
            if (stat.mtimeMs !== _localSeoMtimeMs || _localSeoIndex.length === 0) {
                const raw = await fs.promises.readFile(SITEMAP_CATALOG_PATH, 'utf8');
                const parsed = JSON.parse(raw);
                const arr = Array.isArray(parsed) ? parsed : (parsed?.movies || parsed?.items || []);
                _localSeoIndex = arr
                    .filter(m => m && m.slug && m.name)
                    .map(m => ({
                        slug: String(m.slug).toLowerCase().trim(),
                        name: String(m.name),
                        origin_name: String(m.origin_name || ''),
                        normName: normalizeSearchText(m.name),
                        normOrigin: normalizeSearchText(m.origin_name || ''),
                        normSlug: normalizeSearchText(String(m.slug).replace(/-/g, ' ')),
                        poster_url: m.poster_url || m.thumb_url || '',
                        thumb_url: m.thumb_url || m.poster_url || '',
                        year: parseYear(m.year || m.updated_at),
                        quality: m.quality || 'FHD',
                        lang: m.lang || 'Vietsub',
                        episode_current: m.episode_current || ''
                    }));
                _localSeoMtimeMs = stat.mtimeMs;
            }
        } catch (err) {
            if (err && err.code !== 'ENOENT') {
                console.warn('[TV Bridge] Lỗi đọc sitemap-catalog.json:', err.message);
            }
        } finally {
            _localSeoRefreshInFlight = null;
        }
        return _localSeoIndex;
    })();
    return _localSeoRefreshInFlight;
}

function getLocalSeoCatalog() {
    if (Array.isArray(global.seoCatalogMovies) && global.seoCatalogMovies.length > 0) {
        return global.seoCatalogMovies;
    }
    const now = Date.now();
    if (!_localSeoCheckedAt || (now - _localSeoCheckedAt >= 5 * 60 * 1000)) {
        refreshLocalSeoCatalogAsync().catch(() => {});
    }
    return _localSeoIndex;
}

// Kick off non-blocking async catalog warm on module load (0ms event-loop stall)
refresh4kCatalogAsync().catch(() => {});
refreshBilingualCatalogAsync().catch(() => {});
refreshLocalSeoCatalogAsync().catch(() => {});

// DMCA & Hidden Movie Controls (0ms RAM union with Mongo MovieOverride)
function isSlugBlockedDmca(slug) {
    const clean = String(slug || '').toLowerCase().trim();
    if (!clean || !moviesControl || typeof moviesControl.isBlockedDMCA !== 'function') return false;
    try {
        return Boolean(moviesControl.isBlockedDMCA(clean));
    } catch (_) {
        return false;
    }
}

function isSlugHiddenControl(slug) {
    const clean = String(slug || '').toLowerCase().trim();
    if (!clean || !moviesControl || typeof moviesControl.isHidden !== 'function') return false;
    try {
        return Boolean(moviesControl.isHidden(clean));
    } catch (_) {
        return false;
    }
}

function getMoviesControlSnapshot() {
    if (!moviesControl || typeof moviesControl.getAll !== 'function') {
        return { dmca: [], hidden: [], featured: [] };
    }
    try {
        const all = moviesControl.getAll() || {};
        return {
            dmca: Array.isArray(all.dmca) ? all.dmca : [],
            hidden: Array.isArray(all.hidden) ? all.hidden : [],
            featured: Array.isArray(all.featured) ? all.featured : []
        };
    } catch (_) {
        return { dmca: [], hidden: [], featured: [] };
    }
}

function unionControlBlockedIntoSet(baseSet) {
    const combined = new Set(baseSet || []);
    const ctrl = getMoviesControlSnapshot();
    for (const s of ctrl.dmca) {
        const clean = String(s || '').toLowerCase().trim();
        if (clean) combined.add(clean);
    }
    for (const s of ctrl.hidden) {
        const clean = String(s || '').toLowerCase().trim();
        if (clean) combined.add(clean);
    }
    return combined;
}

// Hidden slugs cache (5 min TTL for Mongo MovieOverride, ALWAYS unioned with 0ms RAM moviesControl DMCA + hidden)
let _hiddenSlugCache = { set: new Set(), ts: 0 };
let _hiddenSlugInFlight = null;
async function getHiddenSlugSet() {
    const now = Date.now();
    if (_hiddenSlugCache.ts && (now - _hiddenSlugCache.ts < 5 * 60 * 1000)) {
        return unionControlBlockedIntoSet(_hiddenSlugCache.set);
    }
    if (_hiddenSlugInFlight) {
        const baseSet = await _hiddenSlugInFlight;
        return unionControlBlockedIntoSet(baseSet);
    }
    _hiddenSlugInFlight = (async () => {
        try {
            // Avoid Mongoose 10s bufferTimeoutMS stall when MongoDB is not connected
            if (!MovieOverride?.db || MovieOverride.db.readyState !== 1) {
                _hiddenSlugCache = { set: _hiddenSlugCache.set, ts: now - 4 * 60 * 1000 };
                return _hiddenSlugCache.set;
            }
            const docs = await Promise.race([
                MovieOverride.find({ is_hidden: true }).select('slug -_id').maxTimeMS(3000).lean(),
                new Promise((resolve) => {
                    const t = setTimeout(() => resolve(null), 1300);
                    if (typeof t.unref === 'function') t.unref();
                })
            ]);
            if (!Array.isArray(docs)) return _hiddenSlugCache.set;
            const set = new Set(docs.map(d => String(d.slug || '').toLowerCase().trim()).filter(Boolean));
            _hiddenSlugCache = { set, ts: Date.now() };
            return set;
        } catch (_) {
            return _hiddenSlugCache.set;
        } finally {
            _hiddenSlugInFlight = null;
        }
    })();
    const baseSet = await _hiddenSlugInFlight;
    return unionControlBlockedIntoSet(baseSet);
}

function extractTmdbRating(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const candidates = [
        raw.tmdb?.vote_average,
        raw.tmdb_rating,
        raw.rating,
        raw.vote_average,
        raw.imdb?.vote_average
    ];
    for (const val of candidates) {
        const num = Number(val);
        if (Number.isFinite(num) && num >= 1 && num <= 10) {
            return Number(num.toFixed(1));
        }
    }
    return null;
}

/**
 * Resolves vertical poster vs 16:9 landscape backdrop accurately across every CDN:
 * - phimimg.com: `*-thumb.*` (and `upload/vod/` thumb) is 16:9 landscape; `*-poster.*` is 2:3 vertical.
 * - img.nguonc.com: `poster_url` is 1280x720 landscape; `thumb_url` is 336x504 vertical.
 * - onflixcdn.com: `/thumbnail` is 1280x720 landscape; `/poster` is vertical.
 * - cinema.momocdn.net: `-tbn1.` is 16:9 landscape; `-tbnpo.` is vertical.
 * - image.tmdb.org: `/w1280/` or `/original/` is landscape; `/w500/` is vertical.
 * - vsmov.com / oncdn.vip: `thumb_url` is landscape; `poster_url` is vertical.
 */
function resolveTvImageRoles(rawPoster, rawThumb, rawBackdrop) {
    const p = normalizeTvImageUrl(rawPoster);
    const t = normalizeTvImageUrl(rawThumb);
    const b = normalizeTvImageUrl(rawBackdrop);

    const pool = [b, t, p].filter(Boolean);
    if (pool.length === 0) {
        return { posterUrl: '', thumbUrl: '', backdropUrl: '' };
    }

    const isKkThumb = (u) => /phimimg\.com/i.test(u) && /-thumb(?:-\d+)?\.(webp|jpg|jpeg|png)(\?|$)/i.test(u);
    const isKkPoster = (u) => /phimimg\.com/i.test(u) && /-poster(?:-\d+)?\.(webp|jpg|jpeg|png)(\?|$)/i.test(u);
    const isOnflixLand = (u) => /onflixcdn\.com/i.test(u) && /\/thumbnail(\?|$)/i.test(u);
    const isOnflixPort = (u) => /onflixcdn\.com/i.test(u) && /\/poster(\?|$)/i.test(u);
    const isMomoLand = (u) => /momocdn\.net/i.test(u) && /-tbn1\./i.test(u);
    const isMomoPort = (u) => /momocdn\.net/i.test(u) && /-tbnpo\./i.test(u);
    const isTmdbLand = (u) => /image\.tmdb\.org\/t\/p\/(w1280|original)\//i.test(u);
    const isTmdbPort = (u) => /image\.tmdb\.org\/t\/p\/w(342|500|780)\//i.test(u);

    let posterUrl = p || t || b;
    let backdropUrl = b || t || p;

    // 1. Explicit filename/path rules (100% deterministic across all sources)
    const explicitLand = pool.find((u) => isKkThumb(u) || isOnflixLand(u) || isMomoLand(u) || isTmdbLand(u));
    const explicitPort = pool.find((u) => isKkPoster(u) || isOnflixPort(u) || isMomoPort(u) || isTmdbPort(u));

    if (explicitLand) backdropUrl = explicitLand;
    if (explicitPort) posterUrl = explicitPort;

    // 2. NguonC CDN: raw poster_url is 1280x720 landscape, raw thumb_url is 336x504 portrait
    if (!explicitLand && p && t && p !== t && /img\.nguonc\.com/i.test(p) && /img\.nguonc\.com/i.test(t)) {
        backdropUrl = p;
        posterUrl = t;
    }

    // 3. Avoid letting a known portrait URL occupy backdropUrl when a distinct candidate exists
    if (backdropUrl === explicitPort && pool.length > 1) {
        const alt = pool.find((u) => u !== explicitPort);
        if (alt) backdropUrl = alt;
    }

    const thumbUrl = backdropUrl || t || posterUrl;
    return {
        posterUrl: posterUrl || thumbUrl,
        thumbUrl,
        backdropUrl: backdropUrl || thumbUrl || posterUrl
    };
}

function sanitizeTvMovieTime(raw) {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    if (
        lower === 'n/a' ||
        lower === 'null' ||
        lower === 'undefined' ||
        lower === 'unknown' ||
        lower === '?' ||
        lower === '-' ||
        lower.includes('đang cập nhật') ||
        lower.includes('dang cap nhat') ||
        lower.includes('updating') ||
        lower.includes('undefined') ||
        lower.includes('nan')
    ) {
        return '';
    }
    // Reject bare units / zero durations like "phút/tập", "0 phút/tập", "0 phút", "/tập"
    const nums = clean.match(/\d+/g);
    if (!nums || !nums.some((n) => parseInt(n, 10) > 0)) {
        return '';
    }
    return clean.replace(/\s*\/\s*/g, '/');
}

function parseEpisodeCountFromLabel(raw) {
    const str = String(raw || '').trim();
    if (!str) return 0;
    const slashMatch = str.match(/(\d+)\s*\/\s*(\d+)/);
    if (slashMatch) return parseInt(slashMatch[1], 10) || 0;
    const tapMatch = str.match(/(?:tập|tap|ep(?:isode)?)\s*(\d+)/i);
    if (tapMatch) return parseInt(tapMatch[1], 10) || 0;
    const numMatch = str.match(/^(\d+)$/);
    if (numMatch) return parseInt(numMatch[1], 10) || 0;
    return 0;
}

function parseEpisodeTotalCount(rawTotal, rawCurrent = '') {
    const tStr = String(rawTotal || '').trim();
    if (tStr) {
        const m = tStr.match(/\d+/);
        if (m) {
            const val = parseInt(m[0], 10);
            if (val > 0) return val;
        }
    }
    const cStr = String(rawCurrent || '').trim();
    const slashMatch = cStr.match(/\d+\s*\/\s*(\d+)/);
    if (slashMatch) {
        const val = parseInt(slashMatch[1], 10);
        if (val > 0) return val;
    }
    return 0;
}

function syncTvMovieEpisodeMeta(mergedMeta, servers) {
    const list = Array.isArray(servers) ? servers : [];
    const primaryCount = list[0]?.server_data?.length || 0;
    const maxCount = list.reduce((max, sv) => Math.max(max, sv?.server_data?.length || 0), 0);
    const effectiveCount = primaryCount || maxCount;

    let episodeCurrent = String(mergedMeta?.episode_current || '').replace(/\s+/g, ' ').trim();
    let episodeTotal = String(mergedMeta?.episode_total || '').replace(/\s+/g, ' ').trim();
    let status = String(mergedMeta?.status || '').trim().toLowerCase() || 'ongoing';

    const parsedTotal = parseEpisodeTotalCount(episodeTotal, episodeCurrent);
    const parsedCurrent = parseEpisodeCountFromLabel(episodeCurrent);

    if (effectiveCount > 1) {
        let finalTotal = parsedTotal;
        if (finalTotal > 0 && effectiveCount > finalTotal) {
            finalTotal = effectiveCount;
            episodeTotal = String(finalTotal);
        } else if (finalTotal > 0) {
            episodeTotal = String(finalTotal);
        } else {
            episodeTotal = String(effectiveCount);
        }

        if (!episodeCurrent || effectiveCount > parsedCurrent) {
            if (parsedTotal > 1 && effectiveCount === parsedTotal) {
                episodeCurrent = `Hoàn Tất (${effectiveCount}/${parsedTotal})`;
                status = 'completed';
            } else {
                episodeCurrent = `Tập ${effectiveCount}`;
                if (parsedTotal > 1 && effectiveCount < parsedTotal) {
                    status = 'ongoing';
                }
            }
        } else if (parsedTotal > 1 && parsedCurrent >= parsedTotal) {
            if (!/ho[àa]n\s*t[ấa]t/i.test(episodeCurrent)) {
                episodeCurrent = `Hoàn Tất (${parsedCurrent}/${parsedTotal})`;
            }
            status = 'completed';
        }
    } else {
        if (!episodeCurrent && effectiveCount === 1) {
            episodeCurrent = 'Full';
        }
        if (!episodeTotal || !/\d/.test(episodeTotal)) {
            episodeTotal = String(effectiveCount || 1);
        }
        if (/ho[àa]n\s*t[ấa]t/i.test(episodeCurrent)) {
            status = 'completed';
        }
    }

    return {
        episode_current: episodeCurrent,
        episode_total: episodeTotal,
        status
    };
}

function normalizeTvMovieItem(raw, opts = {}) {
    if (!raw || !raw.slug) return null;
    const rawSlug = String(raw.slug).toLowerCase().trim();
    if (!rawSlug) return null;

    let canonicalSlug = rawSlug;
    try {
        canonicalSlug = bilingualService.getCanonicalSlug(rawSlug) || rawSlug;
    } catch (_) {}

    const fourKSet = load4kCatalog().slugSet;
    const biSet = getBilingualSlugSet();

    const { posterUrl, thumbUrl, backdropUrl } = resolveTvImageRoles(
        raw.poster_url || raw.poster || raw.fallback_poster || '',
        raw.thumb_url || raw.fallback_poster || '',
        raw.backdrop_url || ''
    );

    const quality = String(raw.quality || (opts.force4k ? '4K' : 'FHD')).trim() || 'FHD';
    const lang = String(raw.lang || (opts.forceBilingual ? 'Song Ngữ' : 'Vietsub')).trim() || 'Vietsub';
    const is4k = Boolean(
        opts.force4k ||
        raw.is_4k ||
        raw.has_4k ||
        fourKSet.has(rawSlug) ||
        fourKSet.has(canonicalSlug) ||
        /\b4k\b/i.test(quality)
    );
    const isBilingual = Boolean(
        opts.forceBilingual ||
        raw.is_bilingual ||
        raw.is_song_ngu ||
        raw.is_songngu ||
        biSet.has(rawSlug) ||
        biSet.has(canonicalSlug) ||
        /song\s*ng[uữ]/i.test(lang)
    );

    const category = extractNamesList(raw.category);
    const country = extractNamesList(raw.country);
    const rating = extractTmdbRating(raw);
    const time = sanitizeTvMovieTime(raw.time);
    const content = stripHtmlTags(raw.content || raw.synopsis || raw.description || '').slice(0, 280);

    return {
        slug: canonicalSlug,
        name: String(raw.name || raw.title || canonicalSlug).trim(),
        origin_name: String(raw.origin_name || raw.original_name || '').trim(),
        thumb_url: thumbUrl,
        poster_url: posterUrl || thumbUrl,
        backdrop_url: backdropUrl,
        year: parseYear(raw.year || raw.release_date),
        quality: is4k && !/4k/i.test(quality) ? '4K' : quality,
        lang,
        time,
        episode_current: String(raw.episode_current || raw.duration || raw.status_note || '').trim(),
        category,
        country,
        rating,
        tmdb_rating: rating,
        content,
        is_4k: is4k,
        is_bilingual: isBilingual
    };
}

function dedupeAndFilterItems(items, hiddenSet, limit = 24) {
    const out = [];
    const seen = new Set();
    for (const raw of items || []) {
        const rawSlug = raw && raw.slug ? String(raw.slug).toLowerCase().trim() : '';
        if (rawSlug && ((hiddenSet && hiddenSet.has(rawSlug)) || isSlugBlockedDmca(rawSlug) || isSlugHiddenControl(rawSlug))) {
            continue;
        }
        const item = raw && raw.poster_url !== undefined && raw.is_4k !== undefined && raw.is_bilingual !== undefined
            ? raw
            : normalizeTvMovieItem(raw);
        if (!item || !item.slug) continue;
        if ((hiddenSet && hiddenSet.has(item.slug)) || isSlugBlockedDmca(item.slug) || isSlugHiddenControl(item.slug)) continue;
        if (seen.has(item.slug)) continue;
        seen.add(item.slug);
        out.push(item);
        if (out.length >= limit) break;
    }
    return out;
}

// ==========================================
// SUPABASE CLOUD METADATA & USER SNAPSHOT HELPERS
// ==========================================
function withUserMetaLock(userId, fn) {
    const locks = (global.__aphimUserMetaLocks = global.__aphimUserMetaLocks || new Map());
    const key = String(userId || '').trim();
    if (!key) return Promise.resolve().then(fn);
    const prev = locks.get(key) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    const tail = prev.catch(() => {}).then(() => current);
    locks.set(key, tail);
    return prev.catch(() => {}).then(async () => {
        try {
            return await fn();
        } finally {
            release();
            if (locks.get(key) === tail) {
                locks.delete(key);
            }
        }
    });
}

async function fetchSupabaseAuthUser(userId) {
    const cleanId = String(userId || '').trim();
    if (!cleanId) return null;
    try {
        const { data, error } = await supabaseAdmin.auth.admin.getUserById(cleanId);
        if (error) return null;
        return data?.user || null;
    } catch (err) {
        console.warn('[TV CloudSync] fetchSupabaseAuthUser warn:', err.message);
        return null;
    }
}

async function syncUserMetadataCloud(userId, patchFn) {
    const cleanId = String(userId || '').trim();
    if (!cleanId || typeof patchFn !== 'function') return false;
    return withUserMetaLock(cleanId, async () => {
        try {
            const sbUser = await fetchSupabaseAuthUser(cleanId);
            if (!sbUser) return false;
            const currentMeta = (sbUser.user_metadata && typeof sbUser.user_metadata === 'object' && !Array.isArray(sbUser.user_metadata))
                ? { ...sbUser.user_metadata }
                : {};
            const patched = await patchFn(currentMeta);
            if (patched === false) return false;
            const nextMeta = (patched && typeof patched === 'object' && !Array.isArray(patched))
                ? patched
                : currentMeta;
            const { error } = await supabaseAdmin.auth.admin.updateUserById(cleanId, {
                user_metadata: nextMeta
            });
            if (error) {
                console.warn('[TV CloudSync] updateUserById warn:', error.message);
                return false;
            }
            try {
                if (typeof global.clearUserProfileCache === 'function') {
                    global.clearUserProfileCache(cleanId);
                }
            } catch (_) {}
            return true;
        } catch (err) {
            console.warn('[TV CloudSync] syncUserMetadataCloud warn:', err.message);
            return false;
        }
    });
}

function removeSlugFromWatchProgress(rawProgress, targetSlug) {
    if (!rawProgress || typeof rawProgress !== 'object' || Array.isArray(rawProgress)) {
        return {};
    }
    const cleanTarget = String(targetSlug || '').trim().toLowerCase();
    if (!cleanTarget) return { ...rawProgress };
    const next = {};
    for (const [key, val] of Object.entries(rawProgress)) {
        const keyLower = String(key || '').trim().toLowerCase();
        const entrySlug = String(val?.slug || '').trim().toLowerCase();
        if (
            keyLower === cleanTarget ||
            keyLower.startsWith(`${cleanTarget}_`) ||
            entrySlug === cleanTarget
        ) {
            continue;
        }
        next[key] = val;
    }
    return next;
}

async function buildTvUserSnapshot(authUser, preloadedSbUser = null) {
    const userId = String(authUser.id);
    const hasProfile = Boolean(authUser.profile && Object.keys(authUser.profile).length > 0);
    const hasPreloadedMeta = Boolean(
        preloadedSbUser?.user_metadata && typeof preloadedSbUser.user_metadata === 'object'
    );
    const hasAuthMeta = Boolean(
        authUser?.user_metadata && typeof authUser.user_metadata === 'object'
    );
    const needSbFetch = !preloadedSbUser && !hasAuthMeta;

    const [fetchedProfile, subscription, gamif, fetchedSbUser] = await Promise.all([
        hasProfile
            ? Promise.resolve(authUser.profile)
            : supabaseAdmin
                .from('profiles')
                .select('*')
                .eq('id', userId)
                .single()
                .then(({ data }) => data || {})
                .catch(() => ({})),
        supabaseAdmin
            .from('vip_subscriptions')
            .select('plan, status, expires_at')
            .eq('user_id', userId)
            .eq('status', 'active')
            .gt('expires_at', new Date().toISOString())
            .order('expires_at', { ascending: false })
            .limit(1)
            .single()
            .then(({ data }) => data || null)
            .catch(() => null),
        Gamification.findOne({ user_id: userId }).maxTimeMS(3000).lean().catch(() => null),
        needSbFetch ? fetchSupabaseAuthUser(userId) : Promise.resolve(preloadedSbUser)
    ]);

    const profile = fetchedProfile || {};
    const sbUser = fetchedSbUser || preloadedSbUser || null;
    const meta = (hasPreloadedMeta ? preloadedSbUser.user_metadata : null)
        || (sbUser?.user_metadata && typeof sbUser.user_metadata === 'object' ? sbUser.user_metadata : null)
        || (hasAuthMeta ? authUser.user_metadata : null)
        || {};

    const email = authUser.email || profile.email || sbUser?.email || '';
    const displayName = String(
        profile.name ||
        meta.name ||
        meta.displayName ||
        (email ? email.split('@')[0] : 'Thành viên APhim')
    ).trim() || 'Thành viên APhim';

    const role = String(profile.role || meta.role || 'user').trim().toLowerCase() || 'user';
    const isAdmin = ['admin', 'superadmin', 'moderator'].includes(role);

    const activeSubscriptionValid = Boolean(
        subscription &&
        subscription.status === 'active' &&
        String(subscription.plan || 'VIP').toUpperCase() !== 'FREE' &&
        (!subscription.expires_at || new Date(subscription.expires_at).getTime() > Date.now())
    );

    const isVip = Boolean(isAdmin || activeSubscriptionValid);
    const vipPlan = activeSubscriptionValid
        ? (subscription.plan || 'VIP')
        : (isAdmin ? 'ADMIN' : (subscription?.plan || 'FREE'));

    let tierLabel = 'Thành viên';
    if (isAdmin) {
        tierLabel = (/super\s*admin/i.test(displayName) || role === 'superadmin')
            ? 'Super Admin'
            : 'Quản trị viên';
    } else if (isVip) {
        tierLabel = 'APhim VIP';
    }

    const rawStreak = gamif?.streak_current
        ?? profile.streak_current
        ?? meta.streakData?.streak
        ?? meta.streak_data?.streak
        ?? meta.streak_current
        ?? 0;
    const streak = Number.isFinite(Number(rawStreak)) ? Math.max(0, Number(rawStreak)) : 0;

    const rawAvatar = profile.avatar_url || profile.avatar || meta.avatar_url || meta.avatar || '';
    const avatarUrl = rawAvatar ? normalizeTvImageUrl(rawAvatar) : '';
    const frameInfo = resolveTvUserFrame(profile, gamif, meta);
    const frameUrlNormalized = frameInfo.equippedFrameUrl
        ? normalizeTvImageUrl(frameInfo.equippedFrameUrl)
        : '';
    const equippedColor = String(
        gamif?.equipped_color || meta.equipped_color || meta.equippedColor || ''
    ).trim();
    const nameIcon = String(
        gamif?.name_icon || meta.name_icon || meta.nameIcon || ''
    ).trim();

    cacheTvUserTier(userId, { isVip, isAdmin, vipPlan });

    return {
        id: userId,
        name: displayName,
        email,
        avatar_url: avatarUrl,
        equipped_frame: frameInfo.equippedFrame || '',
        equipped_frame_url: frameUrlNormalized,
        equipped_frame_class: frameInfo.equippedFrameClass || '',
        equipped_frame_name: frameInfo.equippedFrameName || '',
        equippedFrame: frameInfo.equippedFrame || '',
        equippedFrameUrl: frameUrlNormalized,
        equippedFrameClass: frameInfo.equippedFrameClass || '',
        equippedFrameName: frameInfo.equippedFrameName || '',
        equipped_color: equippedColor,
        name_icon: nameIcon,
        role,
        isAdmin,
        isVip,
        vipPlan,
        tierLabel,
        vipExpiresAt: subscription?.expires_at || null,
        createdAt: profile?.created_at || authUser?.created_at || sbUser?.created_at || null,
        xu: Number(gamif?.xu ?? profile.xu ?? meta.xu ?? 0),
        level: Number(gamif?.level ?? profile.level ?? meta.level ?? 1),
        streak
    };
}

// ==========================================
// 0. SMART TV CORS FALLBACK MIDDLEWARE (LAN 192.168.*/10.*/172.16-31.*, app://, capacitor://, Tizen/webOS file://)
// Complements server.js global CORS when origin was skipped (server.js cors calls next() without ACAO)
// ==========================================
const SMART_TV_CORS_ALLOWED_HEADERS = [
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
].join(',');

const SMART_TV_CORS_EXPOSED_HEADERS = 'ETag,Content-Range,Content-Length,Accept-Ranges';

function isAllowedSmartTvFallbackCorsOrigin(rawOrigin) {
    if (!rawOrigin || typeof rawOrigin !== 'string') return false;
    const origin = rawOrigin.trim();
    if (!origin) return false;
    const normalized = origin.replace(/\/+$/, '').toLowerCase();

    if (
        origin === 'file://' ||
        normalized === 'file:' ||
        normalized === 'null' ||
        normalized === 'capacitor://localhost' ||
        normalized === 'ionic://localhost' ||
        normalized === 'app://localhost'
    ) {
        return true;
    }

    // Native TV WebView / hybrid container schemes (Android TV, Capacitor, Tizen, webOS)
    if (/^(?:app|capacitor|ionic|tizen|widget|file):\/\//i.test(normalized)) {
        return true;
    }

    // Hosted APhim TV & preview domains
    if (
        normalized === 'https://aphim.store' ||
        normalized === 'https://www.aphim.store' ||
        normalized === 'https://tv.aphim.store' ||
        normalized === 'https://tv-api.aphim.store' ||
        /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+aphim\.store$/i.test(normalized) ||
        /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+pages\.dev$/i.test(normalized)
    ) {
        return true;
    }

    // Localhost & private LAN IPs for Smart TV dev / LAN testing (localhost, 127.0.0.1, 192.168.*, 10.*, 172.16-31.*)
    if (
        /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(normalized) ||
        /^https?:\/\/192\.168\.\d{1,3}\.\d{1,3}(?::\d{1,5})?$/i.test(normalized) ||
        /^https?:\/\/10\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d{1,5})?$/i.test(normalized) ||
        /^https?:\/\/172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}(?::\d{1,5})?$/i.test(normalized)
    ) {
        return true;
    }

    return false;
}

router.use((req, res, next) => {
    const reqOrigin = typeof req.headers?.origin === 'string' ? req.headers.origin.trim() : '';
    if (reqOrigin && !res.getHeader('Access-Control-Allow-Origin') && isAllowedSmartTvFallbackCorsOrigin(reqOrigin)) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.vary('Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Expose-Headers', SMART_TV_CORS_EXPOSED_HEADERS);
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', SMART_TV_CORS_ALLOWED_HEADERS);
            res.setHeader('Content-Length', '0');
            return res.status(204).end();
        }
    }
    return next();
});

// ==========================================
// 1. HEALTH CHECK, REMOTE CONFIG & HEARTBEAT
// ==========================================
router.get('/health', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
        success: true,
        service: 'aphim-tv-bridge',
        version: '1.1.0',
        redisBus: tvFleet.getRedisBusStatus()
    });
});

// GET /api/tv/config (ETag 304 + device ban check + clean non-sensitive remote config projection)
router.get('/config', async (req, res) => {
    try {
        const tvId = String(req.headers['x-tv-id'] || req.query?.tvId || '').trim().slice(0, 128);
        const hardwareId = String(req.headers['x-tv-hardware-id'] || req.query?.hardwareId || '').trim().slice(0, 128);

        const [rawConfig, banCheck] = await Promise.all([
            tvFleet.getTvRemoteConfig(),
            (tvId || hardwareId)
                ? tvFleet.isDeviceBanned({ tvId, hardwareId })
                : Promise.resolve({ banned: false, reason: '' })
        ]);

        const envDisabled = process.env.TV_DISABLED === '1';
        const cfg = rawConfig || {};
        const activeNotifications = typeof tvFleet.filterActiveTvNotifications === 'function'
            ? tvFleet.filterActiveTvNotifications(cfg.notifications)
            : [];
        const publicConfig = {
            configVersion: Number(cfg.configVersion) || 1,
            maintenanceMode: Boolean(envDisabled || cfg.maintenanceMode === true),
            maintenanceMessage: String(cfg.maintenanceMessage || (envDisabled ? 'Hệ thống Smart TV đang bảo trì tạm thời.' : '')),
            pausePairing: Boolean(cfg.pausePairing === true),
            pauseTvLogin: Boolean(cfg.pauseTvLogin === true),
            disableGuestTv: Boolean(cfg.disableGuestTv === true),
            pauseTaiAppDownload: Boolean(cfg.pauseTaiAppDownload === true),
            forceUpdate: Boolean(cfg.forceUpdate === true),
            minAppBuild: Number(cfg.minAppBuild) || 1,
            latestAppBuild: Number(cfg.latestAppBuild) || 0,
            latestAppVersion: String(cfg.latestAppVersion || '1.1.0'),
            webBuildVersion: String(cfg.webBuildVersion || ''),
            apkDownloadUrl: String(cfg.apkDownloadUrl || ''),
            apkSha256: String(cfg.apkSha256 || ''),
            apkSizeMb: String(cfg.apkSizeMb || ''),
            downloaderCode: String(cfg.downloaderCode || ''),
            releaseNotes: String(cfg.releaseNotes || ''),
            broadcastTicker: cfg.broadcastTicker || { enabled: false, text: '', level: 'info', expiresAt: null },
            notifications: activeNotifications,
            activationCodeEnabled: Boolean(cfg.activationCodeEnabled === true),
            taiAppBanner: String(cfg.taiAppBanner || ''),
            taiAppEnabledTabs: cfg.taiAppEnabledTabs || { androidTv: true, smartTv: true, ios: true, androidPhone: true },
            tvHeroMode: cfg.tvHeroMode === 'featured_sync' ? 'featured_sync' : 'auto',
            tvWebOrigin: String(cfg.tvWebOrigin || '')
        };

        const payloadDigest = crypto
            .createHash('sha1')
            .update(JSON.stringify({ config: publicConfig, banned: Boolean(banCheck.banned), banReason: banCheck.reason || '' }))
            .digest('hex')
            .slice(0, 12);
        const etag = `W/"tvcfg-v${publicConfig.configVersion}-b${banCheck.banned ? '1' : '0'}-${payloadDigest}"`;

        res.setHeader('Cache-Control', 'private, no-cache');
        res.setHeader('ETag', etag);
        if (req.headers['if-none-match'] === etag) {
            return res.status(304).end();
        }

        return res.json({
            success: true,
            config: publicConfig,
            ...publicConfig,
            banned: Boolean(banCheck.banned),
            banReason: banCheck.reason || ''
        });
    } catch (err) {
        console.error('[TV Config]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi tải cấu hình Smart TV.'
        });
    }
});

// ==========================================
// 1B. TOP-LEVEL TV CIRCUIT BREAKER, KILL-SWITCHES, FORCE UPDATE & LOAD-SHEDDER
// Placed AFTER /health and /config, BEFORE all other TV routes
// ==========================================
router.use(async (req, res, next) => {
    try {
        const normPath = String(req.path || '').replace(/\/+/g, '/').replace(/\/+$/, '').toLowerCase() || '/';
        if (normPath === '/health' || normPath === '/config') {
            return next();
        }

        const needsHiddenPrewarm = normPath.startsWith('/movie/') || normPath === '/search';
        const hiddenPrewarmPromise = needsHiddenPrewarm
            ? getHiddenSlugSet().catch(() => unionControlBlockedIntoSet())
            : null;
        const remote = await tvFleet.getTvRemoteConfig();
        req.tvRemoteConfig = remote;
        if (hiddenPrewarmPromise) req._hiddenSlugPromise = hiddenPrewarmPromise;

        // 1. Global kill-switch / maintenance mode (0 DB / upstream queries!)
        if (process.env.TV_DISABLED === '1' || remote?.maintenanceMode === true) {
            res.setHeader('Retry-After', '60');
            res.setHeader('Cache-Control', 'no-store');
            return res.status(503).json({
                success: false,
                code: 'TV_MAINTENANCE',
                maintenanceMode: true,
                message: remote?.maintenanceMessage || 'Hệ thống Smart TV đang bảo trì tạm thời.'
            });
        }

        // 2. Force update gate (blocks when numeric appBuild from header/query/body is below minAppBuild)
        if (remote?.forceUpdate === true) {
            const buildCandidates = [
                req.headers['x-tv-app-build'],
                req.query?.appBuild,
                req.query?.app_build,
                req.body?.appBuild,
                req.body?.app_build,
                req.body?.device_meta?.app_build,
                req.body?.device_meta?.appBuild,
                req.body?.deviceMeta?.appBuild,
                req.body?.deviceMeta?.app_build
            ];
            let buildNum = NaN;
            for (const cand of buildCandidates) {
                const val = Array.isArray(cand) ? cand[0] : cand;
                if (val === undefined || val === null) continue;
                const str = String(val).trim();
                if (!str) continue;
                const parsed = Number(str);
                if (Number.isFinite(parsed)) {
                    buildNum = parsed;
                    break;
                }
            }
            const minBuild = Number(remote.minAppBuild || 0);
            if (Number.isFinite(buildNum) && minBuild > 0 && buildNum < minBuild) {
                res.setHeader('Cache-Control', 'no-store');
                return res.status(426).json({
                    success: false,
                    code: 'FORCE_UPDATE_REQUIRED',
                    minAppBuild: remote.minAppBuild,
                    latestAppBuild: Number(remote.latestAppBuild) || 0,
                    latestAppVersion: remote.latestAppVersion,
                    apkDownloadUrl: remote.apkDownloadUrl,
                    apkSha256: String(remote.apkSha256 || ''),
                    apkSizeMb: String(remote.apkSizeMb || ''),
                    downloaderCode: String(remote.downloaderCode || ''),
                    releaseNotes: String(remote.releaseNotes || ''),
                    message: 'Vui lòng cập nhật phiên bản APhim TV mới nhất.'
                });
            }
        }

        // 3. Granular feature kill-switches (matched strictly against normalized path)
        if (remote?.pausePairing === true && (normPath === '/pair' || normPath.startsWith('/pair/'))) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(503).json({
                success: false,
                code: 'PAIRING_PAUSED',
                message: 'Tính năng kết nối QR TV đang tạm dừng bảo trì.'
            });
        }

        if (remote?.pauseTvLogin === true && normPath === '/auth/login') {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(503).json({
                success: false,
                code: 'TV_LOGIN_PAUSED',
                message: 'Tính năng đăng nhập Smart TV đang tạm dừng.'
            });
        }

        // 4. Disable Guest TV gate on /stream, /stream-ticket, /home, /movie/:slug, /browse, /search, /cast, /live-tv/channels*
        const isGuestGatedPath =
            normPath === '/stream' ||
            normPath === '/stream-ticket' ||
            normPath === '/home' ||
            normPath.startsWith('/movie/') ||
            normPath === '/browse' ||
            normPath === '/search' ||
            normPath === '/cast' ||
            normPath === '/live-tv/channels' ||
            normPath.startsWith('/live-tv/channels/') ||
            normPath.startsWith('/live-tv/channel/');

        if (remote?.disableGuestTv === true && isGuestGatedPath) {
            let authed = false;
            if (normPath === '/stream' && req.query?.ticket) {
                req.tvStreamTicketChecked = true;
                const consumed = tvFleet.consumeTvStreamTicket(String(req.query.ticket || '').trim());
                req.tvConsumedStreamTicket = consumed || null;
                if (consumed && !consumed.isGuest && consumed.userId) {
                    authed = true;
                }
            }
            let authRes = null;
            if (!authed) {
                authRes = await verifyTvRequestAuthFast(req, { allowQueryToken: normPath === '/stream' });
                if (authRes && authRes.valid) {
                    authed = true;
                    req.tvFastAuth = authRes;
                }
            }
            if (!authed) {
                res.setHeader('Cache-Control', 'no-store');
                if (authRes?.banned) {
                    return res.status(403).json({
                        success: false,
                        code: 'TV_DEVICE_BANNED',
                        message: authRes.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
                    });
                }
                if (authRes?.revoked) {
                    const isFifoRevoke = authRes.reason === 'device_limit_fifo' || authRes.reason === 'concurrent_limit';
                    return res.status(401).json({
                        success: false,
                        code: 'SESSION_REVOKED',
                        reason: authRes.reason || 'revoked',
                        message: isFifoRevoke
                            ? 'Tài khoản đã đăng nhập trên Smart TV mới — thiết bị này đã tự động đăng xuất theo giới hạn gói.'
                            : (authRes.reason && authRes.reason !== 'revoked' ? authRes.reason : 'Phiên đăng nhập Smart TV đã bị thu hồi.')
                    });
                }
                return res.status(401).json({
                    success: false,
                    code: 'GUEST_TV_DISABLED',
                    message: 'Yêu cầu đăng nhập để sử dụng APhim TV.'
                });
            }
        }

        // 5. Automatic server health load-shedder
        const h = typeof global.getServerHealthState === 'function' ? global.getServerHealthState() : null;
        req.tvServerOverloaded = Boolean(h && h.overloaded);
        if (req.tvServerOverloaded && normPath === '/cast') {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(503).json({
                success: false,
                code: 'SERVER_OVERLOADED',
                cast: [],
                directors: []
            });
        }

        return next();
    } catch (err) {
        console.warn('[TV Guard] middleware warn (fail-open):', err.message);
        return next();
    }
});

// GET /api/tv/activate-posters — Lightweight 20 poster URLs from RAM for /tv-activate (0 upstream calls)
router.get('/activate-posters', tvCatalogLimiter, async (req, res) => {
    try {
        const hiddenSet = await getHiddenSlugSet();
        const seenUrls = new Set();
        const posters = [];
        const items = [];

        const pushFromList = (list) => {
            if (!Array.isArray(list)) return;
            for (const raw of list) {
                if (posters.length >= 20) break;
                if (!raw || typeof raw !== 'object') continue;
                const slug = String(raw.slug || '').toLowerCase().trim();
                if (slug && (hiddenSet.has(slug) || isSlugBlockedDmca(slug) || isSlugHiddenControl(slug))) continue;
                const roles = resolveTvImageRoles(
                    raw.poster_url || raw.poster || '',
                    raw.thumb_url || '',
                    raw.backdrop_url || ''
                );
                const url = roles.posterUrl || roles.thumbUrl || '';
                if (!url || seenUrls.has(url)) continue;
                seenUrls.add(url);
                posters.push(url);
                items.push({ slug, poster_url: url });
            }
        };

        pushFromList(load4kCatalog().items);
        if (posters.length < 20 && tvHomeCache && tvHomeCache.data) {
            pushFromList(tvHomeCache.data.hero);
            if (Array.isArray(tvHomeCache.data.rows)) {
                for (const row of tvHomeCache.data.rows) {
                    if (posters.length >= 20) break;
                    pushFromList(row.items);
                }
            }
        }
        if (posters.length < 20) {
            pushFromList(loadBilingualCatalogLocal().slice(0, 40));
        }
        if (posters.length < 20) {
            pushFromList(getLocalSeoCatalog().slice(0, 60));
        }

        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.json({
            success: true,
            posters,
            items
        });
    } catch (err) {
        console.warn('[TV Activate Posters]', err.message);
        res.setHeader('Cache-Control', 'public, max-age=60');
        return res.json({ success: true, posters: [], items: [] });
    }
});

// POST /api/tv/heartbeat (chấp nhận cả TV có Bearer token lẫn Guest TV — lưu RAM presenceMap, 0 DB write trực tiếp)
router.post('/heartbeat', tvHeartbeatLimiter, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

        const authHeader = String(req.headers.authorization || '');
        const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const tvDecoded = (bearerToken && bearerToken !== 'null' && bearerToken !== 'undefined')
            ? verifyTvSessionToken(bearerToken)
            : null;

        const body = req.body || {};
        const tvMeta = tvFleet.parseTvDeviceMeta(req, body.device_meta || body.deviceMeta);
        const sid = String(tvDecoded?.sid || '').trim();
        const userId = String(tvDecoded?.sub || '').trim();
        const userEmail = String(tvDecoded?.email || '').trim();
        const tvId = String(
            tvDecoded?.tvId || body.tv_id || body.tvId || req.headers['x-tv-id'] || ''
        ).trim().slice(0, 128);
        const hardwareId = String(
            body.hardware_id || body.hardwareId || tvMeta.hardware_id || req.headers['x-tv-hardware-id'] || ''
        ).trim().slice(0, 128);
        const clientIp = tvFleet.extractClientIp(req);
        const state = String(body.state || 'idle').trim().toLowerCase() === 'watching' ? 'watching' : 'idle';
        const watchingSlug = String(body.watchingSlug || body.watching_slug || '').trim().slice(0, 160);
        const watchingTitle = String(body.watchingTitle || body.watching_title || body.watchingName || '').trim().slice(0, 180);
        const appVersion = String(body.appVersion || body.app_version || tvMeta.app_version || '1.1.0').trim().slice(0, 32);

        let banned = false;
        let banReason = '';
        let forceLogout = false;
        let logoutReason = '';
        let logoutMessage = '';
        let concurrentExceeded = false;
        let kickedOldest = false;

        const banCheck = await tvFleet.isDeviceBanned({ tvId, hardwareId });
        if (banCheck.banned) {
            banned = true;
            banReason = banCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.';
        } else if (tvDecoded) {
            const sessionCheck = await tvFleet.getCachedTvSessionCheck(sid, tvId, hardwareId);
            if (sessionCheck.banned) {
                banned = true;
                banReason = sessionCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.';
            } else if (sessionCheck.revoked) {
                forceLogout = true;
                logoutReason = String(sessionCheck.reason || 'revoked').trim();
                const isFifoRevoke = logoutReason === 'device_limit_fifo' || logoutReason === 'concurrent_limit';
                const isUserRevoke = logoutReason === 'user_revoke' || logoutReason === 'relogin_same_tv';
                logoutMessage = isFifoRevoke
                    ? 'Tài khoản vừa đăng nhập trên Smart TV mới. Thiết bị này đã tự động đăng xuất theo giới hạn gói.'
                    : isUserRevoke
                        ? 'Thiết bị Smart TV này vừa được đăng xuất từ trang quản lý tài khoản.'
                        : (logoutReason && logoutReason !== 'revoked' ? logoutReason : 'Phiên đăng nhập Smart TV đã bị quản trị viên thu hồi.');
            }
        }

        if (!banned && !forceLogout && (sid || tvId)) {
            tvFleet.recordPresence({
                sid,
                tvId,
                hardwareId,
                userId,
                userEmail,
                deviceName: tvMeta.device_name,
                brand: tvMeta.brand,
                model: tvMeta.model,
                platform: tvMeta.platform,
                appVersion,
                ip: clientIp,
                state,
                watchingSlug,
                watchingTitle
            });

            if (state === 'watching' && userId) {
                const policy = await tvFleet.getTvPolicy();
                const otherWatching = tvFleet.getConcurrentWatchingCount(userId, tvId);
                const freeStreamLimit = policy?.maxConcurrentStreams?.free || 1;
                if (otherWatching + 1 > freeStreamLimit) {
                    const tierInfo = await resolveTvUserTierCached(userId);
                    const limits = tvFleet.getUserTvLimits(tierInfo, policy);
                    if (otherWatching + 1 > limits.maxConcurrentStreams) {
                        concurrentExceeded = true;
                        if (policy?.concurrentStreamAction === 'kick_oldest') {
                            const kickRes = await tvFleet.kickOldestWatchingSession(userId, tvId, {
                                reason: 'concurrent_stream_limit',
                                revokeSession: false,
                                tier: limits.tier,
                                limit: limits.maxConcurrentStreams,
                                newDeviceName: tvMeta.device_name || ''
                            }).catch(() => null);
                            kickedOldest = Boolean(kickRes?.kicked);
                        }
                    }
                }
            }
        }

        const remoteConfig = req.tvRemoteConfig || await tvFleet.getTvRemoteConfig();

        return res.json({
            success: true,
            ok: true,
            serverTime: Date.now(),
            forceLogout,
            banned,
            banReason,
            reason: banned ? banReason : logoutReason,
            message: banned ? banReason : logoutMessage,
            concurrentExceeded,
            kickedOldest,
            configVersion: remoteConfig.configVersion || 1
        });
    } catch (err) {
        console.error('[TV Heartbeat]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            ok: false,
            message: 'Lỗi server khi xử lý nhịp tim Smart TV.'
        });
    }
});

// POST /api/tv/stream-ticket — Single-use short-lived (30s) SSE connection ticket (P0-3)
router.post('/stream-ticket', checkTvIpBlocked, tvStreamLimiter, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const clientIp = tvFleet.extractClientIp(req);
        const body = req.body || {};
        const tvMeta = tvFleet.parseTvDeviceMeta(req, body.device_meta || body.deviceMeta);
        const rawTvId = String(body.tvId || body.tv_id || req.headers['x-tv-id'] || req.query?.tvId || '').trim().slice(0, 128);
        const hardwareId = String(
            body.hardwareId || body.hardware_id || tvMeta.hardware_id || req.headers['x-tv-hardware-id'] || ''
        ).trim().slice(0, 128);

        const { token } = extractTvAuthToken(req);
        if (token) {
            const authRes = await verifyTvRequestAuthFast(req, { allowQueryToken: false });
            if (!authRes || !authRes.valid) {
                if (authRes?.banned) {
                    return res.status(403).json({
                        success: false,
                        code: 'TV_DEVICE_BANNED',
                        message: authRes.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
                    });
                }
                if (authRes?.revoked) {
                    const isFifoRevoke = authRes.reason === 'device_limit_fifo' || authRes.reason === 'concurrent_limit';
                    return res.status(401).json({
                        success: false,
                        code: 'SESSION_REVOKED',
                        reason: authRes.reason || 'revoked',
                        message: isFifoRevoke
                            ? 'Tài khoản đã đăng nhập trên Smart TV mới — thiết bị này đã tự động đăng xuất theo giới hạn gói.'
                            : (authRes.reason && authRes.reason !== 'revoked' ? authRes.reason : 'Phiên đăng nhập Smart TV đã bị thu hồi.')
                    });
                }
                return res.status(401).json({
                    success: false,
                    code: 'INVALID_TOKEN',
                    message: 'Token xác thực không hợp lệ hoặc đã hết hạn.'
                });
            }

            const resolvedTvId = authRes.tvId || rawTvId;
            const resolvedHwId = authRes.hardwareId || hardwareId;
            const banCheck = await tvFleet.isDeviceBanned({ tvId: resolvedTvId, hardwareId: resolvedHwId });
            if (banCheck.banned) {
                return res.status(403).json({
                    success: false,
                    code: 'TV_DEVICE_BANNED',
                    message: banCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
                });
            }

            const issued = tvFleet.issueTvStreamTicket({
                tvId: resolvedTvId,
                sessionId: authRes.sid || '',
                sid: authRes.sid || '',
                userId: authRes.userId || '',
                email: authRes.email || '',
                userEmail: authRes.email || '',
                role: authRes.role || '',
                isGuest: false,
                hardwareId: resolvedHwId,
                ip: clientIp
            });

            return res.json({
                success: true,
                ticket: issued.ticket,
                expiresAt: issued.expiresAt,
                ttlMs: issued.ttlMs
            });
        }

        // Guest ticket path
        if (req.tvRemoteConfig?.disableGuestTv === true) {
            return res.status(401).json({
                success: false,
                code: 'GUEST_TV_DISABLED',
                message: 'Yêu cầu đăng nhập để sử dụng APhim TV.'
            });
        }

        if (rawTvId || hardwareId) {
            const banCheck = await tvFleet.isDeviceBanned({ tvId: rawTvId, hardwareId });
            if (banCheck.banned) {
                return res.status(403).json({
                    success: false,
                    code: 'TV_DEVICE_BANNED',
                    message: banCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
                });
            }
        }

        const issued = tvFleet.issueTvStreamTicket({
            tvId: rawTvId,
            isGuest: true,
            hardwareId,
            ip: clientIp
        });

        return res.json({
            success: true,
            ticket: issued.ticket,
            expiresAt: issued.expiresAt,
            ttlMs: issued.ttlMs
        });
    } catch (err) {
        console.error('[TV Stream Ticket]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi cấp vé kết nối realtime Smart TV.'
        });
    }
});

// GET /api/tv/stream — SSE Realtime 2 chiều (<300ms) cho Smart TV (P0-1 O(1) Hub + P0-3 Ticket + shared 25s heartbeat)
router.get('/stream', checkTvIpBlocked, tvStreamLimiter, async (req, res) => {
    const startSseHeaders = () => {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        if (typeof res.flushHeaders === 'function') {
            res.flushHeaders();
        }
        try {
            if (req.socket && typeof req.socket.setTimeout === 'function') {
                req.socket.setTimeout(0);
            }
        } catch (_) {}
    };

    const sendEvent = (eventName, payload) => {
        if (res.writableEnded || res.destroyed) return false;
        try {
            res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload ?? {})}\n\n`);
            if (typeof res.flush === 'function') res.flush();
            return true;
        } catch (_) {
            return false;
        }
    };

    try {
        const q = req.query || {};
        const clientIp = tvFleet.extractClientIp(req);

        // 1. Resolve authentication: ?ticket= FIRST (single-use P0-3), then Bearer header, then legacy ?token=
        let ticketRec = null;
        if (q.ticket && String(q.ticket).trim()) {
            ticketRec = req.tvStreamTicketChecked
                ? req.tvConsumedStreamTicket
                : tvFleet.consumeTvStreamTicket(String(q.ticket).trim());
            if (!ticketRec) {
                res.setHeader('Cache-Control', 'no-store');
                return res.status(401).json({
                    success: false,
                    code: 'INVALID_STREAM_TICKET',
                    message: 'Vé kết nối SSE không hợp lệ hoặc đã hết hạn.'
                });
            }
        }

        let tvDecoded = null;
        let sid = '';
        let userId = '';
        let userEmail = '';
        let isGuest = true;

        if (ticketRec) {
            sid = String(ticketRec.sid || ticketRec.sessionId || '').trim();
            userId = String(ticketRec.userId || '').trim();
            userEmail = String(ticketRec.userEmail || ticketRec.email || '').trim();
            isGuest = Boolean(ticketRec.isGuest || (!userId && !sid));
        } else {
            const { token: headerOrCookieToken } = extractTvAuthToken(req);
            const rawToken = String(headerOrCookieToken || q.token || '').trim();
            const validRawToken = (rawToken && rawToken !== 'null' && rawToken !== 'undefined') ? rawToken : '';
            if (validRawToken) {
                tvDecoded = verifyTvSessionToken(validRawToken);
                if (tvDecoded) {
                    sid = String(tvDecoded.sid || '').trim();
                    userId = String(tvDecoded.sub || '').trim();
                    userEmail = String(tvDecoded.email || '').trim();
                    isGuest = false;
                } else if (req.tvFastAuth && req.tvFastAuth.valid) {
                    sid = String(req.tvFastAuth.sid || '').trim();
                    userId = String(req.tvFastAuth.userId || '').trim();
                    userEmail = String(req.tvFastAuth.email || '').trim();
                    isGuest = false;
                } else {
                    const fastCheck = await verifyTvRequestAuthFast(req, { allowQueryToken: false });
                    if (fastCheck && fastCheck.valid) {
                        sid = String(fastCheck.sid || '').trim();
                        userId = String(fastCheck.userId || '').trim();
                        userEmail = String(fastCheck.email || '').trim();
                        isGuest = false;
                    }
                }
            }
        }

        // Load-shedder: reject new unauthenticated guest SSE connections with 503 BEFORE SSE headers
        if (req.tvServerOverloaded && isGuest) {
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Retry-After', '30');
            return res.status(503).json({
                success: false,
                code: 'SERVER_OVERLOADED',
                message: 'Hệ thống đang quá tải, tạm ngưng luồng đồng bộ cho khách.'
            });
        }

        const tvMeta = tvFleet.parseTvDeviceMeta(req, {
            hardware_id: q.hardware_id || q.hardwareId || req.headers['x-tv-hardware-id'] || '',
            brand: q.brand || '',
            model: q.model || '',
            platform: q.platform || '',
            app_version: q.app_version || q.appVersion || '',
            app_build: q.app_build || q.appBuild || '',
            device_name: q.device_name || q.deviceName || ''
        });

        let tvId = String(
            ticketRec?.tvId || tvDecoded?.tvId || q.tv_id || q.tvId || req.headers['x-tv-id'] || ''
        ).trim().slice(0, 128);
        let hardwareId = String(
            ticketRec?.hardwareId || q.hardware_id || q.hardwareId || tvMeta.hardware_id || req.headers['x-tv-hardware-id'] || ''
        ).trim().slice(0, 128);
        let deviceName = tvMeta.device_name || 'Smart TV';
        let brand = tvMeta.brand || 'Unknown';
        let model = tvMeta.model || '';
        let platform = tvMeta.platform || 'web-tv';
        let appVersion = String(q.app_version || q.appVersion || tvMeta.app_version || '1.1.0').trim().slice(0, 32);

        // 2. Kiểm tra khóa cứng thiết bị trước khi đăng ký socket
        const banCheck = await tvFleet.isDeviceBanned({ tvId, hardwareId });
        if (req.destroyed || res.writableEnded) return;
        if (banCheck.banned) {
            startSseHeaders();
            sendEvent('device_banned', {
                tvId,
                hardwareId,
                reason: banCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
            });
            return res.end();
        }

        // 3. Nếu có TV session -> kiểm tra trạng thái revoke/ban tức thì từ RAM cache
        if (!isGuest && (sid || tvDecoded)) {
            const sessionCheck = await tvFleet.getCachedTvSessionCheck(sid, tvId, hardwareId);
            if (req.destroyed || res.writableEnded) return;
            if (sessionCheck.banned) {
                startSseHeaders();
                sendEvent('device_banned', {
                    tvId: sessionCheck.doc?.tv_id || tvId,
                    hardwareId: sessionCheck.doc?.hardware_id || hardwareId,
                    reason: sessionCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
                });
                return res.end();
            }
            if (sessionCheck.revoked) {
                const revReason = String(sessionCheck.reason || 'revoked').trim();
                const isFifoRevoke = revReason === 'device_limit_fifo' || revReason === 'concurrent_limit';
                const isUserRevoke = revReason === 'user_revoke' || revReason === 'relogin_same_tv';
                startSseHeaders();
                sendEvent('session_revoked', {
                    sid,
                    tvId: sessionCheck.doc?.tv_id || tvId,
                    reason: revReason,
                    message: isFifoRevoke
                        ? 'Tài khoản vừa đăng nhập trên Smart TV mới. Thiết bị này đã tự động đăng xuất theo giới hạn gói.'
                        : isUserRevoke
                            ? 'Thiết bị Smart TV này vừa được đăng xuất từ trang quản lý tài khoản.'
                            : (revReason && revReason !== 'revoked' ? revReason : 'Phiên đăng nhập Smart TV đã bị quản trị viên thu hồi.')
                });
                return res.end();
            }
            if (sessionCheck.doc) {
                if (!tvId && sessionCheck.doc.tv_id) tvId = String(sessionCheck.doc.tv_id).trim();
                if (!hardwareId && sessionCheck.doc.hardware_id) hardwareId = String(sessionCheck.doc.hardware_id).trim();
                if (!userEmail && sessionCheck.doc.user_email) userEmail = String(sessionCheck.doc.user_email).trim();
                if ((!q.device_name && !q.deviceName) && sessionCheck.doc.device_name) deviceName = sessionCheck.doc.device_name;
                if (!q.brand && sessionCheck.doc.brand && sessionCheck.doc.brand !== 'Unknown') brand = sessionCheck.doc.brand;
                if (!q.model && sessionCheck.doc.model) model = sessionCheck.doc.model;
                if (!q.platform && sessionCheck.doc.platform) platform = sessionCheck.doc.platform;
                if ((!q.app_version && !q.appVersion) && sessionCheck.doc.app_version) appVersion = sessionCheck.doc.app_version;
            }
        }

        const remote = req.tvRemoteConfig || await tvFleet.getTvRemoteConfig();
        if (req.destroyed || res.writableEnded) return;

        // 4. Đăng ký socket SSE vào O(1) Hub TRƯỚC khi ghi SSE headers để có thể trả 429/503 chuẩn HTTP khi vượt ngưỡng
        const reg = tvFleet.registerTvStreamClient(res, {
            sid,
            tvId,
            hardwareId,
            userId,
            userEmail,
            isGuest,
            deviceName,
            brand,
            model,
            platform,
            appVersion,
            ip: clientIp,
            state: String(q.state || '').trim().toLowerCase() === 'watching' ? 'watching' : '',
            watchingSlug: String(q.watchingSlug || q.watching_slug || '').trim().slice(0, 160),
            watchingTitle: String(q.watchingTitle || q.watching_title || '').trim().slice(0, 180)
        });

        if (!reg || reg.ok === false) {
            const statusCode = reg?.code === 'ip_limit' ? 429 : 503;
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Retry-After', reg?.code === 'ip_limit' ? '30' : '15');
            return res.status(statusCode).json({
                success: false,
                code: reg?.code === 'ip_limit'
                    ? 'SSE_IP_LIMIT'
                    : (reg?.code === 'guest_busy' ? 'SSE_GUEST_BUSY' : 'MAX_SSE_CLIENTS'),
                message: reg?.message || 'Hệ thống đang quá tải kết nối realtime, tự chuyển sang chế độ đồng bộ định kỳ.'
            });
        }

        const cleanup = typeof reg === 'function' ? reg : reg.cleanup;

        // 5. Ghi SSE headers ngay sau khi đăng ký thành công (0 await giữa register và flush)
        startSseHeaders();

        let closed = false;
        const onClose = () => {
            if (closed) return;
            closed = true;
            try { if (typeof cleanup === 'function') cleanup(); } catch (_) {}
        };

        req.on('close', onClose);
        res.on('close', onClose);
        res.on('error', onClose);

        // 6. Gửi snapshot ban đầu ngay lập tức (KHÔNG gửi onlineStats nội bộ cho TV client; heartbeat 25s dùng shared timer trong tvFleet)
        sendEvent('connected', {
            serverTime: Date.now(),
            configVersion: remote?.configVersion || 1,
            remote
        });
    } catch (err) {
        console.error('[TV Stream SSE]', err.message);
        if (!res.headersSent) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(500).json({
                success: false,
                message: 'Lỗi máy chủ khi khởi tạo luồng đồng bộ TV.'
            });
        }
        if (!res.writableEnded && !res.destroyed) {
            sendEvent('error', { message: 'Lỗi máy chủ khi khởi tạo luồng đồng bộ TV.' });
            try { res.end(); } catch (_) {}
        }
    }
});

// ==========================================
// 2. QR / 6-CHAR DEVICE PAIRING FLOW
// ==========================================

// POST /api/tv/pair/create
router.post('/pair/create', checkTvIpBlocked, pairCreatePerTvLimiter, pairCreatePerIpLimiter, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const rawTvId = String(req.body?.tvId || '').trim();
        if (!rawTvId || rawTvId.length < 3 || rawTvId.length > 128) {
            return res.status(400).json({
                success: false,
                message: 'Thiếu hoặc sai định dạng tvId (từ 3 đến 128 ký tự).'
            });
        }

        const clientIp = tvFleet.extractClientIp(req);
        const policy = await tvFleet.getTvPolicy();
        const dynCheck = checkQrCreateDynamicLimits(clientIp, rawTvId, policy);
        if (!dynCheck.allowed) {
            res.setHeader('Retry-After', String(dynCheck.retryAfterSec || 60));
            return res.status(429).json({
                success: false,
                code: dynCheck.code,
                message: dynCheck.message
            });
        }

        const deviceMeta = tvFleet.parseTvDeviceMeta(req, req.body?.device_meta || req.body?.deviceMeta);
        const hardwareId = deviceMeta.hardware_id || String(req.headers['x-tv-hardware-id'] || '').trim();

        const banCheck = await tvFleet.isDeviceBanned({ tvId: rawTvId, hardwareId });
        if (banCheck.banned) {
            return res.status(403).json({
                success: false,
                code: 'TV_DEVICE_BANNED',
                reason: banCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.',
                message: banCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
            });
        }

        const deviceName = tvFleet.stripHtmlAndControl(
            deviceMeta.device_name || req.body?.deviceName || 'Smart TV',
            80
        ) || 'Smart TV';
        const tvCountry = tvFleet.extractCountry(req);
        const pairId = crypto.randomUUID();
        const storedMeta = {
            ...deviceMeta,
            device_name: deviceName,
            tv_country: tvCountry
        };

        // Đảm bảo 1 TV chỉ tồn tại đúng 1 mã QR đang sống tại 1 thời điểm
        await tvFleet.supersedePendingPairsForTv(rawTvId);

        let createdCode = null;
        for (let attempt = 0; attempt < 5; attempt++) {
            const candidate = generatePairCode();
            const codeHash = hashPairCode(candidate);
            try {
                await TvPairSession.create({
                    pair_id: pairId,
                    code_hash: codeHash,
                    code_hint: candidate.slice(-2),
                    tv_id: rawTvId,
                    device_name: deviceName,
                    ip_address: clientIp,
                    tv_user_agent: deviceMeta.tv_user_agent || '',
                    device_meta: storedMeta,
                    status: 'pending',
                    created_at: new Date()
                });
                createdCode = candidate;
                break;
            } catch (err) {
                if (err && err.code === 11000) continue; // hiếm gặp trùng hash -> sinh lại
                throw err;
            }
        }

        if (!createdCode) {
            return res.status(503).json({
                success: false,
                message: 'Không thể khởi tạo mã ghép nối TV lúc này, vui lòng thử lại.'
            });
        }

        tvFleet.upsertPairAuditCreate({
            pairId,
            codeHint: createdCode.slice(-2),
            tvId: rawTvId,
            hardwareId,
            deviceName,
            deviceMeta: storedMeta,
            tvIp: clientIp,
            tvCountry,
            tvUserAgent: deviceMeta.tv_user_agent || '',
            ttlSeconds: PAIR_TTL_SECONDS
        }).catch(() => {});

        return res.json({
            success: true,
            code: createdCode,
            tvId: rawTvId,
            deviceName,
            expiresIn: PAIR_TTL_SECONDS,
            activateUrl: `${TV_ACTIVATE_ORIGIN}/tv-activate?code=${createdCode}`
        });
    } catch (err) {
        console.error('[TV Pair Create]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi tạo mã ghép nối TV.'
        });
    }
});

// POST /api/tv/pair/scanned (Phone opened QR / entered 6-char code)
router.post('/pair/scanned', checkTvIpBlocked, pairLimiter, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const code = normalizePairCode(req.body?.code);
        if (!code) {
            return res.status(400).json({
                success: false,
                message: 'Mã ghép nối phải gồm đúng 6 ký tự hợp lệ.'
            });
        }

        const codeHash = hashPairCode(code);
        const session = await TvPairSession.findOne({ code_hash: codeHash }).maxTimeMS(3000);

        if (!session) {
            return res.status(404).json({
                success: false,
                message: 'Mã ghép nối không tồn tại hoặc đã hết hạn.'
            });
        }

        const createdMs = session.created_at ? new Date(session.created_at).getTime() : 0;
        const elapsedMs = Date.now() - createdMs;
        if (!createdMs || elapsedMs > PAIR_TTL_MS) {
            return res.status(410).json({
                success: false,
                message: 'Mã ghép nối đã hết hạn (quá 5 phút). Vui lòng tạo mã mới trên TV.'
            });
        }

        if (session.status === 'rejected') {
            return res.status(410).json({
                success: false,
                message: 'Yêu cầu kết nối TV này đã bị từ chối.'
            });
        }

        if (session.status !== 'pending' && session.status !== 'scanned') {
            return res.status(410).json({
                success: false,
                message: 'Mã ghép nối này đã được sử dụng.'
            });
        }

        const deviceHint = tvFleet.stripHtmlAndControl(req.body?.deviceHint || '', 80);
        const scannedIp = tvFleet.extractClientIp(req);
        const phoneCountry = tvFleet.extractCountry(req);
        const phoneUserAgent = String(req.headers['user-agent'] || '').slice(0, 320);

        if (session.status === 'pending') {
            session.status = 'scanned';
            session.scanned_at = new Date();
            session.scanned_device = deviceHint;
            session.scanned_ip = scannedIp;
            await session.save();
        } else {
            let dirty = false;
            if (!session.scanned_device && deviceHint) {
                session.scanned_device = deviceHint;
                dirty = true;
            }
            if (!session.scanned_ip && scannedIp) {
                session.scanned_ip = scannedIp;
                dirty = true;
            }
            if (dirty) await session.save();
        }

        if (session.pair_id) {
            tvFleet.updatePairAuditScanned({
                pairId: session.pair_id,
                phoneIp: scannedIp,
                phoneCountry,
                phoneDeviceHint: deviceHint,
                phoneUserAgent
            }).catch(() => {});
        }

        // Báo tức thì qua SSE cho màn hình TV đang chờ (không gửi dữ liệu nhạy cảm)
        if (session.tv_id) {
            tvFleet.pushToTvClients(
                { tvId: session.tv_id },
                'pair_status',
                {
                    pairId: session.pair_id || '',
                    codeHint: session.code_hint || code.slice(-2),
                    status: 'scanned',
                    scannedDevice: session.scanned_device || ''
                }
            );
        }

        const tvMeta = tvFleet.parseTvDeviceMeta(null, {
            ...(session.device_meta && typeof session.device_meta === 'object' ? session.device_meta : {}),
            device_name: session.device_name || session.device_meta?.device_name || 'Smart TV',
            tv_user_agent: session.tv_user_agent || session.device_meta?.tv_user_agent || ''
        });
        const tvCountry = String(session.device_meta?.tv_country || '').trim().toUpperCase();
        const risk = computePairRiskSummary({
            tvIp: session.ip_address || '',
            phoneIp: scannedIp,
            tvCountry,
            phoneCountry
        });
        const safeDeviceName = tvFleet.stripHtmlAndControl(
            session.device_name || tvMeta.device_name || 'Smart TV',
            80
        ) || 'Smart TV';
        const safeBrand = tvFleet.stripHtmlAndControl(tvMeta.brand || 'Unknown', 60) || 'Unknown';
        const expiresInRemaining = Math.max(0, Math.ceil((PAIR_TTL_MS - elapsedMs) / 1000));

        const remoteCfg = req.tvRemoteConfig || await tvFleet.getTvRemoteConfig().catch(() => null);

        return res.json({
            success: true,
            status: session.status,
            deviceName: safeDeviceName,
            brand: safeBrand,
            platform: tvMeta.platform || 'web-tv',
            maskedIp: tvFleet.maskIp(session.ip_address),
            expiresInRemaining,
            ipMismatch: risk.ipMismatch,
            subnetMismatch: risk.subnetMismatch,
            countryMismatch: risk.countryMismatch,
            blockCountryMismatchPair: Boolean(remoteCfg?.blockCountryMismatchPair),
            riskScore: risk.riskScore,
            riskLevel: risk.riskLevel
        });
    } catch (err) {
        console.error('[TV Pair Scanned]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi kiểm tra mã ghép nối TV.'
        });
    }
});

// POST /api/tv/pair/reject (Phone rejected connection request)
router.post('/pair/reject', checkTvIpBlocked, pairLimiter, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const code = normalizePairCode(req.body?.code);
        if (!code) {
            return res.status(400).json({
                success: false,
                message: 'Mã ghép nối phải gồm đúng 6 ký tự hợp lệ.'
            });
        }

        const scannedIp = tvFleet.extractClientIp(req);
        const phoneCountry = tvFleet.extractCountry(req);
        const phoneUserAgent = String(req.headers['user-agent'] || '').slice(0, 320);

        const codeHash = hashPairCode(code);
        const updated = await TvPairSession.findOneAndUpdate(
            { code_hash: codeHash, status: { $in: ['pending', 'scanned'] } },
            { $set: { status: 'rejected', tv_token: '', scanned_ip: scannedIp } },
            { returnDocument: 'after' }
        ).maxTimeMS(3000);

        if (!updated) {
            const existing = await TvPairSession.findOne({ code_hash: codeHash }).maxTimeMS(3000).lean();
            if (existing && existing.status === 'rejected') {
                return res.json({
                    success: true,
                    message: 'Đã từ chối yêu cầu kết nối TV.'
                });
            }
            return res.status(404).json({
                success: false,
                message: 'Mã ghép nối không tồn tại, đã được sử dụng hoặc đã hết hạn.'
            });
        }

        if (updated.pair_id) {
            tvFleet.updatePairAuditRejected({
                pairId: updated.pair_id,
                phoneIp: scannedIp,
                phoneCountry,
                phoneUserAgent
            }).catch(() => {});
        }

        // Báo tức thì qua SSE để màn hình TV dừng chờ ngay lập tức
        if (updated.tv_id) {
            tvFleet.pushToTvClients(
                { tvId: updated.tv_id },
                'pair_status',
                {
                    pairId: updated.pair_id || '',
                    codeHint: updated.code_hint || code.slice(-2),
                    status: 'rejected'
                }
            );
        }

        return res.json({
            success: true,
            message: 'Đã từ chối yêu cầu kết nối TV.'
        });
    } catch (err) {
        console.error('[TV Pair Reject]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi từ chối yêu cầu kết nối TV.'
        });
    }
});

// GET /api/tv/pair/poll/:code?tvId=...
router.get('/pair/poll/:code', checkTvIpBlocked, pairPollLimiter, pairPollPerTvLimiter, async (req, res) => {
    try {
        const rawTvId = String(req.query?.tvId || '').trim();
        if (!rawTvId) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(400).json({
                success: false,
                message: 'Thiếu tham số tvId.'
            });
        }

        const code = normalizePairCode(req.params.code);
        if (!code) {
            res.setHeader('Cache-Control', 'no-store');
            return res.json({ success: true, status: 'expired' });
        }

        const codeHash = hashPairCode(code);
        const session = await TvPairSession.findOne({ code_hash: codeHash }).maxTimeMS(3000);

        if (!session) {
            res.setHeader('Cache-Control', 'no-store');
            return res.json({ success: true, status: 'expired' });
        }

        const createdMs = session.created_at ? new Date(session.created_at).getTime() : 0;
        if (!createdMs || (Date.now() - createdMs > PAIR_TTL_MS)) {
            res.setHeader('Cache-Control', 'no-store');
            return res.json({ success: true, status: 'expired' });
        }

        // Anti-hijack & anti-oracle: trả đồng nhất status: 'expired' khi tv_id không khớp thay vì 403 oracle
        if (String(session.tv_id) !== rawTvId) {
            res.setHeader('Cache-Control', 'no-store');
            return res.json({ success: true, status: 'expired' });
        }

        if (session.status === 'pending') {
            const etag = `"tvpair-${session._id || codeHash.slice(0, 12)}-pending"`;
            res.setHeader('Cache-Control', 'private, no-cache');
            res.setHeader('ETag', etag);
            if (req.headers['if-none-match'] === etag) {
                return res.status(304).end();
            }
            return res.json({ success: true, status: 'pending' });
        }

        if (session.status === 'scanned') {
            const etag = `"tvpair-${session._id || codeHash.slice(0, 12)}-scanned"`;
            res.setHeader('Cache-Control', 'private, no-cache');
            res.setHeader('ETag', etag);
            if (req.headers['if-none-match'] === etag) {
                return res.status(304).end();
            }
            return res.json({
                success: true,
                status: 'scanned',
                scannedDevice: session.scanned_device || ''
            });
        }

        if (session.status === 'rejected') {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            return res.json({ success: true, status: 'rejected' });
        }

        if (session.status === 'cancelled') {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            return res.json({ success: true, status: 'expired' });
        }

        if (session.status === 'confirmed') {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            // Atomic 1-time consumption: chỉ consume khi tv_token đã ghi xong và xóa sạch tv_token trong DB
            const consumedDoc = await TvPairSession.findOneAndUpdate(
                { code_hash: codeHash, tv_id: rawTvId, status: 'confirmed', tv_token: { $ne: '' } },
                { $set: { status: 'consumed', tv_token: '' } },
                { returnDocument: 'before' }
            ).maxTimeMS(3000);

            if (!consumedDoc || !consumedDoc.tv_token) {
                return res.json({ success: true, status: 'consumed' });
            }

            if (consumedDoc.pair_id) {
                tvFleet.updatePairAuditConsumed({ pairId: consumedDoc.pair_id }).catch(() => {});
            }

            return res.json({
                success: true,
                status: 'confirmed',
                token: consumedDoc.tv_token,
                user: consumedDoc.user_snapshot || null,
                kickedSessions: Array.isArray(consumedDoc.kicked_sessions) ? consumedDoc.kicked_sessions : []
            });
        }

        res.setHeader('Cache-Control', 'no-store');
        return res.json({ success: true, status: 'consumed' });
    } catch (err) {
        console.error('[TV Pair Poll]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi kiểm tra trạng thái ghép nối TV.'
        });
    }
});

// POST /api/tv/pair/confirm (checkCookieCsrfOrigin + requireAuth + atomic claim)
router.post('/pair/confirm', checkTvIpBlocked, pairLimiter, checkCookieCsrfOrigin, requireAuth, async (req, res) => {
    let claimedSessionId = null;
    let claimOwner = '';
    let finalized = false;

    const releaseClaim = async () => {
        if (finalized || !claimedSessionId || !claimOwner) return;
        await TvPairSession.updateOne(
            { _id: claimedSessionId, status: { $in: ['pending', 'scanned'] }, user_id: claimOwner },
            { $set: { user_id: '' } }
        ).maxTimeMS(3000).catch(() => {});
        claimedSessionId = null;
    };

    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const code = normalizePairCode(req.body?.code);
        if (!code) {
            return res.status(400).json({
                success: false,
                message: 'Mã ghép nối phải gồm đúng 6 ký tự hợp lệ.'
            });
        }

        const codeHash = hashPairCode(code);
        claimOwner = String(req.user.id || '').trim() || `claim-${crypto.randomBytes(6).toString('hex')}`;
        const cutoff = new Date(Date.now() - PAIR_TTL_MS);

        // Atomic claim trên schema hiện tại (user_id rỗng -> claimOwner) chống double-confirm race condition
        // Giữ nguyên status thuộc enum ['pending','scanned'] để không race với /pair/poll/:code trước khi tv_token sẵn sàng
        const session = await TvPairSession.findOneAndUpdate(
            {
                code_hash: codeHash,
                status: { $in: ['pending', 'scanned'] },
                user_id: { $in: ['', null] },
                created_at: { $gt: cutoff }
            },
            {
                $set: { user_id: claimOwner }
            },
            { returnDocument: 'after' }
        ).maxTimeMS(3000);

        if (!session) {
            const existing = await TvPairSession.findOne({ code_hash: codeHash }).maxTimeMS(3000).lean();
            if (existing) {
                const existingMs = existing.created_at ? new Date(existing.created_at).getTime() : 0;
                if (!existingMs || (Date.now() - existingMs > PAIR_TTL_MS)) {
                    return res.status(410).json({
                        success: false,
                        message: 'Mã ghép nối đã hết hạn (quá 5 phút). Vui lòng tạo mã mới trên TV.'
                    });
                }
                if ((existing.status === 'pending' || existing.status === 'scanned') && existing.user_id) {
                    return res.status(409).json({
                        success: false,
                        code: 'PAIR_IN_PROGRESS',
                        message: 'Mã ghép nối đang được xác nhận, vui lòng đợi giây lát.'
                    });
                }
            }
            return res.status(404).json({
                success: false,
                message: 'Mã ghép nối không tồn tại, đã được sử dụng hoặc đã hết hạn.'
            });
        }

        claimedSessionId = session._id;

        const phoneIp = tvFleet.extractClientIp(req);
        const phoneCountry = tvFleet.extractCountry(req);
        const phoneUserAgent = String(req.headers['user-agent'] || '').slice(0, 320);

        // Network risk check (ipMismatch / countryMismatch)
        const tvCountry = String(session.device_meta?.tv_country || '').trim().toUpperCase();
        const risk = computePairRiskSummary({
            tvIp: session.ip_address || '',
            phoneIp,
            tvCountry,
            phoneCountry
        });
        const remoteCfg = req.tvRemoteConfig || await tvFleet.getTvRemoteConfig();
        if (risk.countryMismatch) {
            if (remoteCfg?.blockCountryMismatchPair === true) {
                await releaseClaim();
                if (session.pair_id) {
                    tvFleet.updatePairAuditRejected({
                        pairId: session.pair_id,
                        phoneIp,
                        phoneCountry,
                        phoneUserAgent,
                        finalStatus: 'blocked'
                    }).catch(() => {});
                }
                return res.status(403).json({
                    success: false,
                    code: 'COUNTRY_MISMATCH_BLOCKED',
                    ipMismatch: risk.ipMismatch,
                    countryMismatch: risk.countryMismatch,
                    riskScore: risk.riskScore,
                    message: 'Kết nối Smart TV khác quốc gia hiện đang bị chặn theo chính sách bảo mật.'
                });
            }
            if (!req.body?.confirmRiskAck) {
                await releaseClaim();
                return res.status(409).json({
                    success: false,
                    code: 'RISK_CONFIRMATION_REQUIRED',
                    ipMismatch: risk.ipMismatch,
                    countryMismatch: risk.countryMismatch,
                    riskScore: risk.riskScore,
                    riskLevel: risk.riskLevel,
                    message: 'TV và điện thoại ở khác quốc gia. Vui lòng xác nhận lại.'
                });
            }
        }

        // Dùng metadata & User-Agent TỪ TV (tuyệt đối KHÔNG lấy UA của điện thoại!)
        const tvMeta = tvFleet.parseTvDeviceMeta(null, {
            ...(session.device_meta && typeof session.device_meta === 'object' ? session.device_meta : {}),
            device_name: session.device_name || session.device_meta?.device_name || 'Smart TV',
            tv_user_agent: session.tv_user_agent || session.device_meta?.tv_user_agent || ''
        });

        const tvBanCheck = await tvFleet.isDeviceBanned({
            tvId: session.tv_id,
            hardwareId: tvMeta.hardware_id || ''
        });
        if (tvBanCheck.banned) {
            await releaseClaim();
            if (session.pair_id) {
                tvFleet.updatePairAuditRejected({
                    pairId: session.pair_id,
                    phoneIp,
                    phoneCountry,
                    phoneUserAgent,
                    finalStatus: 'blocked'
                }).catch(() => {});
            }
            return res.status(403).json({
                success: false,
                code: 'TV_DEVICE_BANNED',
                reason: tvBanCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.',
                message: tvBanCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
            });
        }

        const userSnapshot = await buildTvUserSnapshot(req.user);

        const resolvedDeviceName = tvFleet.stripHtmlAndControl(
            tvMeta.device_name || session.device_name || 'Smart TV',
            80
        ) || 'Smart TV';

        const limitCheck = await tvFleet.enforceDeviceLimitOnLogin({
            userId: userSnapshot.id,
            isVip: userSnapshot.isVip,
            isAdmin: userSnapshot.isAdmin,
            vipPlan: userSnapshot.vipPlan,
            currentTvId: session.tv_id,
            newDeviceName: resolvedDeviceName
        });
        if (!limitCheck.allowed) {
            await releaseClaim();
            return res.status(409).json({
                success: false,
                code: 'TV_DEVICE_LIMIT_REACHED',
                message: `Tài khoản đã đạt giới hạn tối đa ${limitCheck.limit} Smart TV đang hoạt động. Vui lòng đăng xuất bớt thiết bị cũ trước khi kết nối TV mới.`,
                limit: limitCheck.limit,
                activeCount: limitCheck.activeCount,
                activeSessions: limitCheck.activeSessions
            });
        }

        const sessionId = await createTvDeviceSessionRecord({
            userId: userSnapshot.id,
            userEmail: userSnapshot.email,
            tvId: session.tv_id,
            deviceName: resolvedDeviceName,
            req: null,
            ipAddress: session.ip_address || phoneIp,
            pairedByIp: phoneIp,
            pairCodeHint: session.code_hint || code.slice(-2),
            loginMethod: 'qr',
            deviceMeta: tvMeta
        });

        const tvToken = signTvSessionToken({
            id: userSnapshot.id,
            email: userSnapshot.email,
            tvId: session.tv_id,
            sessionId
        });

        const $finalizeSet = {
            status: 'confirmed',
            user_id: userSnapshot.id,
            tv_token: tvToken,
            user_snapshot: userSnapshot,
            kicked_sessions: Array.isArray(limitCheck.kickedSessions) ? limitCheck.kickedSessions : []
        };
        if (!session.scanned_ip && phoneIp) {
            $finalizeSet.scanned_ip = phoneIp;
        }

        const finalizedDoc = await TvPairSession.findOneAndUpdate(
            {
                _id: session._id,
                status: { $in: ['pending', 'scanned'] },
                user_id: claimOwner
            },
            { $set: $finalizeSet },
            { returnDocument: 'after' }
        ).maxTimeMS(3000);

        if (!finalizedDoc) {
            // Session bị từ chối/hủy giữa chừng -> thu hồi ngay TvDeviceSession vừa tạo
            await TvDeviceSession.updateOne(
                { session_id: sessionId },
                { $set: { revoked: true, revoked_at: new Date(), revoked_reason: 'pair_aborted' } }
            ).maxTimeMS(3000).catch(() => {});
            tvFleet.invalidateSessionCache(sessionId);
            return res.status(409).json({
                success: false,
                code: 'PAIR_NO_LONGER_VALID',
                message: 'Mã ghép nối đã bị hủy hoặc hết hạn trong quá trình xác nhận.'
            });
        }

        finalized = true;

        if (session.pair_id) {
            tvFleet.updatePairAuditConfirmed({
                pairId: session.pair_id,
                userId: userSnapshot.id,
                userEmail: userSnapshot.email,
                sessionId,
                phoneIp,
                phoneCountry,
                phoneUserAgent
            }).catch(() => {});
        }

        // Đẩy tín hiệu confirmed qua SSE (KHÔNG truyền tv_token qua SSE; TV sẽ gọi 1 lượt pairPoll xác thực tvId+code để nhận token an toàn)
        if (session.tv_id) {
            tvFleet.pushToTvClients(
                { tvId: session.tv_id },
                'pair_status',
                {
                    pairId: session.pair_id || '',
                    codeHint: session.code_hint || code.slice(-2),
                    status: 'confirmed'
                }
            );
        }

        SecurityLog.create({
            user_id: userSnapshot.id,
            email: userSnapshot.email || userSnapshot.id,
            action: 'tv_qr_login_success',
            ip_address: session.ip_address || phoneIp,
            user_agent: tvMeta.tv_user_agent || phoneUserAgent,
            status: 'success',
            note: `Smart TV QR login (${resolvedDeviceName})`
        }).catch(() => {});

        return res.json({
            success: true,
            deviceName: resolvedDeviceName,
            maskedIp: tvFleet.maskIp(session.ip_address),
            limitMode: limitCheck.mode,
            tier: limitCheck.tier,
            limit: limitCheck.limit,
            kickedSessions: Array.isArray(limitCheck.kickedSessions) ? limitCheck.kickedSessions : [],
            message: 'Đã kết nối thành công với Smart TV!'
        });
    } catch (err) {
        await releaseClaim();
        console.error('[TV Pair Confirm]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi xác nhận đăng nhập TV.'
        });
    }
});

// ==========================================
// 2B. SMART TV PASSWORD AUTH, DEVICE SESSIONS & WATCH HISTORY MANAGEMENT
// ==========================================

// POST /api/tv/auth/login (5 failed attempts / 15 min per IP+email, no pre-auth enumeration)
router.post('/auth/login', checkTvIpBlocked, tvLoginLimiter, tvLoginIpLimiter, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
        const password = String(req.body?.password || '');

        if (!cleanEmail || !password) {
            return res.status(400).json({
                success: false,
                message: 'Vui lòng nhập đầy đủ email và mật khẩu.'
            });
        }

        const rawTvId = String(req.body?.tvId || '').trim().slice(0, 128)
            || `tv-${crypto.randomBytes(6).toString('hex')}`;
        const tvMeta = tvFleet.parseTvDeviceMeta(req, req.body?.device_meta || req.body?.deviceMeta);
        const hardwareId = tvMeta.hardware_id || String(req.headers['x-tv-hardware-id'] || '').trim();

        const banCheck = await tvFleet.isDeviceBanned({ tvId: rawTvId, hardwareId });
        if (banCheck.banned) {
            return res.status(403).json({
                success: false,
                code: 'TV_DEVICE_BANNED',
                reason: banCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.',
                message: banCheck.reason || 'Thiết bị Smart TV này đã bị quản trị viên khóa truy cập.'
            });
        }

        const deviceName = tvFleet.stripHtmlAndControl(
            tvMeta.device_name || req.body?.deviceName || 'Smart TV',
            80
        ) || 'Smart TV';
        const clientIp = tvFleet.extractClientIp(req);
        const userAgent = String(tvMeta.tv_user_agent || req.headers['user-agent'] || '');

        const authClient = createStatelessSupabaseClient();
        const { data, error } = await authClient.auth.signInWithPassword({
            email: cleanEmail,
            password
        });

        // Anti-enumeration: KHÔNG truy vấn DeletedAccount / profiles.is_blocked trước khi xác thực mật khẩu thành công
        if (error || !data?.user) {
            SecurityLog.create({
                email: cleanEmail,
                action: 'login_failed',
                ip_address: clientIp,
                user_agent: userAgent,
                status: 'failed',
                note: error?.message || 'Smart TV invalid credentials'
            }).catch(() => {});

            return res.status(401).json({
                success: false,
                code: 'INVALID_CREDENTIALS',
                message: 'Email hoặc mật khẩu không đúng.'
            });
        }

        // Sau khi xác thực Supabase thành công mới kiểm tra tombstone xóa tài khoản & trạng thái khóa
        let tombstone = null;
        try {
            tombstone = await DeletedAccount.findOne({
                user_id: data.user.id,
                re_registered_at: null
            }).sort({ deleted_at: -1 }).maxTimeMS(3000).lean();
        } catch (tombErr) {
            console.warn('[TV Auth Login] DeletedAccount lookup warn:', tombErr.message);
        }

        if (tombstone) {
            SecurityLog.create({
                user_id: data.user.id,
                email: cleanEmail,
                action: 'login_deleted_account',
                ip_address: clientIp,
                user_agent: userAgent,
                status: 'blocked',
                note: 'Smart TV login attempt on deleted account'
            }).catch(() => {});

            return res.status(403).json({
                success: false,
                code: 'ACCOUNT_DELETED',
                message: 'Tài khoản này đã bị Quản Trị Viên xóa vĩnh viễn khỏi hệ thống.'
            });
        }

        let { data: profile } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .eq('id', data.user.id)
            .single();

        if (!profile) {
            const meta = data.user.user_metadata || {};
            const initialProfile = {
                id: data.user.id,
                name: meta.name || meta.displayName || (cleanEmail ? cleanEmail.split('@')[0] : 'Thành viên APhim'),
                avatar_url: meta.avatar_url || meta.avatar || '',
                xu: meta.xu || 150,
                xp: meta.xp || 0,
                level: meta.level || 1
            };
            try {
                const { data: createdProfile } = await supabaseAdmin
                    .from('profiles')
                    .upsert(initialProfile, { onConflict: 'id' })
                    .select('*')
                    .single();
                profile = createdProfile || initialProfile;
            } catch (_) {
                profile = initialProfile;
            }
        }

        if (profile?.is_blocked) {
            SecurityLog.create({
                user_id: data.user.id,
                email: cleanEmail,
                action: 'login_blocked',
                ip_address: clientIp,
                user_agent: userAgent,
                status: 'blocked',
                note: 'Smart TV login attempt on blocked account'
            }).catch(() => {});

            return res.status(403).json({
                success: false,
                code: 'ACCOUNT_BLOCKED',
                message: 'Tài khoản của bạn đã bị Quản Trị Viên khóa. Vui lòng liên hệ hỗ trợ.'
            });
        }

        const userSnapshot = await buildTvUserSnapshot({
            ...data.user,
            profile: profile || {}
        }, data.user);

        const limitCheck = await tvFleet.enforceDeviceLimitOnLogin({
            userId: userSnapshot.id,
            isVip: userSnapshot.isVip,
            isAdmin: userSnapshot.isAdmin,
            vipPlan: userSnapshot.vipPlan,
            currentTvId: rawTvId,
            newDeviceName: deviceName
        });
        if (!limitCheck.allowed) {
            return res.status(409).json({
                success: false,
                code: 'TV_DEVICE_LIMIT_REACHED',
                message: `Tài khoản đã đạt giới hạn tối đa ${limitCheck.limit} Smart TV đang hoạt động. Vui lòng đăng xuất bớt thiết bị cũ trước khi kết nối TV mới.`,
                limit: limitCheck.limit,
                activeCount: limitCheck.activeCount,
                activeSessions: limitCheck.activeSessions
            });
        }

        SecurityLog.create({
            user_id: data.user.id,
            email: cleanEmail,
            action: 'login_success',
            ip_address: clientIp,
            user_agent: userAgent,
            status: 'success',
            note: `Smart TV login (${deviceName})`
        }).catch(() => {});

        const sessionId = await createTvDeviceSessionRecord({
            userId: userSnapshot.id,
            userEmail: userSnapshot.email || cleanEmail,
            tvId: rawTvId,
            deviceName,
            req,
            ipAddress: clientIp,
            pairedByIp: clientIp,
            loginMethod: 'password',
            deviceMeta: tvMeta
        });

        const token = signTvSessionToken({
            id: userSnapshot.id,
            email: userSnapshot.email,
            tvId: rawTvId,
            sessionId
        });

        return res.json({
            success: true,
            token,
            user: userSnapshot,
            sessionId,
            limitMode: limitCheck.mode,
            tier: limitCheck.tier,
            limit: limitCheck.limit,
            kickedSessions: Array.isArray(limitCheck.kickedSessions) ? limitCheck.kickedSessions : []
        });
    } catch (err) {
        console.error('[TV Auth Login]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi đăng nhập Smart TV.'
        });
    }
});

// POST /api/tv/auth/logout (requireAuth)
router.post('/auth/logout', requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const userId = String(req.user.id || '');
        const sessionId = String(req.user.sessionId || '').trim();
        const tvId = String(req.user.tvId || '').trim();
        const now = new Date();

        try {
            if (sessionId) {
                await TvDeviceSession.updateOne(
                    { session_id: sessionId, user_id: userId },
                    { $set: { revoked: true, revoked_at: now, revoked_reason: 'user_logout' } }
                ).maxTimeMS(3000);
                tvFleet.invalidateSessionCache(sessionId);
            } else if (userId && tvId) {
                await TvDeviceSession.updateMany(
                    { user_id: userId, tv_id: tvId, revoked: false },
                    { $set: { revoked: true, revoked_at: now, revoked_reason: 'user_logout' } }
                ).maxTimeMS(3000);
                tvFleet.invalidateUserTvCache(userId);
            }
        } catch (dbErr) {
            console.warn('[TV Auth Logout] Session revoke warn:', dbErr.message);
        }

        // Dọn RAM presence & đóng ngay socket SSE cũ của TV vừa đăng xuất
        try {
            if (typeof tvFleet.removeTvPresenceAndCloseStream === 'function') {
                tvFleet.removeTvPresenceAndCloseStream(tvId, sessionId);
            }
        } catch (_) {}

        if (req.user.email) {
            SecurityLog.create({
                user_id: userId,
                email: req.user.email,
                action: 'logout',
                ip_address: tvFleet.extractClientIp(req),
                user_agent: String(req.headers['user-agent'] || ''),
                status: 'success',
                note: 'Smart TV logout'
            }).catch(() => {});
        }

        return res.json({ success: true });
    } catch (err) {
        console.error('[TV Auth Logout]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi đăng xuất Smart TV.'
        });
    }
});

// GET /api/tv/sessions (requireAuth)
router.get('/sessions', requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const userId = String(req.user.id || '');
        const currentSessionId = String(req.user.sessionId || '').trim();
        const currentTvId = String(req.user.tvId || '').trim();

        let docs = [];
        try {
            docs = await TvDeviceSession.find({ user_id: userId, revoked: false })
                .sort({ last_active_at: -1 })
                .limit(20)
                .maxTimeMS(3000)
                .lean();
        } catch (dbErr) {
            console.warn('[TV Sessions] List warn:', dbErr.message);
        }

        const sessions = docs.map(doc => ({
            sessionId: String(doc.session_id || ''),
            tvId: String(doc.tv_id || ''),
            deviceName: doc.device_name || 'Smart TV',
            maskedIp: doc.masked_ip || maskIpAddress(doc.ip_address),
            loginMethod: doc.login_method || 'qr',
            createdAt: doc.created_at || null,
            lastActiveAt: doc.last_active_at || doc.created_at || null,
            isCurrent: Boolean(
                (currentSessionId && doc.session_id === currentSessionId) ||
                (!currentSessionId && currentTvId && doc.tv_id === currentTvId)
            )
        }));

        const hasCurrent = sessions.some(s => s.isCurrent);
        if (!hasCurrent) {
            const nowIso = new Date().toISOString();
            sessions.unshift({
                sessionId: currentSessionId || 'current',
                tvId: currentTvId || 'current-tv',
                deviceName: 'Smart TV hiện tại',
                maskedIp: maskIpAddress(tvFleet.extractClientIp(req)),
                loginMethod: 'qr',
                createdAt: nowIso,
                lastActiveAt: nowIso,
                isCurrent: true
            });
        }

        return res.json({
            success: true,
            sessions: sessions.slice(0, 20)
        });
    } catch (err) {
        console.error('[TV Sessions List]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi tải danh sách thiết bị TV.'
        });
    }
});

// DELETE /api/tv/sessions/others (requireAuth) — MUST be registered BEFORE /sessions/:sessionId
router.delete('/sessions/others', requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const userId = String(req.user.id || '');
        const currentSessionId = String(req.user.sessionId || '').trim();
        const currentTvId = String(req.user.tvId || '').trim();

        const filter = { user_id: userId, revoked: false };
        if (currentSessionId) {
            filter.session_id = { $ne: currentSessionId };
        } else if (currentTvId) {
            filter.tv_id = { $ne: currentTvId };
        }

        let revokedCount = 0;
        try {
            const otherDocs = await TvDeviceSession.find(filter).select('session_id').maxTimeMS(3000).lean().catch(() => []);
            const otherSids = otherDocs.map((d) => d.session_id).filter(Boolean);
            const result = await TvDeviceSession.updateMany(
                filter,
                { $set: { revoked: true, revoked_at: new Date(), revoked_reason: 'user_revoke_others' } }
            ).maxTimeMS(3000);
            revokedCount = Number(result?.modifiedCount ?? result?.nModified ?? 0);
            if (userId) {
                tvFleet.invalidateUserTvCache(userId);
            }
            if (otherSids.length > 0 && typeof tvFleet.pushToTvClients === 'function') {
                tvFleet.pushToTvClients(
                    { sid: otherSids },
                    'session_revoked',
                    { sid: otherSids[0], sessionIds: otherSids, reason: 'user_revoke_others' }
                );
            }
        } catch (dbErr) {
            console.warn('[TV Sessions] Revoke others warn:', dbErr.message);
        }

        return res.json({
            success: true,
            revokedCount
        });
    } catch (err) {
        console.error('[TV Sessions Revoke Others]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi đăng xuất các thiết bị TV khác.'
        });
    }
});

// DELETE /api/tv/sessions/:sessionId (requireAuth)
router.delete('/sessions/:sessionId', requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const userId = String(req.user.id || '');
        const targetSessionId = String(req.params.sessionId || '').trim();
        if (!targetSessionId) {
            return res.status(400).json({
                success: false,
                message: 'Thiếu mã phiên thiết bị.'
            });
        }

        const currentSessionId = String(req.user.sessionId || '').trim();
        const revokedCurrent = Boolean(
            (currentSessionId && targetSessionId === currentSessionId) ||
            targetSessionId === 'current'
        );

        try {
            if (targetSessionId !== 'current') {
                await TvDeviceSession.updateOne(
                    { user_id: userId, session_id: targetSessionId },
                    { $set: { revoked: true, revoked_at: new Date(), revoked_reason: 'user_revoke' } }
                ).maxTimeMS(3000);
                tvFleet.invalidateSessionCache(targetSessionId);
                if (typeof tvFleet.pushToTvClients === 'function') {
                    tvFleet.pushToTvClients(
                        { sid: targetSessionId },
                        'session_revoked',
                        { sid: targetSessionId, reason: 'user_revoke' }
                    );
                }
            } else if (req.user.tvId) {
                await TvDeviceSession.updateMany(
                    { user_id: userId, tv_id: String(req.user.tvId), revoked: false },
                    { $set: { revoked: true, revoked_at: new Date(), revoked_reason: 'user_revoke' } }
                ).maxTimeMS(3000);
                if (currentSessionId) tvFleet.invalidateSessionCache(currentSessionId);
                if (userId) tvFleet.invalidateUserTvCache(userId);
            }
        } catch (dbErr) {
            console.warn('[TV Sessions] Revoke single warn:', dbErr.message);
        }

        return res.json({
            success: true,
            revokedCurrent
        });
    } catch (err) {
        console.error('[TV Sessions Revoke]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi đăng xuất thiết bị TV.'
        });
    }
});

// DELETE /api/tv/history/:slug (requireAuth)
router.delete('/history/:slug', requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const userId = String(req.user.id || '');
        const targetSlug = String(req.params.slug || '').trim().toLowerCase();
        if (!targetSlug) {
            return res.status(400).json({
                success: false,
                message: 'Thiếu slug phim cần xóa.'
            });
        }

        const mongoPromise = (async () => {
            const doc = await WatchHistory.findOne({ user_id: userId }).maxTimeMS(3000);
            if (doc && Array.isArray(doc.history)) {
                doc.history = doc.history.filter(h => String(h?.slug || '').trim().toLowerCase() !== targetSlug);
                await doc.save();
            }
        })();

        const cloudPromise = syncUserMetadataCloud(userId, (meta) => {
            const rawList = Array.isArray(meta.watchHistory)
                ? meta.watchHistory
                : (Array.isArray(meta.watch_history) ? meta.watch_history : []);
            const filtered = rawList.filter(h => String(h?.slug || '').trim().toLowerCase() !== targetSlug);
            meta.watchHistory = filtered;
            meta.watch_history = filtered;

            if (meta.watchProgress && typeof meta.watchProgress === 'object' && !Array.isArray(meta.watchProgress)) {
                meta.watchProgress = removeSlugFromWatchProgress(meta.watchProgress, targetSlug);
            }
            if (meta.watch_progress && typeof meta.watch_progress === 'object' && !Array.isArray(meta.watch_progress)) {
                meta.watch_progress = removeSlugFromWatchProgress(meta.watch_progress, targetSlug);
            }
            return meta;
        });

        await Promise.all([mongoPromise, cloudPromise]);

        return res.json({ success: true });
    } catch (err) {
        console.error('[TV History Delete Item]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi xóa phim khỏi lịch sử xem.'
        });
    }
});

// DELETE /api/tv/history (requireAuth)
router.delete('/history', requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const userId = String(req.user.id || '');
        await Promise.all([
            WatchHistory.findOneAndUpdate(
                { user_id: userId },
                { $set: { history: [] } }
            ).maxTimeMS(3000),
            syncUserMetadataCloud(userId, (meta) => {
                meta.watchHistory = [];
                meta.watch_history = [];
                meta.watchProgress = {};
                meta.watch_progress = {};
                return meta;
            })
        ]);
        return res.json({ success: true });
    } catch (err) {
        console.error('[TV History Clear All]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi xóa toàn bộ lịch sử xem.'
        });
    }
});

// ==========================================
// 3. CROSS-CDN RESOLVER HELPERS & MOVIE CACHE
// ==========================================
const TV_MOVIE_CACHE_TTL_MS = 5 * 60 * 1000;
const TV_MOVIE_EMPTY_CACHE_TTL_MS = 45 * 1000;
const TV_MOVIE_CACHE_MAX = 300;
const tvMovieDetailCache = new Map();

// 10-minute 404 negative-miss LRU cache (max 1000 entries) & single-flight Map (P0-5)
const TV_MOVIE_MISS_TTL_MS = 10 * 60 * 1000;
const TV_MOVIE_MISS_CACHE_MAX = 1000;
const tvMovieMissCache = new Map();
const tvMovieInFlight = new Map();

function setTvMovieCache(slug, data, ttlMs = TV_MOVIE_CACHE_TTL_MS) {
    if (!slug) return;
    if (tvMovieDetailCache.has(slug)) tvMovieDetailCache.delete(slug);
    else if (tvMovieDetailCache.size >= TV_MOVIE_CACHE_MAX) {
        const oldest = tvMovieDetailCache.keys().next().value;
        if (oldest !== undefined) tvMovieDetailCache.delete(oldest);
    }
    tvMovieDetailCache.set(slug, { data, ts: Date.now(), ttlMs });
}

function slugifyTvText(str) {
    const clean = normalizeSearchText(str || '')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .trim()
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return clean && clean.length <= 180 ? clean : '';
}

function cleanMetadataList(raw) {
    const list = extractNamesList(raw);
    const out = [];
    const seen = new Set();
    for (const item of list) {
        const trimmed = String(item || '').trim();
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase();
        if (
            lower === 'đang cập nhật' ||
            lower === 'dang cap nhat' ||
            lower === 'n/a' ||
            lower === 'unknown' ||
            lower === 'null' ||
            lower === '-'
        ) {
            continue;
        }
        if (seen.has(lower)) continue;
        seen.add(lower);
        out.push(trimmed);
    }
    return out;
}

function isMeaningfulText(str, minLen = 1) {
    const s = stripHtmlTags(str || '');
    if (!s || s.length < minLen) return false;
    const lower = s.toLowerCase();
    return lower !== 'đang cập nhật' && lower !== 'dang cap nhat' && lower !== 'n/a' && lower !== 'null';
}

function extractAltSlugFromImageUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const u = rawUrl.trim();
    if (!u) return '';
    // Matches phimimg.com/uploads/movies/20260708/dong-dieu-yeu-thuong-poster.webp
    // and variants like -thumb-2.webp or /uploads/movies/<altSlug>-poster.jpg
    const m = u.match(/(?:phimimg\.com|img\.phimapi\.com|ophimimg\.com)?\/uploads\/movies\/(?:\d{6,8}\/)?([a-z0-9-]+?)-(?:thumb|poster)(?:-\d+)?\.(?:webp|jpe?g|png)(?:\?|$)/i);
    if (!m || !m[1]) return '';
    const slug = m[1].toLowerCase().trim();
    if (!slug || /^\d+$/.test(slug) || slug.length < 2) return '';
    return slug;
}

const TV_CATALOG_SEASON_SUFFIX_RE = /^(?:phan|mua|season|part|ss|tap)-\d+/i;

function findCatalogFallbackMatch(pool, targetSlugs) {
    if (!Array.isArray(pool) || pool.length === 0 || !targetSlugs || targetSlugs.length === 0) return null;
    const targets = targetSlugs
        .map((s) => {
            const slug = String(s || '').toLowerCase().trim();
            const norm = normalizeSearchText(slug.replace(/-/g, ' '));
            const tokens = slug.split('-').filter(Boolean);
            const hasSeasonTag = /(?:-(?:phan|mua|season|part|ss))-\d+$/i.test(slug);
            return { slug, norm, tokens, hasSeasonTag };
        })
        .filter((t) => t.slug.length >= 4 && t.norm.length >= 4);
    if (targets.length === 0) return null;

    let bestMatch = null;
    let bestScore = 0;

    for (let i = 0; i < pool.length; i++) {
        const m = pool[i];
        if (!m || !m.slug) continue;
        const mSlug = String(m.slug).toLowerCase().trim();
        if (!mSlug) continue;

        const mNormName = m.normName || normalizeSearchText(m.name || '');
        const mNormOrigin = m.normOrigin || normalizeSearchText(m.origin_name || m.original_name || '');

        for (let j = 0; j < targets.length; j++) {
            const t = targets[j];
            let score = 0;

            // 1. Exact normalized title or origin_name match
            if ((mNormName && mNormName === t.norm) || (mNormOrigin && mNormOrigin === t.norm)) {
                score = 120;
            } else if (m.name && (m.name.includes(':') || m.name.includes('('))) {
                const parts = String(m.name)
                    .split(/[:()[\]\-–—]+/)
                    .map((p) => normalizeSearchText(p))
                    .filter((p) => p.length >= 4);
                if (parts.includes(t.norm)) {
                    score = 110;
                }
            }

            // 2. Hyphen-boundary prefix/suffix slug fallback (e.g. 'toi-ac-ngo-ngan' -> 'toi-ac-ngo-ngan-toi-pham-iq-thap')
            // Guarded to >= 8 chars and >= 3 tokens so short slugs (e.g. 'me-min') never false-match unrelated titles
            if (score === 0 && t.slug.length >= 8 && t.tokens.length >= 3) {
                if (mSlug.startsWith(`${t.slug}-`)) {
                    const rest = mSlug.slice(t.slug.length + 1);
                    if (t.hasSeasonTag || !TV_CATALOG_SEASON_SUFFIX_RE.test(rest)) {
                        score = 95 - Math.min(20, Math.floor(rest.length / 4));
                    }
                } else if (mSlug.endsWith(`-${t.slug}`)) {
                    const lead = mSlug.slice(0, mSlug.length - t.slug.length - 1);
                    if (lead.length >= 3) {
                        score = 88 - Math.min(20, Math.floor(lead.length / 4));
                    }
                }
            }

            if (score > bestScore) {
                bestScore = score;
                bestMatch = m;
                if (bestScore >= 120) return bestMatch;
            }
        }
    }

    return bestMatch;
}

function lookupLocalCatalogRecords(rawSlug, querySlug) {
    const targetList = Array.from(new Set([rawSlug, querySlug].filter(Boolean)));
    const targets = new Set(targetList);
    const records = [];

    // 1. Custom R2 / VIP streams (exact / alias lookup)
    const custom = customStreams.getBySlug(rawSlug, true) || (querySlug !== rawSlug ? customStreams.getBySlug(querySlug, true) : null);
    if (custom) records.push({ source: 'custom', data: custom });

    // 2. 4K catalog (exact first, then prefix/normalized-title fallback)
    const fourKItems = load4kCatalog().items || [];
    const fourK = fourKItems.find(m => m && m.slug && targets.has(String(m.slug).toLowerCase().trim()))
        || findCatalogFallbackMatch(fourKItems, targetList);
    if (fourK) records.push({ source: '4k', data: fourK });

    // 3. Bilingual catalog (exact first, then prefix/normalized-title fallback -> catches 'toi-ac-ngo-ngan' -> 'toi-ac-ngo-ngan-toi-pham-iq-thap')
    const biItems = loadBilingualCatalogLocal();
    const bi = biItems.find(m => m && m.slug && targets.has(String(m.slug).toLowerCase().trim()))
        || findCatalogFallbackMatch(biItems, targetList);
    if (bi) records.push({ source: 'bilingual', data: bi });

    // 4. Home cache (if warm)
    if (tvHomeCache && tvHomeCache.data) {
        const heroHit = (tvHomeCache.data.hero || []).find(m => m && targets.has(String(m.slug).toLowerCase().trim()));
        if (heroHit) records.push({ source: 'home_hero', data: heroHit });
        else if (Array.isArray(tvHomeCache.data.rows)) {
            for (const row of tvHomeCache.data.rows) {
                const rowHit = (row.items || []).find(m => m && targets.has(String(m.slug).toLowerCase().trim()));
                if (rowHit) {
                    records.push({ source: 'home_row', data: rowHit });
                    break;
                }
            }
        }
    }

    // 5. Global SEO / Sitemap catalog (exact first, then prefix/normalized-title fallback)
    const seoItems = getLocalSeoCatalog();
    const seoHit = seoItems.find(m => m && m.slug && targets.has(String(m.slug).toLowerCase().trim()))
        || findCatalogFallbackMatch(seoItems, targetList);
    if (seoHit) records.push({ source: 'seo', data: seoHit });

    return records;
}

function extractCandidateSlugs(rawSlug, querySlug, metaItems = []) {
    const catalogAltSlugs = [];
    const imgAltSlugs = [];
    const nameAltSlugs = [];
    const seen = new Set();

    const addUnique = (bucket, s) => {
        const clean = String(s || '').toLowerCase().trim();
        if (!clean || clean.length < 2 || clean.length > 180 || /[^a-z0-9-]/.test(clean)) return;
        if (seen.has(clean)) return;
        seen.add(clean);
        bucket.push(clean);
    };

    const primarySlugs = [];
    addUnique(primarySlugs, querySlug);
    addUnique(primarySlugs, rawSlug);

    for (const m of metaItems || []) {
        if (!m || typeof m !== 'object') continue;
        // Matched local catalog canonical slug (e.g. prefix match 'toi-ac-ngo-ngan-toi-pham-iq-thap')
        if (m.slug) {
            addUnique(catalogAltSlugs, m.slug);
        }
        // Image-embedded slug (highest precision: phimimg.com/uploads/movies/.../<altSlug>-(thumb|poster).webp)
        for (const u of [m.thumb_url, m.poster_url, m.backdrop_url, m.poster, m.fallback_poster]) {
            const alt = extractAltSlugFromImageUrl(u);
            if (alt) addUnique(imgAltSlugs, alt);
        }
        // Vietnamese name & parenthetical variants
        const rawName = String(m.name || m.title || '').trim();
        if (rawName) {
            addUnique(nameAltSlugs, slugifyTvText(rawName));
            const strippedParen = rawName.replace(/\([^)]*\)/g, ' ').trim();
            if (strippedParen && strippedParen !== rawName) {
                addUnique(nameAltSlugs, slugifyTvText(strippedParen));
            }
            const parenMatch = rawName.match(/\(([^)]+)\)/);
            if (parenMatch && parenMatch[1]) {
                addUnique(nameAltSlugs, slugifyTvText(parenMatch[1]));
            }
        }
        const rawOrigin = String(m.origin_name || m.original_name || '').trim();
        if (rawOrigin) {
            addUnique(nameAltSlugs, slugifyTvText(rawOrigin));
        }
    }

    return {
        primarySlugs,
        catalogAltSlugs,
        imgAltSlugs,
        nameAltSlugs
    };
}

function parseNguonCMovie(nm, fallbackSlug = '') {
    if (!nm || typeof nm !== 'object') return null;
    const catNames = [];
    const countryNames = [];
    let yearFromCat = null;
    let typeFromCat = '';

    if (nm.category && typeof nm.category === 'object') {
        Object.values(nm.category).forEach((grp) => {
            const gName = String(grp?.group?.name || '').toLowerCase();
            if (!Array.isArray(grp?.list)) return;
            if (gName.includes('thể loại') || gName.includes('the loai')) {
                grp.list.forEach((c) => {
                    if (c?.name) catNames.push(String(c.name).trim());
                });
            } else if (gName.includes('quốc gia') || gName.includes('quoc gia')) {
                grp.list.forEach((c) => {
                    if (c?.name) countryNames.push(String(c.name).trim());
                });
            } else if (gName.includes('năm') || gName.includes('nam')) {
                const firstYear = parseYear(grp.list[0]?.name);
                if (firstYear) yearFromCat = firstYear;
            } else if (gName.includes('định dạng') || gName.includes('dinh dang')) {
                const fmt = String(grp.list[0]?.name || '').toLowerCase();
                if (fmt.includes('bộ') || fmt.includes('bo')) typeFromCat = 'series';
                else if (fmt.includes('lẻ') || fmt.includes('le')) typeFromCat = 'single';
            }
        });
    }

    const servers = [];
    if (Array.isArray(nm.episodes)) {
        nm.episodes.forEach((sv, idx) => {
            const items = Array.isArray(sv?.items) ? sv.items : [];
            if (items.length === 0) return;
            const mapped = items
                .map((it, eIdx) => {
                    if (!it) return null;
                    const rawName = String(it.name || `${eIdx + 1}`).trim();
                    const epName = /^(full|tập|tap|ova|special)/i.test(rawName) ? rawName : `Tập ${rawName}`;
                    const epSlug = String(it.slug || `tap-${rawName}`).toLowerCase().trim();
                    const m3u8 = String(it.m3u8 || '').trim();
                    const embed = String(it.embed || '').trim();
                    if (!m3u8 && !embed) return null;
                    return { name: epName, slug: epSlug, link_m3u8: m3u8, link_embed: embed };
                })
                .filter(Boolean);
            if (mapped.length > 0) {
                servers.push({
                    server_name: sv.server_name ? `${sv.server_name} (Dự Phòng)` : `Dự Phòng #${idx + 1}`,
                    is_custom: false,
                    is_bilingual: false,
                    server_data: mapped
                });
            }
        });
    }

    const movie = {
        slug: String(nm.slug || fallbackSlug).toLowerCase().trim(),
        name: String(nm.name || '').trim(),
        origin_name: String(nm.original_name || nm.origin_name || '').trim(),
        thumb_url: nm.thumb_url || nm.thumb_url_webp || '',
        poster_url: nm.poster_url || nm.poster_url_webp || '',
        content: nm.description || nm.content || '',
        quality: nm.quality || 'FHD',
        lang: nm.language || nm.lang || 'Vietsub',
        year: parseYear(nm.year) || yearFromCat || parseYear(nm.created),
        episode_current: nm.current_episode || '',
        episode_total: nm.total_episodes || '',
        time: nm.time || '',
        type: typeFromCat || (servers[0]?.server_data?.length > 1 ? 'series' : 'single'),
        category: catNames,
        country: countryNames,
        actor: nm.casts ? String(nm.casts).split(',').map(s => s.trim()).filter(Boolean) : [],
        director: nm.director ? String(nm.director).split(',').map(s => s.trim()).filter(Boolean) : [],
        tmdb: nm.tmdb || null,
        imdb: nm.imdb || null
    };

    return { source: 'nguonc', slug: movie.slug, movie, servers };
}

function parseOphimPayload(data, fallbackSlug = '') {
    if (!data || typeof data !== 'object') return null;
    // Support BOTH OPhim v1 (/v1/api/phim/:slug -> data.data.item) and legacy (/phim/:slug -> data.movie)
    const item = data?.data?.item || (data?.status && data?.movie ? data.movie : null);
    if (!item || typeof item !== 'object') return null;

    const cdnImg = String(data?.data?.APP_DOMAIN_CDN_IMAGE || 'https://img.ophim.live').replace(/\/+$/, '');
    const fixImg = (u) => {
        if (!u || typeof u !== 'string') return '';
        const clean = u.trim();
        if (!clean) return '';
        if (/^https?:\/\//i.test(clean)) return clean;
        if (clean.startsWith('uploads/')) return `${cdnImg}/${clean}`;
        return `${cdnImg}/uploads/movies/${clean.replace(/^\/+/, '')}`;
    };

    const rawEpisodes = Array.isArray(item.episodes)
        ? item.episodes
        : (Array.isArray(data.episodes) ? data.episodes : []);

    const servers = [];
    rawEpisodes.forEach((sv, idx) => {
        if (sv && Array.isArray(sv.server_data) && sv.server_data.length > 0) {
            servers.push({
                server_name: sv.server_name ? `${sv.server_name} (OPhim)` : `OPhim #${idx + 1}`,
                is_custom: false,
                is_bilingual: false,
                server_data: sv.server_data
            });
        }
    });

    const movie = {
        ...item,
        slug: String(item.slug || fallbackSlug).toLowerCase().trim(),
        thumb_url: fixImg(item.thumb_url),
        poster_url: fixImg(item.poster_url)
    };

    return { source: 'ophim', slug: movie.slug, movie, servers };
}

async function fetchKkPhimDetail(slug, timeoutMs = 3400) {
    if (!slug) return null;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const res = await withTvOutboundLimit(() => tvAxios.get(`https://phimapi.com/phim/${encodeURIComponent(slug)}`, {
                timeout: timeoutMs,
                headers: TV_HTTP_HEADERS
            }));
            if (!res.data?.status || !res.data.movie) return null;
            const servers = [];
            if (Array.isArray(res.data.episodes)) {
                res.data.episodes.forEach((sv, idx) => {
                    if (sv && Array.isArray(sv.server_data) && sv.server_data.length > 0) {
                        const rawName = String(sv.server_name || '').replace(/\s+/g, ' ').trim();
                        const unwrappedLabel = rawName.replace(/^#[^()]*\(([^)]+)\)$/i, '$1').trim() || rawName;
                        const label = unwrappedLabel
                            ? (/\b(kkphim|kvp)\b/i.test(unwrappedLabel) ? unwrappedLabel : `${unwrappedLabel} (KKPhim)`)
                            : `Vietsub #${idx + 1} (KKPhim)`;
                        const isDub = isDubbedOrVoiceoverServer(label);
                        servers.push({
                            server_name: label,
                            is_custom: false,
                            is_bilingual: false,
                            has_vietsub: !isDub,
                            has_hardsub: !isDub,
                            subtitle_status: isDub ? 'dubbed' : 'hardsub',
                            server_data: sv.server_data
                        });
                    }
                });
            }
            return {
                source: 'kkphim',
                slug: String(res.data.movie.slug || slug).toLowerCase().trim(),
                movie: res.data.movie,
                servers
            };
        } catch (err) {
            if (err && err.code === 'TV_OUTBOUND_OVERLOADED') throw err;
            const status = err?.response?.status;
            const transient = status === 429 || status >= 500 || err?.code === 'ECONNRESET' || err?.code === 'ETIMEDOUT';
            if (attempt === 0 && transient) {
                await new Promise((r) => setTimeout(r, 280));
                continue;
            }
            return null;
        }
    }
    return null;
}

function isHtmlDeadOrChallengePayload(data) {
    if (typeof data !== 'string') return false;
    const lower = data.toLowerCase();
    return (
        lower.includes('website has been stopped') ||
        lower.includes('404 not found') ||
        lower.includes('just a moment') ||
        lower.includes('cloudflare') ||
        lower.includes('<html') ||
        lower.includes('<!doctype html')
    );
}

function shouldTripUpstreamError(err) {
    const status = err?.response?.status;
    if (status === 403 || status === 404 || upstreamBreaker.shouldTripStatus(status)) {
        return true;
    }
    if (isHtmlDeadOrChallengePayload(err?.response?.data)) {
        return true;
    }
    const code = err?.code;
    return (
        !status ||
        code === 'ECONNABORTED' ||
        code === 'ETIMEDOUT' ||
        code === 'ENOTFOUND' ||
        code === 'ECONNREFUSED' ||
        code === 'ECONNRESET'
    );
}

async function fetchOphimDetail(slug, timeoutMs = 2800) {
    if (!slug || upstreamBreaker.isOpen('ophim')) return null;
    try {
        const res = await withTvOutboundLimit(() => tvAxios.get(`https://ophim1.com/v1/api/phim/${encodeURIComponent(slug)}`, {
            timeout: timeoutMs,
            headers: TV_HTTP_HEADERS
        }));
        if (isHtmlDeadOrChallengePayload(res.data)) {
            upstreamBreaker.trip('ophim', 'HTML dead/stopped payload');
            return null;
        }
        if (!res.data || typeof res.data !== 'object') return null;
        const parsed = parseOphimPayload(res.data, slug);
        if (parsed) upstreamBreaker.recordSuccess('ophim');
        return parsed;
    } catch (err) {
        if (err && err.code === 'TV_OUTBOUND_OVERLOADED') throw err;
        if (shouldTripUpstreamError(err)) {
            const status = err?.response?.status;
            upstreamBreaker.trip('ophim', status ? `HTTP ${status}` : (err?.code || err?.message || 'timeout'));
        }
        return null;
    }
}

async function fetchNguonCDetail(slug, timeoutMs = 3000) {
    if (!slug || upstreamBreaker.isOpen('nguonc')) return null;
    try {
        const res = await withTvOutboundLimit(() => tvAxios.get(`https://phim.nguonc.com/api/film/${encodeURIComponent(slug)}`, {
            timeout: timeoutMs,
            headers: TV_HTTP_HEADERS
        }));
        if (isHtmlDeadOrChallengePayload(res.data)) {
            upstreamBreaker.trip('nguonc', 'CF challenge HTML');
            return null;
        }
        if (res.data?.status !== 'success' || !res.data.movie) return null;
        upstreamBreaker.recordSuccess('nguonc');
        return parseNguonCMovie(res.data.movie, slug);
    } catch (err) {
        if (err && err.code === 'TV_OUTBOUND_OVERLOADED') throw err;
        if (shouldTripUpstreamError(err)) {
            const status = err?.response?.status;
            upstreamBreaker.trip('nguonc', status ? `HTTP ${status}` : (err?.code || err?.message || 'timeout'));
        }
        return null;
    }
}

async function fetchVsmovDetail(slug, timeoutMs = 2500) {
    if (!slug || upstreamBreaker.isOpen('vsmov')) return null;
    try {
        const res = await withTvOutboundLimit(() => tvAxios.get(`https://vsmov.com/api/phim/${encodeURIComponent(slug)}`, {
            timeout: timeoutMs,
            headers: TV_HTTP_HEADERS
        }));
        const payload = res.data;
        if (!payload || typeof payload !== 'object' || payload.status === false) return null;
        upstreamBreaker.recordSuccess('vsmov');
        const rawEps = Array.isArray(payload.episodes)
            ? payload.episodes
            : (Array.isArray(payload.movie?.episodes) ? payload.movie.episodes : []);
        const servers = [];
        rawEps.forEach((sv, idx) => {
            const list = Array.isArray(sv?.server_data) ? sv.server_data : (Array.isArray(sv?.items) ? sv.items : []);
            if (list.length === 0) return;
            const rawName = String(sv.server_name || '')
                .replace(/\s*[•·|/-]\s*(?:sofaflix|vsmov)\b/gi, '')
                .replace(/\s*\(\s*(?:sofaflix|vsmov)\s*\)/gi, '')
                .replace(/\b(?:sofaflix|vsmov)\b/gi, '')
                .replace(/\(\s*\)/g, '')
                .replace(/\s+/g, ' ')
                .trim();
            const label = rawName || `Nguồn #${idx + 1}`;
            const mappedData = list
                .map((ep, eIdx) => {
                    if (!ep || typeof ep !== 'object') return null;
                    const linkEmbed = String(ep.link_embed || ep.embed || '').trim();
                    let linkM3u8 = String(ep.link_m3u8 || ep.m3u8 || '').trim();
                    if (!linkM3u8 && linkEmbed) {
                        linkM3u8 = streamRanker.deriveVsmovMasterM3u8(linkEmbed) || '';
                    }
                    if (!linkM3u8 && !linkEmbed) return null;
                    return {
                        ...ep,
                        name: String(ep.name || `Tập ${eIdx + 1}`).trim(),
                        slug: String(ep.slug || `tap-${eIdx + 1}`).toLowerCase().trim(),
                        link_m3u8: linkM3u8,
                        link_embed: linkEmbed
                    };
                })
                .filter(Boolean);
            if (mappedData.length === 0) return;
            servers.push({
                server_name: label,
                is_custom: false,
                is_bilingual: /song\s*ng[uữ]/i.test(rawName),
                server_data: mappedData
            });
        });
        const enrichedServers = streamRanker.enrichVsmovEpisodes(servers);
        if (!payload.movie && enrichedServers.length === 0) return null;
        return {
            source: 'vsmov',
            slug: String(payload.movie?.slug || slug).toLowerCase().trim(),
            movie: payload.movie || null,
            servers: enrichedServers
        };
    } catch (err) {
        if (err && err.code === 'TV_OUTBOUND_OVERLOADED') throw err;
        const status = err?.response?.status;
        // NEVER trip vsmov on HTTP 404 (single-slug miss like 'tantara' while alt-slug 'tantara-cham-ma-manh-liet' is 200)
        if (status === 403 || (typeof status === 'number' && status >= 500) || err?.code === 'ENOTFOUND' || err?.code === 'ECONNREFUSED') {
            upstreamBreaker.trip('vsmov', status ? `HTTP ${status}` : (err?.code || 'network error'), 2 * 60 * 1000);
        }
        return null;
    }
}

let _lastCustomForceSyncAt = 0;
let _customForceSyncInFlight = null;
const CUSTOM_FORCE_SYNC_COOLDOWN_MS = 30 * 1000;

async function syncCustomStreamsOnMiss() {
    if (typeof customStreams.syncWithDatabase !== 'function') return;
    const now = Date.now();
    if (_customForceSyncInFlight) {
        try { await _customForceSyncInFlight; } catch (_) {}
        return;
    }
    if (now - _lastCustomForceSyncAt < CUSTOM_FORCE_SYNC_COOLDOWN_MS) return;
    _lastCustomForceSyncAt = now;
    _customForceSyncInFlight = Promise.resolve(
        customStreams.syncWithDatabase({ forceFromCloud: true })
    ).catch((err) => {
        console.warn('[TV Detail] customStreams force sync warn:', err?.message || err);
    }).finally(() => {
        _customForceSyncInFlight = null;
    });
    await _customForceSyncInFlight;
}

function rewriteMergedRelativeStreamUrl(rawUrl, originBase, hasLocalCustomSlug) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return '';
    // Nếu VPS #2 không có slug này trong RAM customStreams cục bộ, trỏ /api/stream/... về VPS #1 (PUBLIC_SITE_ORIGIN)
    if (!hasLocalCustomSlug && clean.startsWith('/api/stream/')) {
        return `${originBase}${clean}`;
    }
    return clean;
}

async function fetchPrimaryMergedMovieFallback(slug, timeoutMs = 3200, opts = {}) {
    if (!slug) return null;
    // Chỉ cho phép VPS #2 (TV_NODE_ROLE=tv-api) fallback sang VPS #1 (PUBLIC_SITE_ORIGIN) và chặn hop đệ quy.
    // Trên VPS #1 (primary), customStreams đã nằm cục bộ -> tuyệt đối không gọi ngược về chính mình!
    const nodeRole = String(process.env.TV_NODE_ROLE || 'primary').trim().toLowerCase();
    if (nodeRole !== 'tv-api' || opts.isFallbackHop) return null;
    if (!/^https:\/\//i.test(PUBLIC_SITE_ORIGIN)) return null;
    try {
        const url = `${PUBLIC_SITE_ORIGIN}/api/movie-merged/${encodeURIComponent(slug)}`;
        const res = await withTvOutboundLimit(() => tvAxios.get(url, {
            timeout: timeoutMs,
            headers: {
                ...TV_HTTP_HEADERS,
                'X-TV-Fallback-Hop': '1'
            }
        }));
        const payload = res.data;
        if (!payload || typeof payload !== 'object' || !payload.movie) return null;
        const isCustomSource = payload.source === 'aphim-custom' || Boolean(payload.movie?.is_custom);
        const hasLocalCustom = Boolean(customStreams.getBySlug(slug, true));
        const rawEps = Array.isArray(payload.episodes) ? payload.episodes : [];
        const servers = [];
        rawEps.forEach((sv, idx) => {
            if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) return;
            const mappedData = sv.server_data
                .map((ep) => {
                    if (!ep) return null;
                    const m3u8 = rewriteMergedRelativeStreamUrl(ep.link_m3u8 || '', PUBLIC_SITE_ORIGIN, hasLocalCustom);
                    const embed = rewriteMergedRelativeStreamUrl(ep.link_embed || '', PUBLIC_SITE_ORIGIN, hasLocalCustom);
                    if (!m3u8 && !embed) return null;
                    return {
                        ...ep,
                        link_m3u8: m3u8,
                        link_embed: embed
                    };
                })
                .filter(Boolean);
            if (mappedData.length === 0) return;
            const svName = String(sv.server_name || (isCustomSource ? `APhim VIP #${idx + 1}` : `Server #${idx + 1}`)).trim();
            const isCustomServer = isCustomSource || Boolean(sv.is_custom) || mappedData.some((ep) =>
                String(ep.link_m3u8 || '').includes('/api/stream/') ||
                String(ep.link_m3u8 || '').includes('.r2.dev') ||
                String(ep.link_m3u8 || '').includes('cdn.aphim.')
            );
            servers.push({
                server_name: svName,
                is_custom: isCustomServer,
                is_bilingual: Boolean(sv.is_bilingual) || /song\s*ng[uữ]/i.test(svName),
                server_data: mappedData
            });
        });
        if (servers.length === 0 && !isCustomSource) return null;
        return {
            source: payload.source || 'primary-merged',
            isCustomSource,
            slug: String(payload.movie.slug || slug).toLowerCase().trim(),
            movie: payload.movie,
            servers
        };
    } catch (err) {
        if (err && err.code === 'TV_OUTBOUND_OVERLOADED') throw err;
        return null;
    }
}

async function fetchSlugAcrossCdns(slug, timeouts = {}) {
    const [kk, op, nc, vs] = await Promise.allSettled([
        fetchKkPhimDetail(slug, timeouts.kk || 3400),
        upstreamBreaker.isOpen('ophim') ? Promise.resolve(null) : fetchOphimDetail(slug, timeouts.op || 2400),
        upstreamBreaker.isOpen('nguonc') ? Promise.resolve(null) : fetchNguonCDetail(slug, timeouts.nc || 3000),
        upstreamBreaker.isOpen('vsmov') ? Promise.resolve(null) : fetchVsmovDetail(slug, timeouts.vs || 2500)
    ]);
    const overloaded = [kk, op, nc, vs].some(r => r.status === 'rejected' && r.reason?.code === 'TV_OUTBOUND_OVERLOADED');
    return {
        kk: kk.status === 'fulfilled' ? kk.value : null,
        op: op.status === 'fulfilled' ? op.value : null,
        nc: nc.status === 'fulfilled' ? nc.value : null,
        vs: vs.status === 'fulfilled' ? vs.value : null,
        overloaded
    };
}

function scoreUpstreamSearchCandidate(cand, target) {
    if (!cand || !cand.slug) return 0;
    const cName = normalizeSearchText(cand.name || '');
    const cOrigin = normalizeSearchText(cand.origin_name || cand.original_name || '');
    const cSlugText = normalizeSearchText(String(cand.slug).replace(/-/g, ' '));
    const cYear = parseYear(cand.year);

    const tNames = target.normNames || [];
    const tOrigins = target.normOrigins || [];
    const tYear = target.year || null;

    let score = 0;

    const tokenOverlap = (a, b) => {
        if (!a || !b) return 0;
        const sa = new Set(a.split(' ').filter(t => t.length > 1));
        const sb = new Set(b.split(' ').filter(t => t.length > 1));
        if (sa.size === 0 || sb.size === 0) return 0;
        let hit = 0;
        sa.forEach(t => { if (sb.has(t)) hit++; });
        return hit / Math.max(sa.size, sb.size);
    };

    for (const to of tOrigins) {
        if (!to) continue;
        if (cOrigin && cOrigin === to) score = Math.max(score, 110);
        else if (cName && cName === to) score = Math.max(score, 95);
        else if (cOrigin && (cOrigin.includes(to) || to.includes(cOrigin))) {
            const ov = tokenOverlap(cOrigin, to);
            score = Math.max(score, Math.round(60 + ov * 35));
        } else if (cOrigin) {
            const ov = tokenOverlap(cOrigin, to);
            if (ov >= 0.65) score = Math.max(score, Math.round(ov * 85));
        }
    }

    for (const tn of tNames) {
        if (!tn) continue;
        if (cName && cName === tn) score = Math.max(score, 105);
        else if (cSlugText && cSlugText === tn) score = Math.max(score, 92);
        else if (cName && (cName.includes(tn) || tn.includes(cName))) {
            const ov = tokenOverlap(cName, tn);
            score = Math.max(score, Math.round(58 + ov * 36));
        } else if (cName) {
            const ov = tokenOverlap(cName, tn);
            if (ov >= 0.65) score = Math.max(score, Math.round(ov * 82));
        }
    }

    if (score === 0) return 0;

    if (tYear && cYear) {
        const diff = Math.abs(tYear - cYear);
        if (diff === 0) score += 25;
        else if (diff === 1) score += 10;
        else if (diff >= 3) score -= 35;
    }

    return score;
}

async function searchUpstreamBestMatches(metaList, triedSlugsSet, timeoutMs = 2600) {
    const rawNames = [];
    const rawOrigins = [];
    let targetYear = null;

    for (const m of metaList || []) {
        if (!m || typeof m !== 'object') continue;
        if (m.name) rawNames.push(String(m.name).trim());
        if (m.origin_name || m.original_name) rawOrigins.push(String(m.origin_name || m.original_name).trim());
        if (!targetYear) targetYear = parseYear(m.year);
    }

    const normNames = [];
    const normOrigins = [];
    const addNorm = (arr, s) => {
        const n = normalizeSearchText(s);
        if (n && !arr.includes(n)) arr.push(n);
    };

    rawNames.forEach(n => {
        addNorm(normNames, n);
        const stripped = n.replace(/\([^)]*\)/g, ' ').trim();
        if (stripped && stripped !== n) addNorm(normNames, stripped);
        const paren = n.match(/\(([^)]+)\)/);
        if (paren && paren[1]) addNorm(normNames, paren[1]);
    });
    rawOrigins.forEach(o => {
        addNorm(normOrigins, o);
        const stripped = o.replace(/\([^)]*\)/g, ' ').trim();
        if (stripped && stripped !== o) addNorm(normOrigins, stripped);
    });

    // Pick up to 2 crispest search keywords (prefer origin_name first, then clean Vietnamese name)
    const keywords = [];
    const pushKw = (kw) => {
        const clean = String(kw || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
        if (!clean || clean.length < 2) return;
        const norm = normalizeSearchText(clean);
        if (keywords.some(existing => normalizeSearchText(existing) === norm)) return;
        keywords.push(clean);
    };
    if (rawOrigins[0]) pushKw(rawOrigins[0]);
    if (rawNames[0]) pushKw(rawNames[0]);
    const activeKeywords = keywords.slice(0, 2);
    if (activeKeywords.length === 0) return [];

    const tasks = [];
    for (const kw of activeKeywords) {
        const enc = encodeURIComponent(kw);
        tasks.push(
            withTvOutboundLimit(() => tvAxios.get(`https://phimapi.com/v1/api/tim-kiem?keyword=${enc}&limit=10&page=1`, { timeout: timeoutMs, headers: TV_HTTP_HEADERS }))
                .then(r => ({ cdn: 'kkphim', items: r.data?.data?.items || r.data?.items || [] }))
                .catch(() => ({ cdn: 'kkphim', items: [] }))
        );
        if (!upstreamBreaker.isOpen('ophim')) {
            tasks.push(
                withTvOutboundLimit(() => tvAxios.get(`https://ophim1.com/v1/api/tim-kiem?keyword=${enc}`, { timeout: Math.min(2200, timeoutMs), headers: TV_HTTP_HEADERS }))
                    .then(r => {
                        if (isHtmlDeadOrChallengePayload(r.data)) {
                            upstreamBreaker.trip('ophim', 'search HTML dead payload');
                            return { cdn: 'ophim', items: [] };
                        }
                        if (r.data && typeof r.data === 'object') upstreamBreaker.recordSuccess('ophim');
                        return { cdn: 'ophim', items: r.data?.data?.items || r.data?.items || [] };
                    })
                    .catch((err) => {
                        if (shouldTripUpstreamError(err)) {
                            const status = err?.response?.status;
                            upstreamBreaker.trip('ophim', status ? `search HTTP ${status}` : (err?.code || 'search timeout'));
                        }
                        return { cdn: 'ophim', items: [] };
                    })
            );
        }
        if (!upstreamBreaker.isOpen('nguonc')) {
            tasks.push(
                withTvOutboundLimit(() => tvAxios.get(`https://phim.nguonc.com/api/films/search?keyword=${enc}`, { timeout: timeoutMs, headers: TV_HTTP_HEADERS }))
                    .then(r => {
                        if (isHtmlDeadOrChallengePayload(r.data)) {
                            upstreamBreaker.trip('nguonc', 'search CF challenge HTML');
                            return { cdn: 'nguonc', items: [] };
                        }
                        if (r.data && typeof r.data === 'object') upstreamBreaker.recordSuccess('nguonc');
                        return { cdn: 'nguonc', items: r.data?.items || r.data?.data?.items || [] };
                    })
                    .catch((err) => {
                        if (shouldTripUpstreamError(err)) {
                            const status = err?.response?.status;
                            upstreamBreaker.trip('nguonc', status ? `search HTTP ${status}` : (err?.code || 'search timeout'));
                        }
                        return { cdn: 'nguonc', items: [] };
                    })
            );
        }
    }

    const results = await Promise.all(tasks);
    const target = { normNames, normOrigins, year: targetYear };
    const bestByCdn = new Map();

    for (const batch of results) {
        for (const item of batch.items || []) {
            if (!item || !item.slug) continue;
            const cSlug = String(item.slug).toLowerCase().trim();
            if (!cSlug || triedSlugsSet.has(`${batch.cdn}:${cSlug}`)) continue;
            const sc = scoreUpstreamSearchCandidate(item, target);
            if (sc < 62) continue;
            const prev = bestByCdn.get(batch.cdn);
            if (!prev || sc > prev.score) {
                bestByCdn.set(batch.cdn, { cdn: batch.cdn, slug: cSlug, score: sc });
            }
        }
    }

    return Array.from(bestByCdn.values()).sort((a, b) => b.score - a.score);
}

function normalizeServerDedupUrl(rawUrl) {
    const unwrapped = unwrapProxyTargetUrl(rawUrl).toLowerCase();
    if (!unwrapped) return '';
    // Strip transient signed query params on VSMov master.m3u8 so signed + unsigned copies deduplicate cleanly
    if (unwrapped.includes('streamvsmov.com/stream/')) {
        const qIdx = unwrapped.indexOf('?');
        return qIdx !== -1 ? unwrapped.slice(0, qIdx) : unwrapped;
    }
    return unwrapped;
}

function dedupeUpstreamServers(servers) {
    const out = [];
    const seenByUrl = new Map();
    for (const sv of servers || []) {
        if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) continue;
        const firstEp = sv.server_data[0] || {};
        const primaryRaw = String(firstEp.link_m3u8 || firstEp.link_embed || '').trim();
        if (!primaryRaw) continue;
        const primaryUrl = normalizeServerDedupUrl(primaryRaw);
        const isBiFlag = Boolean(sv.is_bilingual) ? '1' : '0';
        const urlSig = `${isBiFlag}|${sv.server_data.length}|${primaryUrl}`;
        const hasSubs = sv.server_data.some(ep => Array.isArray(ep?.subtitles) && ep.subtitles.length > 0);
        const currSigned = String(firstEp.link_m3u8 || '').includes('signature=');
        if (seenByUrl.has(urlSig)) {
            const prevIdx = seenByUrl.get(urlSig);
            const prev = out[prevIdx];
            const prevHasSubs = prev.server_data.some(ep => Array.isArray(ep?.subtitles) && ep.subtitles.length > 0);
            const prevHasM3u8 = Boolean(prev.server_data[0]?.link_m3u8);
            const currHasM3u8 = Boolean(firstEp.link_m3u8);
            const prevSigned = String(prev.server_data[0]?.link_m3u8 || '').includes('signature=');
            if ((!prevHasSubs && hasSubs) || (!prevSigned && currSigned) || (!prevHasM3u8 && currHasM3u8)) {
                out[prevIdx] = sv;
            }
            continue;
        }
        seenByUrl.set(urlSig, out.length);
        out.push(sv);
    }
    return out;
}

function mergeRichMovieSources(sources) {
    const list = (sources || []).filter(Boolean);
    let bestContent = '';
    let bestName = '';
    let bestOrigin = '';
    let bestYear = null;
    let bestTime = '';
    let bestEpCurrent = '';
    let bestEpTotal = '';
    let bestStatus = '';
    let bestType = '';
    let bestQuality = '';
    let bestLang = '';
    let bestTrailer = '';
    let bestRating = null;
    let bestCategories = [];
    let bestCountries = [];
    let bestActors = [];
    let bestDirectors = [];

    const posterCandidates = [];
    const thumbCandidates = [];
    const backdropCandidates = [];

    for (const src of list) {
        if (!bestName && isMeaningfulText(src.name)) bestName = String(src.name).trim();
        if (!bestOrigin && isMeaningfulText(src.origin_name || src.original_name)) {
            bestOrigin = String(src.origin_name || src.original_name).trim();
        }
        if (!bestYear) bestYear = parseYear(src.year || src.release_date);
        if (!bestTime) {
            const cleanTime = sanitizeTvMovieTime(src.time);
            if (cleanTime) bestTime = cleanTime;
        }
        if (!bestEpCurrent && isMeaningfulText(src.episode_current || src.current_episode)) {
            bestEpCurrent = String(src.episode_current || src.current_episode).trim();
        }
        if (!bestEpTotal && isMeaningfulText(src.episode_total || src.total_episodes)) {
            bestEpTotal = String(src.episode_total || src.total_episodes).trim();
        }
        if (!bestStatus && isMeaningfulText(src.status)) bestStatus = String(src.status).trim();
        if (!bestType && isMeaningfulText(src.type)) bestType = String(src.type).trim();
        if (!bestQuality && isMeaningfulText(src.quality)) bestQuality = String(src.quality).trim();
        if (!bestLang && isMeaningfulText(src.lang || src.language)) bestLang = String(src.lang || src.language).trim();
        if (!bestTrailer && isMeaningfulText(src.trailer_url)) bestTrailer = String(src.trailer_url).trim();
        if (!bestRating) bestRating = extractTmdbRating(src);

        const cleanedContent = stripHtmlTags(src.content || src.description || src.synopsis || '');
        if (cleanedContent.length > bestContent.length) {
            bestContent = cleanedContent;
        }

        if (bestCategories.length === 0) {
            const cats = cleanMetadataList(src.category);
            if (cats.length > 0) bestCategories = cats;
        }
        if (bestCountries.length === 0) {
            const ctrs = cleanMetadataList(src.country);
            if (ctrs.length > 0) bestCountries = ctrs;
        }
        if (bestActors.length === 0) {
            const acts = cleanMetadataList(src.actor || src.casts);
            if (acts.length > 0) bestActors = acts;
        }
        if (bestDirectors.length === 0) {
            const dirs = cleanMetadataList(src.director);
            if (dirs.length > 0) bestDirectors = dirs;
        }

        if (src.poster_url) posterCandidates.push(src.poster_url);
        if (src.thumb_url) thumbCandidates.push(src.thumb_url);
        if (src.backdrop_url) backdropCandidates.push(src.backdrop_url);
    }

    // Resolve crisp 16:9 landscape backdrop vs 2:3 vertical poster across all candidate URLs
    const allImageRoles = resolveTvImageRoles(
        posterCandidates[0] || '',
        thumbCandidates[0] || '',
        backdropCandidates[0] || ''
    );
    let posterUrl = allImageRoles.posterUrl;
    let thumbUrl = allImageRoles.thumbUrl;
    let backdropUrl = allImageRoles.backdropUrl;

    if ((!backdropUrl || backdropUrl === posterUrl) && (thumbCandidates.length > 1 || posterCandidates.length > 1 || backdropCandidates.length > 1)) {
        for (let i = 1; i < Math.max(posterCandidates.length, thumbCandidates.length, backdropCandidates.length); i++) {
            const altRoles = resolveTvImageRoles(
                posterCandidates[i] || posterUrl,
                thumbCandidates[i] || thumbUrl,
                backdropCandidates[i] || ''
            );
            if (altRoles.backdropUrl && altRoles.backdropUrl !== altRoles.posterUrl) {
                backdropUrl = altRoles.backdropUrl;
                thumbUrl = altRoles.thumbUrl;
                if (!posterUrl) posterUrl = altRoles.posterUrl;
                break;
            }
        }
    }

    return {
        name: bestName,
        origin_name: bestOrigin,
        year: bestYear,
        time: bestTime,
        episode_current: bestEpCurrent,
        episode_total: bestEpTotal,
        status: bestStatus,
        type: bestType,
        quality: bestQuality,
        lang: bestLang,
        trailer_url: bestTrailer,
        rating: bestRating,
        content: bestContent,
        category: bestCategories,
        country: bestCountries,
        actor: bestActors,
        director: bestDirectors,
        posterUrl,
        thumbUrl,
        backdropUrl
    };
}

// ==========================================
// 3B. SHARED TMDB HELPERS & HD BACKDROP ENRICHER
// ==========================================
const TMDB_API_KEY = process.env.TMDB_API_KEY || '5fb3c8d9ad2ca4cd2029836befcc3ab5';
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_PROFILE_BASE = 'https://image.tmdb.org/t/p/w185';
const TMDB_BACKDROP_BASE = 'https://image.tmdb.org/t/p/w1280';

const TV_BACKDROP_CACHE_MAX = 800;
const TV_BACKDROP_TTL_MS = 24 * 60 * 60 * 1000; // 24h hit TTL
const TV_BACKDROP_MISS_TTL_MS = 6 * 60 * 60 * 1000; // 6h negative cache TTL
const tvBackdropCache = new Map();
const tvBackdropInFlight = new Map();

const VI_DIACRITIC_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

function getLruEntry(map, key) {
    if (!key) return undefined;
    const entry = map.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.ts >= entry.ttlMs) {
        map.delete(key);
        return undefined;
    }
    map.delete(key);
    map.set(key, entry);
    return entry.value;
}

function setLruEntry(map, key, value, maxSize, ttlMs) {
    if (!key) return;
    if (map.has(key)) map.delete(key);
    else if (map.size >= maxSize) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, { value, ts: Date.now(), ttlMs });
}

function hasVietnameseChars(str) {
    return VI_DIACRITIC_RE.test(String(str || ''));
}

function normalizeCastTitleExact(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFC')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeCastTitleAscii(str) {
    return normalizeSearchText(str)
        .replace(/-/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function stripSeasonSuffixAscii(str) {
    return String(str || '')
        .replace(/\b(phan|mua|tap|season|part|ss|vol|volume)\s*\d+\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function scoreCastTitleAgainstTargets(candTitles, targets) {
    let best = 0;
    const matchedTargetIndices = new Set();
    for (const rawCand of candTitles) {
        if (!rawCand) continue;
        const cExact = normalizeCastTitleExact(rawCand);
        const cAscii = normalizeCastTitleAscii(rawCand);
        const cCompact = cAscii.replace(/\s+/g, '');
        const cBase = stripSeasonSuffixAscii(cAscii);
        const cTokens = cAscii ? cAscii.split(' ').filter(Boolean) : [];
        if (!cExact && !cAscii) continue;

        targets.forEach((t, idx) => {
            let local = 0;
            if (t.exact && cExact && cExact === t.exact) local = 1000;
            else if (t.ascii && cAscii && cAscii === t.ascii) local = 880;
            else if (t.compact && cCompact && cCompact === t.compact && cCompact.length >= 3) local = 820;
            else if (t.base && cBase && cBase === t.base && cBase.length >= 4) local = 680;
            else if (t.ascii && cAscii) {
                const shorter = t.ascii.length <= cAscii.length ? t.ascii : cAscii;
                const longer = t.ascii.length <= cAscii.length ? cAscii : t.ascii;
                const shorterWords = shorter.split(' ').filter(Boolean);
                if ((shorterWords.length >= 2 || shorter.length >= 6) && longer.startsWith(shorter + ' ')) {
                    local = 520;
                } else if (shorter.length >= 2 && cAscii.startsWith(t.ascii + ' ')) {
                    local = 460;
                } else if (t.tokens.length >= 2 && cTokens.length >= 2) {
                    const cSet = new Set(cTokens);
                    const tSet = new Set(t.tokens);
                    let inter = 0;
                    for (const tok of tSet) if (cSet.has(tok)) inter++;
                    const union = new Set([...tSet, ...cSet]).size;
                    const jaccard = union > 0 ? inter / union : 0;
                    if ((inter === tSet.size || inter === cSet.size) && jaccard >= 0.65) local = 380;
                    else if (jaccard >= 0.75) local = 350;
                }
            }
            if (local >= 500) matchedTargetIndices.add(idx);
            if (local > best) best = local;
        });
    }
    return { best, multiMatchBonus: matchedTargetIndices.size >= 2 ? 220 : 0 };
}

async function runBoundedPool(items, concurrency, workerFn) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const results = new Array(items.length);
    let nextIdx = 0;
    const workerCount = Math.max(1, Math.min(concurrency, items.length));
    await Promise.all(Array.from({ length: workerCount }, async () => {
        while (nextIdx < items.length) {
            const idx = nextIdx++;
            results[idx] = await workerFn(items[idx], idx);
        }
    }));
    return results;
}

function isTmdbHdBackdropUrl(url) {
    return typeof url === 'string' && /^https?:\/\/image\.tmdb\.org\/t\/p\/(w1280|original)\//i.test(url.trim());
}

function buildTmdbBackdropUrl(backdropPath) {
    if (!backdropPath || typeof backdropPath !== 'string') return null;
    const trimmed = backdropPath.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `${TMDB_BACKDROP_BASE}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

function cleanTmdbSearchQuery(raw) {
    return String(raw || '')
        .normalize('NFKC')
        .replace(/\(\s*(?:season|part|phần|phan|mùa|mua|tập|tap|ss|vol|volume)\s*\d+[^)]*\)/gi, ' ')
        .replace(/\b(?:season|part|phần|phan|mùa|mua|ss)\s*\d+\b/gi, ' ')
        .replace(/\s*\([^)]*\)\s*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
}

function getBackdropCacheKeys(movie) {
    if (!movie || typeof movie !== 'object') return [];
    const keys = [];
    const slug = String(movie.slug || '').toLowerCase().trim();
    const resolvedSlug = String(movie.resolved_slug || '').toLowerCase().trim();
    if (slug) keys.push(`slug:${slug}`);
    if (resolvedSlug && resolvedSlug !== slug) keys.push(`slug:${resolvedSlug}`);
    const normOrigin = normalizeCastTitleAscii(cleanTmdbSearchQuery(movie.origin_name || movie.original_name || '') || movie.origin_name || movie.original_name || '');
    const normName = normalizeCastTitleAscii(cleanTmdbSearchQuery(movie.name || movie.title || '') || movie.name || movie.title || '');
    const year = parseYear(movie.year || movie.release_date) || '';
    const titlePart = normOrigin || normName;
    if (titlePart) keys.push(`title:${titlePart}|${year}`);
    return keys;
}

function getCachedTmdbBackdrop(movie) {
    const keys = getBackdropCacheKeys(movie);
    for (const k of keys) {
        const hit = getLruEntry(tvBackdropCache, k);
        if (hit !== undefined) return hit;
    }
    return undefined;
}

function setCachedTmdbBackdrop(movie, value, ttlMs) {
    const keys = getBackdropCacheKeys(movie);
    for (const k of keys) {
        setLruEntry(tvBackdropCache, k, value, TV_BACKDROP_CACHE_MAX, ttlMs);
    }
}

async function queryTmdbMultiRaw(query, language = 'en-US', timeoutMs = 2400) {
    if (!query) return { results: [], networkError: false };
    try {
        const res = await withTvOutboundLimit(() => tvAxios.get(`${TMDB_BASE_URL}/search/multi`, {
            params: {
                api_key: TMDB_API_KEY,
                query,
                language,
                include_adult: false,
                page: 1
            },
            timeout: timeoutMs,
            headers: TV_HTTP_HEADERS
        }));
        const results = Array.isArray(res.data?.results) ? res.data.results : [];
        return { results, networkError: false };
    } catch (_) {
        return { results: [], networkError: true };
    }
}

function pickBestTmdbBackdropCandidate(candidates, movie, targetTitles) {
    const cleanTargets = Array.from(new Set((targetTitles || []).map(s => String(s || '').trim()).filter(Boolean)));
    if (!cleanTargets.length || !Array.isArray(candidates) || !candidates.length) return null;

    const targets = cleanTargets.map(str => {
        const exact = normalizeCastTitleExact(str);
        const ascii = normalizeCastTitleAscii(str);
        return {
            exact,
            ascii,
            compact: ascii.replace(/\s+/g, ''),
            base: stripSeasonSuffixAscii(ascii),
            tokens: ascii ? ascii.split(' ').filter(Boolean) : []
        };
    }).filter(t => t.exact || t.ascii);

    const parsedYear = parseYear(movie.year || movie.release_date);
    const rawType = String(movie.type || '').toLowerCase();
    const movieMetaText = `${movie.name || ''} ${movie.origin_name || movie.original_name || ''} ${movie.slug || ''}`;
    const hasSeasonTag = /\b(?:season|part|phần|phan|mùa|mua|ss)\s*[2-9]\d*\b|(?:-(?:p|phan|mua|ss)|-)[2-9]\d*$/i.test(movieMetaText);
    const countries = Array.isArray(movie.country) ? movie.country.join(' ') : String(movie.country || '');
    const expectVietnameseOrigin = /vi[eệ]t\s*nam/i.test(countries) || (!movie.origin_name && hasVietnameseChars(movie.name));

    let bestCand = null;
    let bestScore = -Infinity;

    for (const cand of candidates) {
        if (!cand || (cand.media_type !== 'movie' && cand.media_type !== 'tv')) continue;
        if (typeof cand.backdrop_path !== 'string' || !cand.backdrop_path.trim()) continue;

        const candTitles = Array.isArray(cand._allTitles) && cand._allTitles.length
            ? cand._allTitles
            : [cand.title, cand.name, cand.original_title, cand.original_name].filter(Boolean);

        const { best: titleScore, multiMatchBonus } = scoreCastTitleAgainstTargets(candTitles, targets);
        if (titleScore < 350) continue;

        let score = titleScore + multiMatchBonus;

        // Media type hint (gentle nudge, never hard-reject)
        if (rawType === 'series' || rawType === 'hoathinh' || rawType === 'tvshows') {
            score += cand.media_type === 'tv' ? 75 : -35;
        } else if (rawType === 'single') {
            score += cand.media_type === 'movie' ? 75 : -35;
        }

        // Year proximity (protect against wrong-decade collisions on short/generic titles)
        const candYear = parseYear(cand.release_date || cand.first_air_date);
        if (parsedYear && candYear) {
            const diff = Math.abs(candYear - parsedYear);
            if (diff === 0) {
                score += 280;
            } else if (diff === 1) {
                score += 160;
            } else if (diff === 2) {
                score += 60;
            } else if (cand.media_type === 'tv' && hasSeasonTag && candYear < parsedYear && (parsedYear - candYear) <= 20) {
                score += 60;
            } else if (diff <= 4) {
                score -= 160;
            } else {
                const isMultiWord = targets.some(t => t.tokens.length >= 2);
                if (cand.media_type === 'tv' && isMultiWord && candYear < parsedYear && (parsedYear - candYear) <= 10) {
                    score -= 160;
                } else {
                    score -= 700;
                }
            }
        }

        if (expectVietnameseOrigin && cand.original_language === 'vi') {
            score += 160;
        }

        score += Math.min(80, Math.log10(Math.max(0, Number(cand.vote_count) || 0) + 1) * 24);
        score += Math.min(40, Math.log10(Math.max(0, Number(cand.popularity) || 0) + 1) * 16);

        if (score > bestScore) {
            bestScore = score;
            bestCand = cand;
        }
    }

    if (!bestCand || bestScore < 420) return null;
    return bestCand;
}

async function resolveTmdbHdBackdrop(movie, opts = {}) {
    if (!movie || typeof movie !== 'object') return null;

    // 0. Already a native TMDB w1280/original URL
    const existingHd = [movie.hero_backdrop_url, movie.backdrop_url].find(isTmdbHdBackdropUrl);
    if (existingHd) {
        const clean = existingHd.trim();
        setCachedTmdbBackdrop(movie, clean, TV_BACKDROP_TTL_MS);
        return clean;
    }

    // 1. 0ms LRU RAM cache lookup (hits cached 24h, misses cached 6h)
    const cached = getCachedTmdbBackdrop(movie);
    if (cached !== undefined) return cached;

    const cacheKeys = getBackdropCacheKeys(movie);
    const flightKey = cacheKeys[0] || '';
    if (flightKey && tvBackdropInFlight.has(flightKey)) {
        return tvBackdropInFlight.get(flightKey);
    }

    const timeoutMs = Math.max(800, Number(opts.timeoutMs) || 2400);

    const task = (async () => {
        const rawOrigin = String(movie.origin_name || movie.original_name || '').trim();
        const rawName = String(movie.name || movie.title || '').trim();
        const cleanOrigin = cleanTmdbSearchQuery(rawOrigin) || rawOrigin;
        const cleanName = cleanTmdbSearchQuery(rawName) || rawName;
        const normOrigin = normalizeCastTitleAscii(cleanOrigin);
        const normName = normalizeCastTitleAscii(cleanName);

        const targetTitles = [rawOrigin, cleanOrigin, rawName, cleanName];
        const parenMatch = rawName.match(/\(([^)]+)\)/);
        if (parenMatch && parenMatch[1]) targetTitles.push(parenMatch[1].trim());
        const originParenMatch = rawOrigin.match(/\(([^)]+)\)/);
        if (originParenMatch && originParenMatch[1] && !/^(?:season|part|phần|phan|mùa|mua)\s*\d+/i.test(originParenMatch[1].trim())) {
            targetTitles.push(originParenMatch[1].trim());
        }

        // Try origin_name first if distinct & non-empty, else name
        const queries = [];
        if (cleanOrigin && (!cleanName || normOrigin !== normName)) {
            queries.push({
                query: cleanOrigin,
                language: hasVietnameseChars(cleanOrigin) ? 'vi-VN' : 'en-US'
            });
            if (cleanName) {
                queries.push({
                    query: cleanName,
                    language: hasVietnameseChars(cleanName) ? 'vi-VN' : 'en-US'
                });
            }
        } else if (cleanName) {
            queries.push({
                query: cleanName,
                language: hasVietnameseChars(cleanName) ? 'vi-VN' : 'en-US'
            });
        } else if (cleanOrigin) {
            queries.push({
                query: cleanOrigin,
                language: hasVietnameseChars(cleanOrigin) ? 'vi-VN' : 'en-US'
            });
        }

        if (queries.length === 0) return null;

        const mergedMap = new Map();
        const mergeBatch = (list) => {
            for (const item of list || []) {
                if (!item || (item.media_type !== 'movie' && item.media_type !== 'tv') || !item.id) continue;
                const idKey = `${item.media_type}:${item.id}`;
                const itemTitles = [item.title, item.name, item.original_title, item.original_name].filter(Boolean);
                const existing = mergedMap.get(idKey);
                if (existing) {
                    existing._allTitles = Array.from(new Set([...(existing._allTitles || []), ...itemTitles]));
                    if (!existing.backdrop_path && item.backdrop_path) existing.backdrop_path = item.backdrop_path;
                } else {
                    mergedMap.set(idKey, { ...item, _allTitles: Array.from(new Set(itemTitles)) });
                }
            }
        };

        const startedAt = Date.now();
        let hadNetworkError = false;

        // First search: origin_name (or name if origin_name is empty/identical)
        const firstRes = await queryTmdbMultiRaw(queries[0].query, queries[0].language, timeoutMs);
        if (firstRes.networkError) hadNetworkError = true;
        mergeBatch(firstRes.results);

        let best = pickBestTmdbBackdropCandidate(Array.from(mergedMap.values()), movie, targetTitles);

        // Fallback search: try Vietnamese/secondary name if distinct and budget allows
        if (!best && queries.length > 1) {
            const elapsed = Date.now() - startedAt;
            const remaining = timeoutMs - elapsed;
            if (remaining >= 500) {
                const secondRes = await queryTmdbMultiRaw(queries[1].query, queries[1].language, Math.max(700, remaining));
                if (secondRes.networkError) hadNetworkError = true;
                mergeBatch(secondRes.results);
                best = pickBestTmdbBackdropCandidate(Array.from(mergedMap.values()), movie, targetTitles);
            }
        }

        const hdUrl = best ? buildTmdbBackdropUrl(best.backdrop_path) : null;
        if (hdUrl) {
            setCachedTmdbBackdrop(movie, hdUrl, TV_BACKDROP_TTL_MS);
            return hdUrl;
        }

        if (!hadNetworkError) {
            setCachedTmdbBackdrop(movie, null, TV_BACKDROP_MISS_TTL_MS);
        }
        return null;
    })().finally(() => {
        if (flightKey) tvBackdropInFlight.delete(flightKey);
    });

    if (flightKey) tvBackdropInFlight.set(flightKey, task);
    return task;
}

function applyTmdbHdBackdrop(item, hdUrl) {
    if (!item || !hdUrl) return item;
    return {
        ...item,
        hero_backdrop_url: hdUrl,
        backdrop_url: hdUrl,
        thumb_url: item.thumb_url || item.backdrop_url || item.poster_url || ''
    };
}

function scoreTvBackdropUrl(url) {
    if (!url || typeof url !== 'string') return 0;
    const u = url.trim();
    if (!u) return 0;
    if (isTmdbHdBackdropUrl(u)) return 4;
    if (
        (/phimimg\.com/i.test(u) && /-thumb(?:-\d+)?\.(webp|jpg|jpeg|png)(\?|$)/i.test(u)) ||
        (/onflixcdn\.com/i.test(u) && /\/thumbnail(\?|$)/i.test(u)) ||
        (/momocdn\.net/i.test(u) && /-tbn1\./i.test(u))
    ) {
        return 3;
    }
    if (
        (/phimimg\.com/i.test(u) && /-poster(?:-\d+)?\.(webp|jpg|jpeg|png)(\?|$)/i.test(u)) ||
        (/onflixcdn\.com/i.test(u) && /\/poster(\?|$)/i.test(u)) ||
        (/momocdn\.net/i.test(u) && /-tbnpo\./i.test(u)) ||
        /image\.tmdb\.org\/t\/p\/w(342|500|780)\//i.test(u)
    ) {
        return 0;
    }
    return 2;
}

async function enrichMoviesWithTmdbBackdrops(movies, { concurrency = 6, overallCapMs = 2800, perItemTimeoutMs = 2400 } = {}) {
    const hdBySlug = new Map();
    if (!Array.isArray(movies) || movies.length === 0) return hdBySlug;

    const pending = [];
    const seen = new Set();

    for (const m of movies) {
        if (!m || !m.slug || seen.has(m.slug)) continue;
        seen.add(m.slug);
        if (isTmdbHdBackdropUrl(m.hero_backdrop_url || m.backdrop_url)) {
            hdBySlug.set(m.slug, (m.hero_backdrop_url || m.backdrop_url).trim());
            continue;
        }
        const cached = getCachedTmdbBackdrop(m);
        if (cached !== undefined) {
            if (cached) hdBySlug.set(m.slug, cached);
            continue;
        }
        pending.push(m);
    }

    if (pending.length === 0) return hdBySlug;

    const poolPromise = runBoundedPool(pending, concurrency, async (m) => {
        try {
            const hdUrl = await resolveTmdbHdBackdrop(m, { timeoutMs: perItemTimeoutMs });
            if (hdUrl) hdBySlug.set(m.slug, hdUrl);
        } catch (_) {}
    });

    await Promise.race([
        poolPromise,
        new Promise((resolve) => {
            const t = setTimeout(resolve, overallCapMs);
            if (typeof t.unref === 'function') t.unref();
        })
    ]);

    return hdBySlug;
}

// ==========================================
// 4. TV HOME (90s RAM CACHE + SWR + RICH VIEON LINEUP)
// ==========================================
const TV_HOME_TTL_MS = 90 * 1000;
const TV_HOME_STALE_MS = 15 * 60 * 1000;
const TV_DESKTOP_HERO_CACHE_TTL_MS = 60 * 1000;
let tvHomeCache = null; // { data, ts }
let tvHomeInFlight = null;
let _tvDesktopHeroCache = { doc: null, ts: 0, loaded: false };
let _tvDesktopHeroInFlight = null;

async function loadSyncedDesktopHeroDoc(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && _tvDesktopHeroCache.loaded && (now - _tvDesktopHeroCache.ts < TV_DESKTOP_HERO_CACHE_TTL_MS)) {
        return _tvDesktopHeroCache.doc;
    }
    if (!forceRefresh && _tvDesktopHeroInFlight) {
        return _tvDesktopHeroInFlight;
    }

    _tvDesktopHeroInFlight = (async () => {
        let parsed = null;
        let mongoAuthoritativeDisabled = false;

        // 1. Ưu tiên đọc từ MongoDB SiteSetting ('desktop_hero_showcase') — dùng chung VPS #1 & VPS #2
        try {
            const canQueryMongo = Boolean(
                SiteSetting &&
                typeof SiteSetting.findOne === 'function' &&
                (!SiteSetting.db || SiteSetting.db.readyState === 1 || Object.prototype.hasOwnProperty.call(SiteSetting, 'findOne'))
            );
            if (canQueryMongo) {
                const doc = await Promise.race([
                    SiteSetting.findOne({ key: 'desktop_hero_showcase' }).maxTimeMS(3000).lean(),
                    new Promise((resolve) => {
                        const t = setTimeout(() => resolve(null), 3000);
                        if (typeof t.unref === 'function') t.unref();
                    })
                ]);
                const val = doc?.value;
                if (Array.isArray(val) && val.length > 0) {
                    parsed = {
                        items: val,
                        syncTv: true,
                        syncedAt: doc?.updated_at ? new Date(doc.updated_at).toISOString() : '',
                        source: 'mongo_array'
                    };
                } else if (val && typeof val === 'object') {
                    const items = Array.isArray(val.items) ? val.items : [];
                    if (val.syncTv === false) {
                        mongoAuthoritativeDisabled = true;
                        parsed = {
                            items,
                            syncTv: false,
                            syncedAt: String(val.syncedAt || ''),
                            source: 'mongo'
                        };
                    } else if (items.length > 0) {
                        parsed = {
                            items,
                            syncTv: typeof val.syncTv === 'boolean' ? val.syncTv : true,
                            syncedAt: String(val.syncedAt || ''),
                            source: 'mongo'
                        };
                    }
                }
            }
        } catch (_) {}

        // 2. Fallback Supabase system_settings nếu MongoDB chưa có bản mirror (và Admin không chủ động tắt syncTv)
        if (!parsed && !mongoAuthoritativeDisabled && supabaseAdmin && typeof supabaseAdmin.from === 'function') {
            try {
                const sbRes = await Promise.race([
                    supabaseAdmin
                        .from('system_settings')
                        .select('value')
                        .eq('key', 'desktop_hero_showcase')
                        .maybeSingle(),
                    new Promise((resolve) => {
                        const t = setTimeout(() => resolve({ data: null }), 2500);
                        if (typeof t.unref === 'function') t.unref();
                    })
                ]);
                if (sbRes?.data && Array.isArray(sbRes.data.value) && sbRes.data.value.length > 0) {
                    parsed = {
                        items: sbRes.data.value,
                        syncTv: undefined,
                        syncedAt: '',
                        source: 'supabase'
                    };
                }
            } catch (_) {}
        }

        _tvDesktopHeroCache = { doc: parsed, ts: Date.now(), loaded: true };
        return parsed;
    })().finally(() => {
        _tvDesktopHeroInFlight = null;
    });

    return _tvDesktopHeroInFlight;
}

function normalizeSyncedDesktopHeroItem(raw, fallbackMetaMap) {
    if (!raw || typeof raw !== 'object') return null;
    const rawSlug = String(raw.slug || raw.movieSlug || '').toLowerCase().trim();
    if (!rawSlug) return null;

    let canonicalSlug = rawSlug;
    try {
        canonicalSlug = bilingualService.getCanonicalSlug(rawSlug) || rawSlug;
    } catch (_) {}

    const fallbackMeta = fallbackMetaMap?.get(canonicalSlug)
        || fallbackMetaMap?.get(rawSlug)
        || lookupMovieMetaFromRam(canonicalSlug)
        || lookupMovieMetaFromRam(rawSlug)
        || null;

    const fourKSet = load4kCatalog().slugSet;
    const biSet = getBilingualSlugSet();

    const rawAdminHeroImg = normalizeTvImageUrl(
        raw.imageUrl || raw.hero_backdrop_url || raw.backdrop_url || raw.backdrop || raw.thumb_url || raw.thumbUrl || ''
    );
    const hasAdminBackdrop = Boolean(rawAdminHeroImg);
    const fallbackBackdrop = normalizeTvImageUrl(
        raw.poster_url || raw.posterUrl || fallbackMeta?.hero_backdrop_url || fallbackMeta?.backdrop_url || fallbackMeta?.thumb_url || fallbackMeta?.poster_url || ''
    );
    const heroBackdropUrl = rawAdminHeroImg || fallbackBackdrop;
    const thumbUrl = normalizeTvImageUrl(
        raw.thumb_url || raw.thumbUrl || raw.imageUrl || raw.poster_url || raw.posterUrl || fallbackMeta?.thumb_url || heroBackdropUrl
    ) || heroBackdropUrl;
    const posterUrl = normalizeTvImageUrl(
        raw.poster_url || raw.posterUrl || fallbackMeta?.poster_url || raw.thumb_url || raw.thumbUrl || raw.imageUrl || thumbUrl
    ) || thumbUrl || heroBackdropUrl;
    const logoUrl = String(raw.logoUrl || raw.logo_url || '').trim();

    const baseQuality = String(raw.quality || fallbackMeta?.quality || 'FHD').trim() || 'FHD';
    const lang = String(raw.lang || fallbackMeta?.lang || 'Vietsub Full').trim() || 'Vietsub Full';
    const is4k = Boolean(
        raw.is_4k ||
        raw.has_4k ||
        fourKSet.has(rawSlug) ||
        fourKSet.has(canonicalSlug) ||
        /\b4k\b/i.test(baseQuality) ||
        fallbackMeta?.is_4k
    );
    const isBilingual = Boolean(
        raw.is_bilingual ||
        raw.is_song_ngu ||
        raw.is_songngu ||
        biSet.has(rawSlug) ||
        biSet.has(canonicalSlug) ||
        /song\s*ng[uữ]/i.test(lang) ||
        fallbackMeta?.is_bilingual
    );
    const quality = is4k && !/4k/i.test(baseQuality) ? '4K' : baseQuality;

    const rawImdbVal = (raw.imdb && typeof raw.imdb === 'object') ? raw.imdb.vote_average : raw.imdb;
    const rating = extractTmdbRating({
        ...raw,
        rating: raw.rating ?? raw.tmdb_rating ?? rawImdbVal
    }) ?? fallbackMeta?.tmdb_rating ?? fallbackMeta?.rating ?? null;

    const rawCategories = extractNamesList(raw.category);
    const category = rawCategories.length > 0 ? rawCategories : (Array.isArray(fallbackMeta?.category) ? fallbackMeta.category : []);
    const rawCountries = extractNamesList(raw.country);
    const country = rawCountries.length > 0 ? rawCountries : (Array.isArray(fallbackMeta?.country) ? fallbackMeta.country : []);
    const overview = stripHtmlTags(raw.content || raw.overview || raw.synopsis || raw.description || fallbackMeta?.content || '').slice(0, 320);
    const badge = String(raw.badge || '').trim() || (is4k ? '4K' : quality);
    const episodeCurrent = String(raw.episode_current || raw.episodeCurrent || fallbackMeta?.episode_current || 'Full').trim() || 'Full';
    const time = sanitizeTvMovieTime(raw.time) || sanitizeTvMovieTime(fallbackMeta?.time);

    return {
        hasAdminBackdrop,
        item: {
            slug: canonicalSlug,
            name: String(raw.name || raw.title || fallbackMeta?.name || canonicalSlug).trim(),
            origin_name: String(raw.origin_name || raw.originName || raw.original_name || fallbackMeta?.origin_name || '').trim(),
            hero_backdrop_url: heroBackdropUrl,
            backdrop_url: heroBackdropUrl,
            backdrop: heroBackdropUrl,
            thumb_url: thumbUrl,
            poster_url: posterUrl,
            logo_url: logoUrl,
            year: parseYear(raw.year || raw.release_date || fallbackMeta?.year),
            quality,
            lang,
            time,
            episode_current: episodeCurrent,
            category,
            country,
            rating,
            tmdb_rating: rating,
            content: overview,
            overview,
            badge,
            is_4k: is4k,
            is_bilingual: isBilingual
        }
    };
}

async function fetchSyncedTop10ForTvFast(timeoutMs = 2500) {
    try {
        if (trendsControl && typeof trendsControl.getSyncedTop10ForTv === 'function') {
            const list = await Promise.race([
                Promise.resolve(trendsControl.getSyncedTop10ForTv()),
                new Promise((resolve) => {
                    const t = setTimeout(() => resolve([]), timeoutMs);
                    if (typeof t.unref === 'function') t.unref();
                })
            ]);
            if (Array.isArray(list) && list.length > 0) {
                return list;
            }
        }
    } catch (_) {}
    return [];
}

function normalizeSyncedTop10Item(raw, rankIdx, fallbackMetaMap) {
    if (!raw || typeof raw !== 'object') return null;
    const rawSlug = String(raw.slug || raw.movie_slug || '').toLowerCase().trim();
    if (!rawSlug) return null;

    let canonicalSlug = rawSlug;
    try {
        canonicalSlug = bilingualService.getCanonicalSlug(rawSlug) || rawSlug;
    } catch (_) {}

    const fallbackMeta = fallbackMetaMap?.get(canonicalSlug)
        || fallbackMetaMap?.get(rawSlug)
        || lookupMovieMetaFromRam(canonicalSlug)
        || lookupMovieMetaFromRam(rawSlug)
        || null;

    const normalized = normalizeTvMovieItem({
        ...(fallbackMeta || {}),
        ...raw,
        slug: rawSlug,
        name: raw.name || raw.movie_name || raw.title || fallbackMeta?.name || rawSlug,
        origin_name: raw.origin_name || raw.original_name || fallbackMeta?.origin_name || '',
        poster_url: raw.poster_url || raw.poster || fallbackMeta?.poster_url || raw.thumb_url || fallbackMeta?.thumb_url || '',
        thumb_url: raw.thumb_url || fallbackMeta?.thumb_url || raw.poster_url || fallbackMeta?.poster_url || '',
        backdrop_url: raw.backdrop_url || fallbackMeta?.backdrop_url || raw.thumb_url || fallbackMeta?.thumb_url || '',
        year: raw.year || fallbackMeta?.year || null,
        quality: raw.quality || fallbackMeta?.quality || 'FHD',
        lang: raw.lang || fallbackMeta?.lang || 'Vietsub',
        episode_current: raw.episode_current || fallbackMeta?.episode_current || ''
    });
    if (!normalized || !normalized.slug) return null;

    // Đảm bảo poster_url không rỗng để APHim-TV buildTop10Pool giữ nguyên đúng thứ tự rank 1..10
    const safePoster = normalized.poster_url || normalized.thumb_url || normalized.backdrop_url || '';
    return {
        ...normalized,
        poster_url: safePoster,
        thumb_url: normalized.thumb_url || safePoster,
        backdrop_url: normalized.backdrop_url || normalized.thumb_url || safePoster,
        rank: rankIdx,
        isTop10: true,
        is_google_trend: raw.is_google_trend !== false,
        trend_traffic: String(raw.trend_traffic || raw.traffic || '').trim()
    };
}

async function safePhimApiList(cleanPath, timeoutMs = 4000) {
    try {
        if (movieRoutes && typeof movieRoutes.fetchPhimApiCached === 'function') {
            const data = await Promise.race([
                movieRoutes.fetchPhimApiCached(cleanPath),
                new Promise(resolve => {
                    const t = setTimeout(() => resolve(null), timeoutMs);
                    if (typeof t.unref === 'function') t.unref();
                })
            ]);
            if (data) return data;
        }
        const res = await withTvOutboundLimit(() => tvAxios.get(`https://phimapi.com${cleanPath.startsWith('/') ? cleanPath : '/' + cleanPath}`, {
            timeout: timeoutMs,
            headers: TV_HTTP_HEADERS
        }));
        return res.data || null;
    } catch (_) {
        return null;
    }
}

function extractPhimApiItems(payload) {
    if (!payload) return [];
    if (Array.isArray(payload.items)) return payload.items;
    if (Array.isArray(payload.data?.items)) return payload.data.items;
    return [];
}

function extractPhimApiTotal(payload) {
    if (!payload || typeof payload !== 'object') return 0;
    const pag = payload?.data?.params?.pagination || payload?.pagination || {};
    const total = Number(pag.totalItems || 0);
    return Number.isFinite(total) && total > 0 ? total : 0;
}

async function fetchTrendingItemsFast() {
    try {
        const storedTrends = trendsControl.getStoredTrends();
        if (Array.isArray(storedTrends) && storedTrends.length > 0) {
            const matched = await Promise.race([
                trendsControl.matchTrendsWithMovies(storedTrends),
                new Promise(resolve => {
                    const t = setTimeout(() => resolve([]), 2500);
                    if (typeof t.unref === 'function') t.unref();
                })
            ]);
            if (Array.isArray(matched) && matched.length > 0) {
                return matched;
            }
        }
    } catch (_) {}
    const freshData = await safePhimApiList('/danh-sach/phim-moi-cap-nhat?page=1', 3500);
    return extractPhimApiItems(freshData);
}

async function enrichHeroItem(item, timeoutMs = 2500) {
    if (!item || !item.slug) return item;
    const needsEnrich =
        !isMeaningfulText(item.content, 20) ||
        !isMeaningfulText(item.time) ||
        !Array.isArray(item.category) ||
        item.category.length === 0 ||
        !Array.isArray(item.country) ||
        item.country.length === 0 ||
        !item.rating;
    if (!needsEnrich) return item;

    const applySourceMeta = (src) => {
        if (!src || typeof src !== 'object') return item;
        const nextContent = isMeaningfulText(item.content, 20)
            ? item.content
            : stripHtmlTags(src.content || src.description || src.synopsis || '').slice(0, 320);
        const nextTime = sanitizeTvMovieTime(item.time) || sanitizeTvMovieTime(src.time);
        const nextCategory = (Array.isArray(item.category) && item.category.length > 0)
            ? item.category
            : cleanMetadataList(src.category);
        const nextCountry = (Array.isArray(item.country) && item.country.length > 0)
            ? item.country
            : cleanMetadataList(src.country);
        const nextRating = item.rating || extractTmdbRating(src);
        const nextEp = item.episode_current || String(src.episode_current || src.current_episode || '').trim();
        const roles = resolveTvImageRoles(
            item.poster_url || src.poster_url || '',
            item.thumb_url || src.thumb_url || '',
            item.backdrop_url || src.backdrop_url || ''
        );
        return {
            ...item,
            content: nextContent,
            overview: isMeaningfulText(item.overview, 20) ? item.overview : nextContent,
            time: nextTime,
            category: nextCategory,
            country: nextCountry,
            rating: nextRating,
            tmdb_rating: nextRating,
            episode_current: nextEp,
            poster_url: item.poster_url || roles.posterUrl,
            thumb_url: item.thumb_url || roles.thumbUrl,
            backdrop_url: item.backdrop_url || roles.backdropUrl
        };
    };

    // 1. Check RAM caches first (0ms)
    const cachedDetail = tvMovieDetailCache.get(item.slug);
    if (cachedDetail && cachedDetail.data?.movie) {
        return applySourceMeta(cachedDetail.data.movie);
    }
    const customHit = customStreams.getBySlug(item.slug, true);
    if (customHit && isMeaningfulText(customHit.content, 20)) {
        const merged = applySourceMeta(customHit);
        if (merged.content && merged.time && merged.category.length > 0 && merged.rating) {
            return merged;
        }
    }

    // 2. Smart candidate slug resolution (handles mismatched 4K slugs like dong-bo-tinh-yeu -> dong-dieu-yeu-thuong)
    const { primarySlugs, imgAltSlugs, nameAltSlugs } = extractCandidateSlugs(item.slug, item.slug, [item]);
    const probeSlugs = [...new Set([...imgAltSlugs, ...primarySlugs, ...nameAltSlugs])].slice(0, 2);

    // 3. Bounded parallel upstream fetch (KKPhim + NguonC)
    const requests = [];
    for (const sl of probeSlugs) {
        requests.push(fetchKkPhimDetail(sl, timeoutMs));
        requests.push(fetchNguonCDetail(sl, Math.min(2200, timeoutMs)));
    }

    const results = await Promise.allSettled(requests);
    const hits = results
        .filter(r => r.status === 'fulfilled' && r.value && r.value.movie)
        .map(r => r.value);

    // Prefer KKPhim first, then NguonC
    hits.sort((a, b) => (a.source === 'kkphim' ? -1 : 1) - (b.source === 'kkphim' ? -1 : 1));
    let enriched = item;
    for (const hit of hits) {
        const merged = applySourceMeta(hit.movie);
        const nextEnrichedContent = isMeaningfulText(enriched.content, 20) ? enriched.content : merged.content;
        enriched = {
            ...enriched,
            content: nextEnrichedContent,
            overview: isMeaningfulText(enriched.overview, 20) ? enriched.overview : nextEnrichedContent,
            time: isMeaningfulText(enriched.time) ? enriched.time : merged.time,
            category: enriched.category?.length ? enriched.category : merged.category,
            country: enriched.country?.length ? enriched.country : merged.country,
            rating: enriched.rating || merged.rating,
            tmdb_rating: enriched.tmdb_rating || merged.tmdb_rating,
            episode_current: enriched.episode_current || merged.episode_current,
            poster_url: enriched.poster_url || merged.poster_url,
            thumb_url: enriched.thumb_url || merged.thumb_url,
            backdrop_url: enriched.backdrop_url || merged.backdrop_url
        };
        if (isMeaningfulText(enriched.content, 20) && enriched.category?.length && enriched.country?.length) {
            break;
        }
    }

    return enriched;
}

async function enrichHeroItems(heroList) {
    if (!Array.isArray(heroList) || heroList.length === 0) return [];
    const settled = await Promise.race([
        Promise.allSettled(heroList.map((it) => enrichHeroItem(it, 2400))),
        new Promise((resolve) => {
            const t = setTimeout(() => resolve(heroList.map((value) => ({ status: 'fulfilled', value }))), 2800);
            if (typeof t.unref === 'function') t.unref();
        })
    ]);
    return settled.map((r, idx) => (r.status === 'fulfilled' && r.value ? r.value : heroList[idx]));
}

function buildSpotlightObject(movie, cfg) {
    if (!movie || !movie.slug) return null;
    const catLine = Array.isArray(movie.category) && movie.category.length > 0
        ? movie.category.slice(0, 3).join(' • ')
        : '';
    const fallbackContent = catLine
        ? `${movie.name}${movie.year ? ` (${movie.year})` : ''} — ${catLine}. Trải nghiệm chất lượng ${movie.quality || 'FHD'} mượt mà trên màn hình lớn APhim TV.`
        : `${movie.name}${movie.year ? ` (${movie.year})` : ''} — Tuyển chọn chất lượng ${movie.quality || 'FHD'} sắc nét trên APhim TV.`;

    return {
        id: cfg.id,
        eyebrow: cfg.eyebrow,
        slug: movie.slug,
        name: movie.name,
        origin_name: movie.origin_name || '',
        hero_backdrop_url: movie.hero_backdrop_url || '',
        backdrop_url: movie.backdrop_url || movie.thumb_url || movie.poster_url || '',
        thumb_url: movie.thumb_url || movie.backdrop_url || movie.poster_url || '',
        poster_url: movie.poster_url || movie.thumb_url || '',
        year: movie.year || null,
        quality: movie.quality || 'FHD',
        lang: movie.lang || 'Vietsub',
        episode_current: movie.episode_current || '',
        time: movie.time || '',
        rating: movie.rating || null,
        tmdb_rating: movie.tmdb_rating || movie.rating || null,
        category: Array.isArray(movie.category) ? movie.category : [],
        country: Array.isArray(movie.country) ? movie.country : [],
        content: isMeaningfulText(movie.content, 20) ? movie.content : fallbackContent,
        ctaLabel: cfg.ctaLabel || 'Xem ngay',
        ctaCategory: cfg.ctaCategory || '',
        ctaCountry: cfg.ctaCountry || ''
    };
}

async function buildTvHomePayload() {
    if (tvHomeInFlight) return tvHomeInFlight;

    tvHomeInFlight = (async () => {
        const hiddenSet = await getHiddenSlugSet();
        const fourKRaw = load4kCatalog().items || [];
        const customRaw = customStreams.getAll(true) || [];
        const biLocalCatalog = loadBilingualCatalogLocal();

        const [
            trendingRes,
            latestRes,
            seriesRes,
            singleRes,
            animeRes,
            cinemaRes,
            krRes,
            cnRes,
            usRes,
            vnRes,
            bilingualRes,
            syncedDesktopHeroRes,
            syncedTop10Res,
            remoteHomeCfgRes
        ] = await Promise.allSettled([
            fetchTrendingItemsFast(),
            safePhimApiList('/danh-sach/phim-moi-cap-nhat?page=1', 4000),
            safePhimApiList('/v1/api/danh-sach/phim-bo?page=1&limit=20', 4000),
            safePhimApiList('/v1/api/danh-sach/phim-le?page=1&limit=20', 4000),
            safePhimApiList('/v1/api/danh-sach/hoat-hinh?page=1&limit=20', 4000),
            safePhimApiList('/v1/api/danh-sach/phim-chieu-rap?page=1&limit=20', 4000),
            safePhimApiList('/v1/api/quoc-gia/han-quoc?page=1&limit=20', 4000),
            safePhimApiList('/v1/api/quoc-gia/trung-quoc?page=1&limit=20', 4000),
            safePhimApiList('/v1/api/quoc-gia/au-my?page=1&limit=20', 4000),
            safePhimApiList('/v1/api/quoc-gia/viet-nam?page=1&limit=20', 4000),
            Promise.race([
                Promise.resolve(bilingualService.fetchBilingualMoviesPage(1)),
                new Promise(resolve => {
                    const t = setTimeout(() => resolve(null), 2500);
                    if (typeof t.unref === 'function') t.unref();
                })
            ]),
            loadSyncedDesktopHeroDoc(),
            fetchSyncedTop10ForTvFast(2500),
            tvFleet.getTvRemoteConfig().catch(() => null)
        ]);

        const fourKItems = dedupeAndFilterItems(
            fourKRaw.map(m => normalizeTvMovieItem(m, { force4k: true })),
            hiddenSet,
            20
        );

        const customItems = dedupeAndFilterItems(
            customRaw.map(m => normalizeTvMovieItem(m)),
            hiddenSet,
            18
        );

        const latestPayload = latestRes.status === 'fulfilled' ? latestRes.value : null;
        const latestRaw = extractPhimApiItems(latestPayload);
        const latestItems = dedupeAndFilterItems(latestRaw, hiddenSet, 20);

        const trendingRaw = trendingRes.status === 'fulfilled' && Array.isArray(trendingRes.value)
            ? trendingRes.value
            : [];
        const trendingItems = dedupeAndFilterItems([...trendingRaw, ...latestRaw], hiddenSet, 20);

        const seriesPayload = seriesRes.status === 'fulfilled' ? seriesRes.value : null;
        const seriesItems = dedupeAndFilterItems(extractPhimApiItems(seriesPayload), hiddenSet, 20);

        const singlePayload = singleRes.status === 'fulfilled' ? singleRes.value : null;
        const singleItems = dedupeAndFilterItems(extractPhimApiItems(singlePayload), hiddenSet, 20);

        const animePayload = animeRes.status === 'fulfilled' ? animeRes.value : null;
        const animeItems = dedupeAndFilterItems(extractPhimApiItems(animePayload), hiddenSet, 20);

        const cinemaPayload = cinemaRes.status === 'fulfilled' ? cinemaRes.value : null;
        const cinemaUpstream = extractPhimApiItems(cinemaPayload);
        const cinemaItems = dedupeAndFilterItems([...customItems, ...cinemaUpstream, ...singleItems], hiddenSet, 20);

        const krPayload = krRes.status === 'fulfilled' ? krRes.value : null;
        const krItems = dedupeAndFilterItems(extractPhimApiItems(krPayload), hiddenSet, 20);

        const cnPayload = cnRes.status === 'fulfilled' ? cnRes.value : null;
        const cnItems = dedupeAndFilterItems(extractPhimApiItems(cnPayload), hiddenSet, 20);

        const usPayload = usRes.status === 'fulfilled' ? usRes.value : null;
        const usItems = dedupeAndFilterItems(extractPhimApiItems(usPayload), hiddenSet, 20);

        const vnPayload = vnRes.status === 'fulfilled' ? vnRes.value : null;
        const vnItems = dedupeAndFilterItems(extractPhimApiItems(vnPayload), hiddenSet, 20);

        const bilingualRaw = bilingualRes.status === 'fulfilled' && Array.isArray(bilingualRes.value?.items)
            ? bilingualRes.value.items
            : biLocalCatalog.slice(0, 20);
        const bilingualItems = dedupeAndFilterItems(
            bilingualRaw.map(m => normalizeTvMovieItem(m, { forceBilingual: true })),
            hiddenSet,
            20
        );

        // Gom toàn bộ phim đã tải theo slug để bù metadata 0ms cho Hero Đồng Bộ & Top 10 APhim
        const allFetchedBySlug = new Map();
        const registerList = (list) => {
            for (const it of list || []) {
                if (it && it.slug && !allFetchedBySlug.has(it.slug)) {
                    allFetchedBySlug.set(it.slug, it);
                }
            }
        };
        registerList(fourKItems);
        registerList(customItems);
        registerList(trendingItems);
        registerList(latestItems);
        registerList(seriesItems);
        registerList(singleItems);
        registerList(cinemaItems);
        registerList(bilingualItems);
        registerList(krItems);
        registerList(cnItems);
        registerList(usItems);
        registerList(vnItems);

        const remoteHomeCfg = remoteHomeCfgRes.status === 'fulfilled' ? remoteHomeCfgRes.value : null;
        const syncedDesktopHeroDoc = syncedDesktopHeroRes.status === 'fulfilled' ? syncedDesktopHeroRes.value : null;
        const syncedTop10Raw = syncedTop10Res.status === 'fulfilled' && Array.isArray(syncedTop10Res.value)
            ? syncedTop10Res.value
            : [];

        // Hero Banner ưu tiên 1: Danh sách Hero Desktop đã đồng bộ từ Admin (MongoDB SiteSetting -> fallback Supabase)
        const adminBackdropBySlug = new Map();
        const syncedDesktopHeroItems = [];
        const rawDesktopHeroItems = Array.isArray(syncedDesktopHeroDoc?.items) ? syncedDesktopHeroDoc.items : [];
        const shouldUseDesktopHero = Boolean(
            rawDesktopHeroItems.length > 0 &&
            syncedDesktopHeroDoc?.syncTv !== false &&
            (remoteHomeCfg?.tvHeroMode === 'featured_sync' || syncedDesktopHeroDoc?.syncTv === true)
        );
        if (shouldUseDesktopHero) {
            const seenHeroSlugs = new Set();
            for (const rawHeroItem of rawDesktopHeroItems) {
                if (syncedDesktopHeroItems.length >= 10) break;
                const rawSlug = String(rawHeroItem?.slug || rawHeroItem?.movieSlug || '').toLowerCase().trim();
                if (!rawSlug || hiddenSet.has(rawSlug) || isSlugBlockedDmca(rawSlug) || isSlugHiddenControl(rawSlug)) continue;
                const normalized = normalizeSyncedDesktopHeroItem(rawHeroItem, allFetchedBySlug);
                if (!normalized || !normalized.item || !normalized.item.slug) continue;
                const item = normalized.item;
                if (hiddenSet.has(item.slug) || isSlugBlockedDmca(item.slug) || isSlugHiddenControl(item.slug)) continue;
                if (seenHeroSlugs.has(item.slug)) continue;
                seenHeroSlugs.add(item.slug);
                if (normalized.hasAdminBackdrop && item.hero_backdrop_url) {
                    adminBackdropBySlug.set(item.slug, {
                        hero_backdrop_url: item.hero_backdrop_url,
                        backdrop_url: item.backdrop_url,
                        backdrop: item.backdrop
                    });
                }
                syncedDesktopHeroItems.push(item);
            }
        }

        let rawHero = [];
        if (syncedDesktopHeroItems.length > 0) {
            rawHero = syncedDesktopHeroItems;
        } else {
            // Hero Banner ưu tiên 2: nếu remote.tvHeroMode === 'featured_sync', ưu tiên phim đã ghim trong moviesControl.getAll().featured
            const featuredHeroItems = [];
            if (remoteHomeCfg?.tvHeroMode === 'featured_sync') {
                const featuredSlugs = getMoviesControlSnapshot().featured;
                if (featuredSlugs.length > 0) {
                    for (const rawFeatSlug of featuredSlugs) {
                        const cleanFeat = String(rawFeatSlug || '').toLowerCase().trim();
                        if (!cleanFeat || hiddenSet.has(cleanFeat) || isSlugBlockedDmca(cleanFeat) || isSlugHiddenControl(cleanFeat)) continue;
                        const hit = allFetchedBySlug.get(cleanFeat) || lookupMovieMetaFromRam(cleanFeat);
                        if (hit && hit.slug) featuredHeroItems.push(hit);
                        if (featuredHeroItems.length >= 6) break;
                    }
                }
            }

            // Hero Banner ưu tiên 3: auto-hero pool (4K + Custom VIP + Thịnh Hành + Song Ngữ)
            const heroPool = [
                ...featuredHeroItems,
                ...fourKItems.slice(0, 4),
                ...customItems.slice(0, 2),
                ...trendingItems.slice(0, 4),
                ...bilingualItems.slice(0, 2)
            ];
            rawHero = dedupeAndFilterItems(heroPool, hiddenSet, 6);
        }

        // Top 10 APhim đồng bộ từ Google Trends (RAM -> MongoDB SiteSetting -> JSON) + tự bù mượt nếu < 10 phim
        const top10Items = [];
        const top10SlugSet = new Set();
        const tryPushTop10 = (rawItem, fromTrends = true) => {
            if (top10Items.length >= 10 || !rawItem) return;
            const rawSlug = String(rawItem.slug || rawItem.movie_slug || '').toLowerCase().trim();
            if (!rawSlug) return;
            if (hiddenSet.has(rawSlug) || isSlugBlockedDmca(rawSlug) || isSlugHiddenControl(rawSlug)) return;
            const candidate = normalizeSyncedTop10Item(rawItem, top10Items.length + 1, allFetchedBySlug);
            if (!candidate || !candidate.slug) return;
            if (hiddenSet.has(candidate.slug) || isSlugBlockedDmca(candidate.slug) || isSlugHiddenControl(candidate.slug)) return;
            if (top10SlugSet.has(candidate.slug)) return;
            top10SlugSet.add(candidate.slug);
            top10Items.push({
                ...candidate,
                rank: top10Items.length + 1,
                isTop10: true,
                is_google_trend: fromTrends ? (rawItem.is_google_trend !== false) : false
            });
        };

        for (const item of syncedTop10Raw) {
            tryPushTop10(item, true);
        }
        if (top10Items.length < 10) {
            const backfillPool = [...trendingRaw, ...fourKItems, ...latestItems, ...customItems];
            for (const item of backfillPool) {
                if (top10Items.length >= 10) break;
                tryPushTop10(item, false);
            }
        }

        // Pick 3 distinct Spotlight featured movies (1: 4K Exclusive, 2: Bilingual/Cinema, 3: Korean/Chinese Hot)
        const pickDistinctSpotlight = (pool, usedSet) => {
            const withArt = (pool || []).find(m => m && m.slug && !usedSet.has(m.slug) && m.backdrop_url);
            if (withArt) return withArt;
            return (pool || []).find(m => m && m.slug && !usedSet.has(m.slug)) || null;
        };

        const spotlightUsed = new Set(rawHero[0] ? [rawHero[0].slug] : []);
        const spot1Raw = pickDistinctSpotlight([...fourKItems.slice(1), ...customItems, ...fourKItems], spotlightUsed);
        if (spot1Raw) spotlightUsed.add(spot1Raw.slug);

        const spot2Raw = pickDistinctSpotlight([...bilingualItems, ...cinemaItems, ...usItems], spotlightUsed);
        if (spot2Raw) spotlightUsed.add(spot2Raw.slug);

        const spot3Raw = pickDistinctSpotlight([...krItems, ...cnItems, ...trendingItems], spotlightUsed);
        if (spot3Raw) spotlightUsed.add(spot3Raw.slug);

        // Pre-select distinct top candidate movies for the 8 Cinema Hub collection tiles
        const biTotalCount = biLocalCatalog.length || Number(bilingualRes.value?.pagination?.totalItems || 0) || bilingualItems.length;
        const collectionSpecs = [
            {
                id: 'phim-4k',
                title: 'Phim 4K Siêu Nét',
                subtitle: 'Ultra HD & VIP tốc độ cao',
                kicker: 'ULTRA HD 4K',
                category: 'phim-4k',
                country: '',
                accent: '#D4A843',
                pool: fourKItems,
                count: fourKRaw.length || fourKItems.length
            },
            {
                id: 'han-quoc',
                title: 'Phim Hàn Quốc',
                subtitle: 'K-Drama tâm lý, hình sự & lãng mạn',
                kicker: 'K-DRAMA',
                category: '',
                country: 'han-quoc',
                accent: '#20C952',
                pool: krItems,
                count: extractPhimApiTotal(krPayload) || krItems.length
            },
            {
                id: 'trung-quoc',
                title: 'Phim Trung Quốc',
                subtitle: 'Cổ trang, tiên hiệp & ngôn tình hot',
                kicker: 'C-DRAMA',
                category: '',
                country: 'trung-quoc',
                accent: '#E56B6F',
                pool: cnItems,
                count: extractPhimApiTotal(cnPayload) || cnItems.length
            },
            {
                id: 'au-my',
                title: 'Phim Âu Mỹ',
                subtitle: 'Bom tấn Hollywood & series ăn khách',
                kicker: 'HOLLYWOOD',
                category: '',
                country: 'au-my',
                accent: '#3B82F6',
                pool: usItems,
                count: extractPhimApiTotal(usPayload) || usItems.length
            },
            {
                id: 'chieu-rap',
                title: 'Phim Chiếu Rạp',
                subtitle: 'Điện ảnh màn ảnh rộng tuyển chọn',
                kicker: 'BOX OFFICE',
                category: 'chieu-rap',
                country: '',
                accent: '#F59E0B',
                pool: cinemaItems,
                count: (extractPhimApiTotal(cinemaPayload) || cinemaItems.length) + customRaw.length
            },
            {
                id: 'hoat-hinh',
                title: 'Hoạt Hình & Anime',
                subtitle: 'Anime Nhật Bản & hoạt hình 3D',
                kicker: 'ANIME & GIA ĐÌNH',
                category: 'hoat-hinh',
                country: '',
                accent: '#A855F7',
                pool: animeItems,
                count: extractPhimApiTotal(animePayload) || animeItems.length
            },
            {
                id: 'song-ngu',
                title: 'Phim Song Ngữ',
                subtitle: 'Phụ đề kép Anh - Việt chuẩn xác',
                kicker: 'PHỤ ĐỀ KÉP',
                category: 'song-ngu',
                country: '',
                accent: '#14B8A6',
                pool: bilingualItems,
                count: biTotalCount
            },
            {
                id: 'viet-nam',
                title: 'Phim Việt Nam',
                subtitle: 'Điện ảnh & truyền hình Việt đặc sắc',
                kicker: 'ĐIỆN ẢNH VIỆT',
                category: '',
                country: 'viet-nam',
                accent: '#EF4444',
                pool: vnItems,
                count: extractPhimApiTotal(vnPayload) || vnItems.length
            }
        ];

        const prePickedCollectionMovies = [];
        const preUsedColSlugs = new Set();
        for (const spec of collectionSpecs) {
            const topSlice = (spec.pool || []).slice(0, 3);
            const fallbackSlice = (spec.pool || []).slice(3, 10);
            const pickBestUnused = (list) => list.find(m => m && m.slug && !preUsedColSlugs.has(m.slug) && (m.backdrop_url || m.thumb_url));
            const chosen = pickBestUnused(topSlice) || pickBestUnused(fallbackSlice) || topSlice[0] || null;
            if (chosen && chosen.slug) {
                preUsedColSlugs.add(chosen.slug);
                prePickedCollectionMovies.push(chosen);
            }
        }

        // Enrich Hero (up to 10) + Spotlights (3) metadata AND TMDB Native w1280 HD Backdrops IN PARALLEL (2.8s cap!)
        const enrichTargets = dedupeAndFilterItems(
            [...rawHero, spot1Raw, spot2Raw, spot3Raw].filter(Boolean),
            hiddenSet,
            14
        );
        const tmdbBackdropTargets = dedupeAndFilterItems(
            [
                ...rawHero.filter(m => m && !adminBackdropBySlug.has(m.slug)),
                spot1Raw,
                spot2Raw,
                spot3Raw,
                ...prePickedCollectionMovies
            ].filter(Boolean),
            hiddenSet,
            22
        );

        const skipHomeEnrichment = Boolean(
            remoteHomeCfg?.pauseTvEnrichment === true ||
            (typeof global.getServerHealthState === 'function' && global.getServerHealthState()?.overloaded)
        );

        const [enrichedBatch, tmdbHdBySlug] = await Promise.all([
            skipHomeEnrichment
                ? Promise.resolve(enrichTargets)
                : enrichHeroItems(enrichTargets),
            skipHomeEnrichment
                ? Promise.resolve(new Map())
                : enrichMoviesWithTmdbBackdrops(tmdbBackdropTargets, {
                    concurrency: 6,
                    overallCapMs: 2800,
                    perItemTimeoutMs: 2400
                })
        ]);

        const richBySlug = new Map(
            enrichedBatch.map((h) => {
                const adminBg = adminBackdropBySlug.get(h.slug);
                if (adminBg) {
                    return [h.slug, {
                        ...h,
                        hero_backdrop_url: adminBg.hero_backdrop_url,
                        backdrop_url: adminBg.backdrop_url,
                        backdrop: adminBg.backdrop
                    }];
                }
                const hdUrl = tmdbHdBySlug.get(h.slug) || getCachedTmdbBackdrop(h) || null;
                return [h.slug, hdUrl ? applyTmdbHdBackdrop(h, hdUrl) : h];
            })
        );

        const resolveRichMovie = (rawMovie) => {
            if (!rawMovie) return null;
            const rich = richBySlug.get(rawMovie.slug) || rawMovie;
            const adminBg = adminBackdropBySlug.get(rawMovie.slug);
            let out = rich;
            if (adminBg) {
                out = {
                    ...rich,
                    hero_backdrop_url: adminBg.hero_backdrop_url,
                    backdrop_url: adminBg.backdrop_url,
                    backdrop: adminBg.backdrop
                };
            } else if (!rich.hero_backdrop_url) {
                const hdUrl = tmdbHdBySlug.get(rich.slug) || getCachedTmdbBackdrop(rich) || null;
                out = hdUrl ? applyTmdbHdBackdrop(rich, hdUrl) : rich;
            }
            const resolvedBackdrop = out.hero_backdrop_url || out.backdrop_url || out.backdrop || out.thumb_url || out.poster_url || '';
            const resolvedOverview = out.overview || out.content || '';
            const resolvedRating = out.tmdb_rating ?? out.rating ?? null;
            return {
                ...out,
                backdrop: out.backdrop || resolvedBackdrop,
                backdrop_url: out.backdrop_url || resolvedBackdrop,
                overview: resolvedOverview,
                content: out.content || resolvedOverview,
                badge: out.badge || (out.is_4k ? '4K' : (out.quality || 'FHD')),
                tmdb_rating: resolvedRating,
                rating: out.rating ?? resolvedRating
            };
        };

        const hero = rawHero.map(resolveRichMovie);

        const spotlights = [
            spot1Raw ? buildSpotlightObject(resolveRichMovie(spot1Raw), {
                id: 'spotlight-4k',
                eyebrow: 'TUYỂN TẬP ĐỘC QUYỀN 4K',
                ctaLabel: 'Xem ngay bản 4K',
                ctaCategory: 'phim-4k',
                ctaCountry: ''
            }) : null,
            spot2Raw ? buildSpotlightObject(resolveRichMovie(spot2Raw), {
                id: 'spotlight-song-ngu-rap',
                eyebrow: 'PHIM SONG NGỮ & CHIẾU RẠP NỔI BẬT',
                ctaLabel: 'Xem ngay',
                ctaCategory: spot2Raw.is_bilingual ? 'song-ngu' : 'chieu-rap',
                ctaCountry: ''
            }) : null,
            spot3Raw ? buildSpotlightObject(resolveRichMovie(spot3Raw), {
                id: 'spotlight-chau-a',
                eyebrow: 'PHIM HÀN - TRUNG ĐANG GÂY SỐT',
                ctaLabel: 'Khám phá ngay',
                ctaCategory: '',
                ctaCountry: 'han-quoc'
            }) : null
        ].filter(Boolean);

        // 8 Curated Cinema Hub Tiles with distinct HD/landscape artwork + editorial kicker
        const usedCollectionSlugs = new Set();
        const usedCollectionImages = new Set();
        let prevCollectionImage = '';

        const pickCollectionArtwork = (pool) => {
            const items = Array.isArray(pool) ? pool : [];
            const scoreCandidate = (m) => {
                if (!m || !m.slug) return null;
                const hdUrl = m.hero_backdrop_url || tmdbHdBySlug.get(m.slug) || getCachedTmdbBackdrop(m) || '';
                const fallbackThumb = m.thumb_url || m.backdrop_url || m.poster_url || '';
                const bestUrl = hdUrl || m.backdrop_url || fallbackThumb;
                if (!bestUrl) return null;
                return {
                    slug: m.slug,
                    backdropUrl: bestUrl,
                    thumbUrl: fallbackThumb || bestUrl,
                    tier: scoreTvBackdropUrl(bestUrl)
                };
            };

            const selectFromSlice = (slice, requireGloballyDistinct) => {
                let best = null;
                for (const m of slice) {
                    const cand = scoreCandidate(m);
                    if (!cand) continue;
                    if (cand.backdropUrl === prevCollectionImage) continue;
                    if (requireGloballyDistinct && (usedCollectionSlugs.has(cand.slug) || usedCollectionImages.has(cand.backdropUrl))) {
                        continue;
                    }
                    if (!best || cand.tier > best.tier) {
                        best = cand;
                        if (best.tier >= 4) break;
                    }
                }
                return best;
            };

            const top3 = items.slice(0, 3);
            const rest = items.slice(3, 16);
            const chosen =
                selectFromSlice(top3, true) ||
                selectFromSlice(rest, true) ||
                selectFromSlice(top3, false) ||
                selectFromSlice(rest, false) ||
                (items[0] ? scoreCandidate(items[0]) : null);

            if (chosen) {
                usedCollectionSlugs.add(chosen.slug);
                usedCollectionImages.add(chosen.backdropUrl);
                prevCollectionImage = chosen.backdropUrl;
                return { backdrop_url: chosen.backdropUrl, thumb_url: chosen.thumbUrl };
            }
            return { backdrop_url: '', thumb_url: '' };
        };

        const collections = collectionSpecs.map((spec) => {
            const art = pickCollectionArtwork(spec.pool);
            return {
                id: spec.id,
                title: spec.title,
                subtitle: spec.subtitle,
                kicker: spec.kicker,
                category: spec.category,
                country: spec.country,
                accent: spec.accent,
                count: spec.count,
                backdrop_url: art.backdrop_url,
                thumb_url: art.thumb_url
            };
        });

        const hydrateRowItems = (list) =>
            (list || []).map((it) => {
                const rich = richBySlug.get(it.slug);
                const cachedHd = !rich?.hero_backdrop_url ? (tmdbHdBySlug.get(it.slug) || getCachedTmdbBackdrop(it) || '') : '';
                if (!rich && !cachedHd) return it;
                const heroHd = rich?.hero_backdrop_url || cachedHd || '';
                return {
                    ...it,
                    ...(heroHd ? { hero_backdrop_url: heroHd, backdrop_url: heroHd } : {}),
                    content: it.content || rich?.content || '',
                    time: it.time || rich?.time || '',
                    category: (it.category && it.category.length > 0) ? it.category : (rich?.category || []),
                    country: (it.country && it.country.length > 0) ? it.country : (rich?.country || []),
                    rating: it.rating || rich?.rating || null,
                    tmdb_rating: it.tmdb_rating || rich?.tmdb_rating || null
                };
            });

        const hydratedTop10 = hydrateRowItems(top10Items);
        const remainingTrending = hydrateRowItems(trendingItems).filter((it) => it && it.slug && !top10SlugSet.has(it.slug));
        const thinhHanhItems = [...hydratedTop10, ...remainingTrending].slice(0, 20);

        const candidateRows = [
            {
                id: 'thinh-hanh',
                title: 'Thịnh Hành 24h',
                category: 'phim-moi',
                country: '',
                isTop10: true,
                ranked: true,
                items: thinhHanhItems
            },
            { id: 'phim-4k', title: 'Phim 4K Siêu Nét', category: 'phim-4k', country: '', items: hydrateRowItems(fourKItems) },
            { id: 'han-quoc', title: 'Phim Hàn Quốc Đang Hot', category: '', country: 'han-quoc', items: hydrateRowItems(krItems) },
            { id: 'trung-quoc', title: 'Phim Trung Quốc Đặc Sắc', category: '', country: 'trung-quoc', items: hydrateRowItems(cnItems) },
            { id: 'au-my', title: 'Phim Âu Mỹ Bom Tấn', category: '', country: 'au-my', items: hydrateRowItems(usItems) },
            { id: 'phim-moi', title: 'Phim Mới Cập Nhật', category: 'phim-moi', country: '', items: hydrateRowItems(latestItems) },
            { id: 'phim-bo', title: 'Phim Bộ Đặc Sắc', category: 'phim-bo', country: '', items: hydrateRowItems(seriesItems) },
            { id: 'phim-le', title: 'Phim Lẻ Tuyển Chọn', category: 'phim-le', country: '', items: hydrateRowItems(singleItems) },
            { id: 'chieu-rap', title: 'Phim Chiếu Rạp', category: 'chieu-rap', country: '', items: hydrateRowItems(cinemaItems) },
            { id: 'hoat-hinh', title: 'Hoạt Hình & Anime', category: 'hoat-hinh', country: '', items: hydrateRowItems(animeItems) },
            { id: 'song-ngu', title: 'Phim Song Ngữ Anh - Việt', category: 'song-ngu', country: '', items: hydrateRowItems(bilingualItems) },
            { id: 'viet-nam', title: 'Phim Việt Nam Nổi Bật', category: '', country: 'viet-nam', items: hydrateRowItems(vnItems) }
        ];

        const rows = candidateRows.filter(r => Array.isArray(r.items) && r.items.length > 0);
        const payload = { success: true, hero, top10: hydratedTop10, collections, spotlights, rows };

        if (rows.length > 0) {
            tvHomeCache = { data: payload, ts: Date.now() };
        }
        return payload;
    })().finally(() => {
        tvHomeInFlight = null;
    });

    return tvHomeInFlight;
}

router.get('/home', tvCatalogLimiter, async (req, res) => {
    try {
        const homeCacheHeader = req.tvRemoteConfig?.disableGuestTv
            ? 'private, no-store'
            : 'public, max-age=60, s-maxage=90, stale-while-revalidate=300';
        const now = Date.now();
        if (tvHomeCache) {
            const age = now - tvHomeCache.ts;
            if (age < TV_HOME_TTL_MS) {
                res.setHeader('X-TV-Cache', 'HIT');
                res.setHeader('Cache-Control', homeCacheHeader);
                return res.json(tvHomeCache.data);
            }
            if (age < TV_HOME_STALE_MS) {
                buildTvHomePayload().catch(() => {});
                res.setHeader('X-TV-Cache', 'STALE');
                res.setHeader('Cache-Control', homeCacheHeader);
                return res.json(tvHomeCache.data);
            }
        }

        const payload = await buildTvHomePayload();
        res.setHeader('X-TV-Cache', 'MISS');
        res.setHeader('Cache-Control', homeCacheHeader);
        return res.json(payload);
    } catch (err) {
        console.error('[TV Home]', err.message);
        if (tvHomeCache && tvHomeCache.data) {
            return res.json(tvHomeCache.data);
        }
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            hero: [],
            top10: [],
            collections: [],
            spotlights: [],
            rows: [],
            message: 'Không thể tải trang chủ Smart TV lúc này.'
        });
    }
});

// ==========================================
// 5. TV MOVIE DETAIL (Bulletproof Cross-CDN Resolver + Custom R2 + Bilingual + Related)
// ==========================================
function trustMediaUrlOrProxyTarget(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return;
    try {
        if (/\/api\/proxy\/(?:m3u8|vtt|media)\b|\/api\/bilingual\/(?:vtt|stream)\b/i.test(clean)) {
            const parsed = new URL(clean, 'https://tv-api.aphim.store');
            const inner = parsed.searchParams.get('url');
            if (inner && /^https?:\/\//i.test(inner)) {
                trustUpstreamHost(inner);
                return;
            }
        }
        if (/^https?:\/\//i.test(clean)) {
            trustUpstreamHost(clean);
        }
    } catch (_) {}
}

const BLOCKED_TV_EMBED_HOST_RE = /(?:^|\.)streamc\.xyz$/i;
const DEAD_CHOPHIM_HOST_RE = /^(?:[a-z0-9-]+\.)?chophim\.(?:ink|lat|cam)$/i;

function isBlockedTvEmbedUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return false;
    try {
        const parsed = new URL(clean, 'https://aphim.store');
        return BLOCKED_TV_EMBED_HOST_RE.test(String(parsed.hostname || '').toLowerCase());
    } catch (_) {
        return /streamc\.xyz/i.test(clean);
    }
}

function normalizeDeadSubtitleMirrorUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean || !/^https?:\/\//i.test(clean)) return clean;
    try {
        const parsed = new URL(clean);
        if (DEAD_CHOPHIM_HOST_RE.test(parsed.hostname.toLowerCase())) {
            parsed.protocol = 'https:';
            parsed.hostname = 'chophim.cc';
            return parsed.href;
        }
    } catch (_) {}
    return clean;
}

function ensureSignedTvProxyUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return '';
    if (!/\/api\/proxy\/(?:m3u8|vtt|media)\b|\/api\/bilingual\/(?:vtt|stream|media)\b/i.test(clean)) {
        return clean;
    }
    try {
        const parsed = new URL(clean, 'https://tv-api.aphim.store');
        const inner = parsed.searchParams.get('url');
        if (!inner) return clean;
        const isVtt = /\/(?:proxy|bilingual)\/vtt\b/i.test(parsed.pathname);
        const normalizedInner = isVtt ? normalizeDeadSubtitleMirrorUrl(inner) : inner.trim();
        let canonicalInner = normalizedInner;
        if (/^https?:\/\//i.test(normalizedInner)) {
            try { canonicalInner = new URL(normalizedInner).href; } catch (_) {}
        }
        const urlRewritten = canonicalInner !== inner;
        if (urlRewritten) {
            parsed.searchParams.set('url', canonicalInner);
        }
        if (/^https?:\/\//i.test(canonicalInner)) {
            trustUpstreamHost(canonicalInner);
            if ((urlRewritten || !parsed.searchParams.get('sig')) && typeof signProxyUrl === 'function') {
                parsed.searchParams.set('sig', signProxyUrl(canonicalInner));
            }
        }
        return /^https?:\/\//i.test(clean) ? parsed.href : `${parsed.pathname}${parsed.search}`;
    } catch (_) {
        return clean;
    }
}

function normalizeSubtitleTracks(rawSubs, apiOrigin, epSlug = '') {
    if (!Array.isArray(rawSubs)) return [];
    const out = [];
    const seen = new Set();
    for (const s of rawSubs) {
        if (!s) continue;
        const resolvedUrl = resolveTvMediaUrl(s.url || s.src || s.direct_url || '', apiOrigin);
        const url = ensureSignedTvProxyUrl(normalizeDeadSubtitleMirrorUrl(resolvedUrl));
        if (!url) continue;
        trustMediaUrlOrProxyTarget(url);
        const rawDirect = s.direct_url ? resolveTvMediaUrl(s.direct_url, apiOrigin) : url;
        const directUrl = ensureSignedTvProxyUrl(normalizeDeadSubtitleMirrorUrl(rawDirect));
        trustMediaUrlOrProxyTarget(directUrl);
        const lang = String(s.language || s.lang || s.srclang || 'vi').toLowerCase().trim();
        const key = `${lang}|${url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
            label: String(s.label || s.name || (lang === 'en' ? 'English' : 'Tiếng Việt')).trim(),
            language: lang,
            url,
            direct_url: directUrl,
            ...(epSlug ? { episode_slug: epSlug } : {})
        });
    }
    return out;
}

function normalizeEpisodeServers(servers, apiOrigin) {
    if (!Array.isArray(servers)) return [];
    const normalized = [];
    for (const sv of servers) {
        if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) continue;
        const isDub = isDubbedOrVoiceoverServer(sv.server_name);
        const serverData = sv.server_data
            .map((ep, idx) => {
                if (!ep) return null;
                const epName = String(ep.name || `Tập ${idx + 1}`).trim();
                const epSlug = String(ep.slug || `tap-${idx + 1}`).trim().toLowerCase();
                let rawM3u8 = ep.link_m3u8 || '';
                const linkEmbed = resolveTvMediaUrl(ep.link_embed || '', apiOrigin);
                let rawSubs = Array.isArray(ep.subtitles) ? ep.subtitles : [];

                // 0ms RAM overlay: pick up warm VSMov VTT & fresh signedMasterUrl even on tvMovieDetailCache HIT
                if (linkEmbed && VSMOV_VIDEO_EMBED_RE.test(linkEmbed)) {
                    const warmMeta = getLruEntry(vsmovEmbedMetaCache, linkEmbed);
                    if (warmMeta && warmMeta.ok) {
                        if (warmMeta.enableSignedUrl && warmMeta.signedMasterUrl) {
                            rawM3u8 = warmMeta.signedMasterUrl;
                        }
                        if (!isDub && rawSubs.length === 0 && Array.isArray(warmMeta.viSubtitles) && warmMeta.viSubtitles.length > 0) {
                            rawSubs = warmMeta.viSubtitles;
                        }
                    }
                }

                const linkM3u8 = ensureSignedTvProxyUrl(resolveTvMediaUrl(rawM3u8, apiOrigin));
                if (!linkM3u8 && !linkEmbed) return null;
                trustMediaUrlOrProxyTarget(linkM3u8);
                return {
                    name: epName,
                    slug: epSlug,
                    link_m3u8: linkM3u8,
                    link_embed: linkEmbed,
                    subtitles: normalizeSubtitleTracks(rawSubs, apiOrigin, epSlug)
                };
            })
            .filter(Boolean);

        if (serverData.length === 0) continue;
        const hasVttSub = serverData.some(ep => Array.isArray(ep.subtitles) && ep.subtitles.length > 0);
        const subtitleStatus = isDub
            ? 'dubbed'
            : (hasVttSub ? 'vtt' : (sv.subtitle_status || (sv.has_hardsub ? 'hardsub' : 'unverified')));
        const hasHardsub = !isDub && !hasVttSub && Boolean(sv.has_hardsub || subtitleStatus === 'hardsub');
        const hasVietsub = !isDub && (hasVttSub || hasHardsub || (typeof sv.has_vietsub === 'boolean' && sv.has_vietsub));
        normalized.push({
            server_name: String(sv.server_name || 'Server Chính').replace(/\s+/g, ' ').trim(),
            is_custom: Boolean(sv.is_custom),
            is_bilingual: Boolean(sv.is_bilingual),
            has_vietsub: hasVietsub,
            has_hardsub: hasHardsub,
            subtitle_status: subtitleStatus,
            server_data: serverData
        });
    }
    return normalized;
}

function pickRelatedMovies(currentSlug, categories = [], limit = 12, extraExclude = [], hiddenSet = null) {
    const cleanCurrent = String(currentSlug || '').toLowerCase().trim();
    const seen = new Set([cleanCurrent, ...(extraExclude || []).map(s => String(s || '').toLowerCase().trim())].filter(Boolean));
    const targetCats = new Set((categories || []).map(c => normalizeSearchText(c)).filter(Boolean));

    const matchedByCat = [];
    const generalPool = [];

    const addFromPool = (pool, opts = {}) => {
        for (const raw of pool || []) {
            if (!raw || !raw.slug) continue;
            const item = normalizeTvMovieItem(raw, opts);
            if (!item || seen.has(item.slug)) continue;
            if ((hiddenSet && hiddenSet.has(item.slug)) || isSlugBlockedDmca(item.slug) || isSlugHiddenControl(item.slug)) continue;
            seen.add(item.slug);
            const itemCats = Array.isArray(item.category) ? item.category : [];
            const hasOverlap = targetCats.size > 0 && itemCats.some(c => targetCats.has(normalizeSearchText(c)));
            if (hasOverlap) {
                matchedByCat.push(item);
            } else {
                generalPool.push(item);
            }
            if (matchedByCat.length + generalPool.length >= limit * 4) break;
        }
    };

    // 1. Ưu tiên lấy từ cache Home (nhanh, ảnh 16:9 chuẩn, đầy đủ category)
    if (tvHomeCache && tvHomeCache.data && Array.isArray(tvHomeCache.data.rows)) {
        for (const row of tvHomeCache.data.rows) {
            addFromPool(row.items);
        }
    }

    // 2. Bổ sung từ 4K catalog & Song Ngữ catalog (luôn có sẵn kể cả cold-start)
    addFromPool(load4kCatalog().items, { force4k: true });
    addFromPool(loadBilingualCatalogLocal().slice(0, 40), { forceBilingual: true });

    // 3. Nếu vẫn thiếu, lấy thêm từ local sitemap catalog
    if (matchedByCat.length + generalPool.length < limit) {
        addFromPool(getLocalSeoCatalog().slice(0, 60));
    }

    // Xoay deterministically phần general theo hash của currentSlug để mỗi phim có dải đề xuất đa dạng
    let rotatedGeneral = generalPool;
    if (generalPool.length > limit) {
        let hash = 0;
        for (let i = 0; i < cleanCurrent.length; i++) {
            hash = ((hash << 5) - hash) + cleanCurrent.charCodeAt(i);
            hash |= 0;
        }
        const offset = Math.abs(hash) % Math.max(1, generalPool.length - limit);
        rotatedGeneral = [...generalPool.slice(offset), ...generalPool.slice(0, offset)];
    }

    return [...matchedByCat, ...rotatedGeneral].slice(0, limit);
}

function unwrapProxyTargetUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return '';
    if (/\/api\/proxy\/(?:m3u8|media)\b|\/api\/bilingual\/(?:stream|media)\b/i.test(clean)) {
        try {
            const parsed = new URL(clean, 'https://tv-api.aphim.store');
            const inner = parsed.searchParams.get('url');
            if (inner) return inner.trim();
        } catch (_) {}
    }
    return clean;
}

function isDubbedOrVoiceoverServer(serverName) {
    return /(?:thuy[eế]t\s*minh|l[oồ]ng\s*ti[eế]ng|\b(?:tm|lt)\b|dub)/i.test(String(serverName || ''));
}

function isSlowVpsProxiedCdnUrl(urlStr) {
    const u = String(urlStr || '').toLowerCase();
    return u.includes('oncdn.vip') || u.includes('tophim.vip');
}

function isKkPhimOrKvpUrl(urlStr) {
    const u = String(urlStr || '').toLowerCase();
    return u.includes('kkphimplayer') || /\bkvp\d+\./i.test(u) || u.includes('phim1280.tv');
}

function isBlockedEmbedOnlyServer(sv) {
    if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) return false;
    const hasM3u8 = sv.server_data.some((ep) => ep && String(ep.link_m3u8 || '').trim());
    if (hasM3u8) return false;
    const embeds = sv.server_data.map((ep) => String(ep?.link_embed || '').trim()).filter(Boolean);
    if (embeds.length === 0) return false;
    return embeds.every((em) => isBlockedTvEmbedUrl(em));
}

function classifyTvServerStreamTier(sv) {
    if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) return 7;
    if (sv.is_custom) return 0;
    const firstWithM3u8 = sv.server_data.find(ep => ep && String(ep.link_m3u8 || '').trim());
    if (!firstWithM3u8) {
        return isBlockedEmbedOnlyServer(sv) ? 6 : 5; // 5 = clean embed-only, 6 = blocked embed-only (streamc.xyz)
    }
    const rawM3u8 = String(firstWithM3u8.link_m3u8 || '').trim();
    const realUrl = unwrapProxyTargetUrl(rawM3u8);
    const realLower = realUrl.toLowerCase();
    if (
        rawM3u8.includes('/api/stream/') ||
        realLower.includes('cdn.aphim.') ||
        realLower.includes('cloudflarestorage.com')
    ) {
        return 0;
    }
    const probeServer = realUrl !== rawM3u8
        ? { ...sv, server_data: [{ ...firstWithM3u8, link_m3u8: realUrl }] }
        : sv;

    // Unified CDN speed tiers via streamRanker:
    // 0: Custom R2/VIP
    // 1: VSMov HLS (16.4 MB/s) & ViCDN CF Edge (2.1-7.6 MB/s)
    // 2: Other non-KKPhim direct HLS
    // 3: Direct KKPhim / KVP
    // 4: Slow VPS-proxied oncdn.vip / tophim.vip
    // 5: Embed-only / empty
    const tier = streamRanker.getServerSpeedTier(probeServer);
    return Number.isFinite(tier) ? tier : 5;
}

const VSMOV_VIDEO_EMBED_RE = /^https:\/\/(v\d+\.streamvsmov\.com)\/video\/([a-zA-Z0-9_-]+)\/?$/i;
const VSMOV_META_CACHE_MAX = 4000;
const VSMOV_META_VTT_TTL_MS = 6 * 60 * 60 * 1000;   // 6h for static VTT URLs
const VSMOV_META_SIGNED_TTL_MS = 20 * 60 * 1000;    // 20m when enableSignedUrl=true (1h upstream expiry)
const VSMOV_META_HARDSUB_TTL_MS = 30 * 60 * 1000;   // 30m for confirmed hardsub (subtitles: [])
const VSMOV_META_ERR_TTL_MS = 60 * 1000;            // 60s for transient embed fetch errors
const vsmovEmbedMetaCache = new Map();
const vsmovEmbedMetaInFlight = new Map();

function isVietnameseSubtitleTrack(track) {
    if (!track || typeof track !== 'object') return false;
    const code = String(track.code || track.language || track.lang || track.srclang || '').toLowerCase().trim();
    const name = String(track.name || track.label || '').toLowerCase().trim();
    const url = String(track.url || track.direct_url || '').toLowerCase().trim();
    if (code === 'vi' || code === 'vie' || code === 'vn' || code.startsWith('vi-') || code.startsWith('vi_')) return true;
    if (/\b(vie|vietsub|vietnamese|ti[eế]ng\s*vi[eệ]t)\b/i.test(name) || /^vie[\s_-]/i.test(name)) return true;
    if (/\/subtitle\/vie[_-]/i.test(url)) return true;
    return false;
}

function parseVsmovEmbedHtml(html, embedUrl) {
    const result = {
        ok: true,
        viSubtitles: [],
        allSubtitleCount: 0,
        enableSignedUrl: false,
        signedMasterUrl: '',
        hasHardsub: false
    };
    if (typeof html !== 'string' || !html) {
        return { ...result, ok: false };
    }

    let parsedOrigin = '';
    try {
        parsedOrigin = new URL(embedUrl).origin;
    } catch (_) {
        return { ...result, ok: false };
    }

    const subMatch = html.match(/\bsubtitles\s*:\s*(\[[\s\S]*?\])\s*,/);
    if (subMatch && subMatch[1]) {
        try {
            const rawSubs = JSON.parse(subMatch[1]);
            if (Array.isArray(rawSubs)) {
                result.allSubtitleCount = rawSubs.length;
                const seenUrls = new Set();
                for (const item of rawSubs) {
                    if (!isVietnameseSubtitleTrack(item)) continue;
                    const rawTrackUrl = String(item.url || '').trim();
                    if (!rawTrackUrl) continue;
                    const absUrl = /^https?:\/\//i.test(rawTrackUrl)
                        ? rawTrackUrl
                        : `${parsedOrigin}${rawTrackUrl.startsWith('/') ? rawTrackUrl : `/${rawTrackUrl}`}`;
                    if (seenUrls.has(absUrl)) continue;
                    seenUrls.add(absUrl);
                    result.viSubtitles.push({
                        label: 'Tiếng Việt',
                        language: 'vi',
                        url: absUrl,
                        direct_url: `/api/proxy/vtt?url=${encodeURIComponent(absUrl)}`
                    });
                }
            }
        } catch (_) {}
    }

    result.enableSignedUrl = /\benableSignedUrl\s*:\s*true\b/i.test(html);
    const signedMatch = html.match(/\bsignedMasterUrl\s*:\s*["'](https:\/\/[^"']+\.m3u8[^"']*)["']/i);
    if (signedMatch && signedMatch[1]) {
        result.signedMasterUrl = signedMatch[1].trim();
    }

    if (subMatch && result.allSubtitleCount === 0) {
        result.hasHardsub = true;
    }

    return result;
}

async function fetchVsmovEmbedMetadata(embedUrl, timeoutMs = 1300) {
    const clean = String(embedUrl || '').trim();
    if (!VSMOV_VIDEO_EMBED_RE.test(clean)) return null;

    const cached = getLruEntry(vsmovEmbedMetaCache, clean);
    if (cached !== undefined) return cached;

    if (vsmovEmbedMetaInFlight.has(clean)) {
        return vsmovEmbedMetaInFlight.get(clean);
    }

    const task = (async () => {
        try {
            const res = await tvAxios.get(clean, {
                timeout: timeoutMs,
                responseType: 'text',
                headers: {
                    'Accept': 'text/html,application/xhtml+xml,*/*',
                    'User-Agent': TV_HTTP_HEADERS['User-Agent']
                }
            });
            const html = typeof res.data === 'string' ? res.data : '';
            if (!html || isHtmlDeadOrChallengePayload(html) && !html.includes('playerOptions') && !html.includes('subtitles:')) {
                const errVal = { ok: false, viSubtitles: [], allSubtitleCount: 0, enableSignedUrl: false, signedMasterUrl: '', hasHardsub: false };
                setLruEntry(vsmovEmbedMetaCache, clean, errVal, VSMOV_META_CACHE_MAX, VSMOV_META_ERR_TTL_MS);
                return errVal;
            }
            const parsed = parseVsmovEmbedHtml(html, clean);
            const ttl = !parsed.ok
                ? VSMOV_META_ERR_TTL_MS
                : (parsed.enableSignedUrl
                    ? VSMOV_META_SIGNED_TTL_MS
                    : (parsed.viSubtitles.length > 0 ? VSMOV_META_VTT_TTL_MS : VSMOV_META_HARDSUB_TTL_MS));
            setLruEntry(vsmovEmbedMetaCache, clean, parsed, VSMOV_META_CACHE_MAX, ttl);
            return parsed;
        } catch (_) {
            const errVal = { ok: false, viSubtitles: [], allSubtitleCount: 0, enableSignedUrl: false, signedMasterUrl: '', hasHardsub: false };
            setLruEntry(vsmovEmbedMetaCache, clean, errVal, VSMOV_META_CACHE_MAX, VSMOV_META_ERR_TTL_MS);
            return errVal;
        }
    })().finally(() => {
        if (vsmovEmbedMetaInFlight.get(clean) === task) {
            vsmovEmbedMetaInFlight.delete(clean);
        }
    });

    vsmovEmbedMetaInFlight.set(clean, task);
    return task;
}

function isVsmovServerWithVideoEmbed(sv) {
    if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) return false;
    return sv.server_data.some((ep) => ep && VSMOV_VIDEO_EMBED_RE.test(String(ep.link_embed || '').trim()));
}

function applyVsmovMetaToEpisode(ep, meta, attachViSubtitles = true) {
    if (!ep || !meta || !meta.ok) return ep;
    let nextM3u8 = ep.link_m3u8;
    if (meta.enableSignedUrl && meta.signedMasterUrl) {
        nextM3u8 = meta.signedMasterUrl;
    }
    let nextSubs = Array.isArray(ep.subtitles) ? ep.subtitles : [];
    if (attachViSubtitles && nextSubs.length === 0 && Array.isArray(meta.viSubtitles) && meta.viSubtitles.length > 0) {
        nextSubs = meta.viSubtitles.map((s) => ({ ...s }));
    }
    if (nextM3u8 === ep.link_m3u8 && nextSubs === ep.subtitles) return ep;
    return {
        ...ep,
        link_m3u8: nextM3u8,
        subtitles: nextSubs
    };
}

async function hydrateVsmovServersForTv(servers, { syncEpisodeLimit = 12, budgetMs = 1300, onBackgroundDone = null } = {}) {
    if (!Array.isArray(servers) || servers.length === 0) return [];

    const vsmovEntries = [];
    for (let i = 0; i < servers.length; i++) {
        const sv = servers[i];
        if (!isVsmovServerWithVideoEmbed(sv)) continue;
        const isDub = isDubbedOrVoiceoverServer(sv.server_name);
        vsmovEntries.push({ idx: i, sv, isDub });
    }
    if (vsmovEntries.length === 0) return servers;

    const out = servers.slice();
    const syncJobs = [];
    const bgJobs = [];
    const metaByEmbed = new Map();

    // 1. Collect cached hits immediately (0ms) and queue uncached embed URLs
    for (const entry of vsmovEntries) {
        const eps = entry.sv.server_data || [];
        const limit = entry.isDub ? 1 : Math.min(syncEpisodeLimit, eps.length);
        for (let eIdx = 0; eIdx < eps.length; eIdx++) {
            const emb = String(eps[eIdx]?.link_embed || '').trim();
            if (!VSMOV_VIDEO_EMBED_RE.test(emb)) continue;
            const cached = getLruEntry(vsmovEmbedMetaCache, emb);
            if (cached !== undefined) {
                metaByEmbed.set(emb, cached);
                continue;
            }
            if (eIdx < limit) {
                if (!syncJobs.includes(emb)) syncJobs.push(emb);
            } else if (!entry.isDub) {
                if (!bgJobs.includes(emb)) bgJobs.push(emb);
            }
        }
    }

    // 2. Fetch sync batch in parallel within strict budget (e.g., 8 eps ~450-600ms)
    if (syncJobs.length > 0) {
        const syncPromise = runBoundedPool(syncJobs, 8, async (emb) => {
            const meta = await fetchVsmovEmbedMetadata(emb, Math.min(1250, budgetMs));
            if (meta) metaByEmbed.set(emb, meta);
            return { emb, meta };
        });
        const raced = await raceWithTimeout(syncPromise, budgetMs, (lateResults) => {
            if (Array.isArray(lateResults) && lateResults.some(r => r && r.meta && r.meta.ok)) {
                if (typeof onBackgroundDone === 'function') onBackgroundDone();
            }
        });
        if (!raced.timedOut && Array.isArray(raced.value)) {
            for (const r of raced.value) {
                if (r && r.emb && r.meta) metaByEmbed.set(r.emb, r.meta);
            }
        }
    }

    // 3. If any dubbed VSMov server's ep0 required signedMasterUrl (e.g. v1.streamvsmov.com), hydrate its remaining episodes too
    const signedDubJobs = [];
    for (const entry of vsmovEntries) {
        if (!entry.isDub) continue;
        const eps = entry.sv.server_data || [];
        const ep0Emb = String(eps[0]?.link_embed || '').trim();
        const ep0Meta = metaByEmbed.get(ep0Emb) || getLruEntry(vsmovEmbedMetaCache, ep0Emb);
        if (ep0Meta && ep0Meta.enableSignedUrl) {
            for (let eIdx = 1; eIdx < eps.length; eIdx++) {
                const emb = String(eps[eIdx]?.link_embed || '').trim();
                if (!VSMOV_VIDEO_EMBED_RE.test(emb)) continue;
                const cached = getLruEntry(vsmovEmbedMetaCache, emb);
                if (cached !== undefined) {
                    metaByEmbed.set(emb, cached);
                } else if (eIdx < syncEpisodeLimit) {
                    if (!signedDubJobs.includes(emb)) signedDubJobs.push(emb);
                } else if (!bgJobs.includes(emb)) {
                    bgJobs.push(emb);
                }
            }
        }
    }
    if (signedDubJobs.length > 0) {
        const dubSyncPromise = runBoundedPool(signedDubJobs, 8, async (emb) => {
            const meta = await fetchVsmovEmbedMetadata(emb, 1000);
            if (meta) metaByEmbed.set(emb, meta);
            return { emb, meta };
        });
        await raceWithTimeout(dubSyncPromise, 900, () => {
            if (typeof onBackgroundDone === 'function') onBackgroundDone();
        });
    }

    // 4. Kick off non-blocking background warming for episodes beyond syncEpisodeLimit (e.g. ep 13+)
    if (bgJobs.length > 0) {
        runBoundedPool(bgJobs, 6, (emb) => fetchVsmovEmbedMetadata(emb, 2200))
            .then(() => {
                if (typeof onBackgroundDone === 'function') onBackgroundDone();
            })
            .catch(() => {});
    }

    // 5. Apply extracted metadata & annotate server-level Vietsub verification status
    for (const entry of vsmovEntries) {
        const sv = entry.sv;
        const isDub = entry.isDub;
        let vttCount = 0;
        let hardsubCount = 0;
        let nonViOnlyCount = 0;
        let failedCount = 0;

        const nextData = (sv.server_data || []).map((ep) => {
            const emb = String(ep?.link_embed || '').trim();
            const meta = metaByEmbed.get(emb) || getLruEntry(vsmovEmbedMetaCache, emb) || null;
            const updated = applyVsmovMetaToEpisode(ep, meta, !isDub);
            if (!isDub && meta) {
                if (!meta.ok) {
                    failedCount++;
                } else if (meta.viSubtitles.length > 0) {
                    vttCount++;
                } else if (meta.hasHardsub) {
                    hardsubCount++;
                } else if (meta.allSubtitleCount > 0) {
                    nonViOnlyCount++;
                }
            }
            return updated;
        });

        let hasVietsub = false;
        let hasHardsub = false;
        let subtitleStatus = 'unverified';

        if (isDub) {
            hasVietsub = false;
            hasHardsub = false;
            subtitleStatus = 'dubbed';
        } else if (vttCount > 0 || nextData.some((ep) => Array.isArray(ep.subtitles) && ep.subtitles.some(isVietnameseSubtitleTrack))) {
            hasVietsub = true;
            hasHardsub = false;
            subtitleStatus = 'vtt';
        } else if (hardsubCount > 0 && nonViOnlyCount === 0) {
            hasVietsub = true;
            hasHardsub = true;
            subtitleStatus = 'hardsub';
        } else {
            hasVietsub = false;
            hasHardsub = false;
            subtitleStatus = 'unverified';
        }

        out[entry.idx] = {
            ...sv,
            has_vietsub: hasVietsub,
            has_hardsub: hasHardsub,
            subtitle_status: subtitleStatus,
            server_data: nextData
        };
    }

    return out;
}

function serverHasViSubtitles(sv) {
    return Boolean(
        sv &&
        Array.isArray(sv.server_data) &&
        sv.server_data.some((ep) => Array.isArray(ep?.subtitles) && ep.subtitles.some(isVietnameseSubtitleTrack))
    );
}

function isUnsubtitledVicdnServer(sv) {
    if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) return false;
    if (isDubbedOrVoiceoverServer(sv.server_name)) return false;
    if (serverHasViSubtitles(sv)) return false;
    const firstWithM3u8 = sv.server_data.find((ep) => ep && String(ep.link_m3u8 || '').trim());
    if (!firstWithM3u8) return false;
    const fam = streamRanker.getStreamCdnFamily(unwrapProxyTargetUrl(firstWithM3u8.link_m3u8));
    return fam === 'vicdn';
}

function annotateTvServerSubtitleMeta(sv) {
    if (!sv || typeof sv !== 'object') return sv;
    const isDub = isDubbedOrVoiceoverServer(sv.server_name);
    if (isDub) {
        return { ...sv, has_vietsub: false, has_hardsub: false, subtitle_status: 'dubbed' };
    }
    if (sv.subtitle_status === 'vtt' || sv.subtitle_status === 'hardsub' || sv.subtitle_status === 'unverified') {
        return {
            ...sv,
            has_vietsub: typeof sv.has_vietsub === 'boolean' ? sv.has_vietsub : (sv.subtitle_status === 'vtt' || sv.subtitle_status === 'hardsub'),
            has_hardsub: typeof sv.has_hardsub === 'boolean' ? sv.has_hardsub : (sv.subtitle_status === 'hardsub')
        };
    }
    if (serverHasViSubtitles(sv)) {
        return { ...sv, has_vietsub: true, has_hardsub: false, subtitle_status: 'vtt' };
    }
    if (isUnsubtitledVicdnServer(sv) || sv.is_bilingual) {
        return { ...sv, has_vietsub: false, has_hardsub: false, subtitle_status: 'unverified' };
    }
    // Standard Vietsub HLS / Custom R2 servers without external VTT carry burned-in Vietnamese subtitles
    return { ...sv, has_vietsub: true, has_hardsub: true, subtitle_status: 'hardsub' };
}

function getTvServerPriorityGroup(sv, allowBilingualAsPrimaryFallback = false) {
    if (!sv) return 4;
    const tier = classifyTvServerStreamTier(sv);
    const isDub = isDubbedOrVoiceoverServer(sv.server_name);

    // Tier 5/6 embed-only servers sit below working native HLS streams
    if (tier >= 5) {
        return tier === 5 ? 2 : 4;
    }

    if (sv.is_bilingual) {
        return (allowBilingualAsPrimaryFallback && sv.has_vietsub) ? 0 : 3;
    }
    if (isDub) return 1;
    if (sv.has_vietsub) return 0;
    return 2; // Unverified soft-sub stream (e.g. VSMov embed check failed or missing vi VTT)
}

function getTvServerSubOrder(sv) {
    const svName = String(sv?.server_name || '');
    const isDub = isDubbedOrVoiceoverServer(svName) ? 1 : 0;
    const firstWithM3u8 = sv?.server_data?.find(ep => ep && String(ep.link_m3u8 || '').trim());
    const realUrl = firstWithM3u8 ? unwrapProxyTargetUrl(firstWithM3u8.link_m3u8) : '';
    const family = realUrl ? streamRanker.getStreamCdnFamily(realUrl) : 'other';
    // Within Tier 1: VSMov HLS (16.4 MB/s) ahead of / alongside ViCDN CF Edge (2.1-7.6 MB/s), non-dubbed ahead of dubbed
    const familyRank = family === 'r2' ? 0 : (family === 'vsmov' ? 1 : (family === 'vicdn' ? 2 : 3));
    return isDub * 10 + familyRank;
}

function sortTvServersByStreamHealth(servers, { allowBilingualAsPrimaryFallback = false } = {}) {
    if (!Array.isArray(servers) || servers.length <= 1) return servers || [];
    return servers
        .map((sv, idx) => ({
            sv,
            idx,
            group: getTvServerPriorityGroup(sv, allowBilingualAsPrimaryFallback),
            tier: classifyTvServerStreamTier(sv),
            sub: getTvServerSubOrder(sv)
        }))
        .sort((a, b) => (a.group - b.group) || (a.tier - b.tier) || (a.sub - b.sub) || (a.idx - b.idx))
        .map((entry) => entry.sv);
}

function getPrimaryServerUnwrappedUrl(sv) {
    if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) return '';
    const first = sv.server_data[0] || {};
    const raw = String(first.link_m3u8 || first.link_embed || '').trim();
    return raw ? normalizeServerDedupUrl(raw) : '';
}

function serverHasSubtitles(sv) {
    return Boolean(sv && Array.isArray(sv.server_data) && sv.server_data.some(ep => Array.isArray(ep?.subtitles) && ep.subtitles.length > 0));
}

function classifyWhiteLabelTvServerBucket(sv, idx) {
    const rawName = String(sv?.server_name || '').trim();
    if (/l[oồ]ng\s*ti[eế]ng|\blt\b/i.test(rawName)) return 'long_tieng';
    if (/thuy[eế]t\s*minh|\btm\b|\bdub\b/i.test(rawName)) return 'thuyet_minh';
    if (Boolean(sv?.is_bilingual) || /song\s*ng[uữ]|bilingual/i.test(rawName)) return 'song_ngu';
    if (
        Boolean(sv?.is_custom) &&
        (
            /aphim\s*vip|vip\s*server/i.test(rawName) ||
            (idx === 0 && !/vietsub|link\s*ph[uụ]|d[uự]\s*ph[oò]ng/i.test(rawName))
        )
    ) {
        return 'aphim_vip';
    }
    return 'vietsub';
}

function formatWhiteLabelTvServerNames(servers) {
    if (!Array.isArray(servers) || servers.length === 0) return [];
    const buckets = servers.map((sv, idx) => classifyWhiteLabelTvServerBucket(sv, idx));
    const vipTotal = buckets.filter((b) => b === 'aphim_vip').length;

    const counters = {
        aphim_vip: 0,
        // When primary own VIP server occupies slot #1, secondary Vietsub backup links start at Vietsub #2
        vietsub: vipTotal > 0 ? vipTotal : 0,
        thuyet_minh: 0,
        long_tieng: 0,
        song_ngu: 0
    };

    const usedNames = new Set();
    return servers.map((sv, idx) => {
        const bucket = buckets[idx];
        counters[bucket] = (counters[bucket] || 0) + 1;
        const n = counters[bucket];
        let label = '';
        if (bucket === 'aphim_vip') {
            label = vipTotal === 1 ? 'APhim VIP' : `APhim VIP #${n}`;
        } else if (bucket === 'thuyet_minh') {
            label = `Thuyết minh #${n}`;
        } else if (bucket === 'long_tieng') {
            label = `Lồng tiếng #${n}`;
        } else if (bucket === 'song_ngu') {
            label = `Song ngữ #${n}`;
        } else {
            label = `Vietsub #${n}`;
        }

        let uniqueLabel = label;
        let bump = n;
        while (usedNames.has(uniqueLabel)) {
            bump += 1;
            uniqueLabel = label.replace(/#\d+$/, `#${bump}`);
            if (uniqueLabel === label) uniqueLabel = `${label} #${bump}`;
        }
        usedNames.add(uniqueLabel);

        return {
            ...sv,
            server_name: uniqueLabel
        };
    });
}

function assembleOrderedTvServers(customServers, upstreamServers, bilingualEntry) {
    const annotatedCustom = (Array.isArray(customServers) ? customServers : []).map(annotateTvServerSubtitleMeta);
    const annotatedUpstream = (Array.isArray(upstreamServers) ? upstreamServers : []).map(annotateTvServerSubtitleMeta);
    const annotatedBi = bilingualEntry ? annotateTvServerSubtitleMeta(bilingualEntry) : null;

    const regularCandidates = [...annotatedCustom, ...annotatedUpstream];
    const hasVerifiedVietsubHls = regularCandidates.some(
        (sv) => sv && !sv.is_bilingual && !isDubbedOrVoiceoverServer(sv.server_name) && sv.has_vietsub && classifyTvServerStreamTier(sv) <= 4
    );

    const biUrl = annotatedBi ? getPrimaryServerUnwrappedUrl(annotatedBi) : '';
    const biLen = annotatedBi?.server_data?.length || 0;
    const biHasSubs = serverHasSubtitles(annotatedBi);

    const workingPool = [];
    const blockedEmbeds = [];
    let includeBilingual = Boolean(annotatedBi && !hasVerifiedVietsubHls);

    for (const sv of regularCandidates) {
        if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) continue;

        // Drop unsubtitled clean ViCDN "Vietsub" streams whenever a real Vietsub HLS server exists
        if (hasVerifiedVietsubHls && isUnsubtitledVicdnServer(sv)) {
            continue;
        }

        // Drop redundant bilingual servers on TV when verified Vietsub HLS already exists
        if (hasVerifiedVietsubHls && sv.is_bilingual) {
            continue;
        }

        if (includeBilingual && sv.is_bilingual && biUrl && sv.server_data.length === biLen && getPrimaryServerUnwrappedUrl(sv) === biUrl) {
            if (serverHasSubtitles(sv) && !biHasSubs) {
                includeBilingual = false;
            } else {
                continue;
            }
        }

        const tier = classifyTvServerStreamTier(sv);
        if (tier >= 6) {
            blockedEmbeds.push(sv);
        } else {
            workingPool.push(sv);
        }
    }

    if (includeBilingual && annotatedBi) {
        const biTier = classifyTvServerStreamTier(annotatedBi);
        if (biTier >= 6) {
            blockedEmbeds.push(annotatedBi);
        } else {
            workingPool.push(annotatedBi);
        }
    }

    if (workingPool.length === 0) {
        return formatWhiteLabelTvServerNames(blockedEmbeds);
    }

    // Smart TV ordering:
    // Group 0: Verified Vietsub (R2 -> Verified VSMov -> Other HLS -> KKPhim -> OnCDN)
    // Group 1: Thuyết Minh / Lồng Tiếng (R2 -> VSMov -> KKPhim -> OnCDN)
    // Group 2: Unverified / Embed-only fallback
    // Group 3: Bilingual fallback (only when 0 verified Vietsub HLS servers exist)
    const sorted = sortTvServersByStreamHealth(workingPool, {
        allowBilingualAsPrimaryFallback: !hasVerifiedVietsubHls
    });
    return formatWhiteLabelTvServerNames(sorted);
}

function raceWithTimeout(promise, ms, onLateResolve) {
    let timer = null;
    let timedOut = false;
    const safePromise = Promise.resolve(promise).catch(() => null);
    const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => {
            timedOut = true;
            resolve(null);
        }, ms);
        if (typeof timer.unref === 'function') timer.unref();
    });
    return Promise.race([safePromise, timeoutPromise]).then((value) => {
        if (timer) clearTimeout(timer);
        if (timedOut && typeof onLateResolve === 'function') {
            safePromise.then(onLateResolve).catch(() => {});
        }
        return { value, timedOut };
    });
}

function normalizeSofaflixFastResult(raw) {
    if (!raw) return [];
    const list = Array.isArray(raw)
        ? raw
        : (Array.isArray(raw.servers) ? raw.servers : (Array.isArray(raw.episodes) ? raw.episodes : []));
    const out = [];
    for (const sv of list) {
        if (!sv || !Array.isArray(sv.server_data) || sv.server_data.length === 0) continue;
        const name = String(sv.server_name || 'VIP Fast')
            .replace(/\s*[•·|/-]\s*sofaflix\b/gi, '')
            .replace(/\s*\(\s*sofaflix\s*\)/gi, '')
            .replace(/\bsofaflix\b/gi, '')
            .replace(/\(\s+/g, '(')
            .replace(/\s+\)/g, ')')
            .replace(/\(\s*\)/g, '')
            .replace(/\s+/g, ' ')
            .trim() || 'VIP Fast';
        out.push({
            server_name: name,
            is_custom: Boolean(sv.is_custom),
            is_bilingual: Boolean(sv.is_bilingual) || /song\s*ng[uữ]/i.test(name),
            server_data: sv.server_data
        });
    }
    return streamRanker.enrichVsmovEpisodes(out);
}

async function resolveTvMoviePayload(rawSlug, querySlug, hiddenSetOrPromise, remoteCfgOrPromise, opts = {}) {
    // Step a: Inspect local RAM catalogs (customStreams, phim4k_catalog, bilingual_catalog, homeCache, seoCatalog)
    const localRecords = lookupLocalCatalogRecords(rawSlug, querySlug);
    let customItem = localRecords.find(r => r.source === 'custom')?.data || null;
    const localMetaList = localRecords.map(r => r.data);

    // Nếu local metadata gợi ý phim độc quyền / bản đẹp rạp mà customStreams RAM chưa có (VPS #2 sau admin add mới), đồng bộ DB ngay
    const looksCustomCinemaHint = !customItem && localMetaList.some((m) =>
        m && (
            m.is_custom === true ||
            /bản\s*đẹp\s*rạp|aphim\s*vip|r2/i.test(String(m.episode_current || m.quality || m.lang || ''))
        )
    );
    if (looksCustomCinemaHint) {
        await syncCustomStreamsOnMiss();
        const refreshedCustom = customStreams.getBySlug(rawSlug, true) || (querySlug !== rawSlug ? customStreams.getBySlug(querySlug, true) : null);
        if (refreshedCustom) {
            customItem = refreshedCustom;
            localMetaList.unshift(refreshedCustom);
        }
    }

    // Step b: Extract matched catalog slug, image-embedded alt slugs & title slug variants
    const { primarySlugs, catalogAltSlugs, imgAltSlugs, nameAltSlugs } = extractCandidateSlugs(rawSlug, querySlug, localMetaList);

    const kkHits = [];
    const opHits = [];
    const ncHits = [];
    const extraHits = [];
    const triedCdnSlugs = new Set();
    const triedDirectSlugs = new Set();
    const triedVsmovSlugs = new Set();
    let hadOutboundOverload = false;

    const recordCdnBatch = (slug, batch) => {
        triedDirectSlugs.add(slug);
        triedVsmovSlugs.add(slug);
        triedCdnSlugs.add(`kkphim:${slug}`);
        triedCdnSlugs.add(`ophim:${slug}`);
        triedCdnSlugs.add(`nguonc:${slug}`);
        triedCdnSlugs.add(`vsmov:${slug}`);
        if (batch?.overloaded) hadOutboundOverload = true;
        if (batch?.kk) kkHits.push(batch.kk);
        if (batch?.op) opHits.push(batch.op);
        if (batch?.nc) ncHits.push(batch.nc);
        if (batch?.vs) extraHits.push(batch.vs);
    };

    const countUpstreamEpisodes = () => {
        let total = 0;
        for (const h of [...kkHits, ...opHits, ...ncHits, ...extraHits]) {
            if (Array.isArray(h?.servers)) {
                for (const sv of h.servers) total += sv?.server_data?.length || 0;
            }
        }
        return total;
    };

    const hasGoodContent = () => {
        if (isMeaningfulText(customItem?.content, 30)) return true;
        for (const h of [...kkHits, ...opHits, ...ncHits, ...extraHits]) {
            if (isMeaningfulText(h?.movie?.content, 30)) return true;
        }
        return false;
    };

    const hasFastTier0Or1Server = () => {
        if (customItem && Array.isArray(customItem.episodes) && customItem.episodes.some(sv => Array.isArray(sv?.server_data) && sv.server_data.length > 0 && !isDubbedOrVoiceoverServer(sv.server_name))) {
            return true;
        }
        for (const h of [...kkHits, ...opHits, ...ncHits, ...extraHits]) {
            if (h?.isCustomSource && Array.isArray(h.servers) && h.servers.some(sv => !isDubbedOrVoiceoverServer(sv?.server_name))) return true;
            for (const sv of (h?.servers || [])) {
                if (!isDubbedOrVoiceoverServer(sv?.server_name) && classifyTvServerStreamTier(sv) <= 1) return true;
            }
        }
        return false;
    };

    // Step c (Wave 1): Parallel fetch across active CDNs (ophim/nguonc skipped in 0ms when circuit open)
    // Includes primarySlug + matched catalog/image altSlug (e.g. 'toi-ac-ngo-ngan' -> 'toi-ac-ngo-ngan-toi-pham-iq-thap')
    const wave1Slugs = [];
    for (const s of [...primarySlugs.slice(0, 1), ...catalogAltSlugs.slice(0, 1), ...imgAltSlugs.slice(0, 1)]) {
        if (s && !wave1Slugs.includes(s)) {
            wave1Slugs.push(s);
            if (wave1Slugs.length >= 2) break;
        }
    }
    if (wave1Slugs.length === 0) wave1Slugs.push(querySlug);

    const wave1Batches = await Promise.all(
        wave1Slugs.map(sl => fetchSlugAcrossCdns(sl, { kk: 3200, op: 2200, nc: 2400, vs: 2000 }))
    );
    wave1Slugs.forEach((sl, idx) => recordCdnBatch(sl, wave1Batches[idx]));

    // Step c2 (Wave 2 - Metadata/Episode Fallback): If still missing episodes OR rich content, probe remaining image/catalog/title slug candidates
    if (countUpstreamEpisodes() === 0 || !hasGoodContent()) {
        const wave2Slugs = [...catalogAltSlugs, ...imgAltSlugs, ...primarySlugs.slice(1), ...nameAltSlugs]
            .filter(s => s && !triedDirectSlugs.has(s))
            .slice(0, 2);

        if (wave2Slugs.length > 0) {
            const wave2Batches = await Promise.all(
                wave2Slugs.map(sl => fetchSlugAcrossCdns(sl, { kk: 2600, op: 2000, nc: 2200, vs: 1800 }))
            );
            wave2Slugs.forEach((sl, idx) => recordCdnBatch(sl, wave2Batches[idx]));
        }
    }

    // Step d (Wave 3): Fast parallel upstream search by origin_name and/or name if STILL missing episodes or content
    if (countUpstreamEpisodes() === 0 || !hasGoodContent()) {
        const searchClues = [
            ...localMetaList,
            ...kkHits.map(h => h.movie),
            ...opHits.map(h => h.movie),
            ...ncHits.map(h => h.movie)
        ].filter(Boolean);

        // If no local/upstream title existed at all, use cleaned slug text as search clue
        if (searchClues.length === 0) {
            searchClues.push({ name: rawSlug.replace(/[-_]+/g, ' ') });
        }

        const bestMatches = await searchUpstreamBestMatches(searchClues, triedCdnSlugs, 2400);
        if (bestMatches.length > 0) {
            const detailTasks = bestMatches.map(async (m) => {
                triedCdnSlugs.add(`${m.cdn}:${m.slug}`);
                if (m.cdn === 'kkphim') return { cdn: 'kkphim', hit: await fetchKkPhimDetail(m.slug, 2600).catch(() => null) };
                if (m.cdn === 'ophim') return { cdn: 'ophim', hit: await fetchOphimDetail(m.slug, 2200).catch(() => null) };
                if (m.cdn === 'nguonc') return { cdn: 'nguonc', hit: await fetchNguonCDetail(m.slug, 2400).catch(() => null) };
                return { cdn: m.cdn, hit: null };
            });

            const resolved = await Promise.allSettled(detailTasks);
            for (const r of resolved) {
                if (r.status !== 'fulfilled' || !r.value?.hit) continue;
                const { cdn, hit } = r.value;
                if (cdn === 'kkphim') kkHits.push(hit);
                else if (cdn === 'ophim') opHits.push(hit);
                else if (cdn === 'nguonc') ncHits.push(hit);
            }

            // If one CDN found a strong matched slug, also grab backup servers on that matched slug if still sparse
            const topMatchedSlug = bestMatches[0]?.slug;
            if (topMatchedSlug && countUpstreamEpisodes() === 0 && !triedDirectSlugs.has(topMatchedSlug)) {
                const extraBatch = await fetchSlugAcrossCdns(topMatchedSlug, { kk: 2400, op: 1800, nc: 2200, vs: 1800 });
                recordCdnBatch(topMatchedSlug, extraBatch);
            }
        }
    }

    // Step d2 (Wave 4): R2-Only / Merged Fallback — đảm bảo phim Custom R2 (vd: me-min) hoặc VSMov KHÔNG BAO GIỜ trả episodes: [] trên TV
    const hasCustomEpisodes = Boolean(customItem && Array.isArray(customItem.episodes) && customItem.episodes.length > 0);
    if (!hasCustomEpisodes && countUpstreamEpisodes() === 0) {
        if (!customItem) {
            await syncCustomStreamsOnMiss();
            const syncedCustom = customStreams.getBySlug(rawSlug, true) || (querySlug !== rawSlug ? customStreams.getBySlug(querySlug, true) : null);
            if (syncedCustom) {
                customItem = syncedCustom;
                localMetaList.unshift(syncedCustom);
            }
        }

        const stillNeedsFallback = !(customItem && Array.isArray(customItem.episodes) && customItem.episodes.length > 0) && countUpstreamEpisodes() === 0;
        if (stillNeedsFallback && !opts.isFallbackHop) {
            const fallbackSlug = querySlug || rawSlug;
            const mergedHit = await fetchPrimaryMergedMovieFallback(fallbackSlug, 3200, { isFallbackHop: Boolean(opts.isFallbackHop) }).catch(() => null);
            if (mergedHit) {
                extraHits.push(mergedHit);
            }
        }
    }

    const allMetaSources = [
        customItem,
        ...extraHits.filter(h => h.isCustomSource).map(h => h.movie),
        ...kkHits.map(h => h.movie),
        ...opHits.map(h => h.movie),
        ...ncHits.map(h => h.movie),
        ...extraHits.filter(h => !h.isCustomSource).map(h => h.movie),
        ...localMetaList.filter(m => m !== customItem)
    ].filter(Boolean);

    if (allMetaSources.length === 0) {
        if (hadOutboundOverload) {
            return { status: 'overloaded' };
        }
        return { status: 'not_found' };
    }

    let mergedMeta = mergeRichMovieSources(allMetaSources);
    const matchedCatalogSlug = localRecords.find(r => r.source === 'bilingual')?.data?.slug
        || localRecords.find(r => r.data?.slug)?.data?.slug
        || '';
    const resolvedUpstreamSlug = kkHits[0]?.slug || opHits[0]?.slug || ncHits[0]?.slug || extraHits[0]?.slug || matchedCatalogSlug || querySlug;

    // Resolve concurrent hiddenSet + remoteCfg promises before post-resolve gates and enrichment
    const [resolvedHiddenSet, resolvedRemoteCfg] = await Promise.all([
        Promise.resolve(hiddenSetOrPromise).catch(() => unionControlBlockedIntoSet()),
        Promise.resolve(remoteCfgOrPromise).catch(() => null)
    ]);
    const hiddenSet = resolvedHiddenSet || unionControlBlockedIntoSet();
    const remoteCfg = resolvedRemoteCfg || null;

    // Post-resolve DMCA & hidden guard in case alias resolved to a blocked canonical/upstream slug
    if (isSlugBlockedDmca(resolvedUpstreamSlug)) {
        return { status: 'dmca' };
    }
    if (
        isSlugHiddenControl(resolvedUpstreamSlug) ||
        hiddenSet.has(rawSlug) ||
        hiddenSet.has(querySlug) ||
        hiddenSet.has(resolvedUpstreamSlug)
    ) {
        return { status: 'hidden' };
    }

    // Step e (Parallel Enrichment Wave — strict 1500ms budget + background cache warm on timeout):
    // Runs concurrently:
    //  1) Hydrate VSMov soft-sub Vietsub VTT tracks & signedMasterUrl for Wave 1-4 VSMov hits
    //  2) Alt-slug VSMov probe (when no Tier 0/1 Vietsub server yet — fixes 'tantara' -> 'tantara-cham-ma-manh-liet')
    //  3) SofaFlix fast Tier-1 servers probe (VSMov / dubbed ViCDN when no Tier 0/1 Vietsub server yet)
    //  4) TMDB native w1280 HD backdrop (0ms if cached, strict 1500ms cap + background cache warm)
    // Note: Smart TV prioritizes fast, verified Vietsub servers FIRST and skips Song Ngữ lookup whenever
    //       >= 1 verified Vietsub HLS server is already available (bilingual runs ONLY as a fallback!).
    const ENRICH_BUDGET_MS = 1500;
    let detailCacheCommitted = false;
    let lateWarmBeforeCommit = false;
    const invalidateDetailCacheOnLateWarm = () => {
        if (!detailCacheCommitted) {
            lateWarmBeforeCommit = true;
            return;
        }
        tvMovieDetailCache.delete(rawSlug);
        if (querySlug !== rawSlug) tvMovieDetailCache.delete(querySlug);
    };

    const needFastDiscovery = !hasFastTier0Or1Server();
    let vsmovAltTargets = [];
    if (needFastDiscovery && !upstreamBreaker.isOpen('vsmov')) {
        const existingAltPool = [
            rawSlug,
            querySlug,
            resolvedUpstreamSlug,
            ...catalogAltSlugs,
            ...imgAltSlugs,
            ...nameAltSlugs,
            ...primarySlugs
        ].filter(Boolean);
        const derivedAltSlugs = streamRanker.buildAltSlugs({
            slug: querySlug || rawSlug,
            name: mergedMeta.name || '',
            originName: mergedMeta.origin_name || '',
            existingSlugs: existingAltPool
        });
        const seenAlt = new Set();
        for (const cand of [...derivedAltSlugs, resolvedUpstreamSlug, ...catalogAltSlugs, ...imgAltSlugs, ...nameAltSlugs]) {
            const clean = String(cand || '').toLowerCase().trim();
            if (!clean || clean.length < 2 || seenAlt.has(clean) || triedVsmovSlugs.has(clean)) continue;
            seenAlt.add(clean);
            vsmovAltTargets.push(clean);
            if (vsmovAltTargets.length >= 3) break;
        }
    }

    const biSet = getBilingualSlugSet();
    const matchedBiCatalogSlug = localRecords.find(r => r.source === 'bilingual')?.data?.slug || '';
    const isBi = biSet.has(rawSlug) ||
        biSet.has(querySlug) ||
        biSet.has(resolvedUpstreamSlug) ||
        Boolean(matchedBiCatalogSlug) ||
        bilingualService.isBilingualCandidate(querySlug, mergedMeta) ||
        Boolean(bilingualService.getBilingualCached(querySlug)) ||
        Boolean(resolvedUpstreamSlug !== querySlug && bilingualService.getBilingualCached(resolvedUpstreamSlug));

    const prelimEpCount = [...kkHits, ...opHits, ...ncHits, ...extraHits].reduce((max, h) => {
        for (const sv of (h?.servers || [])) {
            if (sv?.server_data?.length > max) max = sv.server_data.length;
        }
        return max;
    }, 0);

    const biLookupSlug = matchedBiCatalogSlug
        || ((biSet.has(resolvedUpstreamSlug) && !biSet.has(querySlug)) ? resolvedUpstreamSlug : querySlug);

    const tmdbProbeMovie = {
        slug: querySlug,
        resolved_slug: resolvedUpstreamSlug,
        name: mergedMeta.name || querySlug,
        origin_name: mergedMeta.origin_name || '',
        year: mergedMeta.year,
        type: mergedMeta.type || '',
        country: mergedMeta.country,
        backdrop_url: mergedMeta.backdropUrl
    };
    const cachedHdBackdrop = !remoteCfg?.pauseTvEnrichment ? getCachedTmdbBackdrop(tmdbProbeMovie) : null;

    // Collect Wave 1-4 VSMov servers for immediate parallel VTT + signedMasterUrl hydration
    const waveVsmovServers = [];
    for (const h of [...kkHits, ...opHits, ...ncHits, ...extraHits]) {
        if (Array.isArray(h?.servers)) {
            for (const sv of h.servers) {
                if (isVsmovServerWithVideoEmbed(sv)) waveVsmovServers.push(sv);
            }
        }
    }

    const waveVsmovHydrateTask = waveVsmovServers.length > 0
        ? hydrateVsmovServersForTv(waveVsmovServers, {
            syncEpisodeLimit: 12,
            budgetMs: 1300,
            onBackgroundDone: invalidateDetailCacheOnLateWarm
        }).catch(() => waveVsmovServers)
        : Promise.resolve([]);

    const vsmovAltTask = (needFastDiscovery && vsmovAltTargets.length > 0)
        ? (() => {
            vsmovAltTargets.forEach((sl) => triedVsmovSlugs.add(sl));
            const p = Promise.allSettled(
                vsmovAltTargets.map((sl) => fetchVsmovDetail(sl, ENRICH_BUDGET_MS))
            ).then((settled) =>
                settled
                    .filter((r) => r.status === 'fulfilled' && r.value && Array.isArray(r.value.servers) && r.value.servers.length > 0)
                    .map((r) => r.value)
            );
            return raceWithTimeout(p, ENRICH_BUDGET_MS, (lateHits) => {
                if (Array.isArray(lateHits) && lateHits.length > 0) {
                    invalidateDetailCacheOnLateWarm();
                }
            });
        })()
        : Promise.resolve({ value: [], timedOut: false });

    const sofaFastTask = (needFastDiscovery && typeof bilingualService.fetchSofaflixFastServers === 'function')
        ? (() => {
            const sofaSlug = matchedBiCatalogSlug || resolvedUpstreamSlug || querySlug || rawSlug;
            const p = Promise.resolve(
                bilingualService.fetchSofaflixFastServers(
                    sofaSlug,
                    mergedMeta.name || '',
                    mergedMeta.origin_name || ''
                )
            ).then((raw) => normalizeSofaflixFastResult(raw)).catch(() => []);
            return raceWithTimeout(p, ENRICH_BUDGET_MS, (lateServers) => {
                if (Array.isArray(lateServers) && lateServers.length > 0) {
                    invalidateDetailCacheOnLateWarm();
                }
            });
        })()
        : Promise.resolve({ value: [], timedOut: false });

    const tmdbBackdropTask = (!remoteCfg?.pauseTvEnrichment && cachedHdBackdrop === undefined)
        ? raceWithTimeout(
            Promise.resolve(resolveTmdbHdBackdrop(tmdbProbeMovie, { timeoutMs: 2400 })).catch(() => null),
            ENRICH_BUDGET_MS
        )
        : Promise.resolve({ value: cachedHdBackdrop || null, timedOut: false });

    const [hydratedWaveVsmov, vsmovAltRes, sofaFastRes, tmdbBackdropRes] = await Promise.all([
        waveVsmovHydrateTask,
        vsmovAltTask,
        sofaFastTask,
        tmdbBackdropTask
    ]);

    const hydratedWaveMap = new Map();
    waveVsmovServers.forEach((origSv, idx) => {
        if (hydratedWaveVsmov[idx]) hydratedWaveMap.set(origSv, hydratedWaveVsmov[idx]);
    });

    const vsmovAltHits = Array.isArray(vsmovAltRes?.value) ? vsmovAltRes.value : [];
    const newlyDiscoveredVsmov = [];
    for (const vh of vsmovAltHits) {
        extraHits.push(vh);
        if (vh?.movie) allMetaSources.push(vh.movie);
        if (Array.isArray(vh?.servers)) {
            for (const sv of vh.servers) {
                if (isVsmovServerWithVideoEmbed(sv)) newlyDiscoveredVsmov.push(sv);
            }
        }
    }
    if (vsmovAltHits.length > 0 && (!isMeaningfulText(mergedMeta.content, 30) || !mergedMeta.backdropUrl || !mergedMeta.time)) {
        mergedMeta = mergeRichMovieSources(allMetaSources);
    }

    const sofaFastServers = Array.isArray(sofaFastRes?.value) ? sofaFastRes.value : [];
    for (const sv of sofaFastServers) {
        if (isVsmovServerWithVideoEmbed(sv)) newlyDiscoveredVsmov.push(sv);
    }

    const hydratedNewMap = new Map();
    if (newlyDiscoveredVsmov.length > 0) {
        const hydratedNew = await hydrateVsmovServersForTv(newlyDiscoveredVsmov, {
            syncEpisodeLimit: 12,
            budgetMs: 1200,
            onBackgroundDone: invalidateDetailCacheOnLateWarm
        }).catch(() => newlyDiscoveredVsmov);
        newlyDiscoveredVsmov.forEach((origSv, idx) => {
            if (hydratedNew[idx]) hydratedNewMap.set(origSv, hydratedNew[idx]);
        });
    }

    // Collect all upstream servers, preserve VSMov VTT/signed hydration, deduplicate & annotate
    const rawUpstreamServers = [];
    for (const h of [...kkHits, ...opHits, ...ncHits, ...extraHits]) {
        if (Array.isArray(h?.servers)) {
            for (const sv of h.servers) {
                rawUpstreamServers.push(hydratedWaveMap.get(sv) || hydratedNewMap.get(sv) || sv);
            }
        }
    }
    for (const sv of sofaFastServers) {
        rawUpstreamServers.push(hydratedNewMap.get(sv) || sv);
    }
    const enrichedUpstreamServers = streamRanker.enrichVsmovEpisodes(rawUpstreamServers);
    const upstreamServers = dedupeUpstreamServers(enrichedUpstreamServers).map(annotateTvServerSubtitleMeta);

    const customServers = [];
    if (customItem && Array.isArray(customItem.episodes) && customItem.episodes.length > 0) {
        customItem.episodes.forEach((sv, idx) => {
            customServers.push(annotateTvServerSubtitleMeta({
                server_name: sv.server_name || (idx === 0 ? 'APhim VIP' : `Vietsub #${idx + 1}`),
                is_custom: true,
                is_bilingual: false,
                server_data: sv.server_data || []
            }));
        });
    }

    const hasVerifiedVietsubHls = [...customServers, ...upstreamServers].some(
        (sv) => sv && !sv.is_bilingual && !isDubbedOrVoiceoverServer(sv.server_name) && sv.has_vietsub && classifyTvServerStreamTier(sv) <= 4
    );

    // Smart TV Policy: Do NOT wait on or inject Song Ngữ when >= 1 verified Vietsub HLS server already exists!
    // Only fetch bilingual as a fallback when a movie has NO regular Vietsub HLS stream.
    let bilingualServer = null;
    if (!hasVerifiedVietsubHls && isBi) {
        const biRes = await (() => {
            const p = Promise.resolve(
                bilingualService.getBilingualServer(
                    biLookupSlug,
                    mergedMeta.name || '',
                    mergedMeta.origin_name || '',
                    mergedMeta.year,
                    mergedMeta.type || '',
                    prelimEpCount
                )
            ).catch(() => null);
            return raceWithTimeout(p, ENRICH_BUDGET_MS, (lateBi) => {
                if (lateBi && Array.isArray(lateBi.server_data) && lateBi.server_data.length > 0) {
                    invalidateDetailCacheOnLateWarm();
                }
            });
        })();
        bilingualServer = biRes?.value || null;
        try {
            if (bilingualServer && Array.isArray(bilingualServer.server_data) && bilingualServer.server_data.length > 0) {
                const needsStreamPatch = bilingualServer.server_data.some(ep =>
                    !ep.link_m3u8 ||
                    ep.link_m3u8.includes('chophim') ||
                    ep.link_m3u8.includes('stringdeptrai') ||
                    ep.link_m3u8.includes('/api/playback/manifest')
                );
                if (needsStreamPatch && upstreamServers.length > 0) {
                    bilingualService.attachWorkingStreamsToBilingual(bilingualServer, upstreamServers, true);
                }
            }
        } catch (biErr) {
            console.warn('[TV Detail] Bilingual stream patch warn:', biErr.message);
        }
    }

    // Step e2: Assemble Smart TV Vietsub-first ordered servers:
    // Group 0: Verified Vietsub (R2 -> Verified VSMov VTT/Hardsub -> Other HLS -> KKPhim -> OnCDN)
    // Group 1: Thuyết Minh / Lồng Tiếng (R2 -> VSMov -> KKPhim -> OnCDN)
    // Group 2: Unverified / Embed-only fallback
    // Group 3: Bilingual fallback (only if 0 verified Vietsub HLS servers existed)
    const bilingualEntry = (bilingualServer && Array.isArray(bilingualServer.server_data) && bilingualServer.server_data.length > 0)
        ? {
            server_name: bilingualServer.server_name || 'Song Ngữ (Việt - Anh)',
            is_custom: false,
            is_bilingual: true,
            server_data: bilingualServer.server_data
        }
        : null;

    const rawMergedServers = assembleOrderedTvServers(customServers, upstreamServers, bilingualEntry);
    const isCustomMerged = Boolean(customItem) || extraHits.some(h => h.isCustomSource);

    const fourKSet = load4kCatalog().slugSet;
    const is4k = Boolean(
        fourKSet.has(rawSlug) ||
        fourKSet.has(querySlug) ||
        fourKSet.has(resolvedUpstreamSlug) ||
        /\b4k\b/i.test(String(mergedMeta.quality || customItem?.quality || ''))
    );
    const hasBilingualServerInTv = rawMergedServers.some((sv) => Boolean(sv && sv.is_bilingual));
    const hasVietsubServerInTv = rawMergedServers.some((sv) => Boolean(sv && sv.has_vietsub && !sv.is_bilingual));
    const hasDubbedServerInTv = rawMergedServers.some((sv) => Boolean(sv && isDubbedOrVoiceoverServer(sv.server_name)));
    const isBilingual = hasBilingualServerInTv;

    let resolvedLang = String(mergedMeta.lang || '').replace(/\s+/g, ' ').trim();
    if (!isBilingual && /song\s*ng[uữ]|bilingual/i.test(resolvedLang)) {
        resolvedLang = hasVietsubServerInTv
            ? (hasDubbedServerInTv ? 'Vietsub + Thuyết Minh' : 'Vietsub')
            : 'Vietsub';
    }
    if (!resolvedLang) {
        resolvedLang = isBilingual
            ? 'Song Ngữ'
            : (hasVietsubServerInTv && hasDubbedServerInTv ? 'Vietsub + Thuyết Minh' : 'Vietsub');
    }

    const syncedEpMeta = syncTvMovieEpisodeMeta(mergedMeta, rawMergedServers);
    const firstServerCount = rawMergedServers[0]?.server_data?.length || 0;
    const normalizedMovie = {
        slug: querySlug,
        resolved_slug: resolvedUpstreamSlug,
        name: mergedMeta.name || querySlug,
        origin_name: mergedMeta.origin_name || '',
        thumb_url: mergedMeta.thumbUrl,
        poster_url: mergedMeta.posterUrl || mergedMeta.thumbUrl,
        backdrop_url: mergedMeta.backdropUrl,
        year: mergedMeta.year,
        quality: is4k ? '4K' : (mergedMeta.quality || 'FHD'),
        lang: resolvedLang,
        time: sanitizeTvMovieTime(mergedMeta.time),
        episode_current: syncedEpMeta.episode_current,
        episode_total: syncedEpMeta.episode_total,
        status: syncedEpMeta.status,
        type: mergedMeta.type || (firstServerCount > 1 ? 'series' : 'single'),
        content: mergedMeta.content || '',
        actor: mergedMeta.actor,
        director: mergedMeta.director,
        category: mergedMeta.category,
        country: mergedMeta.country,
        trailer_url: mergedMeta.trailer_url || '',
        rating: mergedMeta.rating,
        tmdb_rating: mergedMeta.rating,
        is_4k: is4k,
        is_bilingual: isBilingual,
        is_custom: isCustomMerged
    };

    const hdBackdropUrl = tmdbBackdropRes?.value || null;
    if (hdBackdropUrl) {
        normalizedMovie.hero_backdrop_url = hdBackdropUrl;
        normalizedMovie.backdrop_url = hdBackdropUrl;
    }

    // Overlay any VSMov ep 13+ metadata that finished background warming before setTvMovieCache commits
    const finalMergedServers = rawMergedServers.map((sv) => {
        if (!isVsmovServerWithVideoEmbed(sv)) return sv;
        const isDub = isDubbedOrVoiceoverServer(sv.server_name);
        let changed = false;
        const nextData = (sv.server_data || []).map((ep) => {
            const emb = String(ep?.link_embed || '').trim();
            if (!VSMOV_VIDEO_EMBED_RE.test(emb)) return ep;
            const warmMeta = getLruEntry(vsmovEmbedMetaCache, emb);
            if (!warmMeta || !warmMeta.ok) return ep;
            const updated = applyVsmovMetaToEpisode(ep, warmMeta, !isDub);
            if (updated !== ep) changed = true;
            return updated;
        });
        return changed ? { ...sv, server_data: nextData } : sv;
    });

    const related = pickRelatedMovies(querySlug, normalizedMovie.category, 12, [rawSlug, resolvedUpstreamSlug], hiddenSet);
    const cacheTtl = finalMergedServers.length > 0 ? TV_MOVIE_CACHE_TTL_MS : TV_MOVIE_EMPTY_CACHE_TTL_MS;
    const data = { movie: normalizedMovie, rawEpisodes: finalMergedServers, related };

    setTvMovieCache(rawSlug, data, cacheTtl);
    if (querySlug !== rawSlug) {
        setTvMovieCache(querySlug, data, cacheTtl);
    }
    detailCacheCommitted = true;
    if (lateWarmBeforeCommit) {
        // Invalidate if non-VSMov enrichment (e.g. alt-slug/sofaflix) resolved late before commit
        const hasPendingUnwarmedVsmov = finalMergedServers.some((sv) =>
            isVsmovServerWithVideoEmbed(sv) &&
            !isDubbedOrVoiceoverServer(sv.server_name) &&
            sv.subtitle_status === 'vtt' &&
            (sv.server_data || []).some((ep) => !Array.isArray(ep.subtitles) || ep.subtitles.length === 0)
        );
        if (hasPendingUnwarmedVsmov) {
            tvMovieDetailCache.delete(rawSlug);
            if (querySlug !== rawSlug) tvMovieDetailCache.delete(querySlug);
        }
    }

    return { status: 'ok', data };
}

router.get('/movie/:slug', tvCatalogLimiter, async (req, res) => {
    try {
        const rawSlug = String(req.params.slug || '').trim().toLowerCase();
        if (!rawSlug || rawSlug.length > 200 || /[^a-z0-9_-]/.test(rawSlug)) {
            return res.status(400).json({ success: false, message: 'Slug phim không hợp lệ.' });
        }

        const apiOrigin = getApiOrigin(req);
        let querySlug = rawSlug;
        try {
            const cSlug = bilingualService.getCanonicalSlug(rawSlug);
            if (cSlug) querySlug = cSlug;
        } catch (_) {}

        // P0-4 Synchronous 0ms DMCA & RAM Hidden-Movie Gate BEFORE reading cache or hitting upstreams
        if (isSlugBlockedDmca(rawSlug) || (querySlug !== rawSlug && isSlugBlockedDmca(querySlug))) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(451).json({
                success: false,
                code: 'DMCA_BLOCKED',
                message: 'Nội dung không khả dụng do yêu cầu bản quyền.'
            });
        }
        if (isSlugHiddenControl(rawSlug) || (querySlug !== rawSlug && isSlugHiddenControl(querySlug))) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(404).json({
                success: false,
                code: 'MOVIE_HIDDEN',
                message: 'Phim không tồn tại.'
            });
        }

        // Start getHiddenSlugSet() + getTvRemoteConfig() concurrently with metadata resolution
        const hiddenSetPromise = req._hiddenSlugPromise || getHiddenSlugSet();
        const remoteCfgPromise = req.tvRemoteConfig
            ? Promise.resolve(req.tvRemoteConfig)
            : tvFleet.getTvRemoteConfig().catch(() => null);

        // Fast path 1: 5-min RAM cache hit (<2ms when hiddenSet is warm)
        const cached = tvMovieDetailCache.get(rawSlug) || tvMovieDetailCache.get(querySlug);
        if (cached && (Date.now() - cached.ts < (cached.ttlMs || TV_MOVIE_CACHE_TTL_MS))) {
            const [hiddenSet, remoteCfg] = await Promise.all([hiddenSetPromise, remoteCfgPromise]);
            if (hiddenSet && (hiddenSet.has(rawSlug) || hiddenSet.has(querySlug))) {
                res.setHeader('Cache-Control', 'no-store');
                return res.status(404).json({
                    success: false,
                    code: 'MOVIE_HIDDEN',
                    message: 'Phim không tồn tại.'
                });
            }
            const detailCacheHeader = remoteCfg?.disableGuestTv
                ? 'private, no-store'
                : 'public, max-age=120, s-maxage=300, stale-while-revalidate=600';
            let cachedMovie = cached.data.movie;
            if (cachedMovie && !isTmdbHdBackdropUrl(cachedMovie.hero_backdrop_url)) {
                const cachedHd = getCachedTmdbBackdrop(cachedMovie);
                if (cachedHd) {
                    cachedMovie = applyTmdbHdBackdrop(cachedMovie, cachedHd);
                    cached.data.movie = cachedMovie;
                }
            }
            const hydratedEpisodes = normalizeEpisodeServers(cached.data.rawEpisodes, apiOrigin);
            const hydratedSubs = collectTopLevelSubtitles(hydratedEpisodes);
            res.setHeader('X-TV-Cache', 'HIT');
            res.setHeader('Cache-Control', detailCacheHeader);
            return res.json({
                success: true,
                movie: cachedMovie,
                episodes: hydratedEpisodes,
                subtitles: hydratedSubs,
                related: cached.data.related
            });
        }

        // Fast path 2: 10-min 404 negative-miss LRU cache (blocks repeated upstream storms on invalid slugs)
        const negHit = getLruEntry(tvMovieMissCache, rawSlug) || getLruEntry(tvMovieMissCache, querySlug);
        if (negHit) {
            const [hiddenSet, remoteCfg] = await Promise.all([hiddenSetPromise, remoteCfgPromise]);
            if (hiddenSet && (hiddenSet.has(rawSlug) || hiddenSet.has(querySlug))) {
                res.setHeader('Cache-Control', 'no-store');
                return res.status(404).json({
                    success: false,
                    code: 'MOVIE_HIDDEN',
                    message: 'Phim không tồn tại.'
                });
            }
            res.setHeader('X-TV-Cache', 'NEG-HIT');
            res.setHeader('Cache-Control', remoteCfg?.disableGuestTv ? 'private, no-store' : 'public, max-age=60');
            return res.status(404).json({
                success: false,
                message: 'Không tìm thấy thông tin phim.'
            });
        }

        // Single-flight deduplication per canonical slug (runs CONCURRENTLY with hiddenSet + remoteCfg!)
        const isFallbackHop = Boolean(req.headers['x-tv-fallback-hop']);
        const flightKey = querySlug || rawSlug;
        let inflight = tvMovieInFlight.get(flightKey);
        if (!inflight) {
            inflight = resolveTvMoviePayload(rawSlug, querySlug, hiddenSetPromise, remoteCfgPromise, { isFallbackHop })
                .finally(() => {
                    if (tvMovieInFlight.get(flightKey) === inflight) {
                        tvMovieInFlight.delete(flightKey);
                    }
                });
            tvMovieInFlight.set(flightKey, inflight);
        }

        const [hiddenSet, remoteCfg, result] = await Promise.all([hiddenSetPromise, remoteCfgPromise, inflight]);
        const detailCacheHeader = remoteCfg?.disableGuestTv
            ? 'private, no-store'
            : 'public, max-age=120, s-maxage=300, stale-while-revalidate=600';

        if (hiddenSet && (hiddenSet.has(rawSlug) || hiddenSet.has(querySlug))) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(404).json({
                success: false,
                code: 'MOVIE_HIDDEN',
                message: 'Phim không tồn tại.'
            });
        }

        if (!result || result.status === 'overloaded') {
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Retry-After', '10');
            return res.status(503).json({
                success: false,
                code: 'SERVER_OVERLOADED',
                message: 'Hệ thống đang tải cao, vui lòng thử lại sau ít giây.'
            });
        }

        if (result.status === 'dmca') {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(451).json({
                success: false,
                code: 'DMCA_BLOCKED',
                message: 'Nội dung không khả dụng do yêu cầu bản quyền.'
            });
        }

        if (result.status === 'hidden') {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(404).json({
                success: false,
                code: 'MOVIE_HIDDEN',
                message: 'Phim không tồn tại.'
            });
        }

        if (result.status === 'not_found' || !result.data) {
            setLruEntry(tvMovieMissCache, rawSlug, true, TV_MOVIE_MISS_CACHE_MAX, TV_MOVIE_MISS_TTL_MS);
            if (querySlug !== rawSlug) {
                setLruEntry(tvMovieMissCache, querySlug, true, TV_MOVIE_MISS_CACHE_MAX, TV_MOVIE_MISS_TTL_MS);
            }
            res.setHeader('X-TV-Cache', 'MISS-404');
            res.setHeader('Cache-Control', remoteCfg?.disableGuestTv ? 'private, no-store' : 'public, max-age=60');
            return res.status(404).json({
                success: false,
                message: 'Không tìm thấy thông tin phim.'
            });
        }

        const hydratedEpisodes = normalizeEpisodeServers(result.data.rawEpisodes, apiOrigin);
        const subtitles = collectTopLevelSubtitles(hydratedEpisodes);

        res.setHeader('X-TV-Cache', 'MISS');
        res.setHeader('Cache-Control', detailCacheHeader);
        return res.json({
            success: true,
            movie: result.data.movie,
            episodes: hydratedEpisodes,
            subtitles,
            related: result.data.related
        });
    } catch (err) {
        console.error('[TV Movie Detail]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi tải chi tiết phim.'
        });
    }
});

router.get('/vsmov-subtitles', tvCatalogLimiter, async (req, res) => {
    try {
        const embedUrl = String(req.query.embed || '').trim();
        if (!VSMOV_VIDEO_EMBED_RE.test(embedUrl)) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(400).json({
                success: false,
                message: 'URL phụ đề không hợp lệ.'
            });
        }
        const apiOrigin = getApiOrigin(req);
        const meta = await fetchVsmovEmbedMetadata(embedUrl, 2500);
        const subtitles = normalizeSubtitleTracks(meta?.viSubtitles || [], apiOrigin);
        const signedM3u8 = (meta?.enableSignedUrl && meta?.signedMasterUrl) ? meta.signedMasterUrl : '';
        if (signedM3u8) trustMediaUrlOrProxyTarget(signedM3u8);
        res.setHeader(
            'Cache-Control',
            meta?.ok ? (meta.enableSignedUrl ? 'public, max-age=300' : 'public, max-age=3600') : 'no-store'
        );
        return res.json({
            success: Boolean(meta?.ok),
            subtitles,
            link_m3u8: signedM3u8,
            has_hardsub: Boolean(meta?.hasHardsub),
            has_vietsub: Boolean(subtitles.length > 0 || meta?.hasHardsub)
        });
    } catch (err) {
        console.error('[TV VSMov Subtitles]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            subtitles: [],
            link_m3u8: '',
            has_hardsub: false,
            has_vietsub: false
        });
    }
});

function collectTopLevelSubtitles(episodes) {
    const firstServer = Array.isArray(episodes) && episodes.length > 0 ? episodes[0] : null;
    if (!firstServer || firstServer.has_hardsub || isDubbedOrVoiceoverServer(firstServer.server_name)) {
        return [];
    }
    const tracks = [];
    const seen = new Set();
    const firstWithSub = (firstServer.server_data || []).find(ep => Array.isArray(ep.subtitles) && ep.subtitles.length > 0);
    if (!firstWithSub) return tracks;
    for (const sub of firstWithSub.subtitles) {
        const key = `${sub.language}|${sub.url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        tracks.push(sub);
    }
    return tracks;
}

// ==========================================
// 6. TV BROWSE (Categories + Country + Genre/Year + Pagination)
// ==========================================
const BROWSE_TITLES = {
    'phim-moi': 'Phim Mới Cập Nhật',
    'phim-bo': 'Phim Bộ',
    'phim-le': 'Phim Lẻ',
    'hoat-hinh': 'Hoạt Hình & Anime',
    'chieu-rap': 'Phim Chiếu Rạp',
    'phim-4k': 'Phim 4K Siêu Nét',
    'song-ngu': 'Phim Song Ngữ',
    'quoc-gia': 'Phim Quốc Gia'
};

const COUNTRY_TITLES = {
    'han-quoc': 'Phim Hàn Quốc',
    'trung-quoc': 'Phim Trung Quốc',
    'au-my': 'Phim Âu Mỹ',
    'viet-nam': 'Phim Việt Nam',
    'nhat-ban': 'Phim Nhật Bản',
    'thai-lan': 'Phim Thái Lan',
    'hong-kong': 'Phim Hồng Kông',
    'dai-loan': 'Phim Đài Loan',
    'an-do': 'Phim Ấn Độ',
    'anh': 'Phim Anh',
    'phap': 'Phim Pháp'
};

const TV_BROWSE_TTL_MS = 90 * 1000;
const TV_BROWSE_CACHE_MAX = 200;
const tvBrowseCache = new Map();

function setTvBrowseCache(key, data) {
    if (tvBrowseCache.has(key)) tvBrowseCache.delete(key);
    else if (tvBrowseCache.size >= TV_BROWSE_CACHE_MAX) {
        const oldest = tvBrowseCache.keys().next().value;
        if (oldest !== undefined) tvBrowseCache.delete(oldest);
    }
    tvBrowseCache.set(key, { data, ts: Date.now() });
}

router.get('/browse', tvCatalogLimiter, async (req, res) => {
    try {
        const browseCacheHeader = req.tvRemoteConfig?.disableGuestTv
            ? 'private, no-store'
            : 'public, max-age=60, s-maxage=90, stale-while-revalidate=300';
        const rawCat = String(req.query.category || '').toLowerCase().trim();
        const genre = String(req.query.genre || '').toLowerCase().trim().replace(/[^a-z0-9-]/g, '');
        let country = String(req.query.country || '').toLowerCase().trim().replace(/[^a-z0-9-]/g, '');
        const year = String(req.query.year || '').trim().replace(/[^0-9]/g, '').slice(0, 4);
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.max(1, Math.min(48, parseInt(req.query.limit, 10) || 24));

        // Allow passing country slug either as ?country=han-quoc OR ?category=han-quoc
        let category = 'phim-moi';
        if (!country && COUNTRY_TITLES[rawCat]) {
            country = rawCat;
            category = 'quoc-gia';
        } else if (country && (!rawCat || rawCat === 'quoc-gia' || rawCat === 'phim-moi')) {
            category = 'quoc-gia';
        } else if (BROWSE_TITLES[rawCat]) {
            category = rawCat;
        }

        const cacheKey = `${category}|${genre}|${country}|${year}|${page}|${limit}`;
        const cached = tvBrowseCache.get(cacheKey);
        if (cached && (Date.now() - cached.ts < TV_BROWSE_TTL_MS)) {
            res.setHeader('X-TV-Cache', 'HIT');
            res.setHeader('Cache-Control', browseCacheHeader);
            return res.json(cached.data);
        }

        const hiddenSet = await getHiddenSlugSet();
        let title = BROWSE_TITLES[category] || 'Danh Sách Phim';
        if (country) {
            const countryLabel = COUNTRY_TITLES[country] || '';
            if (category === 'quoc-gia' || category === 'phim-moi') {
                title = countryLabel || 'Phim Quốc Gia';
            } else if (countryLabel) {
                title = `${BROWSE_TITLES[category]} ${countryLabel.replace(/^Phim\s+/i, '')}`;
            }
        }

        let items = [];
        let total = 0;
        let totalPages = 1;

        if (category === 'phim-4k') {
            let pool = (load4kCatalog().items || [])
                .map(m => normalizeTvMovieItem(m, { force4k: true }))
                .filter(m => m && !hiddenSet.has(m.slug));
            if (year) {
                pool = pool.filter(m => String(m.year || '') === year);
            }
            total = pool.length;
            totalPages = Math.max(1, Math.ceil(total / limit));
            const start = (page - 1) * limit;
            items = pool.slice(start, start + limit);
        } else if (category === 'song-ngu') {
            let pool = loadBilingualCatalogLocal();
            if (!pool || pool.length === 0) {
                const biPage = await bilingualService.fetchBilingualMoviesPage(page);
                pool = biPage?.items || [];
                total = biPage?.pagination?.totalItems || pool.length;
                totalPages = biPage?.pagination?.totalPages || 1;
                items = dedupeAndFilterItems(
                    pool.map(m => normalizeTvMovieItem(m, { forceBilingual: true })),
                    hiddenSet,
                    limit
                );
            } else {
                let mapped = pool
                    .map(m => normalizeTvMovieItem(m, { forceBilingual: true }))
                    .filter(m => m && !hiddenSet.has(m.slug));
                if (year) {
                    mapped = mapped.filter(m => String(m.year || '') === year);
                }
                total = mapped.length;
                totalPages = Math.max(1, Math.ceil(total / limit));
                const start = (page - 1) * limit;
                items = mapped.slice(start, start + limit);
            }
        } else {
            // PhimAPI categories & countries (quoc-gia, phim-moi, phim-bo, phim-le, hoat-hinh, chieu-rap)
            const qs = new URLSearchParams();
            qs.set('page', String(page));
            qs.set('limit', String(limit));
            if (genre) qs.set('category', genre);
            if (country) qs.set('country', country);
            if (year) qs.set('year', year);

            let apiPath = '';
            if (category === 'quoc-gia' && country) {
                qs.delete('country');
                apiPath = `/v1/api/quoc-gia/${country}?${qs.toString()}`;
            } else if (category === 'phim-moi') {
                if (genre) {
                    qs.delete('category');
                    apiPath = `/v1/api/the-loai/${genre}?${qs.toString()}`;
                } else if (country) {
                    qs.delete('country');
                    apiPath = `/v1/api/quoc-gia/${country}?${qs.toString()}`;
                } else if (year) {
                    qs.delete('year');
                    apiPath = `/v1/api/nam/${year}?${qs.toString()}`;
                } else {
                    apiPath = `/danh-sach/phim-moi-cap-nhat?page=${page}`;
                }
            } else if (category === 'chieu-rap') {
                apiPath = `/v1/api/danh-sach/phim-chieu-rap?${qs.toString()}`;
            } else {
                apiPath = `/v1/api/danh-sach/${category}?${qs.toString()}`;
            }

            let upstreamData = await safePhimApiList(apiPath, 4500);
            let rawItems = extractPhimApiItems(upstreamData);

            // Use upstream Vietnamese country title if custom slug wasn't in COUNTRY_TITLES
            if (country && !COUNTRY_TITLES[country] && upstreamData?.data?.titlePage) {
                title = `Phim ${String(upstreamData.data.titlePage).trim()}`;
            }

            // Fallback cho chieu-rap nếu PhimAPI chưa trả danh sách phim-chieu-rap
            if (category === 'chieu-rap' && rawItems.length === 0) {
                upstreamData = await safePhimApiList(`/v1/api/danh-sach/phim-le?${qs.toString()}`, 4000);
                rawItems = extractPhimApiItems(upstreamData);
            }

            // Ghép phim R2 / Custom Chiếu Rạp lên đầu trang 1 mục Chiếu Rạp
            if (category === 'chieu-rap' && page === 1 && !genre && !country) {
                let customList = customStreams.getAll(true) || [];
                if (year) customList = customList.filter(c => String(c.year || '') === year);
                rawItems = [...customList, ...rawItems];
            }

            items = dedupeAndFilterItems(rawItems, hiddenSet, limit);

            const pag = upstreamData?.data?.params?.pagination || upstreamData?.pagination || {};
            total = Number(pag.totalItems || 0) || items.length;
            totalPages = Number(pag.totalPages || 0) || Math.max(1, Math.ceil(total / limit));
        }

        const payload = {
            success: true,
            title,
            category,
            country,
            items,
            page,
            totalPages,
            total
        };

        if (items.length > 0) {
            setTvBrowseCache(cacheKey, payload);
        }
        res.setHeader('X-TV-Cache', 'MISS');
        res.setHeader('Cache-Control', browseCacheHeader);
        return res.json(payload);
    } catch (err) {
        console.error('[TV Browse]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            title: 'Danh Sách Phim',
            items: [],
            page: 1,
            totalPages: 1,
            total: 0,
            message: 'Không thể tải danh sách phim.'
        });
    }
});

// ==========================================
// 6. TV SEARCH (RAM Catalogs + PhimAPI + SEO Fallback)
// ==========================================
const TV_SEARCH_TTL_MS = 2 * 60 * 1000;
const TV_SEARCH_CACHE_MAX = 300;
const tvSearchCache = new Map();

let _fastSeoSearchIndex = null;
let _fastSeoSourceRef = null;
let _fastSeoSourceLen = 0;

function getFastSeoSearchIndex() {
    const raw = getLocalSeoCatalog();
    if (_fastSeoSearchIndex && _fastSeoSourceRef === raw && _fastSeoSourceLen === raw.length) {
        return _fastSeoSearchIndex;
    }
    const indexed = new Array(raw.length);
    let count = 0;
    for (let i = 0; i < raw.length; i++) {
        const m = raw[i];
        if (!m || !m.slug || !m.name) continue;
        const normName = m.normName || normalizeSearchText(m.name);
        const normOrigin = m.normOrigin || normalizeSearchText(m.origin_name || '');
        const normSlug = m.normSlug || normalizeSearchText(String(m.slug).replace(/-/g, ' '));
        const yearNum = parseYear(m.year || m.updated_at) || 0;
        indexed[count++] = {
            raw: m,
            normName,
            normOrigin,
            normSlug,
            paddedName: ` ${normName}`,
            paddedOrigin: normOrigin ? ` ${normOrigin}` : '',
            yearNum
        };
    }
    indexed.length = count;
    _fastSeoSearchIndex = indexed;
    _fastSeoSourceRef = raw;
    _fastSeoSourceLen = raw.length;
    return indexed;
}

function setTvSearchCache(key, data) {
    if (tvSearchCache.has(key)) tvSearchCache.delete(key);
    else if (tvSearchCache.size >= TV_SEARCH_CACHE_MAX) {
        const oldest = tvSearchCache.keys().next().value;
        if (oldest !== undefined) tvSearchCache.delete(oldest);
    }
    tvSearchCache.set(key, { data, ts: Date.now() });
}

function scoreMovieSearchMatch(nName, nOrigin, nSlug, paddedName, paddedOrigin, normQ, tokens) {
    if (nName === normQ || (nOrigin && nOrigin === normQ)) return 120;
    if (nName.startsWith(normQ) || (nOrigin && nOrigin.startsWith(normQ))) return 102;
    const spacedQ = ` ${normQ}`;
    if (paddedName.includes(spacedQ) || (paddedOrigin && paddedOrigin.includes(spacedQ))) return 88;
    if (tokens.length >= 2) {
        let allWordStartName = true;
        let allInName = true;
        let allInAny = true;
        for (let t = 0; t < tokens.length; t++) {
            const tok = tokens[t];
            const wordStart = paddedName.includes(` ${tok}`) || (paddedOrigin && paddedOrigin.includes(` ${tok}`));
            if (!wordStart) allWordStartName = false;
            const inName = nName.includes(tok);
            if (!inName) allInName = false;
            if (!inName && !(nOrigin && nOrigin.includes(tok)) && !nSlug.includes(tok)) {
                allInAny = false;
                break;
            }
        }
        if (allWordStartName) return 72;
        if (allInName) return 58;
        if (allInAny) return 48;
    }
    if (normQ.length >= 2 && (nName.includes(normQ) || (nOrigin && nOrigin.includes(normQ)) || nSlug.includes(normQ))) {
        return 38;
    }
    return 0;
}

function collectScoredPoolMatches(pool, normQ, tokens, targetArr, opts = {}) {
    if (!normQ || !Array.isArray(pool) || pool.length === 0) return;
    const boost = opts.boost || 0;
    for (let i = 0; i < pool.length; i++) {
        const m = pool[i];
        if (!m || !m.slug) continue;
        const nName = m.normName || normalizeSearchText(m.name || '');
        const nOrigin = m.normOrigin || normalizeSearchText(m.origin_name || '');
        const nSlug = m.normSlug || normalizeSearchText(String(m.slug).replace(/-/g, ' '));
        const score = scoreMovieSearchMatch(
            nName,
            nOrigin,
            nSlug,
            ` ${nName}`,
            nOrigin ? ` ${nOrigin}` : '',
            normQ,
            tokens
        );
        if (score > 0) {
            targetArr.push({
                score: score + boost,
                yearNum: parseYear(m.year || m.updated_at) || 0,
                movie: m,
                opts
            });
        }
    }
}

function collectScoredSeoMatches(normQ, tokens, targetArr, limit) {
    if (!normQ) return;
    const index = getFastSeoSearchIndex();
    if (!index || index.length === 0) return;
    const maxEarlyHits = Math.max(limit * 4, 80);
    let prefixHits = 0;

    for (let i = 0; i < index.length; i++) {
        const entry = index[i];
        const score = scoreMovieSearchMatch(
            entry.normName,
            entry.normOrigin,
            entry.normSlug,
            entry.paddedName,
            entry.paddedOrigin,
            normQ,
            tokens
        );
        if (score > 0) {
            targetArr.push({ score, yearNum: entry.yearNum, movie: entry.raw, opts: null });
            if (normQ.length === 1 && score >= 100) {
                prefixHits += 1;
                if (prefixHits >= maxEarlyHits) break;
            }
        }
    }
}

// Pre-warm 27k RAM search index quietly 2.5s after module load via async fs.promises so even the 1st keystroke is <15ms
setTimeout(() => {
    refreshLocalSeoCatalogAsync()
        .then(() => { try { getFastSeoSearchIndex(); } catch (_) {} })
        .catch(() => {});
}, 2500).unref();

router.get('/search', tvSearchLimiter, async (req, res) => {
    try {
        const searchCacheHeader = req.tvRemoteConfig?.disableGuestTv
            ? 'private, no-store'
            : 'public, max-age=30, s-maxage=90';
        const q = String(req.query.q || req.query.keyword || '').trim();
        const limit = Math.max(1, Math.min(48, parseInt(req.query.limit, 10) || 24));

        if (!q) {
            res.setHeader('Cache-Control', req.tvRemoteConfig?.disableGuestTv ? 'private, no-store' : 'public, max-age=60');
            return res.json({ success: true, q: '', items: [], suggestions: [], total: 0 });
        }

        const normQ = normalizeSearchText(q);
        const cacheKey = `${normQ}|${limit}`;
        const cached = tvSearchCache.get(cacheKey);
        if (cached && (Date.now() - cached.ts < TV_SEARCH_TTL_MS)) {
            res.setHeader('X-TV-Cache', 'HIT');
            res.setHeader('Cache-Control', searchCacheHeader);
            return res.json(cached.data);
        }

        const hiddenSetPromise = req._hiddenSlugPromise || getHiddenSlugSet();
        const tokens = normQ.split(' ').filter(Boolean);
        const scoredCandidates = [];

        // 1. Custom R2 / VIP streams (0ms RAM)
        try {
            const customHits = customStreams.searchStreams(q, true) || [];
            for (const m of customHits) {
                scoredCandidates.push({ score: 112, yearNum: parseYear(m.year) || 2026, movie: m, opts: null });
            }
        } catch (_) {}

        // 2. 4K catalog (0ms RAM)
        collectScoredPoolMatches(load4kCatalog().items, normQ, tokens, scoredCandidates, { force4k: true, boost: 5 });

        // 3. Bilingual catalog (0ms RAM)
        collectScoredPoolMatches(loadBilingualCatalogLocal(), normQ, tokens, scoredCandidates, { forceBilingual: true, boost: 4 });

        // 4. Pre-indexed 27,700+ Local SEO Catalog RAM (~2-5ms instant search!)
        collectScoredSeoMatches(normQ, tokens, scoredCandidates, limit);

        // Global relevance sort across ALL catalogs (exact/startsWith ALWAYS wins over scattered token match!)
        scoredCandidates.sort((a, b) => (b.score - a.score) || (b.yearNum - a.yearNum));

        const combined = [];
        const takeCap = Math.min(scoredCandidates.length, limit * 2);
        for (let i = 0; i < takeCap; i++) {
            const c = scoredCandidates[i];
            const normItem = normalizeTvMovieItem(c.movie, c.opts || {});
            if (normItem) combined.push(normItem);
        }

        const hiddenSet = (await hiddenSetPromise) || unionControlBlockedIntoSet();
        let dedupedLocal = dedupeAndFilterItems(combined, hiddenSet, limit);
        const topScore = scoredCandidates.length > 0 ? scoredCandidates[0].score : 0;

        // 5. Upstream PhimAPI search via dedicated lightweight search outbound lane (decoupled from MAX_TV_OUTBOUND movie detail fanout)
        const shouldQueryUpstream = !req.tvServerOverloaded && normQ.length >= 3 && (dedupedLocal.length < 8 || topScore < 72);
        if (shouldQueryUpstream) {
            try {
                const apiRes = await withTvSearchOutboundLimit(() => tvAxios.get(
                    `https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(q)}&limit=${limit}&page=1`,
                    {
                        timeout: 1200,
                        headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0' }
                    }
                ));
                const apiItems = apiRes.data?.data?.items || apiRes.data?.items || [];
                if (Array.isArray(apiItems) && apiItems.length > 0) {
                    const upstreamScored = [];
                    collectScoredPoolMatches(apiItems, normQ, tokens, upstreamScored, { boost: 2 });
                    const mergedAll = [...scoredCandidates.slice(0, takeCap), ...upstreamScored];
                    mergedAll.sort((a, b) => (b.score - a.score) || (b.yearNum - a.yearNum));
                    const mergedItems = [];
                    for (let i = 0; i < Math.min(mergedAll.length, limit * 2); i++) {
                        const ni = normalizeTvMovieItem(mergedAll[i].movie, mergedAll[i].opts || {});
                        if (ni) mergedItems.push(ni);
                    }
                    dedupedLocal = dedupeAndFilterItems(mergedItems, hiddenSet, limit);
                }
            } catch (_) {}
        }

        const items = dedupedLocal;
        const suggestionSet = new Set();
        const suggestions = [];
        for (let i = 0; i < items.length && suggestions.length < 5; i++) {
            const name = String(items[i]?.name || '').trim();
            const key = normalizeSearchText(name);
            if (name && key && key !== normQ && !suggestionSet.has(key)) {
                suggestionSet.add(key);
                suggestions.push(name);
            }
        }

        const payload = {
            success: true,
            q,
            items,
            suggestions,
            total: items.length
        };

        if (items.length > 0) {
            setTvSearchCache(cacheKey, payload);
        }
        res.setHeader('X-TV-Cache', shouldQueryUpstream ? 'UPSTREAM' : (req.tvServerOverloaded ? 'RAM-SHED' : 'RAM-FAST'));
        res.setHeader('Cache-Control', searchCacheHeader);
        return res.json(payload);
    } catch (err) {
        console.error('[TV Search]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            q: String(req.query.q || ''),
            items: [],
            suggestions: [],
            total: 0,
            message: 'Lỗi server khi tìm kiếm phim.'
        });
    }
});

// ==========================================
// 7. TV ACCOUNT PROFILE + HISTORY + FAVORITES (requireAuth)
// ==========================================
function lookupMovieMetaFromRam(slug, historyList = []) {
    const clean = String(slug || '').toLowerCase().trim();
    if (!clean) return null;

    const custom = customStreams.getBySlug(clean, true);
    if (custom) return normalizeTvMovieItem(custom);

    const k4 = load4kCatalog().items.find(m => m && m.slug === clean);
    if (k4) return normalizeTvMovieItem(k4, { force4k: true });

    const bi = loadBilingualCatalogLocal().find(m => m && m.slug === clean);
    if (bi) return normalizeTvMovieItem(bi, { forceBilingual: true });

    const fromHist = (historyList || []).find(h => h && String(h.slug).toLowerCase() === clean);
    if (fromHist) {
        return normalizeTvMovieItem({
            slug: clean,
            name: fromHist.name || clean,
            thumb_url: fromHist.thumb_url || fromHist.poster_url || '',
            poster_url: fromHist.poster_url || fromHist.thumb_url || ''
        });
    }

    const seoItem = getLocalSeoCatalog().find(m => m && m.slug === clean);
    if (seoItem) return normalizeTvMovieItem(seoItem);

    return normalizeTvMovieItem({ slug: clean, name: clean.replace(/-/g, ' ') });
}

function toTimestampMs(val) {
    if (!val) return 0;
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    const ms = new Date(val).getTime();
    return Number.isFinite(ms) ? ms : 0;
}

function extractEpisodeFields(item) {
    let episode = '';
    let episodeName = String(item?.episode_name || '').trim();
    if (item?.episodeSlug && typeof item.episodeSlug === 'string') {
        episode = item.episodeSlug.trim();
    }
    if (item?.episode && typeof item.episode === 'object') {
        if (!episode) {
            episode = String(item.episode.slug || item.episode.episode || item.episode.name || '').trim();
        }
        if (!episodeName) {
            episodeName = String(item.episode.name || item.episode.episode || '').trim();
        }
    } else if (item?.episode != null && String(item.episode).trim() !== '') {
        const epStr = String(item.episode).trim();
        if (!episode) {
            episode = epStr;
        } else if (!episodeName && epStr !== episode) {
            episodeName = epStr;
        }
    }
    return { episode, episode_name: episodeName };
}

function normalizeHistoryCandidate(item, forcedSlug = '') {
    if (!item || typeof item !== 'object') return null;
    const slug = String(forcedSlug || item.slug || '').trim().toLowerCase();
    if (!slug) return null;

    const rawProg = Number(item.progress_seconds ?? item.currentTime ?? 0);
    const progress_seconds = Number.isFinite(rawProg) ? Math.max(0, Math.floor(rawProg)) : 0;

    const rawDur = Number(item.duration_seconds ?? item.duration ?? 0);
    const duration_seconds = Number.isFinite(rawDur) ? Math.max(0, Math.floor(rawDur)) : 0;

    const rawPct = Number(item.progress_percent ?? item.percentage ?? 0);
    const progress_percent = duration_seconds > 0
        ? Math.min(100, Math.round((progress_seconds / duration_seconds) * 100))
        : (Number.isFinite(rawPct) ? Math.min(100, Math.max(0, Math.round(rawPct))) : 0);

    const { episode, episode_name } = extractEpisodeFields(item);
    const rawWatchedAt = item.watched_at || item.watchedAt || item.updatedAt || null;
    const watchedTs = toTimestampMs(rawWatchedAt);
    const watched_at = watchedTs > 0 ? new Date(watchedTs).toISOString() : null;

    const rawName = String(item.name || item.title || '').trim();
    const name = rawName && rawName.toLowerCase() !== slug ? rawName : '';

    return {
        slug,
        name,
        thumb_url: normalizeTvImageUrl(item.thumb_url || item.thumb || ''),
        poster_url: normalizeTvImageUrl(item.poster_url || item.poster || ''),
        episode,
        episode_name,
        server_name: String(item.server_name || '').trim(),
        watched_at,
        watchedTs,
        progress_seconds,
        duration_seconds,
        progress_percent,
        year: parseYear(item.year)
    };
}

function mergeTwoHistoryCandidates(existing, incoming) {
    if (!existing) return incoming;
    if (!incoming) return existing;

    const incomingIsNewer =
        incoming.watchedTs > existing.watchedTs ||
        (incoming.watchedTs === existing.watchedTs && (
            incoming.progress_seconds > existing.progress_seconds ||
            (incoming.progress_seconds === existing.progress_seconds && !existing.name && Boolean(incoming.name))
        ));

    const newer = incomingIsNewer ? incoming : existing;
    const older = incomingIsNewer ? existing : incoming;

    const sameEpisode =
        !newer.episode ||
        !older.episode ||
        newer.episode.toLowerCase() === older.episode.toLowerCase();

    const useOlderProgress = newer.progress_seconds <= 0 && older.progress_seconds > 0 && sameEpisode;
    const progress_seconds = useOlderProgress ? older.progress_seconds : newer.progress_seconds;
    const duration_seconds = useOlderProgress
        ? (older.duration_seconds || newer.duration_seconds)
        : (newer.duration_seconds || (sameEpisode ? older.duration_seconds : 0));
    const progress_percent = duration_seconds > 0
        ? Math.min(100, Math.round((progress_seconds / duration_seconds) * 100))
        : Math.min(
            100,
            Math.max(
                0,
                Math.round(
                    useOlderProgress
                        ? older.progress_percent
                        : (newer.progress_percent || (sameEpisode ? older.progress_percent : 0))
                )
            )
        );

    return {
        slug: newer.slug,
        name: newer.name || older.name || '',
        thumb_url: newer.thumb_url || older.thumb_url || '',
        poster_url: newer.poster_url || older.poster_url || '',
        episode: newer.episode || older.episode || '',
        episode_name: newer.episode_name || older.episode_name || '',
        server_name: newer.server_name || older.server_name || '',
        watched_at: newer.watched_at || older.watched_at || null,
        watchedTs: Math.max(newer.watchedTs, older.watchedTs),
        progress_seconds,
        duration_seconds,
        progress_percent,
        year: newer.year || older.year || null
    };
}

function mergeTvCloudLibrary(watchDoc, sbMeta) {
    const meta = (sbMeta && typeof sbMeta === 'object' && !Array.isArray(sbMeta)) ? sbMeta : {};
    const historyMap = new Map();

    const ingestHistoryList = (list) => {
        if (!Array.isArray(list)) return;
        for (const raw of list) {
            const cand = normalizeHistoryCandidate(raw);
            if (!cand) continue;
            historyMap.set(cand.slug, mergeTwoHistoryCandidates(historyMap.get(cand.slug), cand));
        }
    };

    // 1. MongoDB WatchHistory
    ingestHistoryList(watchDoc?.history);

    // 2. Supabase user_metadata watchHistory & watch_history
    ingestHistoryList(meta.watchHistory);
    ingestHistoryList(meta.watch_history);

    // 3. Supabase user_metadata watchProgress (& watch_progress)
    const progressSources = [meta.watchProgress, meta.watch_progress].filter(
        obj => obj && typeof obj === 'object' && !Array.isArray(obj)
    );
    const progressBySlug = new Map();
    for (const progObj of progressSources) {
        const entries = Object.entries(progObj);
        // Pass 1: base slug entries
        for (const [key, val] of entries) {
            if (!val || typeof val !== 'object') continue;
            const cleanKey = String(key || '').trim().toLowerCase();
            if (!cleanKey) continue;
            const valSlug = String(val.slug || '').trim().toLowerCase();
            const isBaseKey = !cleanKey.includes('_') || (valSlug && cleanKey === valSlug);
            if (!isBaseKey) continue;
            const baseSlug = valSlug || cleanKey;
            const cand = normalizeHistoryCandidate(val, baseSlug);
            if (!cand) continue;
            if (cand.progress_seconds <= 0 && cand.duration_seconds <= 0 && cand.progress_percent <= 0 && cand.watchedTs <= 0) {
                continue;
            }
            const prev = progressBySlug.get(baseSlug);
            if (!prev || cand.watchedTs > prev.watchedTs || (cand.watchedTs === prev.watchedTs && cand.progress_seconds > prev.progress_seconds)) {
                progressBySlug.set(baseSlug, cand);
            }
        }
        // Pass 2: slug_ep entries — skip keys that only duplicate a base slug unless newer
        for (const [key, val] of entries) {
            if (!val || typeof val !== 'object') continue;
            const cleanKey = String(key || '').trim().toLowerCase();
            if (!cleanKey) continue;
            const valSlug = String(val.slug || '').trim().toLowerCase();
            const isBaseKey = !cleanKey.includes('_') || (valSlug && cleanKey === valSlug);
            if (isBaseKey) continue;
            const baseSlug = valSlug || cleanKey.slice(0, cleanKey.indexOf('_')).trim();
            if (!baseSlug) continue;
            const inferredEp = cleanKey.startsWith(`${baseSlug}_`) ? cleanKey.slice(baseSlug.length + 1) : '';
            const enrichedVal = (!val.episode && !val.episodeSlug && inferredEp)
                ? { ...val, episode: inferredEp }
                : val;
            const cand = normalizeHistoryCandidate(enrichedVal, baseSlug);
            if (!cand) continue;
            if (cand.progress_seconds <= 0 && cand.duration_seconds <= 0 && cand.progress_percent <= 0 && cand.watchedTs <= 0) {
                continue;
            }
            const prev = progressBySlug.get(baseSlug);
            if (!prev || cand.watchedTs > prev.watchedTs) {
                progressBySlug.set(baseSlug, cand);
            }
        }
    }

    for (const cand of progressBySlug.values()) {
        historyMap.set(cand.slug, mergeTwoHistoryCandidates(historyMap.get(cand.slug), cand));
    }

    // Sort newest watched_at first and slice top 60
    const sortedHistory = Array.from(historyMap.values())
        .sort((a, b) => b.watchedTs - a.watchedTs)
        .slice(0, 60);

    const history = sortedHistory.map((item) => {
        let name = item.name;
        let thumbUrl = item.thumb_url;
        let posterUrl = item.poster_url;
        let year = item.year;

        if (!name || !thumbUrl || !posterUrl) {
            const ramMeta = lookupMovieMetaFromRam(item.slug);
            if (ramMeta) {
                if (!name) name = ramMeta.name || '';
                if (!thumbUrl) thumbUrl = ramMeta.thumb_url || ramMeta.backdrop_url || ramMeta.poster_url || '';
                if (!posterUrl) posterUrl = ramMeta.poster_url || ramMeta.thumb_url || '';
                if (!year && ramMeta.year) year = ramMeta.year;
            }
        }

        if (!thumbUrl && posterUrl) thumbUrl = posterUrl;
        if (!posterUrl && thumbUrl) posterUrl = thumbUrl;

        return {
            slug: item.slug,
            name: name || item.slug.replace(/-/g, ' '),
            thumb_url: thumbUrl,
            poster_url: posterUrl,
            episode: item.episode || '',
            episode_name: item.episode_name || '',
            server_name: item.server_name || '',
            watched_at: item.watched_at || null,
            progress_seconds: item.progress_seconds,
            duration_seconds: item.duration_seconds,
            progress_percent: item.progress_percent,
            ...(year ? { year } : {})
        };
    });

    const totalWatchSeconds = history.reduce(
        (acc, h) => acc + Math.max(0, Number(h?.progress_seconds || 0)),
        0
    );

    // 4. Merge Favorites from BOTH MongoDB watchDoc.favorites AND Supabase sbMeta.favorites
    const favMap = new Map();
    const ingestFavorites = (list) => {
        if (!Array.isArray(list)) return;
        for (const raw of list) {
            if (!raw) continue;
            if (typeof raw === 'string') {
                const slug = raw.trim().toLowerCase();
                if (!slug) continue;
                if (!favMap.has(slug)) {
                    favMap.set(slug, { slug });
                }
            } else if (typeof raw === 'object') {
                const slug = String(raw.slug || raw.id || '').trim().toLowerCase();
                if (!slug) continue;
                const prev = favMap.get(slug);
                if (!prev) {
                    favMap.set(slug, { ...raw, slug });
                } else {
                    favMap.set(slug, {
                        ...raw,
                        ...prev,
                        slug,
                        name: prev.name || prev.title || raw.name || raw.title || '',
                        thumb_url: prev.thumb_url || prev.thumb || raw.thumb_url || raw.thumb || '',
                        poster_url: prev.poster_url || prev.poster || raw.poster_url || raw.poster || '',
                        year: prev.year || raw.year || null,
                        quality: prev.quality || raw.quality || '',
                        lang: prev.lang || raw.lang || ''
                    });
                }
            }
        }
    };

    ingestFavorites(meta.favorites);
    ingestFavorites(watchDoc?.favorites);

    const favoriteSlugs = Array.from(favMap.keys());
    const favorites = Array.from(favMap.values())
        .slice(0, 100)
        .map((favObj) => {
            const slug = favObj.slug;
            const ramItem = lookupMovieMetaFromRam(slug, history);
            const hasRamImage = Boolean(ramItem && (ramItem.poster_url || ramItem.thumb_url));
            const ramIsFallbackOnly =
                !hasRamImage &&
                (!ramItem?.name || ramItem.name.toLowerCase() === slug.replace(/-/g, ' '));

            const webName = String(favObj.name || favObj.title || '').trim();
            const webThumb = normalizeTvImageUrl(favObj.thumb_url || favObj.thumb || '');
            const webPoster = normalizeTvImageUrl(favObj.poster_url || favObj.poster || '');
            const webYear = parseYear(favObj.year);

            return normalizeTvMovieItem({
                ...(ramItem || {}),
                slug,
                name: (!ramIsFallbackOnly && ramItem?.name)
                    ? ramItem.name
                    : (webName || ramItem?.name || slug.replace(/-/g, ' ')),
                poster_url: (ramItem?.poster_url) || webPoster || webThumb || '',
                thumb_url: (ramItem?.thumb_url) || webThumb || webPoster || '',
                backdrop_url: (ramItem?.backdrop_url) || webThumb || webPoster || '',
                year: ramItem?.year || webYear || null,
                quality: (!ramIsFallbackOnly && ramItem?.quality)
                    ? ramItem.quality
                    : (favObj.quality || ramItem?.quality || 'FHD'),
                lang: (!ramIsFallbackOnly && ramItem?.lang)
                    ? ramItem.lang
                    : (favObj.lang || ramItem?.lang || 'Vietsub')
            });
        })
        .filter(Boolean);

    return {
        history,
        favorites,
        favoriteSlugs,
        totalWatchSeconds
    };
}

router.get('/me', requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const userId = String(req.user.id);

        const [sbUser, watchDoc, activeTvCount] = await Promise.all([
            fetchSupabaseAuthUser(userId),
            WatchHistory.findOne({ user_id: userId }).maxTimeMS(3000).lean().catch(() => null),
            TvDeviceSession.countDocuments({ user_id: userId, revoked: false }).maxTimeMS(3000).catch(() => 0)
        ]);

        const sbMeta = (sbUser?.user_metadata && typeof sbUser.user_metadata === 'object')
            ? sbUser.user_metadata
            : (req.user?.user_metadata && typeof req.user.user_metadata === 'object' ? req.user.user_metadata : {});

        const userSnapshot = await buildTvUserSnapshot(req.user, sbUser);
        const { history, favorites, favoriteSlugs, totalWatchSeconds } = mergeTvCloudLibrary(watchDoc, sbMeta);

        return res.json({
            success: true,
            user: userSnapshot,
            history,
            favorites,
            favoriteSlugs,
            stats: {
                historyCount: history.length,
                favoritesCount: favorites.length,
                totalWatchMinutes: Math.round(totalWatchSeconds / 60),
                activeTvCount: Math.max(1, Number(activeTvCount) || 0)
            },
            telegramUrl: 'https://t.me/+VsCfrulXuXw1NTE9',
            upgradeUrl: `${TV_ACTIVATE_ORIGIN}/vip`,
            currentSessionId: req.user.sessionId || ''
        });
    } catch (err) {
        console.error('[TV Me]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Lỗi server khi tải thông tin tài khoản TV.'
        });
    }
});

// ==========================================
// 8. TV CAST & CREW PORTRAITS (TMDB + Wikipedia Fallback)
// ==========================================
const TV_CAST_CACHE_MAX = 500;
const TV_CAST_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const TV_CAST_EMPTY_TTL_MS = 5 * 60 * 1000; // 5m transient fallback
const tvCastCache = new Map();

const TV_PERSON_PHOTO_CACHE_MAX = 1500;
const TV_PERSON_PHOTO_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const TV_PERSON_PHOTO_MISS_TTL_MS = 6 * 60 * 60 * 1000; // 6h negative cache
const tvPersonPhotoCache = new Map();

const TV_PERSON_ID_SEARCH_CACHE_MAX = 1500;
const TV_PERSON_ID_SEARCH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const TV_PERSON_ID_SEARCH_MISS_TTL_MS = 6 * 60 * 60 * 1000; // 6h negative cache
const tvPersonIdSearchCache = new Map();

const PERSON_PREFIX_RE = /^(?:(?:ns[uư]t|nsnd|ngh[eệ]\s*s[iĩ](?:\s*(?:[uư]u\s*t[uú]|nh[aâ]n\s*d[aâ]n))?|[đd][aạ]o\s*di[eễ]n|di[eễ]n\s*vi[eê]n|ca\s*s[iĩ]|mc|danh\s*h[aà]i|nh[aà]\s*s[aả]n\s*xu[aấ]t|bi[eê]n\s*k[iị]ch)[\s.:–-]+)+/iu;
const WIKI_REJECT_IMAGE_RE = /\.svg(\?|$)|logo|flag|map|icon|emblem|coat_of_arms|signature|disambig|placeholder|question_book/i;

function isNonLatinText(str) {
    const s = String(str || '').trim();
    return Boolean(s) && !/[a-zA-Z]/.test(s);
}

function stripPersonTitlePrefixes(raw) {
    return String(raw || '')
        .normalize('NFKC')
        .trim()
        .replace(PERSON_PREFIX_RE, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizePersonKey(raw) {
    const stripped = stripPersonTitlePrefixes(raw);
    return normalizeSearchText(stripped)
        .replace(/-/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function cleanCharacterName(raw) {
    return String(raw || '')
        .normalize('NFKC')
        .replace(/\s*\((?:uncredited|voice)\)\s*/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
}

function isMatchingPersonName(nameA, nameB) {
    const keyA = normalizePersonKey(nameA);
    const keyB = normalizePersonKey(nameB);
    if (!keyA || !keyB) return false;
    if (keyA === keyB) return true;
    const compactA = keyA.replace(/\s+/g, '');
    const compactB = keyB.replace(/\s+/g, '');
    if (compactA.length >= 4 && compactA === compactB) return true;
    const tokensA = keyA.split(' ').filter(Boolean);
    const tokensB = keyB.split(' ').filter(Boolean);
    if (tokensA.length >= 2 && tokensA.length === tokensB.length) {
        const sortedA = [...tokensA].sort().join(' ');
        const sortedB = [...tokensB].sort().join(' ');
        if (sortedA === sortedB) return true;
    }
    return false;
}

function pickPreferredPersonName(currentName, incomingName, preferIncoming = false) {
    const cur = String(currentName || '').normalize('NFKC').trim();
    const inc = String(incomingName || '').normalize('NFKC').trim();
    if (!cur) return inc;
    if (!inc) return cur;
    if (isNonLatinText(cur) && !isNonLatinText(inc)) return inc;
    if (!isNonLatinText(cur) && isNonLatinText(inc)) return cur;
    const curVi = hasVietnameseChars(cur);
    const incVi = hasVietnameseChars(inc);
    if (incVi && !curVi) return inc;
    if (curVi && !incVi) return cur;
    return preferIncoming ? inc : cur;
}

function pickBestTmdbMediaCandidate(candidates, targetTitles, targetYear, expectVietnameseOrigin) {
    const cleanTargets = Array.from(new Set((targetTitles || []).map(s => String(s || '').trim()).filter(Boolean)));
    if (!cleanTargets.length || !Array.isArray(candidates) || !candidates.length) return null;

    const targets = cleanTargets.map(str => {
        const exact = normalizeCastTitleExact(str);
        const ascii = normalizeCastTitleAscii(str);
        return {
            exact,
            ascii,
            compact: ascii.replace(/\s+/g, ''),
            base: stripSeasonSuffixAscii(ascii),
            tokens: ascii ? ascii.split(' ').filter(Boolean) : []
        };
    }).filter(t => t.exact || t.ascii);

    const parsedYear = parseYear(targetYear);
    let bestCand = null;
    let bestScore = -Infinity;

    for (const cand of candidates) {
        if (!cand || (cand.media_type !== 'movie' && cand.media_type !== 'tv')) continue;
        const candTitles = Array.isArray(cand._allTitles) && cand._allTitles.length
            ? cand._allTitles
            : [cand.title, cand.name, cand.original_title, cand.original_name].filter(Boolean);

        const { best: titleScore, multiMatchBonus } = scoreCastTitleAgainstTargets(candTitles, targets);
        if (titleScore < 350) continue;

        let score = titleScore + multiMatchBonus;

        const candYear = parseYear(cand.release_date || cand.first_air_date);
        if (parsedYear && candYear) {
            const diff = Math.abs(candYear - parsedYear);
            if (diff === 0) score += 250;
            else if (diff === 1) score += 150;
            else if (diff === 2) score += 60;
            else if (diff >= 5) score -= 450;
            else score -= 120;
        }

        if (expectVietnameseOrigin && cand.original_language === 'vi') {
            score += 180;
        }

        score += Math.min(90, Math.log10(Math.max(0, Number(cand.vote_count) || 0) + 1) * 28);
        score += Math.min(40, Math.log10(Math.max(0, Number(cand.popularity) || 0) + 1) * 18);

        if (score > bestScore) {
            bestScore = score;
            bestCand = cand;
        }
    }

    if (!bestCand || bestScore < 350) return null;
    return bestCand;
}

async function searchTmdbMultiForCast(query, language = 'vi-VN', timeoutMs = 4000) {
    if (!query) return [];
    try {
        const res = await withTvOutboundLimit(() => tvAxios.get(`${TMDB_BASE_URL}/search/multi`, {
            params: {
                api_key: TMDB_API_KEY,
                query,
                language,
                include_adult: false,
                page: 1
            },
            timeout: timeoutMs,
            headers: TV_HTTP_HEADERS
        }));
        const results = res.data?.results;
        return Array.isArray(results) ? results : [];
    } catch (_) {
        return [];
    }
}

function normalizeTmdbPersonId(rawId) {
    const n = Number(rawId);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

async function fetchTmdbCreditsForCast(mediaType, id, language = 'vi-VN', timeoutMs = 4000) {
    if (!mediaType || !id) return null;
    let baseCredits = null;
    try {
        const res = await withTvOutboundLimit(() => tvAxios.get(`${TMDB_BASE_URL}/${mediaType}/${id}/credits`, {
            params: {
                api_key: TMDB_API_KEY,
                language
            },
            timeout: timeoutMs,
            headers: TV_HTTP_HEADERS
        }));
        if (res.data && typeof res.data === 'object') {
            baseCredits = res.data;
        }
    } catch (_) {
        baseCredits = null;
    }

    const baseCast = Array.isArray(baseCredits?.cast) ? baseCredits.cast : [];
    const baseCrew = Array.isArray(baseCredits?.crew) ? baseCredits.crew : [];
    const basePhotographedCast = baseCast.filter(c => Boolean(c && c.profile_path)).length;

    // TV series /credits often returns only 2-3 billed leads; enrich with /aggregate_credits when sparse
    if (mediaType === 'tv' && (!baseCredits || basePhotographedCast < 6)) {
        try {
            const aggRes = await withTvOutboundLimit(() => tvAxios.get(`${TMDB_BASE_URL}/tv/${id}/aggregate_credits`, {
                params: {
                    api_key: TMDB_API_KEY,
                    language
                },
                timeout: timeoutMs,
                headers: TV_HTTP_HEADERS
            }));
            const agg = aggRes.data && typeof aggRes.data === 'object' ? aggRes.data : null;
            if (agg) {
                const mergedCast = [...baseCast];
                const seenCastIds = new Set(baseCast.map(c => normalizeTmdbPersonId(c?.id)).filter(Boolean));
                for (const c of (Array.isArray(agg.cast) ? agg.cast : [])) {
                    if (!c) continue;
                    const cid = normalizeTmdbPersonId(c.id);
                    if (cid && seenCastIds.has(cid)) continue;
                    if (cid) seenCastIds.add(cid);
                    const primaryChar = c.character || (Array.isArray(c.roles) && c.roles[0]?.character) || '';
                    mergedCast.push({ ...c, character: primaryChar });
                }

                const mergedCrew = [...baseCrew];
                const seenCrewIds = new Set(baseCrew.map(c => normalizeTmdbPersonId(c?.id)).filter(Boolean));
                for (const c of (Array.isArray(agg.crew) ? agg.crew : [])) {
                    if (!c) continue;
                    const cid = normalizeTmdbPersonId(c.id);
                    if (cid && seenCrewIds.has(cid)) continue;
                    const jobs = Array.isArray(c.jobs) ? c.jobs : [];
                    const dirJob = jobs.find(j => j && j.job === 'Director') ||
                        jobs.find(j => j && /director/i.test(String(j.job || '')));
                    if (cid) seenCrewIds.add(cid);
                    mergedCrew.push({
                        ...c,
                        job: c.job || dirJob?.job || jobs[0]?.job || ''
                    });
                }

                return {
                    ...(baseCredits || {}),
                    cast: mergedCast,
                    crew: mergedCrew
                };
            }
        } catch (_) {
            // keep baseCredits fallback
        }
    }

    return baseCredits;
}

async function searchTmdbPersonIdsForName(rawName, timeoutMs = 3000) {
    const cleaned = stripPersonTitlePrefixes(rawName);
    const personKey = normalizePersonKey(cleaned);
    if (!cleaned || !personKey || cleaned.length < 2) return [];

    const cached = getLruEntry(tvPersonIdSearchCache, personKey);
    if (cached !== undefined) return cached;

    try {
        const res = await withTvOutboundLimit(() => tvAxios.get(`${TMDB_BASE_URL}/search/person`, {
            params: {
                api_key: TMDB_API_KEY,
                query: cleaned,
                include_adult: false,
                page: 1
            },
            timeout: timeoutMs,
            headers: TV_HTTP_HEADERS
        }));
        const results = Array.isArray(res.data?.results) ? res.data.results : [];
        const ids = [];
        const seen = new Set();
        for (const p of results.slice(0, 5)) {
            const numId = normalizeTmdbPersonId(p?.id);
            if (numId && !seen.has(numId)) {
                seen.add(numId);
                ids.push(numId);
            }
        }
        setLruEntry(
            tvPersonIdSearchCache,
            personKey,
            ids,
            TV_PERSON_ID_SEARCH_CACHE_MAX,
            ids.length > 0 ? TV_PERSON_ID_SEARCH_TTL_MS : TV_PERSON_ID_SEARCH_MISS_TTL_MS
        );
        return ids;
    } catch (_) {
        return [];
    }
}

function buildTmdbProfileUrl(profilePath) {
    if (!profilePath || typeof profilePath !== 'string') return '';
    const trimmed = profilePath.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `${TMDB_PROFILE_BASE}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

function scoreTmdbPersonMatch(person, targetKey, preferDirector) {
    if (!person || !person.profile_path) return -1;
    const names = [person.name, person.original_name].filter(Boolean);
    const targetCompact = targetKey.replace(/\s+/g, '');
    const targetTokens = targetKey.split(' ').filter(Boolean);
    const targetSorted = [...targetTokens].sort().join(' ');
    const isShortTarget = targetCompact.length <= 2;

    let nameScore = 0;
    for (const rawName of names) {
        const pKey = normalizePersonKey(rawName);
        if (!pKey) continue;
        const pCompact = pKey.replace(/\s+/g, '');
        if (pKey === targetKey) {
            nameScore = Math.max(nameScore, 1000);
            continue;
        }
        if (isShortTarget) continue;
        if (pCompact.length >= 4 && pCompact === targetCompact) {
            nameScore = Math.max(nameScore, 880);
            continue;
        }
        const pTokens = pKey.split(' ').filter(Boolean);
        if (targetTokens.length >= 2 && pTokens.length === targetTokens.length) {
            if ([...pTokens].sort().join(' ') === targetSorted) {
                nameScore = Math.max(nameScore, 720);
                continue;
            }
        }
        if (targetTokens.length >= 2 && pTokens.length >= 2) {
            const pSet = new Set(pTokens);
            let inter = 0;
            for (const t of targetTokens) if (pSet.has(t)) inter++;
            if (inter === targetTokens.length || inter === pTokens.length) {
                const ratio = inter / Math.max(targetTokens.length, pTokens.length);
                if (ratio >= 0.66) nameScore = Math.max(nameScore, 460);
            }
        }
    }

    if (nameScore === 0) return -1;

    let score = nameScore;
    const dept = String(person.known_for_department || '');
    if (preferDirector && dept === 'Directing') score += 160;
    else if (!preferDirector && dept === 'Acting') score += 120;
    else if (dept === 'Acting' || dept === 'Directing') score += 70;

    score += Math.min(50, Math.log10(Math.max(0, Number(person.popularity) || 0) + 1) * 20);
    return score;
}

async function fetchWikiSummaryPhoto(lang, cleanedName, timeoutMs = 3500) {
    if (!cleanedName || cleanedName.length < 2) return { url: '', networkError: false };
    const titleSlug = cleanedName.replace(/\s+/g, '_');
    const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(titleSlug)}`;
    try {
        const res = await withTvOutboundLimit(() => tvAxios.get(url, {
            timeout: timeoutMs,
            headers: {
                Accept: 'application/json',
                'User-Agent': 'APhimTV/1.0 (https://aphim.store)'
            },
            validateStatus: (status) => status >= 200 && status < 500
        }));
        if (res.status !== 200 || !res.data || res.data.type === 'disambiguation') {
            return { url: '', networkError: false };
        }
        const rawSrc = String(res.data?.thumbnail?.source || '').trim();
        if (!rawSrc || !/^https?:\/\//i.test(rawSrc) || WIKI_REJECT_IMAGE_RE.test(rawSrc)) {
            return { url: '', networkError: false };
        }
        return { url: rawSrc.replace(/^http:\/\//i, 'https://'), networkError: false };
    } catch (_) {
        return { url: '', networkError: true };
    }
}

async function resolvePersonPortraitPhoto(rawName, preferDirector = false) {
    const cleaned = stripPersonTitlePrefixes(rawName);
    const personKey = normalizePersonKey(cleaned);
    if (!cleaned || !personKey) return '';

    const cached = getLruEntry(tvPersonPhotoCache, personKey);
    if (cached !== undefined) return cached;

    let networkError = false;

    // 1. TMDB /search/person (3.5s timeout, bounded semaphore + httpsAgent)
    try {
        const res = await withTvOutboundLimit(() => tvAxios.get(`${TMDB_BASE_URL}/search/person`, {
            params: {
                api_key: TMDB_API_KEY,
                query: cleaned,
                include_adult: false,
                page: 1
            },
            timeout: 3500,
            headers: TV_HTTP_HEADERS
        }));
        const results = Array.isArray(res.data?.results) ? res.data.results : [];
        let bestPerson = null;
        let bestScore = -1;
        for (const p of results) {
            const sc = scoreTmdbPersonMatch(p, personKey, preferDirector);
            if (sc > bestScore) {
                bestScore = sc;
                bestPerson = p;
            }
        }
        if (bestPerson && bestPerson.profile_path) {
            const photoUrl = buildTmdbProfileUrl(bestPerson.profile_path);
            setLruEntry(tvPersonPhotoCache, personKey, photoUrl, TV_PERSON_PHOTO_CACHE_MAX, TV_PERSON_PHOTO_TTL_MS);
            return photoUrl;
        }
        // Fallback: if strict match missed on a multi-word name, accept top acting/directing profile only when first/last token overlaps
        if (!bestPerson && personKey.length >= 4) {
            const targetTokens = personKey.split(' ').filter(Boolean);
            const fallbackTop = results.find(p => {
                if (!p || !p.profile_path) return false;
                if (p.known_for_department !== 'Acting' && p.known_for_department !== 'Directing') return false;
                const pKey = normalizePersonKey(p.name || p.original_name || '');
                const pTokens = pKey.split(' ').filter(Boolean);
                return targetTokens.length >= 2 && pTokens.some(tok => tok.length >= 3 && targetTokens.includes(tok));
            });
            if (fallbackTop && fallbackTop.profile_path) {
                const photoUrl = buildTmdbProfileUrl(fallbackTop.profile_path);
                setLruEntry(tvPersonPhotoCache, personKey, photoUrl, TV_PERSON_PHOTO_CACHE_MAX, TV_PERSON_PHOTO_TTL_MS);
                return photoUrl;
            }
        }
    } catch (_) {
        networkError = true;
    }

    // 2. Wikipedia VI then EN fallback (skip single-char stage names like "L")
    if (cleaned.length >= 2) {
        const viRes = await fetchWikiSummaryPhoto('vi', cleaned, 3500);
        if (viRes.url) {
            setLruEntry(tvPersonPhotoCache, personKey, viRes.url, TV_PERSON_PHOTO_CACHE_MAX, TV_PERSON_PHOTO_TTL_MS);
            return viRes.url;
        }
        if (viRes.networkError) networkError = true;

        const enRes = await fetchWikiSummaryPhoto('en', cleaned, 3500);
        if (enRes.url) {
            setLruEntry(tvPersonPhotoCache, personKey, enRes.url, TV_PERSON_PHOTO_CACHE_MAX, TV_PERSON_PHOTO_TTL_MS);
            return enRes.url;
        }
        if (enRes.networkError) networkError = true;
    }

    if (!networkError) {
        setLruEntry(tvPersonPhotoCache, personKey, '', TV_PERSON_PHOTO_CACHE_MAX, TV_PERSON_PHOTO_MISS_TTL_MS);
    }
    return '';
}

// GET /api/tv/cast?slug=...&title=...&origin=...&year=...&actors=...&directors=...
const MAX_UNCACHED_CAST_PERSON_LOOKUPS = 4;

router.get('/cast', tvCastLimiter, async (req, res) => {
    try {
        const castCacheHeader = req.tvRemoteConfig?.disableGuestTv
            ? 'private, no-store'
            : 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';
        const cleanSlug = String(req.query.slug || '').trim().toLowerCase().slice(0, 180);
        const cleanTitle = String(req.query.title || '').trim().slice(0, 180);
        const cleanOrigin = String(req.query.origin || '').trim().slice(0, 180);
        const parsedYear = parseYear(req.query.year);
        const providedActors = cleanMetadataList(req.query.actors).slice(0, 12);
        const providedDirectors = cleanMetadataList(req.query.directors).slice(0, 4);

        if (!cleanTitle && !cleanOrigin && providedActors.length === 0 && providedDirectors.length === 0) {
            res.setHeader('Cache-Control', req.tvRemoteConfig?.disableGuestTv ? 'private, no-store' : 'public, max-age=3600');
            return res.status(200).json({ success: true, cast: [] });
        }

        const cacheKey = [
            cleanSlug,
            normalizeCastTitleAscii(cleanTitle),
            normalizeCastTitleAscii(cleanOrigin),
            parsedYear || '',
            providedDirectors.map(normalizePersonKey).join(','),
            providedActors.map(normalizePersonKey).join(',')
        ].join('|');

        const cachedCast = getLruEntry(tvCastCache, cacheKey);
        if (cachedCast !== undefined) {
            res.setHeader('X-TV-Cache', 'HIT');
            res.setHeader('Cache-Control', castCacheHeader);
            return res.status(200).json({ success: true, cast: cachedCast });
        }

        // Kill-switch: remote.pauseTvEnrichment skips all external TMDB / Wikipedia fanout
        const remoteCfg = req.tvRemoteConfig || await tvFleet.getTvRemoteConfig();
        if (remoteCfg?.pauseTvEnrichment === true) {
            const seenLocal = new Set();
            const localCast = [];
            for (const dirName of providedDirectors) {
                const display = stripPersonTitlePrefixes(dirName) || dirName;
                const key = normalizePersonKey(display);
                if (!key || seenLocal.has(key)) continue;
                seenLocal.add(key);
                const cachedPhoto = getLruEntry(tvPersonPhotoCache, key) || '';
                localCast.push({
                    tmdbId: null,
                    name: display,
                    role: 'Đạo diễn',
                    character: '',
                    avatar_url: cachedPhoto,
                    is_director: true
                });
            }
            for (const actName of providedActors) {
                if (localCast.length >= 12) break;
                const display = stripPersonTitlePrefixes(actName) || actName;
                const key = normalizePersonKey(display);
                if (!key || seenLocal.has(key)) continue;
                seenLocal.add(key);
                const cachedPhoto = getLruEntry(tvPersonPhotoCache, key) || '';
                localCast.push({
                    tmdbId: null,
                    name: display,
                    role: 'Diễn viên',
                    character: '',
                    avatar_url: cachedPhoto,
                    is_director: false
                });
            }
            res.setHeader('X-TV-Cache', 'ENRICHMENT-PAUSED');
            res.setHeader('Cache-Control', req.tvRemoteConfig?.disableGuestTv ? 'private, no-store' : 'public, max-age=300');
            return res.status(200).json({ success: true, cast: localCast });
        }

        // Step A — TMDB Movie/TV Credits lookup (1–2 fast parallel calls, 4s timeout)
        let tmdbDirectors = [];
        let tmdbCast = [];
        let matchedOriginalLanguage = '';

        const searchTasks = [];
        const normTitle = normalizeCastTitleAscii(cleanTitle);
        const normOrigin = normalizeCastTitleAscii(cleanOrigin);
        if (cleanOrigin) {
            searchTasks.push(searchTmdbMultiForCast(cleanOrigin, 'en-US', 4000));
        }
        if (cleanTitle && (!cleanOrigin || normTitle !== normOrigin)) {
            searchTasks.push(searchTmdbMultiForCast(cleanTitle, 'vi-VN', 4000));
        }

        if (searchTasks.length > 0) {
            const batches = await Promise.all(searchTasks);
            const mergedCandidatesMap = new Map();
            for (const list of batches) {
                for (const item of list) {
                    if (!item || (item.media_type !== 'movie' && item.media_type !== 'tv') || !item.id) continue;
                    const idKey = `${item.media_type}:${item.id}`;
                    const itemTitles = [item.title, item.name, item.original_title, item.original_name].filter(Boolean);
                    const existing = mergedCandidatesMap.get(idKey);
                    if (existing) {
                        const titleSet = new Set([...(existing._allTitles || []), ...itemTitles]);
                        existing._allTitles = Array.from(titleSet);
                    } else {
                        mergedCandidatesMap.set(idKey, { ...item, _allTitles: Array.from(new Set(itemTitles)) });
                    }
                }
            }

            const allProvidedNames = [...providedDirectors, ...providedActors];
            const expectVietnameseOrigin =
                allProvidedNames.some(hasVietnameseChars) ||
                (!cleanOrigin && hasVietnameseChars(cleanTitle));

            const bestMatch = pickBestTmdbMediaCandidate(
                Array.from(mergedCandidatesMap.values()),
                [cleanOrigin, cleanTitle].filter(Boolean),
                parsedYear,
                expectVietnameseOrigin
            );

            if (bestMatch) {
                matchedOriginalLanguage = String(bestMatch.original_language || '').trim().toLowerCase();
                const creditsLang = matchedOriginalLanguage === 'vi' ? 'vi-VN' : 'en-US';
                const credits = await fetchTmdbCreditsForCast(bestMatch.media_type, bestMatch.id, creditsLang, 4000);
                if (credits) {
                    const pickTmdbName = (p) => {
                        const n = String(p?.name || '').normalize('NFKC').trim();
                        const orig = String(p?.original_name || '').normalize('NFKC').trim();
                        if (matchedOriginalLanguage === 'vi' && hasVietnameseChars(orig) && !hasVietnameseChars(n)) {
                            return orig;
                        }
                        if (isNonLatinText(n) && orig && !isNonLatinText(orig)) return orig;
                        return n || orig;
                    };

                    const rawCrew = Array.isArray(credits.crew) ? credits.crew : [];
                    let dirCrew = rawCrew.filter(c => c && c.job === 'Director');
                    if (dirCrew.length === 0) {
                        dirCrew = rawCrew.filter(c => c && c.department === 'Directing' && /director/i.test(String(c.job || '')));
                    }
                    const seenDirKeys = new Set();
                    const seenDirIds = new Set();
                    for (const d of dirCrew) {
                        const dId = normalizeTmdbPersonId(d?.id);
                        const dName = pickTmdbName(d);
                        const dKey = normalizePersonKey(dName);
                        if (!dName || !dKey) continue;
                        if ((dId && seenDirIds.has(dId)) || seenDirKeys.has(dKey)) continue;
                        if (dId) seenDirIds.add(dId);
                        seenDirKeys.add(dKey);
                        tmdbDirectors.push({
                            tmdbId: dId,
                            name: dName,
                            original_name: String(d?.original_name || '').normalize('NFKC').trim(),
                            character: '',
                            avatar_url: buildTmdbProfileUrl(d.profile_path),
                            is_director: true
                        });
                        if (tmdbDirectors.length >= 4) break;
                    }

                    const rawCast = Array.isArray(credits.cast) ? credits.cast : [];
                    const seenCastKeys = new Set();
                    const seenCastIds = new Set();
                    for (const c of rawCast) {
                        const cId = normalizeTmdbPersonId(c?.id);
                        const cName = pickTmdbName(c);
                        const cKey = normalizePersonKey(cName);
                        if (!cName || !cKey) continue;
                        if ((cId && seenCastIds.has(cId)) || seenCastKeys.has(cKey)) continue;
                        if (cId) seenCastIds.add(cId);
                        seenCastKeys.add(cKey);
                        tmdbCast.push({
                            tmdbId: cId,
                            name: cName,
                            original_name: String(c?.original_name || '').normalize('NFKC').trim(),
                            character: cleanCharacterName(c.character),
                            avatar_url: buildTmdbProfileUrl(c.profile_path),
                            is_director: false
                        });
                        if (tmdbCast.length >= 16) break;
                    }
                }
            }
        }

        // Step B — Merge & Enrich with provided directors + actors (tracked by BOTH tmdbId AND normalized name)
        const tmdbDirById = new Map();
        const tmdbCastById = new Map();
        const tmdbCreditIds = new Set();
        const tmdbPhotographedKeys = new Set();

        for (const d of tmdbDirectors) {
            if (d.tmdbId) {
                tmdbDirById.set(d.tmdbId, d);
                tmdbCreditIds.add(d.tmdbId);
            }
            if (d.avatar_url) {
                tmdbPhotographedKeys.add(d.tmdbId ? `id:${d.tmdbId}` : `name:${normalizePersonKey(d.name)}`);
            }
        }
        for (const c of tmdbCast) {
            if (c.tmdbId) {
                tmdbCastById.set(c.tmdbId, c);
                tmdbCreditIds.add(c.tmdbId);
            }
            if (c.avatar_url) {
                tmdbPhotographedKeys.add(c.tmdbId ? `id:${c.tmdbId}` : `name:${normalizePersonKey(c.name)}`);
            }
        }

        const isTmdbNameDirectMatch = (localName, tmdbPerson) => {
            if (!localName || !tmdbPerson) return false;
            if (isMatchingPersonName(localName, tmdbPerson.name)) return true;
            if (tmdbPerson.original_name) {
                if (isMatchingPersonName(localName, tmdbPerson.original_name)) return true;
                const aNorm = String(localName).normalize('NFKC').trim().toLowerCase();
                const bNorm = String(tmdbPerson.original_name).normalize('NFKC').trim().toLowerCase();
                if (aNorm && aNorm === bNorm) return true;
            }
            return false;
        };

        const findDirectTmdbCredit = (localName) => {
            const fromCast = tmdbCast.find(c => isTmdbNameDirectMatch(localName, c)) || null;
            const fromDir = tmdbDirectors.find(d => isTmdbNameDirectMatch(localName, d)) || null;
            return { fromCast, fromDir };
        };

        // Step B.1 — Sino-Vietnamese / localized alias bridge via TMDB /search/person (bounded parallel, 3s timeout)
        const providedResolvedTmdbId = new Map(); // normalizedLocalName -> numeric tmdbId
        const tmdbIdToProvidedDisplay = new Map(); // numeric tmdbId -> clean local Vietnamese name
        const unmatchedLocalQueue = [];
        const queuedLocalKeys = new Set();

        const queueUnmatchedLocal = (rawName) => {
            const cleaned = stripPersonTitlePrefixes(rawName) || String(rawName || '').normalize('NFKC').trim();
            const key = normalizePersonKey(cleaned);
            if (!cleaned || !key || queuedLocalKeys.has(key)) return;
            const direct = findDirectTmdbCredit(cleaned);
            if (direct.fromCast || direct.fromDir) {
                const directId = direct.fromCast?.tmdbId || direct.fromDir?.tmdbId || null;
                if (directId) {
                    providedResolvedTmdbId.set(key, directId);
                    if (!tmdbIdToProvidedDisplay.has(directId)) {
                        tmdbIdToProvidedDisplay.set(directId, cleaned);
                    }
                }
                return;
            }
            queuedLocalKeys.add(key);
            unmatchedLocalQueue.push({ cleaned, key });
        };

        const uncachedPersonLookupsUsed = new Set();

        if (tmdbCreditIds.size > 0) {
            for (const dirName of providedDirectors) queueUnmatchedLocal(dirName);
            for (const actName of providedActors) queueUnmatchedLocal(actName);

            if (unmatchedLocalQueue.length > 0) {
                // Allow all cached ID lookups freely, cap uncached external person lookups to MAX_UNCACHED_CAST_PERSON_LOOKUPS (4)
                const allowedQueue = [];
                for (const item of unmatchedLocalQueue) {
                    const isCached = getLruEntry(tvPersonIdSearchCache, item.key) !== undefined;
                    if (isCached) {
                        allowedQueue.push(item);
                    } else if (uncachedPersonLookupsUsed.size < MAX_UNCACHED_CAST_PERSON_LOOKUPS) {
                        uncachedPersonLookupsUsed.add(item.key);
                        allowedQueue.push(item);
                    }
                }
                if (allowedQueue.length > 0) {
                    await runBoundedPool(allowedQueue, 4, async (item) => {
                        const candidateIds = await searchTmdbPersonIdsForName(item.cleaned, 3000);
                        const matchedId = candidateIds.find(id => tmdbCreditIds.has(id)) || null;
                        if (matchedId) {
                            providedResolvedTmdbId.set(item.key, matchedId);
                            const existingDisplay = tmdbIdToProvidedDisplay.get(matchedId);
                            tmdbIdToProvidedDisplay.set(
                                matchedId,
                                existingDisplay
                                    ? pickPreferredPersonName(existingDisplay, item.cleaned, false)
                                    : item.cleaned
                            );
                        }
                    });
                }
            }
        }

        // Duplicate Suppression Guard for Non-Vietnamese titles (original_language !== 'vi')
        const tmdbPhotographedCount = tmdbPhotographedKeys.size;
        const isNonVietnameseTitle = Boolean(matchedOriginalLanguage && matchedOriginalLanguage !== 'vi');
        const isEastAsianTitle = ['zh', 'cn', 'ja', 'ko', 'yue'].includes(matchedOriginalLanguage);
        const hasRichTmdbPhotos = tmdbPhotographedCount >= 4;
        const shouldSuppressUnmatchedLocal = (rawName) => {
            if (!isNonVietnameseTitle) return false;
            if (hasRichTmdbPhotos) return true;
            if (isEastAsianTitle && tmdbPhotographedCount >= 3 && hasVietnameseChars(rawName)) return true;
            return false;
        };

        const entries = [];
        const entryByTmdbId = new Map(); // Map<number, entry>
        const entryByNormKey = new Map(); // Map<string, entry>

        const registerEntryIndices = (entry, ...aliasNames) => {
            if (entry.tmdbId) {
                entryByTmdbId.set(entry.tmdbId, entry);
            }
            const selfKey = normalizePersonKey(entry.name);
            if (selfKey) entryByNormKey.set(selfKey, entry);
            if (entry.original_name) {
                const origKey = normalizePersonKey(entry.original_name);
                if (origKey) entryByNormKey.set(origKey, entry);
            }
            for (const alias of aliasNames) {
                const aliasKey = normalizePersonKey(alias);
                if (aliasKey) entryByNormKey.set(aliasKey, entry);
            }
        };

        const findEntry = (name, tmdbId = null) => {
            const numId = normalizeTmdbPersonId(tmdbId);
            if (numId && entryByTmdbId.has(numId)) {
                return entryByTmdbId.get(numId);
            }
            const key = normalizePersonKey(name);
            if (key && entryByNormKey.has(key)) {
                return entryByNormKey.get(key);
            }
            if (name) {
                return entries.find(e =>
                    isMatchingPersonName(e.name, name) ||
                    (e.original_name && isMatchingPersonName(e.original_name, name))
                ) || null;
            }
            return null;
        };

        const upsertPerson = ({
            tmdbId = null,
            name,
            originalName = '',
            aliasNames = [],
            isDirector = false,
            isActor = false,
            character = '',
            avatarUrl = '',
            preferProvidedName = false
        }) => {
            const cleanDisplay = stripPersonTitlePrefixes(name) || String(name || '').normalize('NFKC').trim();
            if (!cleanDisplay || !normalizePersonKey(cleanDisplay)) return null;
            const numId = normalizeTmdbPersonId(tmdbId);

            // Check by tmdbId first, then display name, then any provided aliases
            let existing = findEntry(cleanDisplay, numId);
            if (!existing && Array.isArray(aliasNames)) {
                for (const alias of aliasNames) {
                    if (!alias) continue;
                    existing = findEntry(alias, null);
                    if (existing) break;
                }
            }

            if (existing) {
                if (!existing.tmdbId && numId) existing.tmdbId = numId;
                existing.name = pickPreferredPersonName(existing.name, cleanDisplay, preferProvidedName);
                if (!existing.original_name && originalName) existing.original_name = originalName;
                existing.is_director = existing.is_director || Boolean(isDirector);
                existing.is_actor = existing.is_actor || Boolean(isActor);
                if (!existing.character && character) existing.character = character;
                if (!existing.avatar_url && avatarUrl) existing.avatar_url = avatarUrl;
                registerEntryIndices(existing, cleanDisplay, originalName, ...(Array.isArray(aliasNames) ? aliasNames : []));
                return existing;
            }

            const created = {
                tmdbId: numId,
                name: cleanDisplay,
                original_name: String(originalName || '').normalize('NFKC').trim(),
                is_director: Boolean(isDirector),
                is_actor: Boolean(isActor),
                character: character || '',
                avatar_url: avatarUrl || ''
            };
            entries.push(created);
            registerEntryIndices(created, cleanDisplay, originalName, ...(Array.isArray(aliasNames) ? aliasNames : []));
            return created;
        };

        const findTmdbInfoForProvided = (rawName) => {
            const cleaned = stripPersonTitlePrefixes(rawName) || String(rawName || '').normalize('NFKC').trim();
            const key = normalizePersonKey(cleaned);
            const bridgedId = key ? (providedResolvedTmdbId.get(key) || null) : null;

            let fromCast = bridgedId ? (tmdbCastById.get(bridgedId) || null) : null;
            let fromDir = bridgedId ? (tmdbDirById.get(bridgedId) || null) : null;

            if (!fromCast && !fromDir) {
                const direct = findDirectTmdbCredit(cleaned);
                fromCast = direct.fromCast;
                fromDir = direct.fromDir;
            } else {
                if (!fromCast && fromDir) {
                    fromCast = tmdbCast.find(c => (fromDir.tmdbId && c.tmdbId === fromDir.tmdbId) || isMatchingPersonName(c.name, fromDir.name)) || null;
                }
                if (!fromDir && fromCast) {
                    fromDir = tmdbDirectors.find(d => (fromCast.tmdbId && d.tmdbId === fromCast.tmdbId) || isMatchingPersonName(d.name, fromCast.name)) || null;
                }
            }

            const matchedId = bridgedId || fromCast?.tmdbId || fromDir?.tmdbId || null;
            return {
                matched: Boolean(fromCast || fromDir),
                cleanedName: cleaned,
                tmdbId: matchedId,
                tmdbName: fromCast?.name || fromDir?.name || '',
                originalName: fromCast?.original_name || fromDir?.original_name || '',
                avatarUrl: fromCast?.avatar_url || fromDir?.avatar_url || '',
                character: fromCast?.character || '',
                inTmdbCast: Boolean(fromCast),
                inTmdbDir: Boolean(fromDir)
            };
        };

        const tmdbCastWithPhotos = tmdbCast.filter(c => Boolean(c.avatar_url)).length;
        const hasStrongTmdbCast = tmdbCastWithPhotos >= 3;

        // 1. Directors first (provided directors enriched/merged with TMDB, then remaining TMDB directors)
        for (const dirName of providedDirectors) {
            const match = findTmdbInfoForProvided(dirName);
            if (!match.matched && shouldSuppressUnmatchedLocal(dirName)) {
                continue;
            }
            const displayName = pickPreferredPersonName(match.tmdbName, match.cleanedName, true);
            upsertPerson({
                tmdbId: match.tmdbId,
                name: displayName,
                originalName: match.originalName,
                aliasNames: [match.tmdbName, match.cleanedName],
                isDirector: true,
                isActor: match.inTmdbCast,
                character: match.character,
                avatarUrl: match.avatarUrl,
                preferProvidedName: true
            });
        }
        for (const tDir of tmdbDirectors) {
            if (entries.filter(e => e.is_director).length >= 3 && !findEntry(tDir.name, tDir.tmdbId)) break;
            const matchCast = tmdbCast.find(c =>
                (tDir.tmdbId && c.tmdbId === tDir.tmdbId) || isMatchingPersonName(c.name, tDir.name)
            );
            const bridgedDisplay = tDir.tmdbId ? tmdbIdToProvidedDisplay.get(tDir.tmdbId) : '';
            const displayName = bridgedDisplay
                ? pickPreferredPersonName(tDir.name, bridgedDisplay, true)
                : tDir.name;
            upsertPerson({
                tmdbId: tDir.tmdbId || matchCast?.tmdbId || null,
                name: displayName,
                originalName: tDir.original_name || matchCast?.original_name || '',
                aliasNames: [tDir.name, bridgedDisplay].filter(Boolean),
                isDirector: true,
                isActor: Boolean(matchCast),
                character: matchCast?.character || '',
                avatarUrl: tDir.avatar_url || matchCast?.avatar_url || '',
                preferProvidedName: Boolean(bridgedDisplay)
            });
        }

        // 2. Cast: strong TMDB credits prioritized & merged with provided Vietnamese display names
        if (hasStrongTmdbCast) {
            for (const tActor of tmdbCast) {
                const bridgedDisplay = tActor.tmdbId ? tmdbIdToProvidedDisplay.get(tActor.tmdbId) : '';
                const matchedProvided = bridgedDisplay ||
                    providedActors.find(pName => isTmdbNameDirectMatch(pName, tActor)) || '';
                const cleanProvided = matchedProvided
                    ? (stripPersonTitlePrefixes(matchedProvided) || String(matchedProvided).normalize('NFKC').trim())
                    : '';
                const displayName = cleanProvided
                    ? pickPreferredPersonName(tActor.name, cleanProvided, true)
                    : tActor.name;
                upsertPerson({
                    tmdbId: tActor.tmdbId,
                    name: displayName,
                    originalName: tActor.original_name,
                    aliasNames: [tActor.name, cleanProvided].filter(Boolean),
                    isActor: true,
                    character: tActor.character,
                    avatarUrl: tActor.avatar_url,
                    preferProvidedName: Boolean(cleanProvided)
                });
            }
            for (const pActor of providedActors) {
                const match = findTmdbInfoForProvided(pActor);
                if (findEntry(match.cleanedName, match.tmdbId)) {
                    upsertPerson({
                        tmdbId: match.tmdbId,
                        name: pickPreferredPersonName(match.tmdbName, match.cleanedName, true),
                        originalName: match.originalName,
                        aliasNames: [match.tmdbName, match.cleanedName],
                        isActor: true,
                        character: match.character,
                        avatarUrl: match.avatarUrl,
                        preferProvidedName: true
                    });
                    continue;
                }
                if (!match.matched && shouldSuppressUnmatchedLocal(pActor)) {
                    continue;
                }
                upsertPerson({
                    tmdbId: match.tmdbId,
                    name: match.cleanedName,
                    originalName: match.originalName,
                    aliasNames: [match.tmdbName, match.cleanedName],
                    isActor: true,
                    character: match.character,
                    avatarUrl: match.avatarUrl,
                    preferProvidedName: true
                });
            }
        } else {
            for (const pActor of providedActors) {
                const match = findTmdbInfoForProvided(pActor);
                if (!match.matched && shouldSuppressUnmatchedLocal(pActor)) {
                    continue;
                }
                const displayName = pickPreferredPersonName(match.tmdbName, match.cleanedName, true);
                upsertPerson({
                    tmdbId: match.tmdbId,
                    name: displayName,
                    originalName: match.originalName,
                    aliasNames: [match.tmdbName, match.cleanedName],
                    isDirector: match.inTmdbDir,
                    isActor: true,
                    character: match.character,
                    avatarUrl: match.avatarUrl,
                    preferProvidedName: true
                });
            }
            for (const tActor of tmdbCast) {
                const bridgedDisplay = tActor.tmdbId ? tmdbIdToProvidedDisplay.get(tActor.tmdbId) : '';
                const displayName = bridgedDisplay
                    ? pickPreferredPersonName(tActor.name, bridgedDisplay, true)
                    : tActor.name;
                upsertPerson({
                    tmdbId: tActor.tmdbId,
                    name: displayName,
                    originalName: tActor.original_name,
                    aliasNames: [tActor.name, bridgedDisplay].filter(Boolean),
                    isActor: true,
                    character: tActor.character,
                    avatarUrl: tActor.avatar_url,
                    preferProvidedName: Boolean(bridgedDisplay)
                });
            }
        }

        // Strict deduplication by BOTH tmdbId AND normalized name
        const dedupeCastEntries = (list) => {
            const seenIds = new Set();
            const seenKeys = new Set();
            const out = [];
            for (const item of list) {
                if (!item || !item.name) continue;
                const key = normalizePersonKey(item.name);
                if (!key) continue;
                if (item.tmdbId && seenIds.has(item.tmdbId)) continue;
                if (seenKeys.has(key)) continue;
                if (item.tmdbId) seenIds.add(item.tmdbId);
                seenKeys.add(key);
                out.push(item);
            }
            return out;
        };

        // Always sort photographed members ahead of unphotographed fallback, Directors first among photographed
        const getEntrySortBucket = (e) => {
            const hasPhoto = Boolean(e.avatar_url);
            if (hasPhoto && e.is_director) return 0;
            if (hasPhoto) return 1;
            if (e.is_director) return 2;
            return 3;
        };

        const sortCastEntries = (list) => list
            .map((entry, idx) => ({ entry, idx, bucket: getEntrySortBucket(entry) }))
            .sort((a, b) => (a.bucket !== b.bucket ? a.bucket - b.bucket : a.idx - b.idx))
            .map(item => item.entry);

        let cappedEntries = sortCastEntries(dedupeCastEntries(entries)).slice(0, 12);

        // 3. Bounded parallel portrait lookup (capped to at most 4 uncached actors+directors per request, cached hits 0ms)
        const missingEntries = cappedEntries.filter(e => !e.avatar_url);
        if (missingEntries.length > 0) {
            let resolvedAnyMissing = false;
            const lookupQueue = [];
            for (const entry of missingEntries) {
                const personKey = normalizePersonKey(entry.name);
                if (!personKey) continue;
                const cachedPhoto = getLruEntry(tvPersonPhotoCache, personKey);
                if (cachedPhoto !== undefined) {
                    if (cachedPhoto) {
                        entry.avatar_url = cachedPhoto;
                        resolvedAnyMissing = true;
                    }
                    continue;
                }
                if (uncachedPersonLookupsUsed.has(personKey) || uncachedPersonLookupsUsed.size < MAX_UNCACHED_CAST_PERSON_LOOKUPS) {
                    uncachedPersonLookupsUsed.add(personKey);
                    lookupQueue.push(entry);
                }
            }
            if (lookupQueue.length > 0) {
                await runBoundedPool(lookupQueue, 4, async (entry) => {
                    const resolvedPhoto = await resolvePersonPortraitPhoto(entry.name, entry.is_director);
                    if (resolvedPhoto) {
                        entry.avatar_url = resolvedPhoto;
                        resolvedAnyMissing = true;
                    }
                });
            }
            if (resolvedAnyMissing) {
                cappedEntries = sortCastEntries(dedupeCastEntries(cappedEntries)).slice(0, 12);
            }
        }

        const cast = cappedEntries.map(e => ({
            tmdbId: e.tmdbId || null,
            name: e.name,
            role: e.is_director && e.is_actor
                ? 'Đạo diễn • Diễn viên'
                : (e.is_director ? 'Đạo diễn' : 'Diễn viên'),
            character: e.character || '',
            avatar_url: e.avatar_url || '',
            is_director: Boolean(e.is_director)
        }));

        const resolvedCount = cast.filter(c => Boolean(c.avatar_url)).length;
        const ttlMs = (resolvedCount > 0 || cast.length === 0) ? TV_CAST_CACHE_TTL_MS : TV_CAST_EMPTY_TTL_MS;
        setLruEntry(tvCastCache, cacheKey, cast, TV_CAST_CACHE_MAX, ttlMs);

        res.setHeader('X-TV-Cache', 'MISS');
        res.setHeader('Cache-Control', castCacheHeader);
        return res.status(200).json({ success: true, cast });
    } catch (err) {
        console.warn('[TV Cast]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({ success: true, cast: [] });
    }
});

// ==========================================
// 8.5 SMART TV BUG REPORT & FEEDBACK (Đẩy riêng vào Trang tính số 2 "Báo lỗi TV")
// ==========================================
const tvFeedbackLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 8,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        message: 'Bạn vừa gửi quá nhiều báo lỗi liên tiếp. Vui lòng chờ vài phút rồi thử lại.'
    }
});

router.post('/feedback', tvFeedbackLimiter, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const issueType = String(body.issueType || '').trim().slice(0, 140);
        if (!issueType) {
            return res.status(400).json({
                success: false,
                message: 'Vui lòng chọn loại lỗi trên Smart TV trước khi gửi.'
            });
        }

        // Optional TV Bearer JWT extraction (works for both Guest and Logged-In Smart TV users)
        let authUser = null;
        try {
            const rawAuth = String(req.headers.authorization || '').trim();
            if (/^Bearer\s+/i.test(rawAuth) && typeof verifyTvSessionToken === 'function') {
                const decoded = verifyTvSessionToken(rawAuth.replace(/^Bearer\s+/i, '').trim());
                if (decoded && typeof decoded === 'object') {
                    authUser = decoded;
                }
            }
        } catch (_) {}

        const rawTvId = String(body.tvId || req.headers['x-tv-id'] || '').trim().slice(0, 64);
        const ticketId = `TV-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const deviceMeta = body.device_meta && typeof body.device_meta === 'object' ? body.device_meta : {};

        const safeTypeRaw = String(body.type || 'tv_report').trim().toLowerCase();
        const normalizedType = ['tv_report', 'tv_movie_error', 'tv_feedback'].includes(safeTypeRaw)
            ? safeTypeRaw
            : (String(body.movieName || '').trim() ? 'tv_movie_error' : 'tv_report');

        const record = {
            ticketId,
            platform: 'smart-tv',
            sheetName: feedbackRoutes.TV_SHEET_TAB_NAME || 'Báo lỗi TV',
            targetSheet: feedbackRoutes.TV_SHEET_TAB_NAME || 'Báo lỗi TV',
            type: normalizedType,
            issueType,
            description: String(body.description || '').trim().slice(0, 1000),
            movieName: String(body.movieName || '').trim().slice(0, 180),
            movieSlug: String(body.movieSlug || '').trim().slice(0, 160),
            episode: String(body.episode || '').trim().slice(0, 80),
            server: String(body.server || '').trim().slice(0, 80),
            userName: String(body.userName || authUser?.name || authUser?.displayName || '').trim().slice(0, 100) || 'Khách Smart TV',
            userEmail: String(body.userEmail || authUser?.email || '').trim().slice(0, 160),
            userId: String(authUser?.id || authUser?.sub || '').trim().slice(0, 80),
            tvId: rawTvId,
            deviceName: String(body.deviceName || deviceMeta.deviceName || 'Smart TV').trim().slice(0, 120),
            appVersion: String(body.appVersion || deviceMeta.appVersion || '').trim().slice(0, 32),
            appBuild: Number(body.appBuild || deviceMeta.appBuild || 0) || '',
            webVersion: String(body.webVersion || '').trim().slice(0, 48),
            resolution: String(body.resolution || deviceMeta.resolution || '').trim().slice(0, 32),
            currentUrl: String(body.currentUrl || 'https://tv.aphim.store/#/support').trim().slice(0, 240),
            createdAt: new Date().toISOString()
        };

        if (typeof feedbackRoutes.saveFeedback === 'function') {
            feedbackRoutes.saveFeedback(record, true);
        }

        if (typeof feedbackRoutes.sendToGoogleSheet === 'function') {
            feedbackRoutes.sendToGoogleSheet(record)
                .then((result) => {
                    console.log(`[TV Feedback] ${ticketId} -> Sheet "${record.sheetName}":`, result?.sent ? result.method : result?.reason);
                })
                .catch((err) => {
                    console.warn(`[TV Feedback] ${ticketId} gửi Sheet lỗi:`, err.message);
                });
        }

        return res.status(200).json({
            success: true,
            ticketId,
            sheetName: record.sheetName,
            message: `Đã gửi báo lỗi TV (${ticketId}) vào mục "${record.sheetName}" thành công!`
        });
    } catch (err) {
        console.error('[TV Feedback]', err.message);
        return res.status(500).json({
            success: false,
            message: 'Không thể gửi báo lỗi TV lúc này. Vui lòng thử lại sau.'
        });
    }
});

// ==========================================
// 8.6 SMART TV LIVE TV (/api/tv/live-tv/*)
// Single Source of Truth: reuses lib/liveTv.service.js + data/tv_channels.json + public/js/live-tv-logos.js
// Primary playback = direct HTTPS HLS (0% VPS bandwidth); built-in SSRF-safe HMAC proxy fallback for TV WebViews.
// ==========================================
const LIVE_TV_SHORT_CAT_LABELS = Object.freeze({
    vtv: 'VTV',
    essential: 'HTV · THVL',
    sctv: 'SCTV',
    local: 'Địa phương',
    international: 'Quốc tế',
    radio: 'Radio'
});

const LIVE_TV_VALID_LOGO_VARIANTS = new Set(['tile', 'hud', 'ribbon', 'list']);
const LIVE_TV_PROXY_HMAC_SECRET = crypto
    .createHash('sha256')
    .update(String(process.env.JWT_SECRET || process.env.SUPABASE_SERVICE_KEY || 'aphim-livetv-proxy-hmac-2026') + ':tv-livetv-proxy')
    .digest();

const liveTvHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 40, maxFreeSockets: 10, timeout: 15000 });
const liveTvHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 40, maxFreeSockets: 10, timeout: 15000 });
const _liveTvSafeDnsCache = new Map(); // hostname -> { safe, ts, reason? }
const LIVE_TV_DNS_CACHE_TTL_MS = 10 * 60 * 1000;
const LIVE_TV_PROXY_MAX_M3U8_BYTES = 2 * 1024 * 1024; // 2 MB cap on HLS playlists

let _tvLiveLogosMod = null;
function getTvLiveLogosModule() {
    if (_tvLiveLogosMod) return _tvLiveLogosMod;
    try {
        const mod = require('../public/js/live-tv-logos.js');
        if (mod && typeof mod.renderSvg === 'function') {
            _tvLiveLogosMod = mod;
            return _tvLiveLogosMod;
        }
    } catch (_) {
        return null;
    }
    return null;
}

function escapeLiveTvXml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function renderSmartTvLiveLogoSvg(channel, variant = 'tile', { standalone = false, theme = 'dark' } = {}) {
    const safeVariant = LIVE_TV_VALID_LOGO_VARIANTS.has(variant) ? variant : 'tile';
    const mod = getTvLiveLogosModule();
    let svg = '';
    if (mod && typeof mod.renderSvg === 'function') {
        try {
            svg = mod.renderSvg(channel, safeVariant) || '';
        } catch (_) {
            svg = '';
        }
    }
    if (!svg) {
        const code = escapeLiveTvXml((channel && ((channel.logo && channel.logo.code) || channel.shortName || channel.name)) || 'TV');
        const from = escapeLiveTvXml((channel && channel.logo && channel.logo.from) || '#2563eb');
        svg = `<svg class="tv-brand-svg tv-brand-svg--${safeVariant}" viewBox="0 0 180 76" aria-hidden="true" focusable="false"><rect x="14" y="12" width="152" height="52" rx="12" fill="${from}" opacity="0.22"/><text x="90" y="47" text-anchor="middle" fill="var(--tv-logo-ink, #f8fafc)" font-family="system-ui,sans-serif" font-weight="800" font-size="28">${code}</text></svg>`;
    }

    if (!standalone) {
        return svg;
    }

    const isLight = String(theme || '').toLowerCase() === 'light';
    const themeCss = isLight
        ? ':root{--tv-logo-ink:#1e293b;--tv-logo-sub:#475569;--tv-logo-halo:rgba(255,255,255,0.92);}'
        : ':root{--tv-logo-ink:#f8fafc;--tv-logo-sub:#cbd5e1;--tv-logo-halo:rgba(10,12,18,0.88);}';

    let out = svg;
    if (!/\bxmlns=/.test(out)) {
        out = out.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    return out.replace(/(<svg\b[^>]*>)/i, `$1<style>${themeCss}</style>`);
}

function getSmartTvLiveAccentColor(channel) {
    const mod = getTvLiveLogosModule();
    if (mod && typeof mod.getAccentColor === 'function') {
        try {
            const c = mod.getAccentColor(channel);
            if (c) return c;
        } catch (_) {}
    }
    return (channel && channel.logo && (channel.logo.from || channel.logo.accent)) || '#e11d48';
}

function normalizeLiveTvSearchVi(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

let _tvLiveCatalogMemo = null;

function buildSmartTvLiveCatalogView() {
    const catalog = liveTvService.loadCatalog();
    if (_tvLiveCatalogMemo && _tvLiveCatalogMemo.catalogRef === catalog) {
        return _tvLiveCatalogMemo;
    }

    const assetVersion = String(liveTvService.TV_ASSET_VERSION || '20261219tv17');
    const categories = (Array.isArray(catalog.categories) ? catalog.categories : []).map((cat) => ({
        id: cat.id,
        name: cat.name,
        shortName: LIVE_TV_SHORT_CAT_LABELS[cat.id] || cat.name,
        slug: cat.slug,
        order: cat.order,
        count: cat.count
    }));

    const catNameById = new Map(categories.map((c) => [c.id, c.name]));
    const allowedCuratedPorts = new Set(['80', '443']);
    const channelsWithSvg = [];
    const channelsNoSvg = [];
    const bySlugWithSvg = new Map();
    const bySlugNoSvg = new Map();
    const searchIndexBySlug = new Map();

    const rawChannels = Array.isArray(catalog.channels) ? catalog.channels : [];
    for (const ch of rawChannels) {
        const categoryName = catNameById.get(ch.category) || ch.provider || 'Truyền hình';
        const accentColor = getSmartTvLiveAccentColor(ch);
        const logoUrl = `/api/tv/live-tv/logo/${encodeURIComponent(ch.slug)}.svg?theme=dark&v=${encodeURIComponent(assetVersion)}`;
        const logoSvg = renderSmartTvLiveLogoSvg(ch, 'tile', { standalone: false });

        const streams = (Array.isArray(ch.streams) ? ch.streams : []).map((st, idx) => {
            try {
                const parsed = new URL(st.url);
                if (parsed.port) allowedCuratedPorts.add(String(parsed.port));
            } catch (_) {}

            const streamId = String(st.id || (idx === 0 ? 'primary' : `backup-${idx}`)).trim();
            const streamType = String(st.type || 'hls').trim().toLowerCase();
            return {
                id: streamId,
                label: String(st.label || `Luồng ${idx + 1}`).trim(),
                url: st.url,
                proxyUrl: `/api/tv/live-tv/stream?slug=${encodeURIComponent(ch.slug)}&source=${encodeURIComponent(streamId)}`,
                embedUrl: streamType === 'embed' ? st.url : String(st.embedUrl || ''),
                type: streamType,
                tier: Number.isFinite(Number(st.tier)) ? Number(st.tier) : 1,
                directCors: st.directCors !== false,
                priority: Number.isFinite(Number(st.priority)) ? Number(st.priority) : (idx + 1)
            };
        });

        const baseChannel = {
            slug: ch.slug,
            number: ch.number,
            name: ch.name,
            shortName: ch.shortName,
            provider: ch.provider,
            category: ch.category,
            categoryName,
            kind: ch.kind || 'video',
            tags: Array.isArray(ch.tags) ? ch.tags : [],
            description: ch.description || '',
            quality: ch.quality || '720p',
            targetDuration: ch.targetDuration || 4,
            featured: Boolean(ch.featured),
            sortOrder: ch.sortOrder,
            accentColor,
            logo: ch.logo,
            logoUrl,
            streamCount: streams.length,
            streams
        };

        const fullChannel = { ...baseChannel, logoSvg };
        channelsNoSvg.push(baseChannel);
        channelsWithSvg.push(fullChannel);
        bySlugNoSvg.set(ch.slug, baseChannel);
        bySlugWithSvg.set(ch.slug, fullChannel);

        const searchNorm = normalizeLiveTvSearchVi([
            ch.name,
            ch.shortName,
            ch.slug,
            ch.number,
            ch.provider,
            categoryName,
            ...(Array.isArray(ch.tags) ? ch.tags : [])
        ].join(' '));
        searchIndexBySlug.set(ch.slug, {
            norm: searchNorm,
            compact: searchNorm.replace(/\s+/g, '')
        });
    }

    const defaultChannel = liveTvService.getDefaultChannel();
    const defaultChannelSlug = defaultChannel ? defaultChannel.slug : (channelsNoSvg[0]?.slug || '');

    const digestBase = `${catalog.version}|${catalog.updatedAt}|${assetVersion}|${channelsNoSvg.length}`;
    const digestHex = crypto.createHash('sha1').update(digestBase).digest('hex').slice(0, 12);

    _tvLiveCatalogMemo = {
        catalogRef: catalog,
        version: catalog.version,
        updatedAt: catalog.updatedAt,
        assetVersion,
        totalChannels: channelsNoSvg.length,
        defaultChannelSlug,
        categories,
        channelsWithSvg,
        channelsNoSvg,
        bySlugWithSvg,
        bySlugNoSvg,
        searchIndexBySlug,
        allowedCuratedPorts,
        digestHex
    };
    return _tvLiveCatalogMemo;
}

function signLiveTvProxyTarget(slug, sourceId, targetUrl) {
    return crypto
        .createHmac('sha256', LIVE_TV_PROXY_HMAC_SECRET)
        .update(`livetv|${slug}|${sourceId}|${targetUrl}`)
        .digest('hex')
        .slice(0, 20);
}

function verifyLiveTvProxySignature(slug, sourceId, targetUrl, sig) {
    if (!sig || typeof sig !== 'string' || sig.length !== 20) return false;
    const expected = signLiveTvProxyTarget(slug, sourceId, targetUrl);
    try {
        return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(sig, 'utf8'));
    } catch (_) {
        return false;
    }
}

async function validateLiveTvUpstreamUrl(rawUrl, allowedPorts) {
    if (!rawUrl || typeof rawUrl !== 'string') {
        return { safe: false, reason: 'Missing target URL' };
    }
    let parsed;
    try {
        parsed = new URL(rawUrl.trim());
    } catch (_) {
        return { safe: false, reason: 'Malformed URL' };
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return { safe: false, reason: 'Unsupported protocol' };
    }
    if (parsed.username || parsed.password) {
        return { safe: false, reason: 'Credentials in URL not allowed' };
    }
    if (parsed.port && !(allowedPorts && allowedPorts.has(String(parsed.port))) && parsed.port !== '80' && parsed.port !== '443') {
        return { safe: false, reason: 'Disallowed upstream port' };
    }

    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal') || hostname.endsWith('.lan')) {
        return { safe: false, reason: 'Local hostname blocked' };
    }
    if (net.isIP(hostname) !== 0 || /^[0-9.]+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) {
        return { safe: false, reason: 'Direct IP literal blocked' };
    }

    const cached = _liveTvSafeDnsCache.get(hostname);
    if (cached && (Date.now() - cached.ts < LIVE_TV_DNS_CACHE_TTL_MS)) {
        if (!cached.safe) {
            return { safe: false, reason: cached.reason || 'DNS resolved to restricted IP' };
        }
        return { safe: true, url: parsed.href };
    }

    try {
        const records = await dns.promises.lookup(hostname, { all: true });
        if (!records || records.length === 0) {
            return { safe: false, reason: 'DNS resolution failed' };
        }
        for (const rec of records) {
            if (isPrivateOrReservedIp(rec.address)) {
                _liveTvSafeDnsCache.set(hostname, { safe: false, ts: Date.now(), reason: 'DNS resolved to private/reserved IP' });
                return { safe: false, reason: 'DNS resolved to private/reserved IP' };
            }
        }
        if (_liveTvSafeDnsCache.size > 1000) {
            const oldestKey = _liveTvSafeDnsCache.keys().next().value;
            if (oldestKey !== undefined) _liveTvSafeDnsCache.delete(oldestKey);
        }
        _liveTvSafeDnsCache.set(hostname, { safe: true, ts: Date.now() });
    } catch (_) {
        return { safe: false, reason: 'DNS lookup failed' };
    }

    return { safe: true, url: parsed.href };
}

function buildSignedLiveTvProxyUrl(slug, sourceId, absTargetUrl) {
    const sig = signLiveTvProxyTarget(slug, sourceId, absTargetUrl);
    return `/api/tv/live-tv/stream?slug=${encodeURIComponent(slug)}&source=${encodeURIComponent(sourceId)}&u=${encodeURIComponent(absTargetUrl)}&sig=${sig}`;
}

function rewriteLiveTvM3u8Content(m3u8Text, baseUrl, slug, sourceId) {
    const lines = String(m3u8Text || '').split(/\r?\n/);
    const rewritten = new Array(lines.length);

    for (let i = 0; i < lines.length; i++) {
        const rawLine = lines[i];
        const trimmed = rawLine.trim();
        if (!trimmed) {
            rewritten[i] = rawLine;
            continue;
        }
        if (trimmed.startsWith('#')) {
            // Rewrite URI="..." attributes inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, #EXT-X-I-FRAME-STREAM-INF
            if (trimmed.includes('URI="')) {
                rewritten[i] = rawLine.replace(/URI="([^"]+)"/g, (fullMatch, uriVal) => {
                    const cleanUri = String(uriVal || '').trim();
                    if (!cleanUri || cleanUri.startsWith('data:')) return fullMatch;
                    try {
                        const abs = new URL(cleanUri, baseUrl).href;
                        return `URI="${buildSignedLiveTvProxyUrl(slug, sourceId, abs)}"`;
                    } catch (_) {
                        return fullMatch;
                    }
                });
            } else {
                rewritten[i] = rawLine;
            }
            continue;
        }
        try {
            const abs = new URL(trimmed, baseUrl).href;
            rewritten[i] = buildSignedLiveTvProxyUrl(slug, sourceId, abs);
        } catch (_) {
            rewritten[i] = rawLine;
        }
    }

    return rewritten.join('\n');
}

async function fetchLiveTvUpstreamFollowingSafeRedirects(initialUrl, allowedPorts, reqHeaders, abortSignal) {
    let currentUrl = initialUrl;
    const maxHops = 5;

    for (let hop = 0; hop <= maxHops; hop++) {
        const check = await validateLiveTvUpstreamUrl(currentUrl, allowedPorts);
        if (!check.safe) {
            const err = new Error(check.reason || 'Blocked upstream URL');
            err.statusCode = 403;
            throw err;
        }
        currentUrl = check.url;

        const resp = await axios.get(currentUrl, {
            responseType: 'stream',
            maxRedirects: 0,
            timeout: 8000,
            httpAgent: liveTvHttpAgent,
            httpsAgent: liveTvHttpsAgent,
            signal: abortSignal,
            headers: reqHeaders,
            validateStatus: () => true
        });

        if (resp.status >= 300 && resp.status < 400 && resp.headers?.location) {
            try { resp.data?.destroy?.(); } catch (_) {}
            if (hop === maxHops) {
                const err = new Error('Too many redirects from live TV upstream');
                err.statusCode = 502;
                throw err;
            }
            currentUrl = new URL(String(resp.headers.location).trim(), currentUrl).href;
            continue;
        }

        return { response: resp, finalUrl: currentUrl };
    }

    const err = new Error('Live TV upstream redirect loop');
    err.statusCode = 502;
    throw err;
}

// GET /api/tv/live-tv/channels — Normalized Smart TV Live TV catalog (categories + channels + SVG logos + direct/proxy streams)
router.get('/live-tv/channels', tvCatalogLimiter, (req, res) => {
    try {
        const view = buildSmartTvLiveCatalogView();
        const includeLogoSvg = String(req.query?.includeLogoSvg ?? '1').trim().toLowerCase() !== '0' &&
            String(req.query?.includeLogoSvg ?? '1').trim().toLowerCase() !== 'false';
        const rawCat = String(req.query?.category || '').trim().toLowerCase();
        const featuredOnly = req.query?.featured === '1' || String(req.query?.featured || '').toLowerCase() === 'true';
        const rawQuery = String(req.query?.q || '').trim().slice(0, 80);

        let categoryId = '';
        if (rawCat && rawCat !== 'all') {
            const matchedCat = view.categories.find((c) => c.id === rawCat || c.slug === rawCat);
            categoryId = matchedCat ? matchedCat.id : rawCat;
        }

        let channels = includeLogoSvg ? view.channelsWithSvg : view.channelsNoSvg;
        if (categoryId) {
            channels = channels.filter((ch) => ch.category === categoryId);
        }
        if (featuredOnly) {
            channels = channels.filter((ch) => ch.featured);
        }
        if (rawQuery) {
            const qNorm = normalizeLiveTvSearchVi(rawQuery);
            const qCompact = qNorm.replace(/\s+/g, '');
            if (qNorm) {
                channels = channels.filter((ch) => {
                    const idx = view.searchIndexBySlug.get(ch.slug);
                    if (!idx) return false;
                    return idx.norm.includes(qNorm) || (qCompact && idx.compact.includes(qCompact));
                });
            }
        }

        const isGuestGated = Boolean(req.tvRemoteConfig?.disableGuestTv === true);
        const querySig = `${includeLogoSvg ? '1' : '0'}:${categoryId || 'all'}:${featuredOnly ? '1' : '0'}:${rawQuery}`;
        const etagHash = crypto.createHash('sha1').update(`${view.digestHex}|${querySig}`).digest('hex').slice(0, 12);
        const etag = `W/"tv-livetv-${etagHash}"`;

        if (isGuestGated) {
            res.setHeader('Cache-Control', 'private, no-store');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
            res.setHeader('CDN-Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
            res.setHeader('ETag', etag);
            if (req.headers['if-none-match'] === etag) {
                return res.status(304).end();
            }
        }

        return res.status(200).json({
            success: true,
            version: view.version,
            updatedAt: view.updatedAt,
            assetVersion: view.assetVersion,
            totalChannels: view.totalChannels,
            filteredCount: channels.length,
            defaultChannelSlug: view.defaultChannelSlug,
            categories: view.categories,
            channels
        });
    } catch (err) {
        console.error('[TV LiveTV Channels]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            code: 'LIVE_TV_LOAD_ERROR',
            message: 'Không thể tải danh sách kênh TV lúc này.'
        });
    }
});

// GET /api/tv/live-tv/channels/:slug (and alias /api/tv/live-tv/channel/:slug)
router.get(['/live-tv/channels/:slug', '/live-tv/channel/:slug'], tvCatalogLimiter, (req, res) => {
    try {
        const view = buildSmartTvLiveCatalogView();
        const slug = String(req.params.slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
        const includeLogoSvg = String(req.query?.includeLogoSvg ?? '1').trim().toLowerCase() !== '0' &&
            String(req.query?.includeLogoSvg ?? '1').trim().toLowerCase() !== 'false';
        const channel = (includeLogoSvg ? view.bySlugWithSvg : view.bySlugNoSvg).get(slug) || null;

        if (!channel) {
            res.setHeader('Cache-Control', 'public, max-age=60');
            return res.status(404).json({
                success: false,
                code: 'CHANNEL_NOT_FOUND',
                error: 'Channel not found',
                message: 'Không tìm thấy kênh truyền hình.'
            });
        }

        if (req.tvRemoteConfig?.disableGuestTv === true) {
            res.setHeader('Cache-Control', 'private, no-store');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        }
        return res.status(200).json({
            success: true,
            channel
        });
    } catch (err) {
        console.error('[TV LiveTV Channel Detail]', err.message);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({
            success: false,
            code: 'LIVE_TV_LOAD_ERROR',
            message: 'Không thể tải thông tin kênh TV.'
        });
    }
});

// GET /api/tv/live-tv/logo/:slug(.svg) — Standalone theme-aware broadcast SVG logo for Smart TV UI
router.get('/live-tv/logo/:slug', (req, res) => {
    const rawSlug = String(req.params.slug || '').replace(/\.svg$/i, '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    const channel = liveTvService.getChannelBySlug(rawSlug);
    if (!channel) {
        res.setHeader('Cache-Control', 'public, max-age=60');
        return res.status(404).type('text/plain; charset=utf-8').send('Channel logo not found');
    }

    const variant = String(req.query?.variant || 'tile').trim().toLowerCase();
    const theme = String(req.query?.theme || 'dark').trim().toLowerCase() === 'light' ? 'light' : 'dark';
    const assetVersion = String(liveTvService.TV_ASSET_VERSION || '20261219tv17');
    const etag = `W/"tv-logo-${channel.slug}-${variant}-${theme}-${assetVersion}"`;

    res.removeHeader('Access-Control-Allow-Credentials');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
    res.setHeader('ETag', etag);

    if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
    }

    const svg = renderSmartTvLiveLogoSvg(channel, variant, { standalone: true, theme });
    return res.status(200).send(svg);
});

// GET /api/tv/live-tv/stream — SSRF-safe HMAC-signed live HLS proxy fallback (only used if direct HLS fails on a TV WebView)
router.get('/live-tv/stream', tvLiveStreamProxyLimiter, async (req, res) => {
    const setLiveProxyCors = () => {
        res.removeHeader('Access-Control-Allow-Credentials');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Type');
    };
    setLiveProxyCors();

    const slug = String(req.query?.slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!slug) {
        return res.status(400).json({ success: false, code: 'MISSING_SLUG', error: 'Missing channel slug' });
    }

    const view = buildSmartTvLiveCatalogView();
    const channel = liveTvService.getChannelBySlug(slug);
    if (!channel || !Array.isArray(channel.streams) || channel.streams.length === 0) {
        return res.status(404).json({ success: false, code: 'CHANNEL_NOT_FOUND', error: 'Channel not found' });
    }

    const requestedSource = String(req.query?.source || '').trim();
    const streamObj = requestedSource
        ? channel.streams.find((s) => s.id === requestedSource)
        : channel.streams[0];
    if (!streamObj || !streamObj.url) {
        return res.status(404).json({ success: false, code: 'SOURCE_NOT_FOUND', error: 'Stream source not found' });
    }

    const rawChildUrl = typeof req.query?.u === 'string' ? req.query.u.trim() : '';
    let targetUrl = streamObj.url;
    if (rawChildUrl) {
        const sig = String(req.query?.sig || '').trim();
        if (!verifyLiveTvProxySignature(channel.slug, streamObj.id, rawChildUrl, sig)) {
            return res.status(403).json({ success: false, code: 'INVALID_STREAM_SIGNATURE', error: 'Invalid stream signature' });
        }
        targetUrl = rawChildUrl;
    }

    const upstreamAbort = typeof AbortController === 'function' ? new AbortController() : null;
    const onClientClose = () => {
        try { upstreamAbort?.abort(); } catch (_) {}
    };
    req.on('close', onClientClose);

    try {
        const reqHeaders = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': '*/*'
        };
        if (streamObj.referer && typeof streamObj.referer === 'string') {
            reqHeaders['Referer'] = streamObj.referer;
        }
        if (streamObj.origin && typeof streamObj.origin === 'string') {
            reqHeaders['Origin'] = streamObj.origin;
        }
        if (req.headers.range && rawChildUrl) {
            reqHeaders['Range'] = String(req.headers.range);
        }

        const { response: upstreamRes, finalUrl } = await fetchLiveTvUpstreamFollowingSafeRedirects(
            targetUrl,
            view.allowedCuratedPorts,
            reqHeaders,
            upstreamAbort?.signal
        );

        if (upstreamRes.status < 200 || upstreamRes.status >= 300) {
            try { upstreamRes.data?.destroy?.(); } catch (_) {}
            res.setHeader('Cache-Control', 'no-store');
            return res.status(502).json({
                success: false,
                code: 'UPSTREAM_LIVE_ERROR',
                upstreamStatus: upstreamRes.status,
                error: 'Live TV upstream returned non-2xx status'
            });
        }

        const contentType = String(upstreamRes.headers?.['content-type'] || '').toLowerCase();
        const isLikelyM3u8 =
            !rawChildUrl ||
            contentType.includes('mpegurl') ||
            contentType.includes('m3u8') ||
            /\.m3u8(?:$|\?)/i.test(finalUrl);

        if (isLikelyM3u8) {
            const chunks = [];
            let totalBytes = 0;
            const textBuf = await new Promise((resolve, reject) => {
                upstreamRes.data.on('data', (chunk) => {
                    totalBytes += chunk.length;
                    if (totalBytes > LIVE_TV_PROXY_MAX_M3U8_BYTES) {
                        upstreamRes.data.destroy();
                        reject(new Error('M3U8 playlist too large'));
                        return;
                    }
                    chunks.push(chunk);
                });
                upstreamRes.data.on('end', () => resolve(Buffer.concat(chunks)));
                upstreamRes.data.on('error', reject);
            });

            if (res.headersSent || res.writableEnded) return;
            const text = textBuf.toString('utf8');
            if (text.trimStart().startsWith('#EXTM3U')) {
                const rewritten = rewriteLiveTvM3u8Content(text, finalUrl, channel.slug, streamObj.id);
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
                res.setHeader('Pragma', 'no-cache');
                return res.status(200).send(rewritten);
            }

            // Fallback if upstream returned binary payload despite .m3u8 hint
            res.setHeader('Content-Type', contentType || 'application/octet-stream');
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).send(textBuf);
        }

        // Binary segment / key streaming (no buffering in RAM)
        const outType = contentType || (/\.ts(?:$|\?)/i.test(finalUrl) ? 'video/mp2t' : 'application/octet-stream');
        res.status(upstreamRes.status);
        res.setHeader('Content-Type', outType);
        if (upstreamRes.headers?.['content-length']) {
            res.setHeader('Content-Length', upstreamRes.headers['content-length']);
        }
        if (upstreamRes.headers?.['content-range']) {
            res.setHeader('Content-Range', upstreamRes.headers['content-range']);
        }
        res.setHeader('Cache-Control', 'public, max-age=15');

        const cleanupStream = () => {
            try { upstreamRes.data?.destroy?.(); } catch (_) {}
        };
        res.on('close', cleanupStream);
        upstreamRes.data.on('error', () => {
            if (!res.headersSent) {
                res.status(502).end();
            } else {
                res.end();
            }
        });
        upstreamRes.data.pipe(res);
    } catch (err) {
        if (req.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
            return;
        }
        const status = Number(err?.statusCode) || 503;
        res.setHeader('Cache-Control', 'no-store');
        if (!res.headersSent) {
            return res.status(status).json({
                success: false,
                code: status === 403 ? 'LIVE_STREAM_FORBIDDEN' : 'LIVE_STREAM_PROXY_FAILED',
                error: err?.message || 'Failed to proxy live stream'
            });
        }
    } finally {
        req.removeListener('close', onClientClose);
    }
});

// ==========================================
// 9. GLOBAL TV CATALOG CACHE INVALIDATION HOOK (P0-4)
// ==========================================
global.invalidateTvCatalogCaches = (slug) => {
    const cleanSlug = String(slug || '').trim().toLowerCase();
    _tvLiveCatalogMemo = null;
    try { liveTvService.invalidateCache(); } catch (_) {}
    _hiddenSlugCache = { set: new Set(), ts: 0 };
    _tvDesktopHeroCache = { doc: null, ts: 0, loaded: false };
    tvHomeCache = null;
    tvBrowseCache.clear();
    tvSearchCache.clear();
    tvCastCache.clear();
    if (cleanSlug) {
        tvMovieDetailCache.delete(cleanSlug);
        tvMovieMissCache.delete(cleanSlug);
        try {
            const cSlug = bilingualService.getCanonicalSlug(cleanSlug);
            if (cSlug) {
                tvMovieDetailCache.delete(cSlug);
                tvMovieMissCache.delete(cSlug);
            }
        } catch (_) {}
    } else {
        tvMovieDetailCache.clear();
        tvMovieMissCache.clear();
    }
    try {
        if (typeof global.invalidateStreamHiddenCache === 'function') {
            global.invalidateStreamHiddenCache(cleanSlug || undefined);
        }
    } catch (_) {}
};

// Auto-refresh /home cache when remote config (e.g. tvHeroMode) updates
try {
    if (typeof tvFleet.registerConfigUpdatedHook === 'function') {
        tvFleet.registerConfigUpdatedHook((kind) => {
            if (kind === 'remote') {
                _tvDesktopHeroCache = { doc: null, ts: 0, loaded: false };
                tvHomeCache = null;
            }
        });
    }
} catch (_) {}

router._internal = {
    buildTvHomePayload,
    loadSyncedDesktopHeroDoc,
    normalizeSyncedDesktopHeroItem,
    normalizeSyncedTop10Item,
    classifyTvServerStreamTier,
    assembleOrderedTvServers,
    normalizeEpisodeServers,
    normalizeDeadSubtitleMirrorUrl,
    isBlockedTvEmbedUrl,
    resolveTvMoviePayload
};

module.exports = router;

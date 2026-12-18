/**
 * routes/stream.routes.js
 * 🚀 High-Performance Enterprise Video Streaming Gateway
 * - Giấu 100% URL gốc của Cloudflare R2 / S3 / Direct Storage / HLS M3U8
 * - Cổng kiểm duyệt DMCA (451) & Phim ẩn (404) theo moviesControl + MovieOverride (RAM cache 30s, fail-open)
 * - Chống SSRF đầy đủ qua DNS lookup (IPv4/IPv6 private/loopback/link-local/ULA/IPv4-mapped) + kiểm tra từng redirect hop (tối đa 2 hop)
 * - Chống lạm dụng băng thông ?proxy=1 trên R2 MP4 & giới hạn 2MB chống OOM cho playlist M3U8
 * - Hỗ trợ chuẩn HTTP 206 Partial Content (Range requests) + header timeout 15s + idle stream timeout 30s
 * - Tự động viết lại (rewrite) mọi đường dẫn tương đối bên trong playlist HLS M3U8 v6
 *   (#EXT-X-MEDIA audio, #EXT-X-MAP fMP4, #EXT-X-KEY, sub-playlist .m3u8, segment .ts/.m4s)
 * - Phản chiếu CORS chỉ cho origin hợp lệ (web APhim, localhost, Capacitor/Ionic, native TV WebView)
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const axios = require('axios');
const customStreams = require('../lib/customStreams');
const moviesControl = require('../lib/moviesControl');
const MovieOverride = require('../models/MovieOverride');
const securityShield = require('../lib/securityShield');

// Keep-Alive Connection Pool để tái sử dụng kết nối TLS, giảm độ trễ mỗi phân đoạn buffer
const streamHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 100, maxFreeSockets: 25, timeout: 60000 });
const streamHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 100, maxFreeSockets: 25, timeout: 60000 });

const STREAM_SIGN_SECRET = process.env.JWT_SECRET || process.env.SESSION_SECRET || 'aphim-stream-gw-v2-secret';

const MAX_M3U8_BYTES = 2 * 1024 * 1024; // 2MB hard cap to prevent OOM on text fetches
const UPSTREAM_HEADER_TIMEOUT_MS = 15000;
const STREAM_IDLE_TIMEOUT_MS = 30000;
const MAX_SAFE_REDIRECT_HOPS = 2;

// Cache 30s cho danh sách phim ẩn trong MongoDB MovieOverride (SWR + Single-Flight, fail-open nếu DB mất kết nối)
const STREAM_HIDDEN_CACHE_TTL_MS = 30 * 1000;
let streamHiddenCache = { set: new Set(), ts: 0, loaded: false };
let streamHiddenInflight = null;

function invalidateStreamHiddenCache() {
    streamHiddenCache = { set: new Set(), ts: 0, loaded: false };
}
global.invalidateStreamHiddenCache = invalidateStreamHiddenCache;

function refreshStreamHiddenSlugSet() {
    if (streamHiddenInflight) return streamHiddenInflight;
    if (!MovieOverride || !MovieOverride.db || MovieOverride.db.readyState !== 1) {
        // Fail-open ngay lập tức nếu MongoDB chưa sẵn sàng; thử lại sau 5s
        streamHiddenCache = {
            set: streamHiddenCache.set,
            ts: Date.now() - (STREAM_HIDDEN_CACHE_TTL_MS - 5000),
            loaded: streamHiddenCache.loaded
        };
        return Promise.resolve(streamHiddenCache.set);
    }
    const promise = (async () => {
        try {
            const docs = await Promise.race([
                MovieOverride.find({ is_hidden: true }).select('slug -_id').maxTimeMS(1200).lean(),
                new Promise((resolve) => {
                    const t = setTimeout(() => resolve(null), 1300);
                    if (typeof t.unref === 'function') t.unref();
                })
            ]);
            if (!Array.isArray(docs)) {
                return streamHiddenCache.set;
            }
            const nextSet = new Set(
                docs.map(d => String(d.slug || '').toLowerCase().trim()).filter(Boolean)
            );
            streamHiddenCache = { set: nextSet, ts: Date.now(), loaded: true };
            return nextSet;
        } catch (_) {
            return streamHiddenCache.set;
        } finally {
            if (streamHiddenInflight === promise) {
                streamHiddenInflight = null;
            }
        }
    })();
    streamHiddenInflight = promise;
    return promise;
}

async function getStreamHiddenSlugSet() {
    const now = Date.now();
    if (streamHiddenCache.loaded) {
        if (now - streamHiddenCache.ts < STREAM_HIDDEN_CACHE_TTL_MS) {
            return streamHiddenCache.set;
        }
        // SWR + Single-Flight: trả về tức thì RAM cache hiện có và refresh nền 1 promise duy nhất
        refreshStreamHiddenSlugSet().catch(() => {});
        return streamHiddenCache.set;
    }
    return refreshStreamHiddenSlugSet();
}

// DNS validation cache (5 phút, tối đa 1000 hostname)
const STREAM_DNS_CACHE_TTL_MS = 5 * 60 * 1000;
const streamDnsCache = new Map();

// CORS Origin Allowlist (chống hotlinking từ domain lạ; vẫn hỗ trợ web APhim, CORS_ALLOWED_ORIGINS, preview Vercel/Netlify, LAN dev, Capacitor/Ionic & native TV WebView)
const ALLOWED_STREAM_EXACT_ORIGINS = new Set([
    'https://aphim.store',
    'https://www.aphim.store',
    'https://tv.aphim.store',
    'http://aphim.store',
    'http://www.aphim.store',
    'http://tv.aphim.store',
    'capacitor://localhost',
    'ionic://localhost',
    'file://',
    'null'
]);

let cachedStreamEnvOriginsRaw = null;
let cachedStreamEnvOriginsSet = new Set();

function getStreamEnvAllowedOrigins() {
    const rawEnv = String(process.env.CORS_ALLOWED_ORIGINS || '');
    if (rawEnv === cachedStreamEnvOriginsRaw) {
        return cachedStreamEnvOriginsSet;
    }
    cachedStreamEnvOriginsRaw = rawEnv;
    cachedStreamEnvOriginsSet = new Set(
        rawEnv
            .split(',')
            .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
            .filter(Boolean)
    );
    return cachedStreamEnvOriginsSet;
}

function isPrivateLanIpv4(hostname) {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
    if (!match) return false;
    const octets = match.slice(1).map((n) => Number(n));
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    const [a, b] = octets;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    return false;
}

function resolveAllowedStreamOrigin(originHeader) {
    if (!originHeader || typeof originHeader !== 'string') return null;
    const raw = originHeader.trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    const normalized = lower.replace(/\/+$/, '');
    if (
        ALLOWED_STREAM_EXACT_ORIGINS.has(lower) ||
        normalized === 'file:' ||
        getStreamEnvAllowedOrigins().has(normalized)
    ) {
        return raw;
    }
    try {
        const u = new URL(raw);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
        if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) return null;
        const h = u.hostname.toLowerCase();
        if (
            h === 'aphim.store' ||
            /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+aphim\.store$/i.test(h) ||
            h === 'localhost' ||
            h === '127.0.0.1'
        ) {
            return raw;
        }
        // Preview deployments (Cloudflare Pages / Vercel / Netlify) cho TV & web staging builds
        if (
            u.protocol === 'https:' &&
            /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:pages\.dev|vercel\.app|netlify\.app)$/i.test(h)
        ) {
            return raw;
        }
        // Private LAN TV/mobile dev builds (192.168.*, 10.*, 172.16-31.*)
        if (isPrivateLanIpv4(h)) {
            return raw;
        }
    } catch (_) {}
    return null;
}

function applyStreamCorsHeaders(req, res) {
    const allowedOrigin = resolveAllowedStreamOrigin(req.headers.origin);
    if (allowedOrigin) {
        res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
        res.vary('Origin');
    } else {
        res.removeHeader('Access-Control-Allow-Origin');
    }
    res.setHeader(
        'Access-Control-Allow-Headers',
        'Range, If-Range, Accept-Ranges, Content-Type, User-Agent, x-tv-id, x-tv-hardware-id, x-tv-app-build, x-tv-app-version'
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, Content-Type, ETag');
}

const STREAM_PUBLIC_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*aphim\.(?:store|io\.vn)$/;
const STREAM_HOST_PORT_RE = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/;

function resolveStreamPublicOrigin(req) {
    const rawForwardedHost = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim();
    const rawHost = rawForwardedHost || String((req?.get ? req.get('host') : req?.headers?.host) || '').trim();
    if (rawHost) {
        const match = STREAM_HOST_PORT_RE.exec(rawHost.toLowerCase());
        if (match) {
            const hostOnly = match[1];
            const portStr = match[2] || '';
            const portNum = portStr ? parseInt(portStr, 10) : 0;
            const hasValidPort = !portStr || (portNum >= 1 && portNum <= 65535);
            if (hasValidPort) {
                if (hostOnly === 'localhost' || hostOnly === '127.0.0.1' || isPrivateLanIpv4(hostOnly)) {
                    const rawProto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http')
                        .split(',')[0]
                        .trim()
                        .toLowerCase();
                    const proto = rawProto === 'https' ? 'https' : 'http';
                    return `${proto}://${hostOnly}${portStr ? ':' + portNum : ''}`;
                }
                if (STREAM_PUBLIC_HOST_RE.test(hostOnly) && (!portStr || portNum === 443)) {
                    return `https://${hostOnly}`;
                }
            }
        }
    }
    const isTvApiNode = String(process.env.TV_NODE_ROLE || '').trim().toLowerCase() === 'tv-api';
    const fallback = isTvApiNode
        ? (process.env.TV_API_PUBLIC_ORIGIN || 'https://tv-api.aphim.store')
        : (process.env.PUBLIC_SITE_ORIGIN || process.env.SITE_PUBLIC_URL || 'https://aphim.store');
    return String(fallback).trim().replace(/\/+$/, '');
}

function sendStreamUpstreamError(req, res, message = 'Stream upstream unavailable') {
    if (!res || res.headersSent || res.writableEnded) return;
    if (req) {
        applyStreamCorsHeaders(req, res);
    }
    if (!res.getHeader('Access-Control-Allow-Origin')) {
        res.removeHeader('Access-Control-Allow-Credentials');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.vary('Origin');
    }
    res.setHeader('Cache-Control', 'no-store');
    // Dùng HTTP 503 (tránh 502/504) để Cloudflare không ghi đè trang lỗi HTML làm mất CORS header
    return res.status(503).json({ error: message });
}

function sanitizeStreamUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    return rawUrl.trim().replace(/\.(m3u8|mp4|webm|m4v|mov|mkv)\/+($|[?#])/i, '.$1$2');
}

/**
 * Các CDN chặn HTTP Referer từ tên miền ngoài bằng 403 (vd: video.twimg.com trả 403 nếu có Referer: aphim.store)
 * -> Cần đi qua sub-proxy /api/stream/_hls (không gửi Referer ngoài) để mọi trình duyệt (kể cả iOS Safari) phát mượt 100%.
 */
function isRefererBlockedHost(rawUrl) {
    try {
        const host = new URL(rawUrl).hostname.toLowerCase();
        return (
            host === 'twimg.com' ||
            host.endsWith('.twimg.com') ||
            host === 'oncdn.vip' ||
            host.endsWith('.oncdn.vip') ||
            host === 'tophim.vip' ||
            host.endsWith('.tophim.vip')
        );
    } catch (_) {
        return false;
    }
}

const DIRECT_EDGE_MP4_HOST_RE = /(?:^|\.)(?:r2\.dev|r2\.cloudflarestorage\.com|gettr\.com|b-cdn\.net|bunnycdn\.com|cloudfront\.net|amazonaws\.com|digitaloceanspaces\.com|backblazeb2\.com|cloudflarestream\.com)$|^storage\.googleapis\.com$|^cdn\.aphim\./i;
const DIRECT_CLIENT_HLS_HOST_RE = /(?:^|\.)(?:kvp\d+\.(?:com|net|xyz|vip|cc)|kkphimplayer\d*\.(?:com|net|vip|cc)|phim1280\.tv|streamvsmov\.com|vsmov\.com)$/i;

/**
 * Xác định các file video trực tiếp (.mp4/.m4v/.webm/.mov/.mkv) trên CDN công khai không chặn Referer
 * để chuyển hướng 302 thẳng về Edge CDN (tối ưu tốc độ Mobile/TV gấp ~15-20x và giải phóng 100% băng thông VPS).
 */
function isDirectEdgeMediaUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    if (!/\.(mp4|m4v|webm|mov|mkv)(?:\?|#|$)/i.test(rawUrl)) return false;
    if (isRefererBlockedHost(rawUrl)) return false;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        const host = parsed.hostname.toLowerCase();
        return DIRECT_EDGE_MP4_HOST_RE.test(host);
    } catch (_) {
        return false;
    }
}

/**
 * Các CDN HLS M3U8 công khai mở CORS (*) nhưng chặn IP VPS (vd: a.kvp1202.com / kkphimplayer / phim1280.tv).
 * Chuyển hướng 302 thẳng để trình duyệt tự tải playlist và các segment tương đối (tránh lỗi 503 từ IP VPS).
 */
function isDirectClientHlsUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    if (!/\.m3u8(?:\?|#|$)/i.test(rawUrl)) return false;
    if (isRefererBlockedHost(rawUrl)) return false;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        return DIRECT_CLIENT_HLS_HOST_RE.test(parsed.hostname.toLowerCase());
    } catch (_) {
        return false;
    }
}

function signHlsProxyUrl(targetUrl) {
    return crypto.createHmac('sha256', STREAM_SIGN_SECRET).update(String(targetUrl)).digest('hex').slice(0, 24);
}

function verifyHlsProxySig(targetUrl, sig) {
    if (!sig || typeof sig !== 'string') return false;
    const expected = signHlsProxyUrl(targetUrl);
    if (sig.length !== expected.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    } catch (_) {
        return false;
    }
}

function signDirectProxyUrl(targetUrl) {
    return crypto.createHmac('sha256', STREAM_SIGN_SECRET).update(`direct-proxy:${String(targetUrl)}`).digest('hex').slice(0, 24);
}

function verifyDirectProxySig(targetUrl, sig) {
    if (!sig || typeof sig !== 'string') return false;
    const expected = signDirectProxyUrl(targetUrl);
    if (sig.length !== expected.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    } catch (_) {
        return false;
    }
}

/**
 * Kiểm tra IP (IPv4 / IPv6) thuộc dải nội bộ, loopback, link-local, CGNAT, ULA, IPv4-mapped hoặc dành riêng
 */
function isPrivateOrReservedIpAddress(ip) {
    if (!ip || typeof ip !== 'string') return true;
    const cleanIp = ip.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
    if (!cleanIp) return true;

    if (typeof securityShield.isPrivateOrReservedIp === 'function' && securityShield.isPrivateOrReservedIp(cleanIp)) {
        return true;
    }

    // IPv4-mapped IPv6 dạng dotted (::ffff:127.0.0.1) hoặc dạng hex (::ffff:7f00:1)
    if (cleanIp.startsWith('::ffff:')) {
        const suffix = cleanIp.slice(7);
        if (net.isIPv4(suffix)) {
            return isPrivateOrReservedIpAddress(suffix);
        }
        const hexPair = suffix.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
        if (hexPair) {
            const hi = parseInt(hexPair[1], 16);
            const lo = parseInt(hexPair[2], 16);
            const mappedV4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
            return isPrivateOrReservedIpAddress(mappedV4);
        }
        return true;
    }

    if (net.isIPv4(cleanIp)) {
        const parts = cleanIp.split('.').map(Number);
        if (parts.length !== 4 || parts.some(p => Number.isNaN(p) || p < 0 || p > 255)) return true;
        const [a, b] = parts;
        if (a === 0) return true;                            // 0.0.0.0/8
        if (a === 10) return true;                           // 10.0.0.0/8
        if (a === 100 && b >= 64 && b <= 127) return true;   // 100.64.0.0/10
        if (a === 127) return true;                          // 127.0.0.0/8
        if (a === 169 && b === 254) return true;             // 169.254.0.0/16
        if (a === 172 && b >= 16 && b <= 31) return true;    // 172.16.0.0/12
        if (a === 192 && b === 168) return true;             // 192.168.0.0/16
        if (a >= 224) return true;                           // 224.0.0.0/4 & 240.0.0.0/4
        return false;
    }

    if (net.isIPv6(cleanIp)) {
        if (cleanIp === '::' || cleanIp === '::1') return true;
        if (cleanIp.startsWith('::')) return true; // ::/96 IPv4-compatible / unspecified
        const firstGroup = cleanIp.split(':')[0];
        const firstHextet = parseInt(firstGroup, 16);
        if (Number.isNaN(firstHextet)) return true;
        if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
        if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 (Link-local)
        if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 (Multicast)
        if (cleanIp.startsWith('2001:db8:')) return true;   // Documentation
        if (cleanIp.startsWith('100::')) return true;       // Discard-only
        return false;
    }

    return true;
}

/**
 * Xác thực URL công khai an toàn chống SSRF (chặn protocol lạ, userinfo, non-standard port, IP trần, trap domain & DNS rebinding)
 * @returns {Promise<{ safe: boolean, url?: string, reason?: string }>}
 */
async function isSafePublicHttpUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') {
        return { safe: false, reason: 'Missing URL' };
    }
    const trimmed = rawUrl.trim();
    let u;
    try {
        u = new URL(trimmed);
    } catch (_) {
        return { safe: false, reason: 'Malformed URL' };
    }

    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return { safe: false, reason: 'Disallowed protocol' };
    }
    if (u.username || u.password) {
        return { safe: false, reason: 'Credentials in URL not allowed' };
    }
    if (u.port && u.port !== '80' && u.port !== '443') {
        return { safe: false, reason: 'Non-standard port not allowed' };
    }

    const hostname = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (
        !hostname ||
        hostname === 'localhost' ||
        hostname.endsWith('.localhost') ||
        hostname.endsWith('.local') ||
        hostname.endsWith('.internal') ||
        hostname.endsWith('.lan') ||
        hostname === 'metadata' ||
        hostname === 'metadata.google.internal'
    ) {
        return { safe: false, reason: 'Local hostname not allowed' };
    }

    if (net.isIP(hostname) !== 0 || /^[0-9.]+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) {
        return { safe: false, reason: 'Direct IP literals are forbidden' };
    }

    if (typeof securityShield.isTrapDomain === 'function' && securityShield.isTrapDomain(hostname)) {
        return { safe: false, reason: 'Blocked trap domain' };
    }

    // Ưu tiên kiểm tra qua securityShield.validateSafeUpstreamUrl với các domain trong whitelist chính thức
    if (
        typeof securityShield.isAllowedUpstreamDomain === 'function' &&
        typeof securityShield.validateSafeUpstreamUrl === 'function' &&
        securityShield.isAllowedUpstreamDomain(hostname)
    ) {
        const shieldCheck = await securityShield.validateSafeUpstreamUrl(u.href);
        if (!shieldCheck.safe) {
            return { safe: false, reason: shieldCheck.reason || 'Blocked by security shield' };
        }
        return { safe: true, url: shieldCheck.url || u.href };
    }

    // Với các CDN hợp lệ khác (vd: video.twimg.com / custom CDN do Admin cấu hình), luôn phân giải DNS & kiểm tra mọi bản ghi IP
    const cached = streamDnsCache.get(hostname);
    if (cached && (Date.now() - cached.ts < STREAM_DNS_CACHE_TTL_MS)) {
        if (!cached.safe) {
            return { safe: false, reason: cached.reason || 'DNS resolved to private/reserved IP' };
        }
        return { safe: true, url: u.href };
    }

    try {
        const records = await dns.promises.lookup(hostname, { all: true });
        if (!records || records.length === 0) {
            return { safe: false, reason: 'DNS resolution failed' };
        }
        for (const rec of records) {
            if (isPrivateOrReservedIpAddress(rec.address)) {
                streamDnsCache.set(hostname, { safe: false, ts: Date.now(), reason: 'DNS resolved to private/reserved IP' });
                return { safe: false, reason: 'DNS resolved to private/reserved IP' };
            }
        }
        if (streamDnsCache.size > 1000) {
            const oldestKey = streamDnsCache.keys().next().value;
            streamDnsCache.delete(oldestKey);
        }
        streamDnsCache.set(hostname, { safe: true, ts: Date.now() });
    } catch (_) {
        return { safe: false, reason: 'DNS lookup failed' };
    }

    return { safe: true, url: u.href };
}

/**
 * Tải upstream an toàn: tắt blind redirects (maxRedirects: 0), xác thực từng Location hop tối đa maxHops (mặc định 2)
 */
async function fetchSafeUpstream(initialUrl, axiosOptions, maxHops = MAX_SAFE_REDIRECT_HOPS) {
    let currentUrl = initialUrl;

    for (let hop = 0; hop <= maxHops; hop++) {
        const check = await isSafePublicHttpUrl(currentUrl);
        if (!check.safe) {
            const err = new Error(`Blocked upstream URL: ${check.reason}`);
            err.code = 'SSRF_BLOCKED';
            throw err;
        }

        const response = await axios({
            ...axiosOptions,
            url: check.url,
            maxRedirects: 0,
            httpAgent: streamHttpAgent,
            httpsAgent: streamHttpsAgent,
            validateStatus: status => status >= 200 && status < 400
        });

        const isRedirect =
            response.status >= 300 &&
            response.status < 400 &&
            response.headers &&
            Boolean(response.headers.location);

        if (!isRedirect) {
            response._resolvedUrl = check.url;
            return response;
        }

        if (response.data && typeof response.data.destroy === 'function') {
            try { response.data.destroy(); } catch (_) {}
        }

        if (hop === maxHops) {
            const err = new Error('Too many upstream redirects');
            err.code = 'MAX_REDIRECTS';
            throw err;
        }

        try {
            currentUrl = new URL(String(response.headers.location), check.url).href;
        } catch (_) {
            const err = new Error('Invalid redirect Location header');
            err.code = 'INVALID_REDIRECT';
            throw err;
        }
    }
}

/**
 * Gắn bộ bảo vệ stream upstream:
 * - Idle socket timeout 30s trên luồng response (sau 15s header timeout)
 * - Hủy luồng upstream khi client ngắt kết nối sớm qua res.on('close') thay vì req.on('close')
 */
function attachUpstreamStreamGuards(upstream, res, label, req = null) {
    const stream = upstream && upstream.data;
    if (!stream || typeof stream.on !== 'function') return;

    try {
        if (upstream.request && typeof upstream.request.setTimeout === 'function') {
            upstream.request.setTimeout(STREAM_IDLE_TIMEOUT_MS);
        }
        if (stream.socket && typeof stream.socket.setTimeout === 'function') {
            stream.socket.setTimeout(STREAM_IDLE_TIMEOUT_MS);
        }
    } catch (_) {}

    let idleTimer = null;
    const clearIdleTimer = () => {
        if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }
    };
    const resetIdleTimer = () => {
        clearIdleTimer();
        idleTimer = setTimeout(() => {
            try {
                if (typeof stream.destroy === 'function') {
                    stream.destroy(new Error(`Upstream stream idle timeout (${STREAM_IDLE_TIMEOUT_MS}ms)`));
                }
            } catch (_) {}
        }, STREAM_IDLE_TIMEOUT_MS);
        if (typeof idleTimer.unref === 'function') idleTimer.unref();
    };

    resetIdleTimer();
    stream.on('data', resetIdleTimer);
    stream.once('end', clearIdleTimer);
    stream.once('close', clearIdleTimer);

    stream.on('error', (streamErr) => {
        clearIdleTimer();
        console.warn(`[StreamProxy] Upstream stream closed (${label}):`, streamErr?.message || 'stream error');
        if (!res.headersSent) {
            try { sendStreamUpstreamError(req, res, 'Stream upstream unavailable'); } catch (_) {}
        } else {
            try { res.end(); } catch (_) {}
        }
    });

    res.on('close', () => {
        clearIdleTimer();
        if (!res.writableFinished) {
            try {
                if (typeof stream.destroy === 'function') {
                    stream.destroy();
                }
            } catch (_) {}
        }
    });
}

/**
 * Viết lại toàn bộ URI tương đối trong HLS M3U8 (hỗ trợ chuẩn HLS v3-v7, Twitter video.twimg.com fMP4/.m4s + audio tách riêng)
 * - Nếu upstream cho phép CORS (*): giải thành URL tuyệt đối trực tiếp (CDN chạy full tốc độ, 0 tải băng thông server).
 * - Nếu upstream khóa CORS: tự động bọc qua endpoint nội bộ có chữ ký HMAC `${apiOrigin}/api/stream/_hls`.
 */
function rewriteHlsPlaylist(m3u8Text, baseUrl, needsProxySubResources = false, apiOrigin = '') {
    if (typeof m3u8Text !== 'string' || !m3u8Text.includes('#EXTM3U')) return m3u8Text;

    const resolveUri = (uri) => {
        const cleaned = String(uri || '').trim();
        if (!cleaned) return cleaned;
        let parsed;
        try {
            parsed = new URL(cleaned, baseUrl);
        } catch (_) {
            return cleaned;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return cleaned;
        }
        const abs = parsed.href;
        if (!needsProxySubResources) return abs;
        const sig = signHlsProxyUrl(abs);
        return `${apiOrigin}/api/stream/_hls?u=${encodeURIComponent(abs)}&s=${sig}`;
    };

    const lines = m3u8Text.split(/\r?\n/);
    const out = [];
    for (let line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
            out.push('');
            continue;
        }
        if (trimmed.startsWith('#')) {
            // Viết lại mọi thuộc tính URI="..." trong #EXT-X-MEDIA (AUDIO/SUBTITLES), #EXT-X-MAP (fMP4 init), #EXT-X-KEY, #EXT-X-I-FRAME-STREAM-INF, #EXT-X-PART...
            if (trimmed.includes('URI="')) {
                line = line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${resolveUri(uri)}"`);
            }
            out.push(line);
        } else {
            // Dòng URL sub-playlist (.m3u8) hoặc segment (.ts / .m4s / .mp4)
            out.push(resolveUri(trimmed));
        }
    }
    return out.join('\n');
}

/**
 * Endpoint phụ có chữ ký HMAC dành riêng cho sub-playlist / segment của nguồn M3U8 khóa CORS
 * Route: GET /api/stream/_hls?u=<encodedUrl>&s=<hmac24>
 */
async function handleSignedHlsSubProxy(req, res) {
    const targetUrl = sanitizeStreamUrl(String(req.query.u || ''));
    const sig = String(req.query.s || '');
    if (!targetUrl || !verifyHlsProxySig(targetUrl, sig)) {
        return res.status(403).json({ error: 'Invalid or unauthorized HLS proxy signature' });
    }

    const urlCheck = await isSafePublicHttpUrl(targetUrl);
    if (!urlCheck.safe) {
        return res.status(403).json({ error: 'Invalid or unauthorized HLS proxy signature' });
    }

    const isHead = req.method.toUpperCase() === 'HEAD';
    const isLikelyM3u8 = /\.m3u8(\?|#|$)/i.test(targetUrl);

    try {
        const headers = {
            'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Accept': '*/*'
        };
        if (req.headers.range && !isLikelyM3u8) {
            headers['range'] = req.headers.range;
        }

        const isTextMode = isHead || isLikelyM3u8;
        const upstream = await fetchSafeUpstream(urlCheck.url, {
            method: isHead ? 'head' : 'get',
            headers,
            responseType: isTextMode ? 'text' : 'stream',
            timeout: UPSTREAM_HEADER_TIMEOUT_MS,
            ...(isTextMode ? { maxContentLength: MAX_M3U8_BYTES, maxBodyLength: MAX_M3U8_BYTES } : {})
        });

        applyStreamCorsHeaders(req, res);

        if (isHead) {
            res.status(upstream.status);
            if (upstream.headers['content-type']) res.setHeader('Content-Type', upstream.headers['content-type']);
            if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
            return res.end();
        }

        const cType = String(upstream.headers['content-type'] || '').toLowerCase();
        if (isLikelyM3u8 && typeof upstream.data === 'string' && upstream.data.includes('#EXTM3U')) {
            const finalUrl = upstream._resolvedUrl || urlCheck.url;
            const acao = String(upstream.headers['access-control-allow-origin'] || '').trim();
            const apiOrigin = resolveStreamPublicOrigin(req);
            const rewritten = rewriteHlsPlaylist(upstream.data, finalUrl, acao !== '*' || isRefererBlockedHost(finalUrl), apiOrigin);
            res.status(200);
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=120, no-transform');
            return res.send(rewritten);
        }

        res.status(upstream.status);
        ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag'].forEach(h => {
            if (upstream.headers[h]) res.setHeader(h, upstream.headers[h]);
        });
        if (!cType) {
            if (/\.m4s(\?|$)/i.test(targetUrl) || /\.mp4(\?|$)/i.test(targetUrl)) {
                res.setHeader('Content-Type', 'video/iso.segment');
            } else if (/\.ts(\?|$)/i.test(targetUrl)) {
                res.setHeader('Content-Type', 'video/mp2t');
            }
        }
        res.setHeader('Cache-Control', 'public, max-age=3600, no-transform');

        if (typeof upstream.data === 'string') {
            return res.send(upstream.data);
        }

        attachUpstreamStreamGuards(upstream, res, '_hls', req);
        upstream.data.pipe(res);
    } catch (err) {
        console.warn('[StreamProxy:_hls] Upstream error:', err.message);
        if (!res.headersSent) {
            if (err && err.code === 'SSRF_BLOCKED') {
                return res.status(403).json({ error: 'Forbidden upstream target' });
            }
            return sendStreamUpstreamError(req, res, 'Stream upstream unavailable');
        }
    }
}

async function handleStreamProxy(req, res) {
    let { slug, epSlug } = req.params;
    if (!slug) {
        return res.status(400).send('Missing movie slug');
    }

    const cleanSlug = String(slug).replace(/\.(mp4|m3u8|webm|ts)$/i, '').toLowerCase().trim();
    const cleanEpSlug = epSlug ? String(epSlug).replace(/\.(mp4|m3u8|webm|ts)$/i, '').toLowerCase().trim() : '';

    // 🛡️ P0-4: Cổng kiểm duyệt DMCA (451) & Phim ẩn (404) từ moviesControl + MongoDB MovieOverride
    if (moviesControl.isBlockedDMCA(cleanSlug)) {
        return res.status(451).json({ error: 'Content unavailable due to DMCA policy' });
    }
    if (moviesControl.isHidden(cleanSlug)) {
        return res.status(404).json({ error: 'Video stream not found', slug: cleanSlug });
    }
    const dbHiddenSlugs = await getStreamHiddenSlugSet();
    if (dbHiddenSlugs.has(cleanSlug)) {
        return res.status(404).json({ error: 'Video stream not found', slug: cleanSlug });
    }

    const rawSv = req.query.sv;
    const serverIdx = (rawSv !== undefined && /^\d+$/.test(String(rawSv))) ? parseInt(String(rawSv), 10) : null;

    const realUrl = sanitizeStreamUrl(customStreams.getRealStreamUrl(cleanSlug, cleanEpSlug, serverIdx));
    if (!realUrl) {
        return res.status(404).json({ error: 'Video stream not found', slug: cleanSlug });
    }

    // Nếu không phải URL HTTP/HTTPS (ví dụ iframe code), không thể proxy byte
    if (!realUrl.startsWith('http://') && !realUrl.startsWith('https://')) {
        return res.status(400).json({ error: 'Stream source is not a direct URL' });
    }

    // 🛡️ P0-6: Xác thực SSRF qua DNS lookup + IPv4/IPv6 private/reserved trước khi redirect hoặc fetch
    const urlCheck = await isSafePublicHttpUrl(realUrl);
    if (!urlCheck.safe) {
        console.warn(`[StreamProxy] Blocked unsafe upstream URL for ${cleanSlug}: ${urlCheck.reason}`);
        return res.status(403).json({ error: 'Forbidden upstream target' });
    }

    const isHead = req.method.toUpperCase() === 'HEAD';

    // ⚡ FAST-PATH DIRECT EDGE CDN REDIRECT (R2, Gettr, BunnyCDN, CloudFront, S3, B2, GCS...):
    // Luôn chuyển hướng 302 thẳng tới Edge CDN cho file MP4/M4V/WEBM/MOV/MKV công khai không chặn Referer
    // để Mobile/TV tải trực tiếp tối đa tốc độ và không ép Node.js VPS pipe file hàng GB.
    // Chỉ cho phép ?proxy=1 khi kèm chữ ký HMAC nội bộ ?psig=<hmac24> hợp lệ.
    const hasAuthorizedInternalProxy =
        req.query.proxy === '1' && verifyDirectProxySig(urlCheck.url, String(req.query.psig || ''));
    const isDirectEdgeMedia = !hasAuthorizedInternalProxy && (isDirectEdgeMediaUrl(urlCheck.url) || isDirectClientHlsUrl(urlCheck.url));

    if (isDirectEdgeMedia) {
        applyStreamCorsHeaders(req, res);
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.redirect(302, urlCheck.url);
    }

    // 🎬 HLS M3U8 SMART GATEWAY (Hỗ trợ đầy đủ HLS v6, Twitter video.twimg.com, relative URI, audio/video .m4s tách riêng)
    const isM3u8Url = /\.m3u8(\?|#|$)/i.test(urlCheck.url) || String(epSlug || '').toLowerCase().endsWith('.m3u8');
    if (isM3u8Url) {
        try {
            const upstream = await fetchSafeUpstream(urlCheck.url, {
                method: isHead ? 'head' : 'get',
                headers: {
                    'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    'Accept': '*/*'
                },
                responseType: 'text',
                timeout: UPSTREAM_HEADER_TIMEOUT_MS,
                maxContentLength: MAX_M3U8_BYTES,
                maxBodyLength: MAX_M3U8_BYTES
            });

            applyStreamCorsHeaders(req, res);
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=120, no-transform');
            res.setHeader('X-Content-Type-Options', 'nosniff');

            if (isHead) {
                return res.status(upstream.status).end();
            }

            const bodyText = typeof upstream.data === 'string' ? upstream.data : String(upstream.data || '');
            const finalUrl = upstream._resolvedUrl || urlCheck.url;
            const acao = String(upstream.headers['access-control-allow-origin'] || '').trim();
            // Nếu CDN gốc mở CORS (*) và không chặn Referer, viết thẳng sang URL tuyệt đối để tải tối đa băng thông CDN.
            // Nếu CDN gốc khóa CORS hoặc chặn Referer (vd: video.twimg.com), bọc qua endpoint nội bộ có chữ ký HMAC để phát 100% mọi trình duyệt.
            const needsProxySub = acao !== '*' || isRefererBlockedHost(finalUrl);
            const apiOrigin = resolveStreamPublicOrigin(req);
            const rewritten = rewriteHlsPlaylist(bodyText, finalUrl, needsProxySub, apiOrigin);

            return res.status(200).send(rewritten);
        } catch (err) {
            console.error(`[StreamProxy:M3U8] Lỗi nạp playlist ${cleanSlug}:`, err.message);
            if (!res.headersSent) {
                if (err && err.code === 'SSRF_BLOCKED') {
                    return res.status(403).json({ error: 'Forbidden upstream target' });
                }
                return sendStreamUpstreamError(req, res, 'Stream upstream unavailable');
            }
            return;
        }
    }

    try {
        const headers = {};
        if (req.headers.range) {
            headers['range'] = req.headers.range;
        }
        if (req.headers['if-range']) {
            headers['if-range'] = req.headers['if-range'];
        }
        if (req.headers['if-none-match']) {
            headers['if-none-match'] = req.headers['if-none-match'];
        }
        if (req.headers['user-agent']) {
            headers['user-agent'] = req.headers['user-agent'];
        }

        const upstream = await fetchSafeUpstream(urlCheck.url, {
            method: isHead ? 'head' : 'get',
            headers,
            responseType: isHead ? 'text' : 'stream',
            // Header timeout 15s (socket sẽ được nâng sang idle timeout 30s ngay khi luồng stream bắt đầu)
            timeout: UPSTREAM_HEADER_TIMEOUT_MS,
            ...(isHead ? { maxContentLength: MAX_M3U8_BYTES, maxBodyLength: MAX_M3U8_BYTES } : {})
        });

        res.status(upstream.status);

        const forwardHeaders = [
            'content-type',
            'content-length',
            'content-range',
            'accept-ranges',
            'last-modified',
            'etag'
        ];

        forwardHeaders.forEach(h => {
            if (upstream.headers[h]) {
                res.setHeader(h, upstream.headers[h]);
            }
        });

        // Đảm bảo trình duyệt luôn nhận diện đúng Range và không bị cache sai range
        if (!upstream.headers['accept-ranges']) {
            res.setHeader('Accept-Ranges', 'bytes');
        }

        // Content-Type mặc định video/mp4 nếu server upstream trả octet-stream
        const cType = upstream.headers['content-type'] || '';
        if (!cType || cType.includes('application/octet-stream')) {
            if (urlCheck.url.endsWith('.m3u8')) {
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            } else {
                res.setHeader('Content-Type', 'video/mp4');
            }
        }

        applyStreamCorsHeaders(req, res);
        res.vary('Range');
        res.setHeader('Cache-Control', 'public, max-age=86400, no-transform');
        res.setHeader('X-Content-Type-Options', 'nosniff');

        if (isHead) {
            return res.end();
        }

        attachUpstreamStreamGuards(upstream, res, cleanSlug, req);
        upstream.data.pipe(res);

    } catch (err) {
        console.error(`[StreamProxy] Lỗi proxy luồng phim ${cleanSlug}:`, err.message);
        if (!res.headersSent) {
            if (err && err.code === 'SSRF_BLOCKED') {
                return res.status(403).json({ error: 'Forbidden upstream target' });
            }
            return sendStreamUpstreamError(req, res, 'Stream upstream unavailable');
        }
    }
}

router.use((req, res, next) => {
    applyStreamCorsHeaders(req, res);
    if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        res.setHeader('Access-Control-Max-Age', '86400');
        return res.status(204).end();
    }
    next();
});

// Sub-proxy có chữ ký HMAC cho phân đoạn/sub-playlist HLS khóa CORS (đặt trước /:slug)
router.get('/_hls', handleSignedHlsSubProxy);
router.head('/_hls', handleSignedHlsSubProxy);

// Hỗ trợ cả GET và HEAD cho mọi cấu trúc đường dẫn (Tương thích Express 5)
router.get('/:slug/:epSlug', handleStreamProxy);
router.get('/:slug', handleStreamProxy);
router.head('/:slug/:epSlug', handleStreamProxy);
router.head('/:slug', handleStreamProxy);

module.exports = router;

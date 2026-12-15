/**
 * lib/tvFleet.service.js
 * Smart TV Fleet Management Core Service (0-dependency local RAM Maps/Sets + optional Redis hook)
 * Quản lý nhận diện thiết bị, Presence realtime + batch flush 60s, RAM cache auth/session/profile/ban,
 * Policy giới hạn TV, Remote Config, Revoke/Ban tức thì và Nhật ký kiểm toán ghép mã QR.
 */
const crypto = require('crypto');
const { mongoose } = require('./mongodb');
const { supabaseAdmin } = require('./supabase');
const TvDeviceSession = require('../models/TvDeviceSession');
const TvPairSession = require('../models/TvPairSession');
const TvPairAuditLog = require('../models/TvPairAuditLog');
const TvBannedDevice = require('../models/TvBannedDevice');
const SiteSetting = require('../models/SiteSetting');

// ==========================================
// CONSTANTS & DEFAULTS
// ==========================================
const PRESENCE_TTL_MS = 360 * 1000;          // 6 phút = Online
const MAX_PRESENCE_ENTRIES = 50000;          // Bounded RAM Map
const FLUSH_INTERVAL_MS = 60 * 1000;         // Gom bulkWrite mỗi 60s
const FLUSH_BATCH_SIZE = 500;                // Tối đa 500 ops/batch

const SESSION_CACHE_TTL_MS = 60 * 1000;      // 60s RAM cache kiểm tra phiên TV
const MAX_SESSION_CACHE_ENTRIES = 50000;

const PROFILE_CACHE_TTL_MS = 60 * 1000;      // 60s RAM cache profile Supabase cho TV
const MAX_PROFILE_CACHE_ENTRIES = 20000;

const BANNED_CACHE_TTL_MS = 60 * 1000;       // 60s RAM cache danh sách thiết bị bị ban
const CONFIG_CACHE_TTL_MS = 60 * 1000;       // 60s RAM cache Policy & Remote Config
const LEGACY_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

const MAX_TV_SSE_CLIENTS = 15000;            // Trần an toàn socket SSE Smart TV
const MAX_ADMIN_SSE_CLIENTS = 100;           // Trần an toàn socket SSE Admin Dashboard
const PAIR_AUDIT_TTL_SHORT_MS = Number(TvPairAuditLog.TTL_SHORT_MS) || (7 * 24 * 60 * 60 * 1000);   // 7 ngày cho mã không ai quét
const PAIR_AUDIT_TTL_LONG_MS = Number(TvPairAuditLog.TTL_LONG_MS) || (90 * 24 * 60 * 60 * 1000);   // 90 ngày cho mã có tương tác/rủi ro
const MAX_RECENT_REALTIME_EVENTS = 25;       // Ring buffer 25 sự kiện realtime gần nhất

const SETTING_KEY_POLICY = 'tv_policy_config';
const SETTING_KEY_REMOTE = 'tv_remote_config';

const VALID_PLATFORMS = new Set(['android-tv', 'android-box', 'tizen', 'webos', 'web-tv', 'unknown']);
const VALID_LIMIT_MODES = new Set(['strict_block', 'auto_kick_oldest']);
const VALID_TICKER_LEVELS = new Set(['info', 'warning', 'urgent', 'critical']);

const DEFAULT_TV_POLICY = Object.freeze({
    maxRegisteredTvs: Object.freeze({ free: 1, vip: 3, vip_year: 5, admin: 20 }),
    maxConcurrentStreams: Object.freeze({ free: 1, vip: 2, vip_year: 3, admin: 10 }),
    limitMode: 'strict_block',
    qrRatePer10mAlert: 10
});

const DEFAULT_TV_REMOTE_CONFIG = Object.freeze({
    configVersion: 1,
    minAppBuild: 1,
    latestAppVersion: '1.1.0',
    forceUpdate: false,
    apkDownloadUrl: '',
    releaseNotes: '',
    maintenanceMode: false,
    maintenanceMessage: '',
    broadcastTicker: Object.freeze({
        enabled: false,
        text: '',
        level: 'info',
        expiresAt: null
    }),
    activationCodeEnabled: false
});

// ==========================================
// OPTIONAL REDIS HOOK (0-dependency safe)
// ==========================================
let _redisClient = null;
let _redisInitAttempted = false;

function getOptionalRedisClient() {
    if (_redisInitAttempted) return _redisClient;
    _redisInitAttempted = true;
    const redisUrl = String(process.env.REDIS_URL || '').trim();
    if (!redisUrl) return null;
    try {
        const Redis = require('ioredis');
        const client = new Redis(redisUrl, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false
        });
        client.on('error', () => {});
        _redisClient = client;
    } catch (_) {
        _redisClient = null;
    }
    return _redisClient;
}

// ==========================================
// INTERNAL RAM STORES
// ==========================================
const presenceMap = new Map();        // key: sid (authed) | `guest:${tvId}` (guest)
const tvIdToPresenceKey = new Map();  // secondary O(1) lookup: tvId -> presenceMap key

const sessionCheckCache = new Map();  // key: session_id -> { revoked, banned, reason, doc, userId, tvId, hardwareId, ts }
const userProfileCache = new Map();   // key: user_id -> { profile, ts }
const profileInflight = new Map();    // key: user_id -> Promise<profile>

let bannedByTvId = new Map();         // key: tv_id -> banDoc
let bannedByHwId = new Map();         // key: hardware_id -> banDoc
let bannedCacheLoadedAt = 0;
let bannedRefreshPromise = null;

let policyCache = { value: null, ts: 0 };
let remoteConfigCache = { value: null, ts: 0 };

// Bounded SSE realtime connection registries & recent activity ring buffer
const adminStreamClients = new Set(); // { id, res, adminId, connectedAt }
const tvStreamClients = new Set();    // { id, res, sid, tvId, hardwareId, userId, userEmail, deviceName, brand, model, platform, appVersion, ip, connectedAt }
const recentRealtimeEvents = [];      // ring buffer max 25: { id, type, title, detail, brand, tvId, userEmail, level, ts }
let _sseIdCounter = 0;

function nextSseId(prefix = 'sse') {
    _sseIdCounter = (_sseIdCounter + 1) % 1000000000;
    return `${prefix}_${Date.now().toString(36)}_${_sseIdCounter}`;
}

function writeSseFrame(res, eventName, payload) {
    if (!res || res.writableEnded || res.destroyed) return false;
    try {
        const json = JSON.stringify(payload ?? {});
        res.write(`event: ${eventName}\ndata: ${json}\n\n`);
        if (typeof res.flush === 'function') {
            res.flush();
        }
        return true;
    } catch (_) {
        return false;
    }
}

function pruneDeadSseClients(clientSet) {
    for (const client of clientSet) {
        if (!client || !client.res || client.res.writableEnded || client.res.destroyed) {
            clientSet.delete(client);
        }
    }
}

function pushRecentRealtimeEvent(activityMeta) {
    if (!activityMeta || typeof activityMeta !== 'object') return null;
    const item = {
        id: cleanStr(activityMeta.id, 64) || nextSseId('evt'),
        type: cleanStr(activityMeta.type, 48) || 'event',
        title: cleanStr(activityMeta.title, 160) || 'Sự kiện Smart TV',
        detail: cleanStr(activityMeta.detail, 320) || '',
        brand: cleanStr(activityMeta.brand, 60) || '',
        tvId: cleanStr(activityMeta.tvId, 128) || '',
        userEmail: cleanStr(activityMeta.userEmail, 160) || '',
        level: cleanStr(activityMeta.level, 24) || 'info',
        ts: Number(activityMeta.ts) || Date.now()
    };
    recentRealtimeEvents.unshift(item);
    if (recentRealtimeEvents.length > MAX_RECENT_REALTIME_EVENTS) {
        recentRealtimeEvents.length = MAX_RECENT_REALTIME_EVENTS;
    }
    return item;
}

function getRecentRealtimeEvents() {
    return recentRealtimeEvents.slice();
}

function getSseStats() {
    pruneDeadSseClients(tvStreamClients);
    pruneDeadSseClients(adminStreamClients);
    return {
        tvStreamCount: tvStreamClients.size,
        adminStreamCount: adminStreamClients.size
    };
}

function broadcastAdminEvent(eventName, payload = {}, activityMeta = null) {
    const cleanEvent = cleanStr(eventName, 64) || 'update';
    const activity = activityMeta ? pushRecentRealtimeEvent(activityMeta) : null;
    const wirePayload = (payload && typeof payload === 'object') ? { ...payload } : { data: payload };
    if (activity && !wirePayload.activity) {
        wirePayload.activity = activity;
    }
    if (!wirePayload.ts) {
        wirePayload.ts = activity?.ts || Date.now();
    }

    let deliveredCount = 0;
    for (const client of Array.from(adminStreamClients)) {
        const ok = writeSseFrame(client.res, cleanEvent, wirePayload);
        if (ok) {
            deliveredCount++;
        } else {
            adminStreamClients.delete(client);
            try { client.res?.end?.(); } catch (_) {}
        }
    }
    return deliveredCount;
}

function toCleanMatchSet(val) {
    const set = new Set();
    if (Array.isArray(val)) {
        for (const v of val) {
            const c = cleanStr(v, 128);
            if (c) set.add(c);
        }
    } else {
        const c = cleanStr(val, 128);
        if (c) set.add(c);
    }
    return set;
}

function pushToTvClients(filter = {}, eventName, payload = {}, opts = {}) {
    const cleanEvent = cleanStr(eventName, 64) || 'update';
    const broadcastAll = Boolean(filter && filter.broadcastAll === true);
    const sidSet = toCleanMatchSet(filter?.sid ?? filter?.sessionId ?? filter?.sessionIds);
    const tvIdSet = toCleanMatchSet(filter?.tvId ?? filter?.tv_id ?? filter?.tvIds);
    const hwIdSet = toCleanMatchSet(filter?.hardwareId ?? filter?.hardware_id ?? filter?.hardwareIds);
    const userIdSet = toCleanMatchSet(filter?.userId ?? filter?.user_id ?? filter?.userIds);

    if (!broadcastAll && sidSet.size === 0 && tvIdSet.size === 0 && hwIdSet.size === 0 && userIdSet.size === 0) {
        return 0;
    }

    const closeAfterMs = Number(opts?.closeAfterMs) || 0;
    let deliveredCount = 0;

    for (const client of Array.from(tvStreamClients)) {
        const matched = broadcastAll
            || (sidSet.size > 0 && client.sid && sidSet.has(client.sid))
            || (tvIdSet.size > 0 && client.tvId && tvIdSet.has(client.tvId))
            || (hwIdSet.size > 0 && client.hardwareId && hwIdSet.has(client.hardwareId))
            || (userIdSet.size > 0 && client.userId && userIdSet.has(client.userId));

        if (!matched) continue;

        const ok = writeSseFrame(client.res, cleanEvent, payload);
        if (ok) {
            deliveredCount++;
            if (closeAfterMs > 0) {
                tvStreamClients.delete(client);
                const t = setTimeout(() => {
                    try { client.res?.end?.(); } catch (_) {}
                }, closeAfterMs);
                if (typeof t.unref === 'function') t.unref();
            }
        } else {
            tvStreamClients.delete(client);
            try { client.res?.end?.(); } catch (_) {}
        }
    }

    return deliveredCount;
}

function registerAdminStreamClient(res, adminId = '') {
    pruneDeadSseClients(adminStreamClients);
    while (adminStreamClients.size >= MAX_ADMIN_SSE_CLIENTS) {
        const oldest = adminStreamClients.values().next().value;
        if (!oldest) break;
        adminStreamClients.delete(oldest);
        try { oldest.res?.end?.(); } catch (_) {}
    }

    const client = {
        id: nextSseId('adm'),
        res,
        adminId: cleanStr(adminId, 128),
        connectedAt: Date.now()
    };
    adminStreamClients.add(client);

    let cleaned = false;
    return function cleanup() {
        if (cleaned) return;
        cleaned = true;
        adminStreamClients.delete(client);
    };
}

function touchTvStreamPresence(sid = '', tvId = '') {
    const entry = getPresenceEntry(sid, tvId);
    if (!entry) return false;
    const now = Date.now();
    entry.lastSeenAt = now;
    entry.updatedAt = now;
    if (entry.sid && (now - (entry._lastDirtyAt || 0) >= 120 * 1000)) {
        entry.dirty = true;
        entry._lastDirtyAt = now;
    }
    return true;
}

function registerTvStreamClient(res, meta = {}) {
    pruneDeadSseClients(tvStreamClients);
    if (tvStreamClients.size >= MAX_TV_SSE_CLIENTS) {
        return null;
    }

    const cleanSid = cleanStr(meta.sid || meta.sessionId, 128);
    const cleanTvId = cleanStr(meta.tvId || meta.tv_id, 128);
    const cleanHwId = cleanStr(meta.hardwareId || meta.hardware_id, 128);
    const cleanUserId = cleanStr(meta.userId || meta.user_id, 128);
    const cleanUserEmail = cleanStr(meta.userEmail || meta.user_email, 160);
    const cleanDeviceName = cleanStr(meta.deviceName || meta.device_name, 80) || 'Smart TV';
    const cleanBrand = cleanStr(meta.brand, 60) || 'Unknown';
    const cleanModel = cleanStr(meta.model, 80);
    const cleanPlatform = normalizePlatformValue(meta.platform) || 'web-tv';
    const cleanAppVersion = cleanStr(meta.appVersion || meta.app_version, 32) || '1.1.0';
    const cleanIp = cleanStr(meta.ip, 64);

    const client = {
        id: nextSseId('tv'),
        res,
        sid: cleanSid,
        tvId: cleanTvId,
        hardwareId: cleanHwId,
        userId: cleanUserId,
        userEmail: cleanUserEmail,
        deviceName: cleanDeviceName,
        brand: cleanBrand,
        model: cleanModel,
        platform: cleanPlatform,
        appVersion: cleanAppVersion,
        ip: cleanIp,
        connectedAt: Date.now()
    };

    const hadOnlineBefore = Boolean(getPresenceEntry(cleanSid, cleanTvId));
    tvStreamClients.add(client);

    const entry = recordPresence({
        sid: cleanSid,
        tvId: cleanTvId,
        hardwareId: cleanHwId,
        userId: cleanUserId,
        userEmail: cleanUserEmail,
        deviceName: cleanDeviceName,
        brand: cleanBrand,
        model: cleanModel,
        platform: cleanPlatform,
        appVersion: cleanAppVersion,
        ip: cleanIp,
        state: meta.state || '',
        watchingSlug: meta.watchingSlug || meta.watching_slug || '',
        watchingTitle: meta.watchingTitle || meta.watching_title || ''
    });

    // Nếu TV đã online sẵn trước đó (không đổi state nên recordPresence không phát sự kiện), vẫn đồng bộ nhẹ sseStats
    if (hadOnlineBefore && entry && !entry._justBroadcasted) {
        const stats = getOnlineStats();
        broadcastAdminEvent('presence_update', {
            action: 'connected',
            stats,
            onlineStats: stats,
            sseStats: getSseStats(),
            item: serializePresenceItem(entry, true)
        });
    }

    let cleaned = false;
    return function cleanup() {
        if (cleaned) return;
        cleaned = true;
        tvStreamClients.delete(client);

        let hasOtherSameSid = false;
        let hasOtherSameTv = false;
        for (const other of tvStreamClients) {
            if (!other || !other.res || other.res.writableEnded || other.res.destroyed) continue;
            if (client.sid && other.sid && other.sid === client.sid) {
                hasOtherSameSid = true;
            }
            if (client.tvId && other.tvId && other.tvId === client.tvId) {
                hasOtherSameTv = true;
            }
        }

        if (!hasOtherSameSid && !hasOtherSameTv) {
            const prevEntry = getPresenceEntry(client.sid, client.tvId);
            const removed = removePresenceBySidOrTvId(client.sid, client.tvId);
            const stats = getOnlineStats();
            const sseStats = getSseStats();

            if (removed && prevEntry) {
                const devLabel = formatDeviceDisplayLabel(prevEntry);
                const actorLabel = prevEntry.userEmail || (prevEntry.isGuest ? 'Khách chưa đăng nhập' : prevEntry.userId || 'Khách');
                broadcastAdminEvent(
                    'presence_update',
                    {
                        action: 'offline',
                        stats,
                        onlineStats: stats,
                        sseStats,
                        item: {
                            ...serializePresenceItem(prevEntry, false),
                            state: 'offline',
                            watchingSlug: '',
                            watchingTitle: '',
                            offlineAt: Date.now()
                        }
                    },
                    {
                        type: 'tv_offline',
                        title: 'Smart TV vừa ngắt kết nối',
                        detail: `${devLabel} (${actorLabel})`,
                        brand: prevEntry.brand || '',
                        tvId: prevEntry.tvId || '',
                        userEmail: prevEntry.userEmail || '',
                        level: 'info'
                    }
                );
            } else {
                broadcastAdminEvent('presence_update', {
                    action: 'disconnected',
                    stats,
                    onlineStats: stats,
                    sseStats
                });
            }
            return;
        }

        // Cùng tvId còn socket khác (ví dụ vừa chuyển Guest <-> Authed): dọn key sid cũ nếu không còn socket dùng sid đó
        if (client.sid && !hasOtherSameSid && presenceMap.has(client.sid)) {
            const stale = presenceMap.get(client.sid);
            presenceMap.delete(client.sid);
            if (stale?.tvId && tvIdToPresenceKey.get(stale.tvId) === client.sid) {
                tvIdToPresenceKey.delete(stale.tvId);
            }
        }
        const stats = getOnlineStats();
        broadcastAdminEvent('presence_update', {
            action: 'updated',
            stats,
            onlineStats: stats,
            sseStats: getSseStats()
        });
    };
}

// ==========================================
// GENERAL HELPERS
// ==========================================
function isDbConnected(model) {
    try {
        if (model && model.db && typeof model.db.readyState === 'number') {
            return model.db.readyState === 1;
        }
        return mongoose?.connection?.readyState === 1;
    } catch (_) {
        return false;
    }
}

function clampInt(val, fallback, min, max) {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(num)));
}

function cleanStr(val, maxLen = 200) {
    if (val === null || val === undefined) return '';
    return String(val).trim().slice(0, maxLen);
}

function touchMapLru(map, key, value, maxSize) {
    if (map.has(key)) {
        map.delete(key);
    } else if (map.size >= maxSize) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) {
            map.delete(oldestKey);
        }
    }
    map.set(key, value);
}

// ==========================================
// IP, MASKING, COUNTRY & NETWORK RISK
// ==========================================
function extractClientIp(req) {
    if (!req) return '';
    if (typeof req === 'string') {
        return req.replace(/^::ffff:/i, '').trim();
    }
    const headers = req.headers || {};
    const cfIp = headers['cf-connecting-ip'];
    if (cfIp && typeof cfIp === 'string' && cfIp.trim()) {
        return cfIp.split(',')[0].trim().replace(/^::ffff:/i, '');
    }
    const realIp = headers['x-real-ip'];
    if (realIp && typeof realIp === 'string' && realIp.trim()) {
        return realIp.split(',')[0].trim().replace(/^::ffff:/i, '');
    }
    const xff = headers['x-forwarded-for'];
    if (xff && typeof xff === 'string' && xff.trim()) {
        return xff.split(',')[0].trim().replace(/^::ffff:/i, '');
    }
    const raw = req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress || '';
    return String(raw).replace(/^::ffff:/i, '').trim();
}

function maskIp(ip) {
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

function extractCountry(req) {
    if (!req || typeof req !== 'object') return '';
    const headers = req.headers || {};
    const candidates = [
        headers['cf-ipcountry'],
        headers['x-vercel-ip-country'],
        headers['x-country-code'],
        headers['x-geo-country'],
        headers['cloudfront-viewer-country']
    ];
    for (const raw of candidates) {
        if (!raw || typeof raw !== 'string') continue;
        const code = raw.split(',')[0].trim().toUpperCase();
        if (/^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') {
            return code;
        }
    }
    return '';
}

function normalizeIpForCompare(ip) {
    const clean = String(ip || '').replace(/^::ffff:/i, '').trim().toLowerCase();
    if (clean === '::1' || clean === '127.0.0.1' || clean === 'localhost') {
        return '127.0.0.1';
    }
    return clean;
}

function extractSubnetPrefix(ip) {
    const clean = normalizeIpForCompare(ip);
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

function computePairNetworkRisk({ tvIp = '', phoneIp = '', tvCountry = '', phoneCountry = '', existingFlags = [] } = {}) {
    const normTvIp = normalizeIpForCompare(tvIp);
    const normPhoneIp = normalizeIpForCompare(phoneIp);
    const normTvCountry = cleanStr(tvCountry, 8).toUpperCase();
    const normPhoneCountry = cleanStr(phoneCountry, 8).toUpperCase();

    let ip_mismatch = false;
    let subnet_mismatch = false;
    let country_mismatch = false;

    if (normTvIp && normPhoneIp) {
        ip_mismatch = normTvIp !== normPhoneIp;
        if (ip_mismatch) {
            subnet_mismatch = extractSubnetPrefix(normTvIp) !== extractSubnetPrefix(normPhoneIp);
        }
    }

    if (normTvCountry && normPhoneCountry) {
        country_mismatch = normTvCountry !== normPhoneCountry;
    }

    const flagSet = new Set(Array.isArray(existingFlags) ? existingFlags.filter(Boolean) : []);
    flagSet.delete('ip_mismatch');
    flagSet.delete('subnet_mismatch');
    flagSet.delete('country_mismatch');

    let risk_score = 0;
    if (ip_mismatch) {
        flagSet.add('ip_mismatch');
        risk_score += 10;
    }
    if (subnet_mismatch) {
        flagSet.add('subnet_mismatch');
        risk_score += 20;
    }
    if (country_mismatch) {
        flagSet.add('country_mismatch');
        risk_score += 50;
    }

    return {
        ip_mismatch,
        subnet_mismatch,
        country_mismatch,
        risk_flags: Array.from(flagSet),
        risk_score: Math.min(100, risk_score)
    };
}

// ==========================================
// SMART TV DEVICE METADATA PARSER
// ==========================================
const BRAND_PATTERNS = [
    { brand: 'Samsung', re: /\b(samsung|tizen|sm-[a-z0-9]+|smart-tv;\s*linux;\s*tizen)\b/i },
    { brand: 'LG', re: /\b(lg\b|lge\b|lg electronics|web0s|webos|netcast)/i },
    { brand: 'Sony', re: /\b(sony|bravia)\b/i },
    { brand: 'TCL', re: /\b(tcl|beyondtv|thomson|ffalcon)\b/i },
    { brand: 'Xiaomi', re: /\b(xiaomi|redmi|mitv|mi\s*tv|mi\s*box|mibox|fengmi|poco)\b/i },
    { brand: 'Casper', re: /\b(casper)\b/i },
    { brand: 'Skyworth', re: /\b(skyworth|coocaa)\b/i },
    { brand: 'Hisense', re: /\b(hisense|vidaa)\b/i },
    { brand: 'Amazon', re: /\b(amazon|fire\s*tv|firetv|aft[a-z0-9]{2,}|silk)\b/i },
    { brand: 'Google', re: /\b(google|chromecast|sabrina|boreal|adt-\d|google\s*tv)\b/i },
    { brand: 'NVIDIA', re: /\b(nvidia|shield)\b/i },
    { brand: 'Philips', re: /\b(philips|tpv)\b/i },
    { brand: 'Panasonic', re: /\b(panasonic|viera)\b/i },
    { brand: 'Sharp', re: /\b(sharp|aquos)\b/i },
    { brand: 'Toshiba', re: /\b(toshiba|regza)\b/i },
    { brand: 'Asanzo', re: /\b(asanzo)\b/i },
    { brand: 'TV Box', re: /\b(tv\s*box|android\s*box|mecool|x96|h96|tx3|tx6|mxq|tanix|beelink|ugoos|rockchip|amlogic|allwinner|fpt\s*play|viettel|vnpt|mybox|stb)\b/i }
];

const BOX_HINT_RE = /\b(tv\s*box|android\s*box|mi\s*box|mibox|mi\s*tv\s*stick|chromecast|sabrina|boreal|fire\s*tv|firetv|aft[a-z0-9]{2,}|shield|mecool|x96|h96|tx3|tx6|mxq|tanix|beelink|ugoos|rockchip|amlogic|allwinner|fpt\s*play|viettel|vnpt|mybox|dongle|stick|stb|set-top)\b/i;

function normalizePlatformValue(raw) {
    const clean = String(raw || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (!clean) return '';
    if (VALID_PLATFORMS.has(clean)) return clean;
    if (clean === 'androidtv' || clean === 'android-tv' || clean === 'googletv' || clean === 'google-tv') return 'android-tv';
    if (clean === 'androidbox' || clean === 'android-box' || clean === 'tvbox' || clean === 'tv-box' || clean === 'stb') return 'android-box';
    if (clean === 'tizen' || clean === 'samsung-tv' || clean === 'samsung') return 'tizen';
    if (clean === 'webos' || clean === 'web0s' || clean === 'lg-tv' || clean === 'netcast') return 'webos';
    if (clean === 'web' || clean === 'web-tv' || clean === 'webtv' || clean === 'browser' || clean === 'desktop') return 'web-tv';
    return '';
}

function detectBrandFromText(text) {
    const haystack = String(text || '').trim();
    if (!haystack) return '';
    for (const { brand, re } of BRAND_PATTERNS) {
        if (re.test(haystack)) return brand;
    }
    return '';
}

function extractOsVersionFromUa(ua) {
    const s = String(ua || '');
    const androidMatch = s.match(/Android\s+([0-9]+(?:\.[0-9]+)*)/i);
    if (androidMatch) return `Android ${androidMatch[1]}`;
    const tizenMatch = s.match(/Tizen\s+([0-9]+(?:\.[0-9]+)*)/i);
    if (tizenMatch) return `Tizen ${tizenMatch[1]}`;
    const webosMatch = s.match(/(?:Web0S|webOS)(?:\.TV)?[ /\-]*([0-9]+(?:\.[0-9]+)*)/i);
    if (webosMatch) return `webOS ${webosMatch[1]}`;
    if (/Windows NT\s+([0-9.]+)/i.test(s)) return `Windows ${RegExp.$1}`;
    if (/Mac OS X\s+([0-9_]+)/i.test(s)) return `macOS ${RegExp.$1.replace(/_/g, '.')}`;
    if (/CrOS/i.test(s)) return 'ChromeOS';
    if (/Linux/i.test(s)) return 'Linux';
    return '';
}

function extractModelFromUa(ua) {
    const s = String(ua || '');
    // Android UA format: "Android 11; BRAVIA 4K VH2 Build/..." or "Android 12; MiBOX4 Build/..."
    const androidModel = s.match(/Android\s+[0-9.]+;\s*([^;)]+?)(?:\s+Build\/|\))/i);
    if (androidModel && androidModel[1]) {
        const candidate = androidModel[1].trim();
        if (candidate && !/^(K|wv|Mobile|Linux|U)$/i.test(candidate)) {
            return candidate.slice(0, 64);
        }
    }
    // Tizen UA format: "SMART-TV; LINUX; Tizen 6.5" or "Samsung QN90C"
    const tizenModel = s.match(/Tizen\s+[0-9.]+[^)]*;\s*([^;)]+)\)/i);
    if (tizenModel && tizenModel[1]) {
        return tizenModel[1].trim().slice(0, 64);
    }
    return '';
}

function titleCaseBrand(raw) {
    const clean = cleanStr(raw, 40);
    if (!clean) return '';
    if (/^(unknown|generic|android|smart\s*tv|tv|default|none|n\/a)$/i.test(clean)) return '';
    const matched = detectBrandFromText(clean);
    if (matched) return matched;
    return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function parseTvDeviceMeta(req, rawMeta) {
    // Allow calling parseTvDeviceMeta(rawMeta) without req
    let httpReq = req;
    let metaInput = rawMeta;
    if (req && typeof req === 'object' && !req.headers && !req.body && !req.socket && rawMeta === undefined) {
        httpReq = null;
        metaInput = req;
    }

    let meta = {};
    if (typeof metaInput === 'string' && metaInput.trim()) {
        try {
            const parsed = JSON.parse(metaInput);
            if (parsed && typeof parsed === 'object') meta = parsed;
        } catch (_) {}
    } else if (metaInput && typeof metaInput === 'object' && !Array.isArray(metaInput)) {
        meta = metaInput;
    } else if (httpReq?.body?.device_meta && typeof httpReq.body.device_meta === 'object') {
        meta = httpReq.body.device_meta;
    } else if (httpReq?.body?.deviceMeta && typeof httpReq.body.deviceMeta === 'object') {
        meta = httpReq.body.deviceMeta;
    }

    const headers = httpReq?.headers || {};
    const body = httpReq?.body || {};

    const tv_user_agent = cleanStr(
        meta.tv_user_agent || meta.tvUserAgent || meta.user_agent || meta.userAgent || headers['user-agent'] || '',
        320
    );

    const hardware_id = cleanStr(
        meta.hardware_id || meta.hardwareId || meta.android_id || meta.androidId ||
        body.hardware_id || body.hardwareId || headers['x-tv-hardware-id'] || '',
        128
    );

    const is_leanback = Boolean(
        meta.is_leanback === true || meta.is_leanback === 'true' ||
        meta.isLeanback === true || meta.isLeanback === 'true' ||
        meta.leanback === true || /leanback/i.test(tv_user_agent)
    );

    let model = cleanStr(
        meta.model || meta.device_model || meta.deviceModel || headers['x-tv-model'] || '',
        80
    );
    if (!model) {
        model = extractModelFromUa(tv_user_agent);
    }

    const rawBrandField = cleanStr(
        meta.brand || meta.manufacturer || headers['x-tv-brand'] || '',
        60
    );
    const rawDeviceName = cleanStr(
        meta.device_name || meta.deviceName || meta.name || body.deviceName || body.device_name || '',
        80
    );

    // 1. Detect brand
    let brand = titleCaseBrand(rawBrandField);
    if (!brand) {
        brand = detectBrandFromText(`${model} ${rawDeviceName} ${tv_user_agent}`);
    }

    // 2. Detect platform
    let platform = normalizePlatformValue(meta.platform || headers['x-tv-platform']);
    if (!platform || platform === 'unknown') {
        const combinedSignal = `${rawBrandField} ${brand} ${model} ${rawDeviceName} ${tv_user_agent}`;
        if (/tizen/i.test(tv_user_agent) || /tizen/i.test(String(meta.os_version || meta.osVersion || ''))) {
            platform = 'tizen';
        } else if (/(web0s|webos|netcast)/i.test(tv_user_agent) || /webos/i.test(String(meta.os_version || meta.osVersion || ''))) {
            platform = 'webos';
        } else if (is_leanback || /aphimtv|android\s*tv|androidtv|googletv|bravia|aft[a-z0-9]{2,}|shield/i.test(tv_user_agent)) {
            platform = BOX_HINT_RE.test(combinedSignal) ? 'android-box' : 'android-tv';
        } else if (/android/i.test(tv_user_agent)) {
            if (BOX_HINT_RE.test(combinedSignal)) {
                platform = 'android-box';
            } else if (/\b(tv|smarttv|smart-tv|large\s*screen)\b/i.test(combinedSignal) || Boolean(hardware_id)) {
                platform = 'android-tv';
            } else {
                platform = 'web-tv';
            }
        } else if (/(mozilla\/|chrome\/|safari\/|firefox\/|edg\/|opr\/)/i.test(tv_user_agent)) {
            platform = 'web-tv';
        } else {
            platform = 'web-tv';
        }
    }

    // Reconcile brand vs platform when brand still empty
    if (!brand) {
        if (platform === 'tizen') brand = 'Samsung';
        else if (platform === 'webos') brand = 'LG';
        else if (platform === 'android-box') brand = 'TV Box';
        else if (platform === 'web-tv' && /(mozilla\/|chrome\/|safari\/|firefox\/|edg\/)/i.test(tv_user_agent)) {
            brand = 'Web Browser';
        } else {
            brand = 'Unknown';
        }
    }

    // 3. OS version
    let os_version = cleanStr(
        meta.os_version || meta.osVersion || meta.android_version || meta.androidVersion || headers['x-tv-os-version'] || '',
        48
    );
    if (!os_version && meta.sdkInt) {
        os_version = `Android API ${meta.sdkInt}`;
    } else if (os_version && /^\d+(\.\d+)*$/.test(os_version) && (platform === 'android-tv' || platform === 'android-box')) {
        os_version = `Android ${os_version}`;
    }
    if (!os_version) {
        os_version = extractOsVersionFromUa(tv_user_agent);
    }

    // 4. App version & build
    let app_version = cleanStr(
        meta.app_version || meta.appVersion || meta.versionName || headers['x-tv-app-version'] || '',
        32
    );
    if (!app_version) {
        const verMatch = tv_user_agent.match(/APhimTV\/([0-9]+(?:\.[0-9]+)*)/i);
        app_version = verMatch ? verMatch[1] : '1.1.0';
    }

    let rawBuild = meta.app_build ?? meta.appBuild ?? meta.versionCode ?? headers['x-tv-app-build'];
    if (rawBuild === undefined || rawBuild === null || rawBuild === '') {
        const buildMatch = tv_user_agent.match(/APhimTVBuild\/(\d+)/i);
        if (buildMatch) rawBuild = buildMatch[1];
    }
    const app_build = clampInt(rawBuild, 1, 1, 999999);

    // 5. Screen resolution
    let screen_res = cleanStr(meta.screen_res || meta.screenRes || meta.resolution || '', 32);
    if (!screen_res && meta.screenWidth && meta.screenHeight) {
        const w = clampInt(meta.screenWidth, 0, 0, 15360);
        const h = clampInt(meta.screenHeight, 0, 0, 8640);
        if (w > 0 && h > 0) screen_res = `${w}x${h}`;
    }

    // 6. Smart human-readable device_name
    const isGenericName = !rawDeviceName || /^(smart\s*tv|aphim\s*tv|unknown|tv)$/i.test(rawDeviceName);
    let device_name = rawDeviceName;
    if (isGenericName) {
        if (brand && brand !== 'Unknown' && brand !== 'Web Browser' && model) {
            const lowerModel = model.toLowerCase();
            const lowerBrand = brand.toLowerCase();
            device_name = lowerModel.startsWith(lowerBrand) ? model : `${brand} ${model}`;
        } else if (model) {
            device_name = model;
        } else if (brand === 'Web Browser') {
            device_name = 'Trình duyệt Smart TV';
        } else if (brand && brand !== 'Unknown') {
            device_name = `${brand} Smart TV`;
        } else {
            device_name = rawDeviceName || 'Smart TV';
        }
    }
    device_name = cleanStr(device_name, 80) || 'Smart TV';

    return {
        device_name,
        platform,
        brand,
        model,
        os_version,
        app_version,
        app_build,
        screen_res,
        is_leanback,
        hardware_id,
        tv_user_agent
    };
}

// ==========================================
// REALTIME PRESENCE & 60s BATCH FLUSH
// ==========================================
function pruneExpiredPresence(now = Date.now()) {
    for (const [key, entry] of presenceMap.entries()) {
        if (!entry || (now - entry.lastSeenAt > PRESENCE_TTL_MS)) {
            presenceMap.delete(key);
            if (entry?.tvId && tvIdToPresenceKey.get(entry.tvId) === key) {
                tvIdToPresenceKey.delete(entry.tvId);
            }
        }
    }
}

function formatDeviceDisplayLabel(entry) {
    if (!entry || typeof entry !== 'object') return 'Smart TV';
    const dName = cleanStr(entry.deviceName || entry.device_name, 80);
    if (dName && !/^(smart\s*tv|unknown)$/i.test(dName)) return dName;
    const brand = cleanStr(entry.brand, 60);
    const model = cleanStr(entry.model, 80);
    if (brand && brand !== 'Unknown' && model) {
        return model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`;
    }
    if (model) return model;
    if (brand && brand !== 'Unknown') return `${brand} Smart TV`;
    return dName || 'Smart TV';
}

function serializePresenceItem(entry, isOnline = true) {
    if (!entry || typeof entry !== 'object') return null;
    return {
        key: entry.key || '',
        sid: entry.sid || '',
        sessionId: entry.sessionId || entry.sid || '',
        tvId: entry.tvId || '',
        hardwareId: entry.hardwareId || '',
        userId: entry.userId || '',
        userEmail: entry.userEmail || '',
        deviceName: entry.deviceName || 'Smart TV',
        brand: entry.brand || 'Unknown',
        model: entry.model || '',
        platform: entry.platform || 'web-tv',
        appVersion: entry.appVersion || '1.1.0',
        maskedIp: entry.maskedIp || maskIp(entry.ip),
        state: isOnline ? (entry.state || 'idle') : 'offline',
        watchingSlug: isOnline ? (entry.watchingSlug || '') : '',
        watchingTitle: isOnline ? (entry.watchingTitle || '') : '',
        isGuest: Boolean(entry.isGuest),
        isOnline: Boolean(isOnline),
        lastSeenAt: entry.lastSeenAt || Date.now()
    };
}

function recordPresence({
    sid = '',
    tvId = '',
    hardwareId = '',
    userId = '',
    userEmail = '',
    deviceName = '',
    brand = '',
    model = '',
    platform = '',
    appVersion = '',
    ip = '',
    state = '',
    watchingSlug = '',
    watchingTitle = ''
} = {}) {
    const cleanSid = cleanStr(sid, 128);
    const cleanTvId = cleanStr(tvId, 128);
    if (!cleanSid && !cleanTvId) return null;

    const now = Date.now();
    const key = cleanSid || `guest:${cleanTvId}`;

    // Capture existing entry (including prior guest/authed entry for same tvId) before migrating key
    const guestKey = cleanTvId ? `guest:${cleanTvId}` : '';
    const mappedKey = cleanTvId ? tvIdToPresenceKey.get(cleanTvId) : '';
    const existing = presenceMap.get(key)
        || (guestKey && presenceMap.get(guestKey))
        || (mappedKey && presenceMap.get(mappedKey))
        || null;

    const wasOnline = Boolean(existing && (now - existing.lastSeenAt <= PRESENCE_TTL_MS));
    const prevState = wasOnline ? (existing.state || 'idle') : '';
    const prevSlug = wasOnline ? (existing.watchingSlug || '') : '';
    const prevIsGuest = wasOnline ? Boolean(existing.isGuest) : null;
    const prevUserId = wasOnline ? (existing.userId || '') : '';

    // Prevent double counting when same tvId transitions Guest <-> Authenticated
    if (cleanSid && cleanTvId) {
        if (guestKey && presenceMap.has(guestKey)) {
            presenceMap.delete(guestKey);
        }
        if (mappedKey && mappedKey !== key && presenceMap.has(mappedKey)) {
            const prevEntry = presenceMap.get(mappedKey);
            if (prevEntry && prevEntry.isGuest) {
                presenceMap.delete(mappedKey);
            }
        }
    } else if (!cleanSid && cleanTvId) {
        if (mappedKey && mappedKey !== key && presenceMap.has(mappedKey)) {
            presenceMap.delete(mappedKey);
        }
    }

    const cleanUserId = cleanSid
        ? (cleanStr(userId, 128) || existing?.userId || '')
        : '';
    const cleanUserEmail = cleanSid
        ? (cleanStr(userEmail, 160) || existing?.userEmail || '')
        : '';
    const cleanWatchingSlug = cleanStr(watchingSlug, 160);
    const cleanWatchingTitle = cleanStr(watchingTitle, 180);
    let resolvedState = cleanStr(state, 32).toLowerCase();
    if (!resolvedState) {
        resolvedState = cleanWatchingSlug ? 'watching' : (wasOnline ? (existing?.state || 'idle') : 'idle');
    }
    if (resolvedState !== 'watching') {
        resolvedState = 'idle';
    }

    const resolvedIp = cleanStr(ip, 64) || existing?.ip || '';
    const resolvedWatchingSlug = resolvedState === 'watching'
        ? (cleanWatchingSlug || existing?.watchingSlug || '')
        : '';
    const resolvedWatchingTitle = resolvedState === 'watching'
        ? (cleanWatchingTitle || (resolvedWatchingSlug && resolvedWatchingSlug === existing?.watchingSlug ? (existing?.watchingTitle || '') : ''))
        : '';

    const entry = {
        key,
        sid: cleanSid,
        sessionId: cleanSid,
        tvId: cleanTvId || existing?.tvId || '',
        hardwareId: cleanStr(hardwareId, 128) || existing?.hardwareId || '',
        userId: cleanUserId,
        userEmail: cleanUserEmail,
        deviceName: cleanStr(deviceName, 80) || existing?.deviceName || 'Smart TV',
        brand: cleanStr(brand, 60) || existing?.brand || 'Unknown',
        model: cleanStr(model, 80) || existing?.model || '',
        platform: normalizePlatformValue(platform) || existing?.platform || 'web-tv',
        appVersion: cleanStr(appVersion, 32) || existing?.appVersion || '1.1.0',
        ip: resolvedIp,
        maskedIp: maskIp(resolvedIp),
        state: resolvedState,
        watchingSlug: resolvedWatchingSlug,
        watchingTitle: resolvedWatchingTitle,
        isGuest: !cleanUserId,
        lastSeenAt: now,
        updatedAt: now,
        dirty: Boolean(cleanSid),
        _lastDirtyAt: cleanSid ? now : (existing?._lastDirtyAt || 0)
    };

    if (!presenceMap.has(key) && presenceMap.size >= MAX_PRESENCE_ENTRIES) {
        pruneExpiredPresence(now);
        if (presenceMap.size >= MAX_PRESENCE_ENTRIES) {
            const oldestKey = presenceMap.keys().next().value;
            if (oldestKey !== undefined) {
                const evicted = presenceMap.get(oldestKey);
                presenceMap.delete(oldestKey);
                if (evicted?.tvId && tvIdToPresenceKey.get(evicted.tvId) === oldestKey) {
                    tvIdToPresenceKey.delete(evicted.tvId);
                }
            }
        }
    }

    // Re-insert for LRU recency ordering
    if (presenceMap.has(key)) presenceMap.delete(key);
    presenceMap.set(key, entry);
    if (entry.tvId) {
        tvIdToPresenceKey.set(entry.tvId, key);
    }

    // Tự động đẩy sự kiện presence_update realtime cho Admin khi TV mới online, đổi đăng nhập, đổi trạng thái hoặc đổi phim
    const cameOnline = !wasOnline;
    const authChanged = wasOnline && (prevIsGuest !== entry.isGuest || prevUserId !== entry.userId);
    const stateChanged = wasOnline && (prevState !== entry.state);
    const slugChanged = wasOnline && entry.state === 'watching' && (prevSlug !== entry.watchingSlug);

    if (cameOnline || authChanged || stateChanged || slugChanged) {
        const devLabel = formatDeviceDisplayLabel(entry);
        const actorLabel = entry.userEmail || (entry.isGuest ? 'Khách chưa đăng nhập' : entry.userId || 'Thành viên');
        const movieLabel = entry.watchingTitle || entry.watchingSlug;
        let actType = 'tv_online';
        let actTitle = entry.isGuest ? 'Smart TV Khách vừa kết nối' : 'Smart TV vừa kết nối Online';
        let actDetail = `${devLabel} — ${actorLabel}`;
        let actLevel = 'success';
        let action = cameOnline ? 'online' : 'updated';

        if (entry.state === 'watching' && (stateChanged || slugChanged || cameOnline)) {
            actType = 'tv_watching';
            actTitle = 'Smart TV đang phát phim';
            actDetail = movieLabel
                ? `${devLabel} (${actorLabel}) đang xem "${movieLabel}"`
                : `${devLabel} (${actorLabel}) đang phát phim`;
            actLevel = 'info';
            action = 'watching';
        } else if (authChanged && !entry.isGuest) {
            actType = 'tv_online';
            actTitle = 'Smart TV vừa đăng nhập tài khoản';
            actDetail = `${devLabel} — ${actorLabel}`;
            actLevel = 'success';
            action = 'authenticated';
        } else if (authChanged && entry.isGuest) {
            actType = 'tv_idle';
            actTitle = 'Smart TV chuyển về chế độ Khách';
            actDetail = `${devLabel}`;
            actLevel = 'info';
            action = 'guest';
        } else if (stateChanged && entry.state === 'idle') {
            actType = 'tv_idle';
            actTitle = 'Smart TV quay về màn hình chờ';
            actDetail = `${devLabel} (${actorLabel})`;
            actLevel = 'info';
            action = 'idle';
        }

        const stats = getOnlineStats();
        broadcastAdminEvent(
            'presence_update',
            {
                action,
                stats,
                onlineStats: stats,
                sseStats: getSseStats(),
                item: serializePresenceItem(entry, true)
            },
            {
                type: actType,
                title: actTitle,
                detail: actDetail,
                brand: entry.brand,
                tvId: entry.tvId,
                userEmail: entry.userEmail,
                level: actLevel
            }
        );
        Object.defineProperty(entry, '_justBroadcasted', {
            value: true,
            enumerable: false,
            configurable: true
        });
    }

    return entry;
}

function getOnlineMap() {
    pruneExpiredPresence();
    return presenceMap;
}

function getOnlineStats() {
    const now = Date.now();
    pruneExpiredPresence(now);

    let onlineTotal = 0;
    let onlineAuthed = 0;
    let onlineGuest = 0;
    let watchingTotal = 0;
    const onlineUsers = new Set();

    for (const entry of presenceMap.values()) {
        onlineTotal++;
        if (entry.isGuest || !entry.userId) {
            onlineGuest++;
        } else {
            onlineAuthed++;
            onlineUsers.add(entry.userId);
        }
        if (entry.state === 'watching') {
            watchingTotal++;
        }
    }

    return {
        onlineTotal,
        onlineAuthed,
        onlineGuest,
        watchingTotal,
        watchingCount: watchingTotal,
        uniqueOnlineUsers: onlineUsers.size,
        ttlMs: PRESENCE_TTL_MS
    };
}

function getPresenceEntry(sid, tvId) {
    const now = Date.now();
    const cleanSid = cleanStr(sid, 128);
    if (cleanSid && presenceMap.has(cleanSid)) {
        const entry = presenceMap.get(cleanSid);
        if (entry && (now - entry.lastSeenAt <= PRESENCE_TTL_MS)) {
            return entry;
        }
        presenceMap.delete(cleanSid);
    }

    const cleanTvId = cleanStr(tvId, 128);
    if (cleanTvId) {
        const mappedKey = tvIdToPresenceKey.get(cleanTvId);
        if (mappedKey && presenceMap.has(mappedKey)) {
            const entry = presenceMap.get(mappedKey);
            if (entry && (now - entry.lastSeenAt <= PRESENCE_TTL_MS)) {
                return entry;
            }
            presenceMap.delete(mappedKey);
            tvIdToPresenceKey.delete(cleanTvId);
        }
        const guestKey = `guest:${cleanTvId}`;
        if (presenceMap.has(guestKey)) {
            const entry = presenceMap.get(guestKey);
            if (entry && (now - entry.lastSeenAt <= PRESENCE_TTL_MS)) {
                return entry;
            }
            presenceMap.delete(guestKey);
        }
    }

    return null;
}

function isSessionOnline(sid, tvId) {
    return Boolean(getPresenceEntry(sid, tvId));
}

function getConcurrentWatchingCount(userId, excludeTvId = '') {
    const cleanUserId = cleanStr(userId, 128);
    if (!cleanUserId) return 0;
    const cleanExcludeTvId = cleanStr(excludeTvId, 128);
    const now = Date.now();
    const seenDevices = new Set();

    for (const [key, entry] of presenceMap.entries()) {
        if (!entry || (now - entry.lastSeenAt > PRESENCE_TTL_MS)) {
            presenceMap.delete(key);
            if (entry?.tvId && tvIdToPresenceKey.get(entry.tvId) === key) {
                tvIdToPresenceKey.delete(entry.tvId);
            }
            continue;
        }
        if (entry.userId !== cleanUserId) continue;
        if (entry.state !== 'watching') continue;
        if (cleanExcludeTvId && entry.tvId && entry.tvId === cleanExcludeTvId) continue;
        seenDevices.add(entry.tvId || entry.sid || key);
    }

    return seenDevices.size;
}

let _isFlushingPresence = false;
async function flushDirtyPresenceToDb() {
    if (_isFlushingPresence) return { flushed: 0 };
    const now = Date.now();
    pruneExpiredPresence(now);

    if (!isDbConnected(TvDeviceSession)) {
        return { flushed: 0, skipped: 'db_disconnected' };
    }

    const dirtyEntries = [];
    for (const entry of presenceMap.values()) {
        if (entry && entry.dirty && entry.sid) {
            dirtyEntries.push(entry);
        }
    }

    if (dirtyEntries.length === 0) {
        return { flushed: 0 };
    }

    _isFlushingPresence = true;
    let totalFlushed = 0;

    try {
        for (let i = 0; i < dirtyEntries.length; i += FLUSH_BATCH_SIZE) {
            const chunk = dirtyEntries.slice(i, i + FLUSH_BATCH_SIZE);
            const ops = chunk.map((entry) => {
                const heartbeatDate = new Date(entry.lastSeenAt);
                const $set = {
                    last_heartbeat_at: heartbeatDate,
                    last_active_at: heartbeatDate
                };
                if (entry.ip) {
                    $set.ip_address = entry.ip;
                    $set.masked_ip = maskIp(entry.ip);
                }
                if (entry.appVersion) {
                    $set.app_version = entry.appVersion;
                }
                return {
                    updateOne: {
                        filter: { session_id: entry.sid, revoked: false },
                        update: { $set }
                    }
                };
            });

            chunk.forEach((entry) => { entry.dirty = false; });

            try {
                await TvDeviceSession.bulkWrite(ops, { ordered: false });
                totalFlushed += ops.length;
            } catch (err) {
                console.warn('[tvFleet] Presence bulkWrite warn:', err.message);
                chunk.forEach((entry) => {
                    if (presenceMap.get(entry.key) === entry) {
                        entry.dirty = true;
                    }
                });
            }
        }
    } finally {
        _isFlushingPresence = false;
    }

    return { flushed: totalFlushed };
}

// Background 60s flush timer (.unref() ensures Node exits cleanly)
const _presenceFlushTimer = setInterval(() => {
    flushDirtyPresenceToDb().catch(() => {});
}, FLUSH_INTERVAL_MS);
if (typeof _presenceFlushTimer.unref === 'function') {
    _presenceFlushTimer.unref();
}

// ==========================================
// BANNED DEVICE CACHE & LOOKUP
// ==========================================
async function refreshBannedCache() {
    if (bannedRefreshPromise) return bannedRefreshPromise;

    bannedRefreshPromise = (async () => {
        if (!isDbConnected(TvBannedDevice)) {
            return { tvCount: bannedByTvId.size, hwCount: bannedByHwId.size, skipped: true };
        }
        try {
            const docs = await TvBannedDevice.find({ is_active: true }).maxTimeMS(2500).lean();
            const now = Date.now();
            const nextTvMap = new Map();
            const nextHwMap = new Map();

            for (const doc of docs || []) {
                if (doc.expires_at && new Date(doc.expires_at).getTime() <= now) {
                    continue;
                }
                const tid = cleanStr(doc.tv_id, 128);
                const hid = cleanStr(doc.hardware_id, 128);
                if (tid) nextTvMap.set(tid, doc);
                if (hid) nextHwMap.set(hid, doc);
            }

            bannedByTvId = nextTvMap;
            bannedByHwId = nextHwMap;
            bannedCacheLoadedAt = now;
            return { tvCount: bannedByTvId.size, hwCount: bannedByHwId.size };
        } catch (err) {
            console.warn('[tvFleet] refreshBannedCache warn:', err.message);
            return { tvCount: bannedByTvId.size, hwCount: bannedByHwId.size, error: err.message };
        } finally {
            bannedRefreshPromise = null;
        }
    })();

    return bannedRefreshPromise;
}

function checkBannedFromRam(tvId, hardwareId) {
    const now = Date.now();
    const cleanTvId = cleanStr(tvId, 128);
    const cleanHwId = cleanStr(hardwareId, 128);

    if (cleanTvId && bannedByTvId.has(cleanTvId)) {
        const doc = bannedByTvId.get(cleanTvId);
        if (!doc.expires_at || new Date(doc.expires_at).getTime() > now) {
            return {
                banned: true,
                reason: doc.reason || 'Thiết bị Smart TV đã bị quản trị viên khóa truy cập.',
                doc
            };
        }
        bannedByTvId.delete(cleanTvId);
    }

    if (cleanHwId && bannedByHwId.has(cleanHwId)) {
        const doc = bannedByHwId.get(cleanHwId);
        if (!doc.expires_at || new Date(doc.expires_at).getTime() > now) {
            return {
                banned: true,
                reason: doc.reason || 'Thiết bị Smart TV đã bị quản trị viên khóa truy cập.',
                doc
            };
        }
        bannedByHwId.delete(cleanHwId);
    }

    return { banned: false, reason: '', doc: null };
}

async function isDeviceBanned(input = {}) {
    const tvId = typeof input === 'string' ? input : (input?.tvId || input?.tv_id || '');
    const hardwareId = typeof input === 'object' && input ? (input.hardwareId || input.hardware_id || '') : '';
    const cleanTvId = cleanStr(tvId, 128);
    const cleanHwId = cleanStr(hardwareId, 128);

    if (!cleanTvId && !cleanHwId) {
        return { banned: false, reason: '', doc: null };
    }

    if (!bannedCacheLoadedAt || (Date.now() - bannedCacheLoadedAt > BANNED_CACHE_TTL_MS)) {
        await refreshBannedCache();
    }

    return checkBannedFromRam(cleanTvId, cleanHwId);
}

// ==========================================
// SESSION CHECK CACHE & PROFILE CACHE (60s)
// ==========================================
function invalidateSessionCache(sessionId) {
    const cleanSid = cleanStr(sessionId, 128);
    if (!cleanSid) return;
    sessionCheckCache.delete(cleanSid);
}

function invalidateUserTvCache(userId) {
    const cleanUserId = cleanStr(userId, 128);
    if (!cleanUserId) return;
    userProfileCache.delete(cleanUserId);
    for (const [sid, entry] of sessionCheckCache.entries()) {
        if (entry && entry.userId === cleanUserId) {
            sessionCheckCache.delete(sid);
        }
    }
}

function invalidateDeviceSessionCaches(tvId, hardwareId) {
    const cleanTvId = cleanStr(tvId, 128);
    const cleanHwId = cleanStr(hardwareId, 128);
    if (!cleanTvId && !cleanHwId) return;
    for (const [sid, entry] of sessionCheckCache.entries()) {
        if (!entry) continue;
        if ((cleanTvId && entry.tvId === cleanTvId) || (cleanHwId && entry.hardwareId === cleanHwId)) {
            sessionCheckCache.delete(sid);
        }
    }
}

async function getCachedTvSessionCheck(sessionId, tvId = '', hardwareId = '') {
    const cleanSid = cleanStr(sessionId, 128);
    const cleanTvId = cleanStr(tvId, 128);
    const cleanHwId = cleanStr(hardwareId, 128);

    // 1. Check device ban first (0ms RAM when warm)
    const preBan = await isDeviceBanned({ tvId: cleanTvId, hardwareId: cleanHwId });
    if (preBan.banned) {
        return { revoked: true, banned: true, reason: preBan.reason, doc: null };
    }

    // 2. Fail-closed if token has no session_id
    if (!cleanSid) {
        return { revoked: true, banned: false, reason: 'missing_session_id', doc: null };
    }

    const now = Date.now();
    const cached = sessionCheckCache.get(cleanSid);
    if (cached && (now - cached.ts < SESSION_CACHE_TTL_MS)) {
        // Re-check RAM ban list against cached session's tv_id / hardware_id
        const cachedBan = checkBannedFromRam(cached.tvId || cleanTvId, cached.hardwareId || cleanHwId);
        if (cachedBan.banned) {
            return { revoked: true, banned: true, reason: cachedBan.reason, doc: cached.doc };
        }
        return {
            revoked: cached.revoked,
            banned: cached.banned,
            reason: cached.reason,
            doc: cached.doc
        };
    }

    // 3. Real DB disconnected -> fail-open (never lock out all TVs during brief Atlas reconnect)
    if (!isDbConnected(TvDeviceSession)) {
        return { revoked: false, banned: false, reason: 'db_unavailable', doc: null };
    }

    try {
        const doc = await TvDeviceSession.findOne({ session_id: cleanSid }).maxTimeMS(2500).lean();

        // Fail-closed if session document was deleted or never existed
        if (!doc) {
            const res = {
                revoked: true,
                banned: false,
                reason: 'session_not_found',
                doc: null,
                userId: '',
                tvId: cleanTvId,
                hardwareId: cleanHwId,
                ts: now
            };
            touchMapLru(sessionCheckCache, cleanSid, res, MAX_SESSION_CACHE_ENTRIES);
            return { revoked: true, banned: false, reason: 'session_not_found', doc: null };
        }

        const docTvId = cleanStr(doc.tv_id, 128) || cleanTvId;
        const docHwId = cleanStr(doc.hardware_id, 128) || cleanHwId;

        const docBan = await isDeviceBanned({ tvId: docTvId, hardwareId: docHwId });
        if (docBan.banned || doc.is_banned === true) {
            const banReason = docBan.reason || doc.ban_reason || 'Thiết bị Smart TV đã bị khóa truy cập.';
            const res = {
                revoked: true,
                banned: true,
                reason: banReason,
                doc,
                userId: cleanStr(doc.user_id, 128),
                tvId: docTvId,
                hardwareId: docHwId,
                ts: now
            };
            touchMapLru(sessionCheckCache, cleanSid, res, MAX_SESSION_CACHE_ENTRIES);
            return { revoked: true, banned: true, reason: banReason, doc };
        }

        if (doc.revoked === true) {
            const revokeReason = doc.revoked_reason || 'revoked';
            const res = {
                revoked: true,
                banned: false,
                reason: revokeReason,
                doc,
                userId: cleanStr(doc.user_id, 128),
                tvId: docTvId,
                hardwareId: docHwId,
                ts: now
            };
            touchMapLru(sessionCheckCache, cleanSid, res, MAX_SESSION_CACHE_ENTRIES);
            return { revoked: true, banned: false, reason: revokeReason, doc };
        }

        // Active session: cache for 60s + keep legacy last_active_at fresh if >5m old
        const lastActiveMs = doc.last_active_at ? new Date(doc.last_active_at).getTime() : 0;
        if (!lastActiveMs || (now - lastActiveMs > LEGACY_TOUCH_INTERVAL_MS)) {
            TvDeviceSession.updateOne(
                { session_id: cleanSid, revoked: false },
                { $set: { last_active_at: new Date(now) } }
            ).catch(() => {});
        }

        const res = {
            revoked: false,
            banned: false,
            reason: '',
            doc,
            userId: cleanStr(doc.user_id, 128),
            tvId: docTvId,
            hardwareId: docHwId,
            ts: now
        };
        touchMapLru(sessionCheckCache, cleanSid, res, MAX_SESSION_CACHE_ENTRIES);
        return { revoked: false, banned: false, reason: '', doc };
    } catch (err) {
        // Real DB query failure/timeout -> fail-open without caching
        console.warn('[tvFleet] getCachedTvSessionCheck DB warn (fail-open):', err.message);
        return { revoked: false, banned: false, reason: 'db_error', doc: null };
    }
}

async function getCachedTvUserProfile(userId, loaderFn) {
    const cleanUserId = cleanStr(userId, 128);
    if (!cleanUserId) return {};

    const now = Date.now();
    const cached = userProfileCache.get(cleanUserId);
    if (cached && (now - cached.ts < PROFILE_CACHE_TTL_MS)) {
        return cached.profile || {};
    }

    if (profileInflight.has(cleanUserId)) {
        return profileInflight.get(cleanUserId);
    }

    const loadPromise = (async () => {
        try {
            let profile = null;
            if (typeof loaderFn === 'function') {
                profile = await loaderFn(cleanUserId);
            } else {
                const { data } = await supabaseAdmin
                    .from('profiles')
                    .select('*')
                    .eq('id', cleanUserId)
                    .single();
                profile = data || {};
            }
            const safeProfile = (profile && typeof profile === 'object') ? profile : {};
            touchMapLru(userProfileCache, cleanUserId, { profile: safeProfile, ts: Date.now() }, MAX_PROFILE_CACHE_ENTRIES);
            return safeProfile;
        } catch (err) {
            console.warn('[tvFleet] getCachedTvUserProfile warn:', err.message);
            return cached?.profile || {};
        } finally {
            profileInflight.delete(cleanUserId);
        }
    })();

    profileInflight.set(cleanUserId, loadPromise);
    return loadPromise;
}

// ==========================================
// POLICY & REMOTE CONFIG (SiteSetting + 60s RAM CACHE)
// ==========================================
function mergeTvPolicy(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const reg = (src.maxRegisteredTvs && typeof src.maxRegisteredTvs === 'object') ? src.maxRegisteredTvs : {};
    const streams = (src.maxConcurrentStreams && typeof src.maxConcurrentStreams === 'object') ? src.maxConcurrentStreams : {};

    const limitMode = VALID_LIMIT_MODES.has(src.limitMode) ? src.limitMode : DEFAULT_TV_POLICY.limitMode;

    return {
        maxRegisteredTvs: {
            free: clampInt(reg.free, DEFAULT_TV_POLICY.maxRegisteredTvs.free, 1, 100),
            vip: clampInt(reg.vip, DEFAULT_TV_POLICY.maxRegisteredTvs.vip, 1, 100),
            vip_year: clampInt(reg.vip_year, DEFAULT_TV_POLICY.maxRegisteredTvs.vip_year, 1, 100),
            admin: clampInt(reg.admin, DEFAULT_TV_POLICY.maxRegisteredTvs.admin, 1, 200)
        },
        maxConcurrentStreams: {
            free: clampInt(streams.free, DEFAULT_TV_POLICY.maxConcurrentStreams.free, 1, 50),
            vip: clampInt(streams.vip, DEFAULT_TV_POLICY.maxConcurrentStreams.vip, 1, 50),
            vip_year: clampInt(streams.vip_year, DEFAULT_TV_POLICY.maxConcurrentStreams.vip_year, 1, 50),
            admin: clampInt(streams.admin, DEFAULT_TV_POLICY.maxConcurrentStreams.admin, 1, 100)
        },
        limitMode,
        qrRatePer10mAlert: clampInt(src.qrRatePer10mAlert, DEFAULT_TV_POLICY.qrRatePer10mAlert, 1, 1000)
    };
}

function mergeTvRemoteConfig(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const ticker = (src.broadcastTicker && typeof src.broadcastTicker === 'object') ? src.broadcastTicker : {};
    const level = VALID_TICKER_LEVELS.has(ticker.level) ? ticker.level : DEFAULT_TV_REMOTE_CONFIG.broadcastTicker.level;

    let expiresAt = null;
    if (ticker.expiresAt) {
        const d = new Date(ticker.expiresAt);
        if (!Number.isNaN(d.getTime())) {
            expiresAt = d.toISOString();
        }
    }

    return {
        configVersion: clampInt(src.configVersion, DEFAULT_TV_REMOTE_CONFIG.configVersion, 1, 999999999),
        minAppBuild: clampInt(src.minAppBuild, DEFAULT_TV_REMOTE_CONFIG.minAppBuild, 1, 999999),
        latestAppVersion: cleanStr(src.latestAppVersion, 32) || DEFAULT_TV_REMOTE_CONFIG.latestAppVersion,
        forceUpdate: Boolean(src.forceUpdate),
        apkDownloadUrl: cleanStr(src.apkDownloadUrl, 500),
        releaseNotes: cleanStr(src.releaseNotes, 2000),
        maintenanceMode: Boolean(src.maintenanceMode),
        maintenanceMessage: cleanStr(src.maintenanceMessage, 500),
        broadcastTicker: {
            enabled: Boolean(ticker.enabled),
            text: cleanStr(ticker.text, 500),
            level,
            expiresAt
        },
        activationCodeEnabled: Boolean(src.activationCodeEnabled)
    };
}

async function getTvPolicy(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && policyCache.value && (now - policyCache.ts < CONFIG_CACHE_TTL_MS)) {
        return policyCache.value;
    }

    if (!isDbConnected(SiteSetting)) {
        return policyCache.value || mergeTvPolicy({});
    }

    try {
        const doc = await SiteSetting.findOne({ key: SETTING_KEY_POLICY }).maxTimeMS(2500).lean();
        const merged = mergeTvPolicy(doc?.value);
        policyCache = { value: merged, ts: now };
        return merged;
    } catch (err) {
        console.warn('[tvFleet] getTvPolicy warn:', err.message);
        return policyCache.value || mergeTvPolicy({});
    }
}

async function updateTvPolicy(partial = {}, adminInfo = {}) {
    const current = await getTvPolicy(true);
    const input = (partial && typeof partial === 'object') ? partial : {};

    const nextRaw = {
        ...current,
        ...input,
        maxRegisteredTvs: {
            ...current.maxRegisteredTvs,
            ...(input.maxRegisteredTvs && typeof input.maxRegisteredTvs === 'object' ? input.maxRegisteredTvs : {})
        },
        maxConcurrentStreams: {
            ...current.maxConcurrentStreams,
            ...(input.maxConcurrentStreams && typeof input.maxConcurrentStreams === 'object' ? input.maxConcurrentStreams : {})
        }
    };

    const merged = mergeTvPolicy(nextRaw);
    const storedValue = {
        ...merged,
        updatedAt: new Date().toISOString(),
        updatedBy: cleanStr(adminInfo?.adminId || adminInfo?.id || adminInfo?.email || '', 120)
    };

    await SiteSetting.findOneAndUpdate(
        { key: SETTING_KEY_POLICY },
        { $set: { value: storedValue } },
        { upsert: true, new: true }
    );

    policyCache = { value: merged, ts: Date.now() };

    broadcastAdminEvent(
        'policy_updated',
        { policy: merged },
        {
            type: 'policy_updated',
            title: 'Cập nhật chính sách giới hạn TV',
            detail: `Chế độ ${merged.limitMode} · Free ${merged.maxRegisteredTvs.free} TV · VIP ${merged.maxRegisteredTvs.vip} TV · VIP Năm ${merged.maxRegisteredTvs.vip_year} TV`,
            userEmail: cleanStr(adminInfo?.adminEmail || adminInfo?.email || '', 160),
            level: 'info'
        }
    );

    return merged;
}

async function getTvRemoteConfig(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && remoteConfigCache.value && (now - remoteConfigCache.ts < CONFIG_CACHE_TTL_MS)) {
        return remoteConfigCache.value;
    }

    if (!isDbConnected(SiteSetting)) {
        return remoteConfigCache.value || mergeTvRemoteConfig({});
    }

    try {
        const doc = await SiteSetting.findOne({ key: SETTING_KEY_REMOTE }).maxTimeMS(2500).lean();
        const merged = mergeTvRemoteConfig(doc?.value);
        remoteConfigCache = { value: merged, ts: now };
        return merged;
    } catch (err) {
        console.warn('[tvFleet] getTvRemoteConfig warn:', err.message);
        return remoteConfigCache.value || mergeTvRemoteConfig({});
    }
}

async function updateTvRemoteConfig(partial = {}, adminInfo = {}) {
    const current = await getTvRemoteConfig(true);
    const input = (partial && typeof partial === 'object') ? partial : {};

    const nextVersion = (Number.isFinite(Number(input.configVersion)) && Number(input.configVersion) > current.configVersion)
        ? Math.floor(Number(input.configVersion))
        : (current.configVersion || 1) + 1;

    const nextRaw = {
        ...current,
        ...input,
        configVersion: nextVersion,
        broadcastTicker: {
            ...current.broadcastTicker,
            ...(input.broadcastTicker && typeof input.broadcastTicker === 'object' ? input.broadcastTicker : {})
        }
    };

    const merged = mergeTvRemoteConfig(nextRaw);
    const storedValue = {
        ...merged,
        updatedAt: new Date().toISOString(),
        updatedBy: cleanStr(adminInfo?.adminId || adminInfo?.id || adminInfo?.email || '', 120)
    };

    await SiteSetting.findOneAndUpdate(
        { key: SETTING_KEY_REMOTE },
        { $set: { value: storedValue } },
        { upsert: true, new: true }
    );

    remoteConfigCache = { value: merged, ts: Date.now() };

    const deliveredCount = pushToTvClients(
        { broadcastAll: true },
        'config_updated',
        {
            configVersion: merged.configVersion,
            remote: merged
        }
    );

    let detail = `Phiên bản v${merged.configVersion} — đã đồng bộ tức thì tới ${deliveredCount} Smart TV đang mở`;
    if (input.broadcastTicker && typeof input.broadcastTicker === 'object') {
        detail = merged.broadcastTicker.enabled
            ? `Phát thông báo (${merged.broadcastTicker.level}): "${merged.broadcastTicker.text.slice(0, 80)}" — tới ${deliveredCount} TV`
            : `Đã tắt thanh thông báo TV — đồng bộ tới ${deliveredCount} TV`;
    } else if (merged.maintenanceMode) {
        detail = `Bật chế độ bảo trì TV (v${merged.configVersion}) — đồng bộ tới ${deliveredCount} TV`;
    } else if (merged.forceUpdate) {
        detail = `Ép cập nhật APK ≥ build #${merged.minAppBuild} (v${merged.latestAppVersion}) — tới ${deliveredCount} TV`;
    }

    broadcastAdminEvent(
        'config_updated',
        {
            configVersion: merged.configVersion,
            remote: merged,
            deliveredCount
        },
        {
            type: 'config_updated',
            title: 'Đồng bộ cấu hình TV tức thì',
            detail,
            userEmail: cleanStr(adminInfo?.adminEmail || adminInfo?.email || '', 160),
            level: merged.maintenanceMode ? 'warning' : 'success'
        }
    );

    Object.defineProperty(merged, '_deliveredCount', {
        value: deliveredCount,
        enumerable: false,
        configurable: true
    });

    return merged;
}

// ==========================================
// DEVICE LIMIT ENFORCEMENT
// ==========================================
function resolveUserTier({ isVip = false, isAdmin = false, vipPlan = '' } = {}) {
    if (isAdmin) return 'admin';
    if (isVip) {
        const planStr = String(vipPlan || '').toLowerCase();
        if (/(year|nam|năm|12m|365|annual|lifetime|tron\s*doi|trọn\s*đời)/i.test(planStr)) {
            return 'vip_year';
        }
        return 'vip';
    }
    return 'free';
}

function getUserTvLimits({ isVip = false, isAdmin = false, vipPlan = '' } = {}, policy = DEFAULT_TV_POLICY) {
    const tier = resolveUserTier({ isVip, isAdmin, vipPlan });
    const safePolicy = policy || DEFAULT_TV_POLICY;
    return {
        tier,
        maxRegisteredTvs: safePolicy.maxRegisteredTvs?.[tier] ?? DEFAULT_TV_POLICY.maxRegisteredTvs[tier],
        maxConcurrentStreams: safePolicy.maxConcurrentStreams?.[tier] ?? DEFAULT_TV_POLICY.maxConcurrentStreams[tier],
        limitMode: safePolicy.limitMode || DEFAULT_TV_POLICY.limitMode
    };
}

async function enforceDeviceLimitOnLogin({
    userId = '',
    isVip = false,
    isAdmin = false,
    vipPlan = '',
    currentTvId = ''
} = {}) {
    const cleanUserId = cleanStr(userId, 128);
    const cleanCurrentTvId = cleanStr(currentTvId, 128);
    const policy = await getTvPolicy();
    const { tier, maxRegisteredTvs: limit, limitMode } = getUserTvLimits({ isVip, isAdmin, vipPlan }, policy);

    if (!cleanUserId || !isDbConnected(TvDeviceSession)) {
        return {
            allowed: true,
            limit,
            tier,
            mode: limitMode,
            activeCount: 0,
            kickedSessions: [],
            activeSessions: []
        };
    }

    try {
        const query = { user_id: cleanUserId, revoked: false };
        if (cleanCurrentTvId) {
            query.tv_id = { $ne: cleanCurrentTvId };
        }

        const activeSessions = await TvDeviceSession.find(query)
            .sort({ last_active_at: 1, created_at: 1 })
            .maxTimeMS(3000)
            .lean();

        if (activeSessions.length < limit) {
            return {
                allowed: true,
                limit,
                tier,
                mode: limitMode,
                activeCount: activeSessions.length,
                kickedSessions: [],
                activeSessions: []
            };
        }

        if (limitMode === 'auto_kick_oldest') {
            const kickCount = (activeSessions.length - limit) + 1;
            const toKick = activeSessions.slice(0, kickCount);
            const remaining = activeSessions.slice(kickCount);
            const kickIds = toKick.map((s) => s.session_id).filter(Boolean);
            const now = new Date();

            if (kickIds.length > 0) {
                await TvDeviceSession.updateMany(
                    { session_id: { $in: kickIds }, revoked: false },
                    {
                        $set: {
                            revoked: true,
                            revoked_at: now,
                            revoked_reason: 'concurrent_limit',
                            revoked_by: 'system'
                        }
                    }
                );
                let presenceRemoved = false;
                for (const s of toKick) {
                    invalidateSessionCache(s.session_id);
                    if (removePresenceBySidOrTvId(s.session_id, s.tv_id)) {
                        presenceRemoved = true;
                    }
                    pushToTvClients(
                        { sid: s.session_id },
                        'session_revoked',
                        { sid: s.session_id, tvId: s.tv_id || '', reason: 'concurrent_limit' }
                    );
                }
                const stats = getOnlineStats();
                broadcastAdminEvent(
                    'session_revoked',
                    {
                        userId: cleanUserId,
                        sessionIds: kickIds,
                        reason: 'concurrent_limit',
                        stats,
                        onlineStats: stats,
                        sseStats: getSseStats()
                    },
                    {
                        type: 'session_revoked',
                        title: 'Tự động ngắt TV cũ do vượt giới hạn gói',
                        detail: `Ngắt ${kickIds.length} thiết bị cũ của tài khoản ${cleanUserId}`,
                        level: 'warning'
                    }
                );
                if (presenceRemoved) {
                    broadcastAdminEvent('presence_update', {
                        action: 'offline',
                        stats,
                        onlineStats: stats,
                        sseStats: getSseStats()
                    });
                }
            }

            return {
                allowed: true,
                limit,
                tier,
                mode: 'auto_kick_oldest',
                activeCount: remaining.length,
                kickedSessions: toKick.map((s) => ({
                    session_id: s.session_id,
                    tv_id: s.tv_id,
                    device_name: s.device_name || 'Smart TV'
                })),
                activeSessions: remaining
            };
        }

        // strict_block
        return {
            allowed: false,
            limit,
            tier,
            mode: 'strict_block',
            activeCount: activeSessions.length,
            kickedSessions: [],
            activeSessions: activeSessions.map((s) => ({
                session_id: s.session_id,
                tv_id: s.tv_id,
                device_name: s.device_name || 'Smart TV',
                brand: s.brand || 'Unknown',
                model: s.model || '',
                platform: s.platform || 'web-tv',
                masked_ip: s.masked_ip || maskIp(s.ip_address),
                last_active_at: s.last_active_at || s.created_at
            }))
        };
    } catch (err) {
        console.warn('[tvFleet] enforceDeviceLimitOnLogin warn (fail-open):', err.message);
        return {
            allowed: true,
            limit,
            tier,
            mode: limitMode,
            activeCount: 0,
            kickedSessions: [],
            activeSessions: []
        };
    }
}

// ==========================================
// REVOKE & BAN OPERATIONS
// ==========================================
function removePresenceBySidOrTvId(sid, tvId) {
    const cleanSid = cleanStr(sid, 128);
    const cleanTvId = cleanStr(tvId, 128);
    let removed = false;
    if (cleanSid && presenceMap.has(cleanSid)) {
        const entry = presenceMap.get(cleanSid);
        presenceMap.delete(cleanSid);
        removed = true;
        if (entry?.tvId && tvIdToPresenceKey.get(entry.tvId) === cleanSid) {
            tvIdToPresenceKey.delete(entry.tvId);
        }
    }
    if (cleanTvId) {
        const mapped = tvIdToPresenceKey.get(cleanTvId);
        if (mapped) {
            if (presenceMap.delete(mapped)) removed = true;
            tvIdToPresenceKey.delete(cleanTvId);
        }
        if (presenceMap.delete(`guest:${cleanTvId}`)) removed = true;
    }
    return removed;
}

async function revokeSession(sessionId, { reason = 'admin_revoke', adminId = '' } = {}) {
    const cleanSid = cleanStr(sessionId, 128);
    if (!cleanSid) return { success: false, revoked: false, session: null, deliveredCount: 0 };

    const now = new Date();
    const cleanReason = cleanStr(reason, 160) || 'admin_revoke';
    const doc = await TvDeviceSession.findOneAndUpdate(
        { session_id: cleanSid },
        {
            $set: {
                revoked: true,
                revoked_at: now,
                revoked_reason: cleanReason,
                revoked_by: cleanStr(adminId, 128)
            }
        },
        { new: true }
    ).lean();

    invalidateSessionCache(cleanSid);
    const presenceRemoved = removePresenceBySidOrTvId(cleanSid, doc?.tv_id || '');

    const deliveredCount = pushToTvClients(
        { sid: cleanSid },
        'session_revoked',
        { sid: cleanSid, tvId: doc?.tv_id || '', reason: cleanReason }
    );

    const stats = getOnlineStats();
    const sseStats = getSseStats();
    broadcastAdminEvent(
        'session_revoked',
        {
            sid: cleanSid,
            tvId: doc?.tv_id || '',
            userId: doc?.user_id || '',
            userEmail: doc?.user_email || '',
            deviceName: doc?.device_name || '',
            reason: cleanReason,
            deliveredCount,
            stats,
            onlineStats: stats,
            sseStats
        },
        {
            type: 'session_revoked',
            title: 'Thu hồi phiên Smart TV từ xa',
            detail: `${doc?.device_name || doc?.tv_id || cleanSid}${doc?.user_email ? ` (${doc.user_email})` : ''} — đồng bộ tới ${deliveredCount} TV`,
            brand: doc?.brand || '',
            tvId: doc?.tv_id || '',
            userEmail: doc?.user_email || '',
            level: 'warning'
        }
    );

    if (presenceRemoved) {
        broadcastAdminEvent('presence_update', {
            action: 'offline',
            stats,
            onlineStats: stats,
            sseStats
        });
    }

    return {
        success: true,
        revoked: Boolean(doc),
        session: doc || null,
        deliveredCount
    };
}

async function revokeAllUserSessions(userId, { reason = 'admin_revoke_all', adminId = '' } = {}) {
    const cleanUserId = cleanStr(userId, 128);
    if (!cleanUserId) return { success: false, revokedCount: 0, sessionIds: [], deliveredCount: 0 };

    const now = new Date();
    const cleanReason = cleanStr(reason, 160) || 'admin_revoke_all';
    const activeDocs = await TvDeviceSession.find({ user_id: cleanUserId, revoked: false })
        .select('session_id tv_id user_email')
        .lean();

    const sessionIds = activeDocs.map((d) => d.session_id).filter(Boolean);
    const sampleEmail = activeDocs.find((d) => d.user_email)?.user_email || '';

    const result = await TvDeviceSession.updateMany(
        { user_id: cleanUserId, revoked: false },
        {
            $set: {
                revoked: true,
                revoked_at: now,
                revoked_reason: cleanReason,
                revoked_by: cleanStr(adminId, 128)
            }
        }
    );

    invalidateUserTvCache(cleanUserId);
    let presenceRemoved = false;
    for (const d of activeDocs) {
        invalidateSessionCache(d.session_id);
        if (removePresenceBySidOrTvId(d.session_id, d.tv_id)) {
            presenceRemoved = true;
        }
    }

    const revokedCount = Number(result?.modifiedCount ?? sessionIds.length);
    const deliveredCount = pushToTvClients(
        { userId: cleanUserId, sid: sessionIds },
        'session_revoked',
        { userId: cleanUserId, sid: sessionIds[0] || '', sessionIds, reason: cleanReason }
    );

    const stats = getOnlineStats();
    const sseStats = getSseStats();
    broadcastAdminEvent(
        'session_revoked',
        {
            userId: cleanUserId,
            userEmail: sampleEmail,
            sessionIds,
            revokedCount,
            reason: cleanReason,
            deliveredCount,
            stats,
            onlineStats: stats,
            sseStats
        },
        {
            type: 'session_revoked',
            title: 'Đăng xuất toàn bộ Smart TV của thành viên',
            detail: `${sampleEmail || cleanUserId} (${revokedCount} phiên) — đẩy lệnh tới ${deliveredCount} TV`,
            userEmail: sampleEmail,
            level: 'warning'
        }
    );

    if (presenceRemoved) {
        broadcastAdminEvent('presence_update', {
            action: 'offline',
            stats,
            onlineStats: stats,
            sseStats
        });
    }

    return {
        success: true,
        revokedCount,
        sessionIds,
        deliveredCount
    };
}

async function revokeAllDeviceSessions(tvId, { reason = 'device_revoke', adminId = '', hardwareId = '' } = {}) {
    const cleanTvId = typeof tvId === 'object' && tvId ? cleanStr(tvId.tvId || tvId.tv_id, 128) : cleanStr(tvId, 128);
    const cleanHwId = typeof tvId === 'object' && tvId
        ? cleanStr(tvId.hardwareId || tvId.hardware_id || hardwareId, 128)
        : cleanStr(hardwareId, 128);

    if (!cleanTvId && !cleanHwId) return { success: false, revokedCount: 0, sessionIds: [], deliveredCount: 0 };

    const orFilters = [];
    if (cleanTvId) orFilters.push({ tv_id: cleanTvId });
    if (cleanHwId) orFilters.push({ hardware_id: cleanHwId });

    const matchQuery = orFilters.length === 1 ? orFilters[0] : { $or: orFilters };
    const activeDocs = await TvDeviceSession.find({ ...matchQuery, revoked: false })
        .select('session_id tv_id')
        .lean();

    const sessionIds = activeDocs.map((d) => d.session_id).filter(Boolean);
    const now = new Date();
    const cleanReason = cleanStr(reason, 160) || 'device_revoke';

    const result = await TvDeviceSession.updateMany(
        { ...matchQuery, revoked: false },
        {
            $set: {
                revoked: true,
                revoked_at: now,
                revoked_reason: cleanReason,
                revoked_by: cleanStr(adminId, 128)
            }
        }
    );

    invalidateDeviceSessionCaches(cleanTvId, cleanHwId);
    let presenceRemoved = false;
    for (const d of activeDocs) {
        invalidateSessionCache(d.session_id);
        if (removePresenceBySidOrTvId(d.session_id, d.tv_id)) {
            presenceRemoved = true;
        }
    }
    if (cleanTvId && removePresenceBySidOrTvId('', cleanTvId)) {
        presenceRemoved = true;
    }

    const revokedCount = Number(result?.modifiedCount ?? sessionIds.length);
    const deliveredCount = pushToTvClients(
        { tvId: cleanTvId, hardwareId: cleanHwId, sid: sessionIds },
        'session_revoked',
        { tvId: cleanTvId, hardwareId: cleanHwId, sid: sessionIds[0] || '', sessionIds, reason: cleanReason }
    );

    const stats = getOnlineStats();
    const sseStats = getSseStats();
    broadcastAdminEvent(
        'session_revoked',
        {
            tvId: cleanTvId,
            hardwareId: cleanHwId,
            sessionIds,
            revokedCount,
            reason: cleanReason,
            deliveredCount,
            stats,
            onlineStats: stats,
            sseStats
        },
        {
            type: 'session_revoked',
            title: 'Thu hồi phiên theo thiết bị Smart TV',
            detail: `Thiết bị ${cleanTvId || cleanHwId} (${revokedCount} phiên) — đẩy lệnh tới ${deliveredCount} TV`,
            tvId: cleanTvId,
            level: 'warning'
        }
    );

    if (presenceRemoved) {
        broadcastAdminEvent('presence_update', {
            action: 'offline',
            stats,
            onlineStats: stats,
            sseStats
        });
    }

    return {
        success: true,
        revokedCount,
        sessionIds,
        deliveredCount
    };
}

async function banDevice({
    tvId = '',
    hardwareId = '',
    deviceName = '',
    brand = '',
    model = '',
    ip = '',
    reason = '',
    adminId = '',
    expiresAt = null
} = {}) {
    let cleanTvId = cleanStr(tvId, 128);
    let cleanHwId = cleanStr(hardwareId, 128);
    if (!cleanTvId && !cleanHwId) {
        throw new Error('banDevice requires tvId or hardwareId');
    }

    // Enrich metadata from latest session if missing
    let latestSession = null;
    try {
        const lookupOr = [];
        if (cleanTvId) lookupOr.push({ tv_id: cleanTvId });
        if (cleanHwId) lookupOr.push({ hardware_id: cleanHwId });
        latestSession = await TvDeviceSession.findOne(
            lookupOr.length === 1 ? lookupOr[0] : { $or: lookupOr }
        ).sort({ last_active_at: -1, created_at: -1 }).lean();
    } catch (_) {}

    if (!cleanHwId && latestSession?.hardware_id) {
        cleanHwId = cleanStr(latestSession.hardware_id, 128);
    }
    if (!cleanTvId && latestSession?.tv_id) {
        cleanTvId = cleanStr(latestSession.tv_id, 128);
    }

    const now = new Date();
    const cleanReason = cleanStr(reason, 300) || 'Vi phạm điều khoản sử dụng Smart TV';
    const cleanAdminId = cleanStr(adminId, 128);
    let parsedExpiresAt = null;
    if (expiresAt) {
        const d = new Date(expiresAt);
        if (!Number.isNaN(d.getTime())) parsedExpiresAt = d;
    }

    const payload = {
        tv_id: cleanTvId,
        hardware_id: cleanHwId,
        device_name: cleanStr(deviceName, 80) || latestSession?.device_name || 'Smart TV',
        brand: cleanStr(brand, 60) || latestSession?.brand || 'Unknown',
        model: cleanStr(model, 80) || latestSession?.model || '',
        ip_last_seen: cleanStr(ip, 64) || latestSession?.ip_address || '',
        reason: cleanReason,
        banned_by: cleanAdminId,
        banned_at: now,
        expires_at: parsedExpiresAt,
        is_active: true
    };

    const existingOr = [];
    if (cleanTvId) existingOr.push({ tv_id: cleanTvId, is_active: true });
    if (cleanHwId) existingOr.push({ hardware_id: cleanHwId, is_active: true });

    let banDoc = await TvBannedDevice.findOneAndUpdate(
        existingOr.length === 1 ? existingOr[0] : { $or: existingOr },
        { $set: payload },
        { new: true }
    ).lean();

    if (!banDoc) {
        const created = await TvBannedDevice.create(payload);
        banDoc = created.toObject();
    }

    // Revoke + flag all sessions of this device
    const sessionOr = [];
    if (cleanTvId) sessionOr.push({ tv_id: cleanTvId });
    if (cleanHwId) sessionOr.push({ hardware_id: cleanHwId });
    const sessionQuery = sessionOr.length === 1 ? sessionOr[0] : { $or: sessionOr };

    const affectedSessions = await TvDeviceSession.find(sessionQuery).select('session_id tv_id').lean();
    const updateRes = await TvDeviceSession.updateMany(sessionQuery, {
        $set: {
            revoked: true,
            revoked_at: now,
            revoked_reason: 'device_banned',
            revoked_by: cleanAdminId,
            is_banned: true,
            ban_reason: cleanReason
        }
    });

    // Kill any live QR pair sessions for this tv_id
    if (cleanTvId) {
        TvPairSession.deleteMany({ tv_id: cleanTvId }).catch(() => {});
        TvPairAuditLog.updateMany(
            { tv_id: cleanTvId, final_status: { $in: ['pending', 'scanned'] } },
            { $set: { final_status: 'blocked', rejected_at: now } }
        ).catch(() => {});
    }

    invalidateDeviceSessionCaches(cleanTvId, cleanHwId);
    let presenceRemoved = false;
    for (const s of affectedSessions) {
        invalidateSessionCache(s.session_id);
        if (removePresenceBySidOrTvId(s.session_id, s.tv_id)) {
            presenceRemoved = true;
        }
    }
    if (cleanTvId && removePresenceBySidOrTvId('', cleanTvId)) {
        presenceRemoved = true;
    }

    await refreshBannedCache();

    const revokedCount = Number(updateRes?.modifiedCount ?? affectedSessions.length);
    const deliveredCount = pushToTvClients(
        { tvId: cleanTvId, hardwareId: cleanHwId },
        'device_banned',
        { tvId: cleanTvId, hardwareId: cleanHwId, reason: cleanReason },
        { closeAfterMs: 300 }
    );

    const stats = getOnlineStats();
    const sseStats = getSseStats();
    broadcastAdminEvent(
        'device_banned',
        {
            tvId: cleanTvId,
            hardwareId: cleanHwId,
            deviceName: payload.device_name,
            brand: payload.brand,
            reason: cleanReason,
            revokedCount,
            deliveredCount,
            stats,
            onlineStats: stats,
            sseStats
        },
        {
            type: 'device_banned',
            title: 'Đã khóa cứng thiết bị Smart TV',
            detail: `${payload.device_name || cleanTvId} — ${cleanReason} (đẩy lệnh tới ${deliveredCount} TV)`,
            brand: payload.brand || '',
            tvId: cleanTvId,
            level: 'danger'
        }
    );

    if (presenceRemoved) {
        broadcastAdminEvent('presence_update', {
            action: 'offline',
            stats,
            onlineStats: stats,
            sseStats
        });
    }

    return {
        ...banDoc,
        success: true,
        ban: banDoc,
        revokedCount,
        deliveredCount
    };
}

async function unbanDevice(idOrTvId, { adminId = '' } = {}) {
    const raw = cleanStr(idOrTvId, 128);
    if (!raw) return { success: false, unbannedCount: 0, unbannedDocs: [] };

    const orClauses = [{ tv_id: raw }, { hardware_id: raw }];
    if (/^[a-fA-F0-9]{24}$/.test(raw)) {
        orClauses.push({ _id: raw });
    }

    const query = { is_active: true, $or: orClauses };
    const matchedDocs = await TvBannedDevice.find(query).lean();

    if (matchedDocs.length === 0) {
        await refreshBannedCache();
        return { success: true, unbannedCount: 0, unbannedDocs: [] };
    }

    await TvBannedDevice.updateMany(query, { $set: { is_active: false } });

    const tvIds = Array.from(new Set(matchedDocs.map((d) => cleanStr(d.tv_id, 128)).filter(Boolean)));
    const hwIds = Array.from(new Set(matchedDocs.map((d) => cleanStr(d.hardware_id, 128)).filter(Boolean)));

    const sessionOr = [];
    if (tvIds.length > 0) sessionOr.push({ tv_id: { $in: tvIds } });
    if (hwIds.length > 0) sessionOr.push({ hardware_id: { $in: hwIds } });

    if (sessionOr.length > 0) {
        await TvDeviceSession.updateMany(
            sessionOr.length === 1 ? sessionOr[0] : { $or: sessionOr },
            { $set: { is_banned: false, ban_reason: '' } }
        ).catch(() => {});
    }

    tvIds.forEach((tid) => invalidateDeviceSessionCaches(tid, ''));
    hwIds.forEach((hid) => invalidateDeviceSessionCaches('', hid));

    await refreshBannedCache();

    const primaryDoc = matchedDocs[0] || {};
    broadcastAdminEvent(
        'device_unbanned',
        {
            tvId: primaryDoc.tv_id || raw,
            hardwareId: primaryDoc.hardware_id || '',
            deviceName: primaryDoc.device_name || '',
            brand: primaryDoc.brand || '',
            unbannedCount: matchedDocs.length
        },
        {
            type: 'device_unbanned',
            title: 'Đã mở khóa thiết bị Smart TV',
            detail: `${primaryDoc.device_name || primaryDoc.tv_id || raw}`,
            brand: primaryDoc.brand || '',
            tvId: primaryDoc.tv_id || raw,
            level: 'success'
        }
    );

    return {
        ...primaryDoc,
        is_active: false,
        success: true,
        unbannedCount: matchedDocs.length,
        unbannedDocs: matchedDocs,
        unbannedBy: cleanStr(adminId, 128)
    };
}

// ==========================================
// PAIR AUDIT LIFECYCLE FUNCTIONS
// ==========================================
async function upsertPairAuditCreate(params = {}) {
    try {
        const meta = (params.deviceMeta || params.device_meta || {}) || {};
        const pairId = cleanStr(params.pairId || params.pair_id, 128) || crypto.randomUUID();
        const tvIp = cleanStr(params.tvIp || params.tv_ip || params.ip, 64);
        const tvCountry = cleanStr(params.tvCountry || params.tv_country, 8).toUpperCase();
        const now = new Date();
        const ttlSec = clampInt(params.ttlSeconds ?? params.ttl_seconds, 300, 30, 86400);
        const expiresAt = params.expiresAt || params.expires_at
            ? new Date(params.expiresAt || params.expires_at)
            : new Date(now.getTime() + ttlSec * 1000);

        const docData = {
            pair_id: pairId,
            code_hint: cleanStr(params.codeHint || params.code_hint, 16),
            tv_id: cleanStr(params.tvId || params.tv_id, 128),
            hardware_id: cleanStr(params.hardwareId || params.hardware_id || meta.hardware_id, 128),
            device_name: cleanStr(params.deviceName || params.device_name || meta.device_name, 80) || 'Smart TV',
            platform: cleanStr(params.platform || meta.platform, 32) || 'web-tv',
            brand: cleanStr(params.brand || meta.brand, 60) || 'Unknown',
            model: cleanStr(params.model || meta.model, 80),
            app_version: cleanStr(params.appVersion || params.app_version || meta.app_version, 32),
            tv_ip: tvIp,
            tv_masked_ip: maskIp(tvIp),
            tv_country: tvCountry,
            tv_user_agent: cleanStr(params.tvUserAgent || params.tv_user_agent || meta.tv_user_agent || params.userAgent, 320),
            final_status: cleanStr(params.finalStatus || params.final_status, 32) || 'pending',
            risk_flags: Array.isArray(params.riskFlags || params.risk_flags) ? (params.riskFlags || params.risk_flags) : [],
            created_at: now,
            audit_expire_at: new Date(now.getTime() + PAIR_AUDIT_TTL_SHORT_MS),
            expires_at: expiresAt
        };

        const doc = await TvPairAuditLog.findOneAndUpdate(
            { pair_id: pairId },
            { $setOnInsert: docData },
            { upsert: true, new: true }
        ).lean();

        if (doc) {
            broadcastAdminEvent(
                'pair_event',
                {
                    action: 'created',
                    pair_id: doc.pair_id,
                    code_hint: doc.code_hint || '',
                    tv_id: doc.tv_id || '',
                    device_name: doc.device_name || 'Smart TV',
                    brand: doc.brand || 'Unknown',
                    platform: doc.platform || 'web-tv',
                    tv_masked_ip: doc.tv_masked_ip || '',
                    final_status: doc.final_status || 'pending',
                    ip_mismatch: Boolean(doc.ip_mismatch),
                    risk_score: Number(doc.risk_score || 0),
                    created_at: doc.created_at
                },
                {
                    type: 'pair_created',
                    title: 'Smart TV vừa tạo mã QR ghép nối',
                    detail: `${doc.device_name || doc.brand || 'Smart TV'} · Mã **${doc.code_hint || ''} · IP ${doc.tv_masked_ip || ''}`,
                    brand: doc.brand || '',
                    tvId: doc.tv_id || '',
                    level: 'info'
                }
            );
        }

        return doc;
    } catch (err) {
        console.warn('[tvFleet] upsertPairAuditCreate warn:', err.message);
        return null;
    }
}

async function updatePairAuditScanned(params = {}) {
    try {
        const pairId = cleanStr(params.pairId || params.pair_id, 128);
        if (!pairId) return null;

        const existing = await TvPairAuditLog.findOne({ pair_id: pairId }).lean();
        if (!existing) return null;

        const phoneIp = cleanStr(params.phoneIp || params.phone_ip || params.ip, 64) || existing.phone_ip || '';
        const phoneCountry = cleanStr(params.phoneCountry || params.phone_country, 8).toUpperCase() || existing.phone_country || '';
        const phoneDeviceHint = cleanStr(params.phoneDeviceHint || params.phone_device_hint || params.deviceHint, 120) || existing.phone_device_hint || '';
        const phoneUserAgent = cleanStr(params.phoneUserAgent || params.phone_user_agent || params.userAgent, 320) || existing.phone_user_agent || '';

        const risk = computePairNetworkRisk({
            tvIp: existing.tv_ip,
            phoneIp,
            tvCountry: existing.tv_country,
            phoneCountry,
            existingFlags: existing.risk_flags
        });

        const $set = {
            phone_ip: phoneIp,
            phone_masked_ip: phoneIp ? maskIp(phoneIp) : existing.phone_masked_ip || '',
            phone_country: phoneCountry,
            phone_device_hint: phoneDeviceHint,
            phone_user_agent: phoneUserAgent,
            ip_mismatch: risk.ip_mismatch,
            subnet_mismatch: risk.subnet_mismatch,
            country_mismatch: risk.country_mismatch,
            risk_flags: risk.risk_flags,
            risk_score: risk.risk_score,
            audit_expire_at: new Date(Date.now() + PAIR_AUDIT_TTL_LONG_MS),
            scanned_at: existing.scanned_at || (params.scannedAt || params.scanned_at ? new Date(params.scannedAt || params.scanned_at) : new Date())
        };

        if (existing.final_status === 'pending') {
            $set.final_status = 'scanned';
        }

        const doc = await TvPairAuditLog.findOneAndUpdate(
            { pair_id: pairId },
            { $set },
            { new: true }
        ).lean();

        if (doc) {
            const hasRisk = Boolean(doc.ip_mismatch || doc.subnet_mismatch || doc.country_mismatch);
            broadcastAdminEvent(
                'pair_event',
                {
                    action: 'scanned',
                    pair_id: doc.pair_id,
                    code_hint: doc.code_hint || '',
                    tv_id: doc.tv_id || '',
                    device_name: doc.device_name || 'Smart TV',
                    brand: doc.brand || 'Unknown',
                    tv_masked_ip: doc.tv_masked_ip || '',
                    phone_masked_ip: doc.phone_masked_ip || '',
                    final_status: doc.final_status || 'scanned',
                    ip_mismatch: Boolean(doc.ip_mismatch),
                    subnet_mismatch: Boolean(doc.subnet_mismatch),
                    country_mismatch: Boolean(doc.country_mismatch),
                    risk_score: Number(doc.risk_score || 0)
                },
                {
                    type: 'pair_scanned',
                    title: hasRisk ? 'Quét mã QR TV khác mạng (Cảnh báo)' : 'Điện thoại vừa quét mã QR TV',
                    detail: `${doc.device_name || doc.tv_id} · TV ${doc.tv_masked_ip || '?'} vs ĐT ${doc.phone_masked_ip || '?'}`,
                    brand: doc.brand || '',
                    tvId: doc.tv_id || '',
                    level: hasRisk ? 'warning' : 'info'
                }
            );
        }

        return doc;
    } catch (err) {
        console.warn('[tvFleet] updatePairAuditScanned warn:', err.message);
        return null;
    }
}

async function updatePairAuditConfirmed(params = {}) {
    try {
        const pairId = cleanStr(params.pairId || params.pair_id, 128);
        if (!pairId) return null;

        const existing = await TvPairAuditLog.findOne({ pair_id: pairId }).lean();
        if (!existing) return null;

        const phoneIp = cleanStr(params.phoneIp || params.phone_ip || params.ip, 64) || existing.phone_ip || '';
        const phoneCountry = cleanStr(params.phoneCountry || params.phone_country, 8).toUpperCase() || existing.phone_country || '';
        const phoneUserAgent = cleanStr(params.phoneUserAgent || params.phone_user_agent || params.userAgent, 320) || existing.phone_user_agent || '';

        const risk = computePairNetworkRisk({
            tvIp: existing.tv_ip,
            phoneIp,
            tvCountry: existing.tv_country,
            phoneCountry,
            existingFlags: existing.risk_flags
        });

        const $set = {
            final_status: 'confirmed',
            user_id: cleanStr(params.userId || params.user_id, 128) || existing.user_id || '',
            user_email: cleanStr(params.userEmail || params.user_email, 160) || existing.user_email || '',
            session_id: cleanStr(params.sessionId || params.session_id, 128) || existing.session_id || '',
            phone_ip: phoneIp,
            phone_masked_ip: phoneIp ? maskIp(phoneIp) : existing.phone_masked_ip || '',
            phone_country: phoneCountry,
            phone_user_agent: phoneUserAgent,
            ip_mismatch: risk.ip_mismatch,
            subnet_mismatch: risk.subnet_mismatch,
            country_mismatch: risk.country_mismatch,
            risk_flags: risk.risk_flags,
            risk_score: risk.risk_score,
            audit_expire_at: new Date(Date.now() + PAIR_AUDIT_TTL_LONG_MS),
            confirmed_at: params.confirmedAt || params.confirmed_at ? new Date(params.confirmedAt || params.confirmed_at) : new Date()
        };

        const doc = await TvPairAuditLog.findOneAndUpdate(
            { pair_id: pairId },
            { $set },
            { new: true }
        ).lean();

        if (doc) {
            broadcastAdminEvent(
                'pair_event',
                {
                    action: 'confirmed',
                    pair_id: doc.pair_id,
                    code_hint: doc.code_hint || '',
                    tv_id: doc.tv_id || '',
                    device_name: doc.device_name || 'Smart TV',
                    brand: doc.brand || 'Unknown',
                    user_id: doc.user_id || '',
                    user_email: doc.user_email || '',
                    session_id: doc.session_id || '',
                    final_status: doc.final_status || 'confirmed',
                    ip_mismatch: Boolean(doc.ip_mismatch),
                    risk_score: Number(doc.risk_score || 0)
                },
                {
                    type: 'pair_confirmed',
                    title: 'Ghép mã QR Smart TV thành công',
                    detail: `${doc.user_email || doc.user_id || 'Thành viên'} → ${doc.device_name || doc.tv_id}`,
                    brand: doc.brand || '',
                    tvId: doc.tv_id || '',
                    userEmail: doc.user_email || '',
                    level: 'success'
                }
            );
        }

        return doc;
    } catch (err) {
        console.warn('[tvFleet] updatePairAuditConfirmed warn:', err.message);
        return null;
    }
}

async function updatePairAuditRejected(params = {}) {
    try {
        const pairId = cleanStr(params.pairId || params.pair_id, 128);
        if (!pairId) return null;

        const existing = await TvPairAuditLog.findOne({ pair_id: pairId }).lean();
        if (!existing) return null;

        const phoneIp = cleanStr(params.phoneIp || params.phone_ip || params.ip, 64) || existing.phone_ip || '';
        const phoneCountry = cleanStr(params.phoneCountry || params.phone_country, 8).toUpperCase() || existing.phone_country || '';
        const phoneUserAgent = cleanStr(params.phoneUserAgent || params.phone_user_agent || params.userAgent, 320) || existing.phone_user_agent || '';

        const risk = computePairNetworkRisk({
            tvIp: existing.tv_ip,
            phoneIp,
            tvCountry: existing.tv_country,
            phoneCountry,
            existingFlags: existing.risk_flags
        });

        const finalStatus = cleanStr(params.finalStatus || params.final_status, 32) === 'blocked'
            ? 'blocked'
            : 'rejected';

        const doc = await TvPairAuditLog.findOneAndUpdate(
            { pair_id: pairId },
            {
                $set: {
                    final_status: finalStatus,
                    phone_ip: phoneIp,
                    phone_masked_ip: phoneIp ? maskIp(phoneIp) : existing.phone_masked_ip || '',
                    phone_country: phoneCountry,
                    phone_user_agent: phoneUserAgent,
                    ip_mismatch: risk.ip_mismatch,
                    subnet_mismatch: risk.subnet_mismatch,
                    country_mismatch: risk.country_mismatch,
                    risk_flags: risk.risk_flags,
                    risk_score: risk.risk_score,
                    audit_expire_at: new Date(Date.now() + PAIR_AUDIT_TTL_LONG_MS),
                    rejected_at: params.rejectedAt || params.rejected_at ? new Date(params.rejectedAt || params.rejected_at) : new Date()
                }
            },
            { new: true }
        ).lean();

        if (doc) {
            broadcastAdminEvent(
                'pair_event',
                {
                    action: finalStatus === 'blocked' ? 'blocked' : 'rejected',
                    pair_id: doc.pair_id,
                    code_hint: doc.code_hint || '',
                    tv_id: doc.tv_id || '',
                    device_name: doc.device_name || 'Smart TV',
                    brand: doc.brand || 'Unknown',
                    final_status: doc.final_status || finalStatus,
                    ip_mismatch: Boolean(doc.ip_mismatch),
                    risk_score: Number(doc.risk_score || 0)
                },
                {
                    type: 'pair_rejected',
                    title: finalStatus === 'blocked' ? 'Chặn ghép mã QR Smart TV' : 'Từ chối yêu cầu ghép mã QR TV',
                    detail: `${doc.device_name || doc.tv_id} (Mã **${doc.code_hint || ''})`,
                    brand: doc.brand || '',
                    tvId: doc.tv_id || '',
                    level: 'warning'
                }
            );
        }

        return doc;
    } catch (err) {
        console.warn('[tvFleet] updatePairAuditRejected warn:', err.message);
        return null;
    }
}

async function updatePairAuditConsumed(params = {}) {
    try {
        const pairId = typeof params === 'string'
            ? cleanStr(params, 128)
            : cleanStr(params?.pairId || params?.pair_id, 128);
        if (!pairId) return null;

        const consumedAt = (typeof params === 'object' && params && (params.consumedAt || params.consumed_at))
            ? new Date(params.consumedAt || params.consumed_at)
            : new Date();

        const doc = await TvPairAuditLog.findOneAndUpdate(
            { pair_id: pairId },
            {
                $set: {
                    final_status: 'consumed',
                    consumed_at: consumedAt,
                    audit_expire_at: new Date(Date.now() + PAIR_AUDIT_TTL_LONG_MS)
                }
            },
            { new: true }
        ).lean();

        if (doc) {
            broadcastAdminEvent(
                'pair_event',
                {
                    action: 'consumed',
                    pair_id: doc.pair_id,
                    code_hint: doc.code_hint || '',
                    tv_id: doc.tv_id || '',
                    device_name: doc.device_name || 'Smart TV',
                    brand: doc.brand || 'Unknown',
                    user_id: doc.user_id || '',
                    user_email: doc.user_email || '',
                    final_status: 'consumed'
                },
                {
                    type: 'pair_consumed',
                    title: 'Smart TV đã hoàn tất đăng nhập QR',
                    detail: `${doc.device_name || doc.tv_id}${doc.user_email ? ` (${doc.user_email})` : ''}`,
                    brand: doc.brand || '',
                    tvId: doc.tv_id || '',
                    userEmail: doc.user_email || '',
                    level: 'success'
                }
            );
        }

        return doc;
    } catch (err) {
        console.warn('[tvFleet] updatePairAuditConsumed warn:', err.message);
        return null;
    }
}

async function cancelPairAudit(pairIdOrParams, opts = {}) {
    const pairId = typeof pairIdOrParams === 'string'
        ? cleanStr(pairIdOrParams, 128)
        : cleanStr(pairIdOrParams?.pairId || pairIdOrParams?.pair_id, 128);
    if (!pairId) return { success: false, cancelled: false, log: null };

    const now = new Date();
    const adminId = cleanStr(
        (typeof pairIdOrParams === 'object' && pairIdOrParams ? pairIdOrParams.adminId : '') || opts?.adminId,
        128
    );

    // Immediately terminate any live pair session so QR code cannot be scanned/confirmed/polled
    await TvPairSession.deleteMany({ pair_id: pairId }).catch(() => {});

    const updated = await TvPairAuditLog.findOneAndUpdate(
        { pair_id: pairId, final_status: { $in: ['pending', 'scanned'] } },
        {
            $set: {
                final_status: 'cancelled',
                rejected_at: now,
                audit_expire_at: new Date(now.getTime() + (adminId ? PAIR_AUDIT_TTL_LONG_MS : PAIR_AUDIT_TTL_SHORT_MS))
            },
            $addToSet: {
                risk_flags: adminId ? 'admin_cancelled' : 'cancelled'
            }
        },
        { new: true }
    ).lean();

    if (updated) {
        if (updated.tv_id) {
            pushToTvClients(
                { tvId: updated.tv_id },
                'pair_status',
                {
                    pairId: updated.pair_id,
                    codeHint: updated.code_hint || '',
                    status: 'cancelled',
                    reason: cleanStr(opts?.reason, 120) || (adminId ? 'admin_cancelled' : 'cancelled')
                }
            );
        }

        broadcastAdminEvent(
            'pair_event',
            {
                action: 'cancelled',
                pair_id: updated.pair_id,
                code_hint: updated.code_hint || '',
                tv_id: updated.tv_id || '',
                device_name: updated.device_name || 'Smart TV',
                brand: updated.brand || 'Unknown',
                final_status: 'cancelled'
            },
            {
                type: 'pair_cancelled',
                title: 'Quản trị viên đã hủy mã QR TV',
                detail: `${updated.device_name || updated.tv_id} (Mã **${updated.code_hint || ''})`,
                brand: updated.brand || '',
                tvId: updated.tv_id || '',
                level: 'warning'
            }
        );
    }

    return {
        success: true,
        cancelled: Boolean(updated),
        log: updated || null
    };
}

/**
 * Hủy toàn bộ mã QR đang chờ (pending/scanned) cũ của cùng 1 tv_id trước khi cấp mã mới.
 * Đảm bảo nguyên tắc 1 Smart TV chỉ có tối đa 1 mã QR đang sống tại 1 thời điểm.
 */
async function supersedePendingPairsForTv(tvId) {
    const cleanTvId = cleanStr(tvId, 128);
    if (!cleanTvId) return { cancelledSessions: 0, pairIds: [] };
    try {
        const oldSessions = await TvPairSession.find(
            { tv_id: cleanTvId, status: { $in: ['pending', 'scanned'] } },
            { _id: 1, pair_id: 1 }
        ).limit(30).lean();

        if (!oldSessions || oldSessions.length === 0) {
            return { cancelledSessions: 0, pairIds: [] };
        }

        const oldIds = oldSessions.map((s) => s._id);
        const oldPairIds = oldSessions.map((s) => cleanStr(s.pair_id, 128)).filter(Boolean);
        const now = new Date();

        await TvPairSession.updateMany(
            { _id: { $in: oldIds }, status: { $in: ['pending', 'scanned'] } },
            { $set: { status: 'cancelled', tv_token: '' } }
        ).catch(() => {});

        if (oldPairIds.length > 0) {
            // Mã chưa từng bị quét hoặc không có rủi ro -> hạ TTL về 7 ngày; mã có risk vẫn giữ nguyên 90 ngày
            await TvPairAuditLog.updateMany(
                {
                    pair_id: { $in: oldPairIds },
                    final_status: { $in: ['pending', 'scanned'] },
                    ip_mismatch: { $ne: true },
                    country_mismatch: { $ne: true },
                    risk_score: { $lte: 0 }
                },
                {
                    $set: {
                        final_status: 'cancelled',
                        rejected_at: now,
                        audit_expire_at: new Date(now.getTime() + PAIR_AUDIT_TTL_SHORT_MS)
                    }
                }
            ).catch(() => {});

            await TvPairAuditLog.updateMany(
                {
                    pair_id: { $in: oldPairIds },
                    final_status: { $in: ['pending', 'scanned'] }
                },
                {
                    $set: {
                        final_status: 'cancelled',
                        rejected_at: now
                    }
                }
            ).catch(() => {});
        }

        return { cancelledSessions: oldSessions.length, pairIds: oldPairIds };
    } catch (err) {
        console.warn('[tvFleet] supersedePendingPairsForTv warn:', err.message);
        return { cancelledSessions: 0, pairIds: [] };
    }
}

// Chuyển đổi an toàn TTL index cũ (created_at_1 cố định 90 ngày) sang audit_expire_at động (7 ngày / 90 ngày)
let _pairAuditTtlSynced = false;
async function ensurePairAuditTieredTtlIndex() {
    if (_pairAuditTtlSynced) return;
    if (!mongoose.connection || mongoose.connection.readyState !== 1) return;
    _pairAuditTtlSynced = true;
    try {
        const col = TvPairAuditLog.collection;
        const indexes = await col.indexes().catch(() => []);
        const legacyCreatedTtl = indexes.find(
            (idx) => idx && idx.name === 'created_at_1' && typeof idx.expireAfterSeconds === 'number'
        );
        if (legacyCreatedTtl) {
            await col.dropIndex('created_at_1').catch(() => {});
        }
        await col.createIndex({ audit_expire_at: 1 }, { expireAfterSeconds: 0, background: true }).catch(() => {});

        // Backfill nhẹ cho các bản ghi cũ chưa có trường audit_expire_at
        const now = Date.now();
        await TvPairAuditLog.updateMany(
            { audit_expire_at: { $exists: false }, final_status: { $in: ['pending', 'expired', 'cancelled'] }, risk_score: { $lte: 0 } },
            { $set: { audit_expire_at: new Date(now + PAIR_AUDIT_TTL_SHORT_MS) } }
        ).catch(() => {});
        await TvPairAuditLog.updateMany(
            { audit_expire_at: { $exists: false } },
            { $set: { audit_expire_at: new Date(now + PAIR_AUDIT_TTL_LONG_MS) } }
        ).catch(() => {});
    } catch (err) {
        _pairAuditTtlSynced = false;
        console.warn('[tvFleet] ensurePairAuditTieredTtlIndex warn:', err.message);
    }
}

if (mongoose.connection && typeof mongoose.connection.once === 'function') {
    if (mongoose.connection.readyState === 1) {
        setTimeout(() => { ensurePairAuditTieredTtlIndex().catch(() => {}); }, 2500).unref?.();
    } else {
        mongoose.connection.once('connected', () => {
            setTimeout(() => { ensurePairAuditTieredTtlIndex().catch(() => {}); }, 2500).unref?.();
        });
    }
}

module.exports = {
    // Constants & helpers
    DEFAULT_TV_POLICY,
    DEFAULT_TV_REMOTE_CONFIG,
    PRESENCE_TTL_MS,
    MAX_TV_SSE_CLIENTS,
    MAX_ADMIN_SSE_CLIENTS,
    resolveUserTier,
    getUserTvLimits,
    getOptionalRedisClient,

    // Device & Network Parsing
    parseTvDeviceMeta,
    maskIp,
    extractClientIp,
    extractCountry,

    // Presence & Batch Flush
    recordPresence,
    getOnlineMap,
    getOnlineStats,
    isSessionOnline,
    getConcurrentWatchingCount,
    flushDirtyPresenceToDb,

    // Realtime SSE Hub (2-way <300ms)
    registerAdminStreamClient,
    registerTvStreamClient,
    touchTvStreamPresence,
    getRecentRealtimeEvents,
    getSseStats,
    broadcastAdminEvent,
    pushToTvClients,

    // Auth / Session / Profile / Ban RAM Caches
    getCachedTvSessionCheck,
    getCachedTvUserProfile,
    invalidateSessionCache,
    invalidateUserTvCache,
    isDeviceBanned,
    refreshBannedCache,

    // Policy & Remote Config
    getTvPolicy,
    updateTvPolicy,
    getTvRemoteConfig,
    updateTvRemoteConfig,

    // Device Limits & Enforcement
    enforceDeviceLimitOnLogin,

    // Revoke & Ban Operations
    revokeSession,
    revokeAllUserSessions,
    revokeAllDeviceSessions,
    banDevice,
    unbanDevice,

    // Pair Audit Lifecycle
    upsertPairAuditCreate,
    updatePairAuditScanned,
    updatePairAuditConfirmed,
    updatePairAuditRejected,
    updatePairAuditConsumed,
    cancelPairAudit,
    supersedePendingPairsForTv,
    ensurePairAuditTieredTtlIndex
};

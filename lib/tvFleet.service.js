/**
 * lib/tvFleet.service.js
 * Smart TV Fleet Management Core Service (0-dependency local RAM Maps/Sets + optional Redis hook)
 * Quản lý nhận diện thiết bị, Presence realtime + batch flush 60s, RAM cache auth/session/profile/ban,
 * Policy giới hạn TV, Remote Config, Revoke/Ban tức thì và Nhật ký kiểm toán ghép mã QR.
 */
const crypto = require('crypto');
const net = require('net');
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
const MAX_GUEST_PRESENCE_ENTRIES = (() => {
    const raw = Number(process.env.MAX_GUEST_PRESENCE_ENTRIES || 15000);
    return Number.isFinite(raw) ? Math.min(40000, Math.max(100, Math.floor(raw))) : 15000;
})();
const FLUSH_INTERVAL_MS = 60 * 1000;         // Gom bulkWrite mỗi 60s
const FLUSH_BATCH_SIZE = 500;                // Tối đa 500 ops/batch

const SESSION_CACHE_TTL_MS = 60 * 1000;      // 60s RAM cache kiểm tra phiên TV
const MAX_SESSION_CACHE_ENTRIES = 50000;

const PROFILE_CACHE_TTL_MS = 60 * 1000;      // 60s RAM cache profile Supabase cho TV
const MAX_PROFILE_CACHE_ENTRIES = 20000;

const USER_TIER_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_USER_TIER_CACHE_ENTRIES = 10000;

const BANNED_CACHE_TTL_MS = 60 * 1000;       // 60s RAM cache danh sách thiết bị bị ban
const CONFIG_CACHE_TTL_MS = 60 * 1000;       // 60s RAM cache Policy & Remote Config
const IP_BLOCKLIST_CACHE_TTL_MS = 30 * 1000; // 30s RAM cache IP/Subnet blocklist
const MAX_IP_BLOCKLIST_ENTRIES = 2000;
const LEGACY_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

const MAX_TV_SSE_CLIENTS = (() => {
    const raw = Number(process.env.MAX_TV_SSE_CLIENTS || 4000);
    return Number.isFinite(raw) ? Math.min(50000, Math.max(50, Math.floor(raw))) : 4000;
})();
const MAX_TV_SSE_PER_IP = (() => {
    const raw = Number(process.env.MAX_TV_SSE_PER_IP || 15);
    return Number.isFinite(raw) ? Math.min(500, Math.max(1, Math.floor(raw))) : 15;
})();
const MAX_TV_SSE_GUESTS = (() => {
    const envOverride = Number(process.env.MAX_TV_SSE_GUESTS || 0);
    if (Number.isFinite(envOverride) && envOverride > 0) {
        return Math.min(MAX_TV_SSE_CLIENTS, Math.floor(envOverride));
    }
    return Math.max(1, Math.floor(MAX_TV_SSE_CLIENTS * 0.30));
})();
const MAX_ADMIN_SSE_CLIENTS = 100;           // Trần an toàn socket SSE Admin Dashboard
const SSE_HEARTBEAT_INTERVAL_MS = 25 * 1000; // 1 timer dùng chung cho toàn bộ SSE sockets
const SSE_BACKPRESSURE_HIGH_WATER_BYTES = 65536; // 64KB buffer cap chống zombie socket
const SSE_PUSH_BATCH_SIZE = 500;             // Chunk 500 sockets/tick qua setImmediate
const PRESENCE_STATS_CACHE_MS = 1000;        // Recompute lazy tối đa 1 lần / 1000ms
const PRESENCE_BROADCAST_COALESCE_MS = 1000; // Gộp admin presence_update tối đa 1 lần / 1000ms

const TV_STREAM_TICKET_TTL_MS = 30 * 1000;   // Single-use SSE ticket sống 30s
const MAX_TV_STREAM_TICKETS = 10000;         // Bounded RAM Map tối đa 10,000 tickets

const PAIR_AUDIT_TTL_SHORT_MS = Number(TvPairAuditLog.TTL_SHORT_MS) || (7 * 24 * 60 * 60 * 1000);   // 7 ngày cho mã không ai quét
const PAIR_AUDIT_TTL_LONG_MS = Number(TvPairAuditLog.TTL_LONG_MS) || (90 * 24 * 60 * 60 * 1000);   // 90 ngày cho mã có tương tác/rủi ro
const MAX_RECENT_REALTIME_EVENTS = 25;       // Ring buffer 25 sự kiện realtime gần nhất

const SETTING_KEY_POLICY = 'tv_policy_config';
const SETTING_KEY_REMOTE = 'tv_remote_config';
const SETTING_KEY_IP_BLOCKLIST = 'tv_ip_blocklist';

const VALID_PLATFORMS = new Set(['android-tv', 'android-box', 'tizen', 'webos', 'web-tv', 'unknown']);
const VALID_LIMIT_MODES = new Set(['strict_block', 'auto_kick_oldest']);
const VALID_CONCURRENT_STREAM_ACTIONS = new Set(['warn_only', 'kick_oldest']);
const VALID_TICKER_LEVELS = new Set(['info', 'warning', 'urgent', 'critical']);
const VALID_TV_HERO_MODES = new Set(['auto', 'featured_sync']);
const VALID_NOTIFICATION_LEVELS = new Set(['info', 'gold', 'warning', 'urgent']);
const VALID_NOTIFICATION_ROUTES = new Set(['', 'home', 'browse', 'library', 'pair', 'settings']);
const MAX_TV_NOTIFICATIONS = 10;

const DEFAULT_TV_POLICY = Object.freeze({
    maxRegisteredTvs: Object.freeze({ free: 1, vip: 3, vip_year: 5, admin: 20 }),
    maxConcurrentStreams: Object.freeze({ free: 1, vip: 2, vip_year: 3, admin: 10 }),
    limitMode: 'auto_kick_oldest',
    qrRatePer10mAlert: 10,
    qrCreateLimitPer5mPerTv: 6,
    qrCreateLimitPer5mPerIp: 20,
    concurrentStreamAction: 'kick_oldest'
});
const DEFAULT_TV_POLICY_CONFIG = DEFAULT_TV_POLICY;

const DEFAULT_TV_REMOTE_CONFIG = Object.freeze({
    configVersion: 1,
    minAppBuild: 1,
    latestAppBuild: 0,
    latestAppVersion: '1.1.0',
    webBuildVersion: '',
    forceUpdate: false,
    apkDownloadUrl: '',
    apkSha256: '',
    apkSizeMb: '',
    downloaderCode: '',
    releaseNotes: '',
    maintenanceMode: false,
    maintenanceMessage: '',
    broadcastTicker: Object.freeze({
        enabled: false,
        text: '',
        level: 'info',
        expiresAt: null
    }),
    notifications: Object.freeze([]),
    activationCodeEnabled: false,
    pausePairing: false,
    pauseTvLogin: false,
    pauseTaiAppDownload: false,
    disableGuestTv: false,
    pauseTvEnrichment: false,
    blockCountryMismatchPair: false,
    taiAppBanner: '',
    taiAppEnabledTabs: Object.freeze({
        androidTv: true,
        smartTv: true,
        ios: true,
        androidPhone: true
    }),
    tvHeroMode: 'auto',
    tvWebOrigin: ''
});

// ==========================================
// MULTI-NODE REDIS PUB/SUB & PRESENCE BUS (VPS #1 <-> VPS #2)
// ==========================================
const REDIS_BUS_CHANNEL = 'aphim:tv:fleet_bus:v1';
const REDIS_PRESENCE_HASH = 'aphim:tv:presence:v1';
const REDIS_NODE_STATS_HASH = 'aphim:tv:node_stats:v1';
const REDIS_PRESENCE_TTL_SEC = 600;
const REDIS_NODE_STATS_TTL_MS = 90 * 1000;
const REDIS_PRESENCE_SYNC_DEBOUNCE_MS = 18 * 1000;
const TV_NODE_ROLE = String(process.env.TV_NODE_ROLE || 'primary').trim().toLowerCase() || 'primary';
const NODE_INSTANCE_ID = String(process.env.TV_NODE_ID || '').trim().slice(0, 48)
    || `${TV_NODE_ROLE}_${crypto.randomBytes(4).toString('hex')}`;

let _redisClient = null;
let _redisSubClient = null;
let _redisInitAttempted = false;
let _redisBusSubscribed = false;
let _redisLastErrLogAt = 0;
const _redisPresenceSyncAt = new Map(); // key -> last sync ts
const _remoteNodeSseStats = new Map(); // nodeId -> { tvStreamCount, tvGuestStreamCount, adminStreamCount, ts }
let _sharedSseTickCount = 0;

function logRedisWarnThrottled(prefix, err) {
    const now = Date.now();
    if (now - _redisLastErrLogAt < 30000) return;
    _redisLastErrLogAt = now;
    console.warn(`[tvFleet:redis] ${prefix}:`, err?.message || String(err || 'unknown'));
}

function getOptionalRedisClient() {
    if (_redisInitAttempted) return _redisClient;
    _redisInitAttempted = true;
    const redisUrl = String(process.env.REDIS_URL || '').trim();
    if (!redisUrl) return null;
    try {
        const Redis = require('ioredis');
        const commonOpts = {
            maxRetriesPerRequest: 2,
            enableOfflineQueue: false,
            enableReadyCheck: true,
            connectTimeout: 8000,
            retryStrategy(times) {
                return Math.min(times * 500, 10000);
            }
        };
        const client = new Redis(redisUrl, commonOpts);
        client.on('error', (err) => logRedisWarnThrottled('pub error', err));
        client.on('ready', () => {
            console.log(`[tvFleet:redis] Pub client connected (${NODE_INSTANCE_ID})`);
            hydratePresenceFromRedis().catch(() => {});
            syncNodeSseStatsToRedis();
            hydrateNodeSseStatsFromRedis().catch(() => {});
        });
        _redisClient = client;
    } catch (err) {
        logRedisWarnThrottled('init failed', err);
        _redisClient = null;
    }
    return _redisClient;
}

function getRedisBusStatus() {
    const enabled = Boolean(String(process.env.REDIS_URL || '').trim());
    return {
        enabled,
        pubStatus: _redisClient ? _redisClient.status : 'disabled',
        subStatus: _redisSubClient ? _redisSubClient.status : 'disabled',
        connected: Boolean(_redisClient && _redisClient.status === 'ready' && _redisSubClient && _redisSubClient.status === 'ready' && _redisBusSubscribed),
        nodeId: NODE_INSTANCE_ID,
        role: TV_NODE_ROLE
    };
}

function publishFleetBus(envelope) {
    const pub = getOptionalRedisClient();
    if (!pub || pub.status !== 'ready' || !envelope || typeof envelope !== 'object') return false;
    try {
        const payload = JSON.stringify({
            ...envelope,
            origin: NODE_INSTANCE_ID,
            busTs: Date.now()
        });
        pub.publish(REDIS_BUS_CHANNEL, payload).catch((err) => logRedisWarnThrottled('publish failed', err));
        return true;
    } catch (_) {
        return false;
    }
}

function toCompactRedisPresence(entry) {
    if (!entry) return null;
    return {
        key: entry.key,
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
        ip: entry.ip || '',
        maskedIp: entry.maskedIp || maskIp(entry.ip),
        state: entry.state || 'idle',
        watchingSlug: entry.watchingSlug || '',
        watchingTitle: entry.watchingTitle || '',
        watchingStartedAt: entry.watchingStartedAt || 0,
        isGuest: Boolean(entry.isGuest),
        lastSeenAt: entry.lastSeenAt || Date.now(),
        updatedAt: entry.updatedAt || Date.now(),
        originNode: NODE_INSTANCE_ID
    };
}

function syncPresenceToRedis(entry, forcePublish = false) {
    const pub = getOptionalRedisClient();
    if (!pub || pub.status !== 'ready' || !entry || !entry.key) return;
    const now = Date.now();
    const lastSync = _redisPresenceSyncAt.get(entry.key) || 0;
    if (!forcePublish && (now - lastSync < REDIS_PRESENCE_SYNC_DEBOUNCE_MS)) return;
    _redisPresenceSyncAt.set(entry.key, now);
    if (_redisPresenceSyncAt.size > MAX_PRESENCE_ENTRIES + 2000) {
        _redisPresenceSyncAt.clear();
    }
    const compact = toCompactRedisPresence(entry);
    if (!compact) return;
    try {
        const raw = JSON.stringify(compact);
        pub.hset(REDIS_PRESENCE_HASH, entry.key, raw).catch(() => {});
        pub.expire(REDIS_PRESENCE_HASH, REDIS_PRESENCE_TTL_SEC).catch(() => {});
    } catch (_) {}
    publishFleetBus({
        kind: 'presence_upsert',
        entry: compact,
        notifyAdmin: Boolean(forcePublish)
    });
}

function removePresenceFromRedis(keys = []) {
    const pub = getOptionalRedisClient();
    const cleanKeys = Array.from(new Set((Array.isArray(keys) ? keys : [keys]).filter(Boolean)));
    for (const k of cleanKeys) {
        _redisPresenceSyncAt.delete(k);
    }
    if (!pub || pub.status !== 'ready' || cleanKeys.length === 0) return;
    pub.hdel(REDIS_PRESENCE_HASH, ...cleanKeys).catch(() => {});
}

function applyRemotePresenceUpsert(remoteEntry, notifyAdmin = false) {
    if (!remoteEntry || !remoteEntry.key) return;
    const now = Date.now();
    const lastSeenAt = Number(remoteEntry.lastSeenAt) || now;
    if (now - lastSeenAt > PRESENCE_TTL_MS) return;

    const cleanSid = cleanStr(remoteEntry.sid, 128);
    const cleanTvId = cleanStr(remoteEntry.tvId, 128);
    const key = cleanSid || (cleanTvId ? `guest:${cleanTvId}` : cleanStr(remoteEntry.key, 160));
    if (!key) return;

    const guestKey = cleanTvId ? `guest:${cleanTvId}` : '';
    const mappedKey = cleanTvId ? tvIdToPresenceKey.get(cleanTvId) : '';
    if (cleanSid && cleanTvId) {
        if (guestKey && presenceMap.has(guestKey)) deletePresenceEntry(guestKey);
        if (mappedKey && mappedKey !== key && presenceMap.has(mappedKey)) {
            const prev = presenceMap.get(mappedKey);
            if (prev && prev.isGuest) deletePresenceEntry(mappedKey);
        }
    }

    const mirrored = {
        key,
        sid: cleanSid,
        sessionId: cleanSid,
        tvId: cleanTvId,
        hardwareId: cleanStr(remoteEntry.hardwareId, 128),
        userId: cleanStr(remoteEntry.userId, 128),
        userEmail: cleanStr(remoteEntry.userEmail, 160),
        deviceName: cleanStr(remoteEntry.deviceName, 80) || 'Smart TV',
        brand: cleanStr(remoteEntry.brand, 60) || 'Unknown',
        model: cleanStr(remoteEntry.model, 80),
        platform: normalizePlatformValue(remoteEntry.platform) || 'web-tv',
        appVersion: cleanStr(remoteEntry.appVersion, 32) || '1.1.0',
        ip: cleanStr(remoteEntry.ip, 64),
        maskedIp: cleanStr(remoteEntry.maskedIp, 64) || maskIp(remoteEntry.ip),
        state: remoteEntry.state === 'watching' ? 'watching' : 'idle',
        watchingSlug: cleanStr(remoteEntry.watchingSlug, 160),
        watchingTitle: cleanStr(remoteEntry.watchingTitle, 180),
        watchingStartedAt: Number(remoteEntry.watchingStartedAt) || 0,
        isGuest: Boolean(remoteEntry.isGuest || !remoteEntry.userId),
        lastSeenAt,
        updatedAt: Number(remoteEntry.updatedAt) || now,
        dirty: false,
        _remoteMirror: true
    };

    setPresenceEntry(key, mirrored);
    if (notifyAdmin && adminStreamClients.size > 0) {
        schedulePresenceBroadcast({
            action: mirrored.state === 'watching' ? 'watching' : 'updated',
            item: serializePresenceItem(mirrored, true)
        });
    }
}

async function hydratePresenceFromRedis() {
    const pub = getOptionalRedisClient();
    if (!pub || pub.status !== 'ready') return 0;
    try {
        const all = await pub.hgetall(REDIS_PRESENCE_HASH);
        if (!all || typeof all !== 'object') return 0;
        const now = Date.now();
        const staleKeys = [];
        let hydrated = 0;
        for (const [fieldKey, rawVal] of Object.entries(all)) {
            try {
                const parsed = JSON.parse(rawVal);
                if (!parsed || !parsed.lastSeenAt || (now - Number(parsed.lastSeenAt) > PRESENCE_TTL_MS)) {
                    staleKeys.push(fieldKey);
                    continue;
                }
                if (parsed.originNode === NODE_INSTANCE_ID) continue;
                applyRemotePresenceUpsert(parsed, false);
                hydrated++;
            } catch (_) {
                staleKeys.push(fieldKey);
            }
        }
        if (staleKeys.length > 0) {
            pub.hdel(REDIS_PRESENCE_HASH, ...staleKeys).catch(() => {});
        }
        if (hydrated > 0) {
            console.log(`[tvFleet:redis] Hydrated ${hydrated} active remote TV presence entries.`);
        }
        return hydrated;
    } catch (err) {
        logRedisWarnThrottled('hydrate presence failed', err);
        return 0;
    }
}

function syncNodeSseStatsToRedis() {
    const pub = getOptionalRedisClient();
    if (!pub || pub.status !== 'ready') return;
    try {
        const snapshot = {
            nodeId: NODE_INSTANCE_ID,
            role: TV_NODE_ROLE,
            tvStreamCount: tvStreamClients.size,
            tvGuestStreamCount: Math.min(tvGuestStreamCount, tvStreamClients.size),
            adminStreamCount: adminStreamClients.size,
            ts: Date.now()
        };
        pub.hset(REDIS_NODE_STATS_HASH, NODE_INSTANCE_ID, JSON.stringify(snapshot)).catch(() => {});
        pub.expire(REDIS_NODE_STATS_HASH, 180).catch(() => {});
        publishFleetBus({
            kind: 'node_stats',
            stats: snapshot
        });
    } catch (_) {}
}

async function hydrateNodeSseStatsFromRedis() {
    const pub = getOptionalRedisClient();
    if (!pub || pub.status !== 'ready') return;
    try {
        const all = await pub.hgetall(REDIS_NODE_STATS_HASH);
        if (!all || typeof all !== 'object') return;
        const now = Date.now();
        const staleFields = [];
        for (const [nodeId, raw] of Object.entries(all)) {
            if (nodeId === NODE_INSTANCE_ID) continue;
            try {
                const parsed = JSON.parse(raw);
                if (!parsed || (now - Number(parsed.ts || 0) > REDIS_NODE_STATS_TTL_MS)) {
                    staleFields.push(nodeId);
                    _remoteNodeSseStats.delete(nodeId);
                    continue;
                }
                _remoteNodeSseStats.set(nodeId, parsed);
            } catch (_) {
                staleFields.push(nodeId);
            }
        }
        if (staleFields.length > 0) {
            pub.hdel(REDIS_NODE_STATS_HASH, ...staleFields).catch(() => {});
        }
    } catch (_) {}
}

function publishCatalogCacheInvalidation({ scope = 'tv_all', slug = '' } = {}) {
    return publishFleetBus({
        kind: 'cache_invalidate',
        scope: 'catalog_clear',
        subScope: cleanStr(scope, 48) || 'tv_all',
        slug: cleanStr(slug, 160).toLowerCase()
    });
}

function publishWebAnnouncementInvalidation({ reason = '', announcementId = '' } = {}) {
    return publishFleetBus({
        kind: 'web_announcements_invalidate',
        reason: cleanStr(reason, 64),
        announcementId: cleanStr(announcementId, 64)
    });
}

function publishWebSystemNotification({ eventName = 'SYSTEM_NOTIFICATION', payload = {}, targetUserIds = [] } = {}) {
    const cleanEvent = cleanStr(eventName, 48) || 'SYSTEM_NOTIFICATION';
    const cleanTargets = Array.isArray(targetUserIds)
        ? targetUserIds.map((uid) => cleanStr(uid, 80)).filter(Boolean).slice(0, 200)
        : [];
    return publishFleetBus({
        kind: 'web_system_notification',
        eventName: cleanEvent,
        payload: (payload && typeof payload === 'object') ? payload : {},
        targetUserIds: cleanTargets
    });
}

function broadcastCatalogUpdated({ scope = 'all', count = 0, label = '', actor = '', slug = '' } = {}) {
    const cleanScope = cleanStr(scope, 48).toLowerCase() || 'all';
    const cleanCount = Number.isFinite(Number(count)) ? Math.max(0, Math.floor(Number(count))) : 0;
    const defaultLabel = cleanScope === 'hero'
        ? 'Đồng bộ Hero Banner → Smart TV'
        : ((cleanScope === 'top10' || cleanScope === 'trends')
            ? 'Đồng bộ Top 10 APhim → Smart TV'
            : 'Đồng bộ danh mục Smart TV');
    const cleanLabel = cleanStr(label, 180) || defaultLabel;
    const cleanActor = cleanStr(actor, 160);
    const cleanSlug = cleanStr(slug, 160).toLowerCase();
    const updatedAt = new Date().toISOString();

    // 1. Xóa RAM cache cục bộ ngay lập tức (Top 10 Trends + TV Home/Catalog)
    if (cleanScope === 'all' || cleanScope === 'top10' || cleanScope === 'trends') {
        try {
            const trendsControl = require('./trendsControl');
            trendsControl.invalidateTop10TvCache?.();
        } catch (_) {}
    }
    try { global.invalidateTvCatalogCaches?.(cleanSlug || undefined); } catch (_) {}
    try { global.invalidateStreamHiddenCache?.(cleanSlug || undefined); } catch (_) {}

    // 2. Phát tín hiệu qua Redis Pub/Sub cho VPS #2 (tv-api) xóa sạch RAM cache & đẩy SSE xuống TV nối vào VPS #2
    const redisPublished = publishFleetBus({
        kind: 'catalog_updated',
        scope: cleanScope,
        count: cleanCount,
        label: cleanLabel,
        actor: cleanActor,
        slug: cleanSlug,
        updatedAt
    });

    // 3. Đẩy SSE event 'catalog_updated' xuống toàn bộ Smart TV nối vào node hiện tại
    // Dùng _fromRedis: true để tránh nhân đôi tv_push vì node khác sẽ tự đẩy khi nhận kind: 'catalog_updated'
    const ssePayload = {
        scope: cleanScope,
        count: cleanCount,
        label: cleanLabel,
        updatedAt,
        ts: Date.now()
    };
    const deliveredTvCount = pushToTvClients(
        { broadcastAll: true },
        'catalog_updated',
        ssePayload,
        { _fromRedis: true }
    );

    // 4. Đẩy log realtime lên Admin Live Feed
    const detailParts = [
        cleanCount > 0 ? `${cleanCount} phim` : '',
        `phạm vi: ${cleanScope}`,
        cleanActor ? `bởi ${cleanActor}` : '',
        deliveredTvCount > 0 ? `đẩy ${deliveredTvCount} TV` : ''
    ].filter(Boolean);
    broadcastAdminEvent(
        'catalog_updated',
        {
            scope: cleanScope,
            count: cleanCount,
            label: cleanLabel,
            actor: cleanActor,
            slug: cleanSlug,
            deliveredTvCount,
            redisPublished,
            updatedAt
        },
        {
            type: 'catalog_updated',
            title: cleanLabel,
            detail: detailParts.join(' · ') || 'Đã làm mới cache danh mục Smart TV trên toàn cụm máy chủ.',
            userEmail: cleanActor,
            level: 'info'
        }
    );

    return {
        ok: true,
        scope: cleanScope,
        count: cleanCount,
        label: cleanLabel,
        deliveredTvCount,
        redisPublished,
        updatedAt
    };
}

function handleIncomingFleetBusMessage(rawMessage) {
    if (!rawMessage) return;
    let msg = null;
    try {
        msg = JSON.parse(rawMessage);
    } catch (_) {
        return;
    }
    if (!msg || typeof msg !== 'object' || msg.origin === NODE_INSTANCE_ID) return;

    try {
        switch (msg.kind) {
            case 'tv_push': {
                pushToTvClients(msg.filter || {}, msg.eventName, msg.payload || {}, {
                    ...(msg.opts && typeof msg.opts === 'object' ? msg.opts : {}),
                    _fromRedis: true
                });
                break;
            }
            case 'admin_event': {
                broadcastAdminEvent(msg.eventName, msg.payload || {}, msg.activityMeta || null, { _fromRedis: true });
                break;
            }
            case 'node_stats': {
                const st = msg.stats;
                if (st && st.nodeId && st.nodeId !== NODE_INSTANCE_ID) {
                    _remoteNodeSseStats.set(String(st.nodeId), {
                        tvStreamCount: Math.max(0, Number(st.tvStreamCount) || 0),
                        tvGuestStreamCount: Math.max(0, Number(st.tvGuestStreamCount) || 0),
                        adminStreamCount: Math.max(0, Number(st.adminStreamCount) || 0),
                        ts: Number(st.ts) || Date.now()
                    });
                }
                break;
            }
            case 'presence_upsert': {
                applyRemotePresenceUpsert(msg.entry, Boolean(msg.notifyAdmin));
                break;
            }
            case 'presence_remove': {
                if (msg.closeStream) {
                    removeTvPresenceAndCloseStream(msg.tvId || '', msg.sid || '', { _fromRedis: true });
                } else {
                    const removed = removePresenceBySidOrTvId(msg.sid || '', msg.tvId || '', { _fromRedis: true });
                    if (removed && adminStreamClients.size > 0) {
                        schedulePresenceBroadcast({ action: 'offline', tvId: msg.tvId || '', sid: msg.sid || '' });
                    }
                }
                break;
            }
            case 'cache_invalidate': {
                const scope = String(msg.scope || '');
                if (scope === 'session' && msg.sid) {
                    invalidateSessionCache(msg.sid, { _fromRedis: true });
                } else if (scope === 'all_sessions') {
                    sessionCheckCache.clear();
                    for (const [key, entry] of Array.from(presenceMap.entries())) {
                        if (!entry || !entry.isGuest || entry.sid) {
                            deletePresenceEntry(key);
                        }
                    }
                    if (adminStreamClients.size > 0) {
                        schedulePresenceBroadcast({ action: 'offline', globalRevoke: true });
                    }
                } else if (scope === 'user' && msg.userId) {
                    invalidateUserTvCache(msg.userId, { _fromRedis: true });
                    try { global.clearTvUserTierCache?.(msg.userId); } catch (_) {}
                } else if (scope === 'device') {
                    invalidateDeviceSessionCaches(msg.tvId || '', msg.hardwareId || '', { _fromRedis: true });
                } else if (scope === 'banned') {
                    bannedCacheLoadedAt = 0;
                    refreshBannedCache().catch(() => {});
                } else if (scope === 'policy') {
                    if (msg.value && typeof msg.value === 'object') {
                        const merged = mergeTvPolicy(msg.value);
                        policyCache = { value: merged, ts: Date.now() };
                        notifyConfigUpdatedHooks('policy', merged);
                    } else {
                        policyCache = { value: null, ts: 0 };
                        getTvPolicy(true).then((p) => notifyConfigUpdatedHooks('policy', p)).catch(() => {});
                    }
                } else if (scope === 'remote') {
                    if (msg.value && typeof msg.value === 'object') {
                        const merged = mergeTvRemoteConfig(msg.value);
                        remoteConfigCache = { value: merged, ts: Date.now() };
                        notifyConfigUpdatedHooks('remote', merged);
                    } else {
                        remoteConfigCache = { value: null, ts: 0 };
                        getTvRemoteConfig(true).then((r) => notifyConfigUpdatedHooks('remote', r)).catch(() => {});
                    }
                } else if (scope === 'catalog_clear') {
                    const subScope = String(msg.subScope || 'tv_all');
                    const slug = cleanStr(msg.slug, 160).toLowerCase();
                    if (subScope === 'movies_control' || subScope === 'all') {
                        try {
                            const moviesControl = require('./moviesControl');
                            moviesControl.syncWithDatabase?.({ forceFromCloud: true }).catch(() => {});
                        } catch (_) {}
                    }
                    if (subScope === 'custom_streams' || subScope === 'all') {
                        try {
                            const customStreams = require('./customStreams');
                            customStreams.syncWithDatabase?.({ forceFromCloud: true }).catch(() => {});
                        } catch (_) {}
                    }
                    if (subScope === 'trends' || subScope === 'top10' || subScope === 'all') {
                        try {
                            const trendsControl = require('./trendsControl');
                            trendsControl.invalidateTop10TvCache?.();
                            trendsControl.syncWithDatabase?.().catch(() => {});
                        } catch (_) {}
                    }
                    try { global.invalidateTvCatalogCaches?.(slug || undefined); } catch (_) {}
                    try { global.invalidateStreamHiddenCache?.(slug || undefined); } catch (_) {}
                } else if (scope === 'ip_blocklist') {
                    tvIpBlocklistCache.ts = 0;
                    loadTvBlockedIps(true).catch(() => {});
                    if (msg.blockedTarget) {
                        const matchedIps = [];
                        if (msg.isSubnet24 && msg.prefix24) {
                            const prefixDot = `${msg.prefix24}.`;
                            for (const ipKey of tvClientsByIp.keys()) {
                                if (ipKey && normalizeIpForCompare(ipKey).startsWith(prefixDot)) {
                                    matchedIps.push(ipKey);
                                }
                            }
                        } else {
                            for (const ipKey of tvClientsByIp.keys()) {
                                if (ipKey && normalizeIpForCompare(ipKey) === msg.blockedTarget) {
                                    matchedIps.push(ipKey);
                                }
                            }
                        }
                        if (matchedIps.length > 0) {
                            pushToTvClients(
                                { ips: matchedIps },
                                'ip_blocked',
                                { target: msg.blockedTarget, reason: msg.reason || 'IP đã bị chặn' },
                                { closeAfterMs: 200, _fromRedis: true }
                            );
                        }
                    }
                } else if (scope === 'close_guests') {
                    closeGuestTvStreams(msg.reason || 'guest_tv_disabled', { _fromRedis: true });
                }
                break;
            }
            case 'catalog_updated': {
                const scope = cleanStr(msg.scope, 48).toLowerCase() || 'all';
                const slug = cleanStr(msg.slug, 160).toLowerCase();
                const count = Number.isFinite(Number(msg.count)) ? Math.max(0, Math.floor(Number(msg.count))) : 0;
                const label = cleanStr(msg.label, 180) || 'Đồng bộ danh mục Smart TV';
                const updatedAt = cleanStr(msg.updatedAt, 64) || new Date().toISOString();
                if (scope === 'top10' || scope === 'trends' || scope === 'all') {
                    try {
                        const trendsControl = require('./trendsControl');
                        trendsControl.invalidateTop10TvCache?.();
                        trendsControl.syncWithDatabase?.().catch(() => {});
                    } catch (_) {}
                }
                try { global.invalidateTvCatalogCaches?.(slug || undefined); } catch (_) {}
                try { global.invalidateStreamHiddenCache?.(slug || undefined); } catch (_) {}
                pushToTvClients(
                    { broadcastAll: true },
                    'catalog_updated',
                    { scope, count, label, updatedAt, ts: Date.now() },
                    { _fromRedis: true }
                );
                break;
            }
            case 'web_announcements_invalidate': {
                try {
                    if (typeof global.invalidateWebAnnouncementCacheFromRedis === 'function') {
                        global.invalidateWebAnnouncementCacheFromRedis();
                    } else {
                        const WebAnnouncement = require('../models/WebAnnouncement');
                        WebAnnouncement.invalidateActiveCache?.({ fromRedis: true });
                    }
                } catch (_) {}
                break;
            }
            case 'web_system_notification': {
                try {
                    if (typeof global.relayWebSystemNotificationFromRedis === 'function') {
                        global.relayWebSystemNotificationFromRedis({
                            eventName: cleanStr(msg.eventName, 48) || 'SYSTEM_NOTIFICATION',
                            payload: (msg.payload && typeof msg.payload === 'object') ? msg.payload : {},
                            targetUserIds: Array.isArray(msg.targetUserIds) ? msg.targetUserIds : []
                        });
                    }
                } catch (_) {}
                break;
            }
            default:
                break;
        }
    } catch (err) {
        logRedisWarnThrottled('bus dispatch error', err);
    }
}

function initRedisFleetBus() {
    const redisUrl = String(process.env.REDIS_URL || '').trim();
    if (!redisUrl) return getRedisBusStatus();
    getOptionalRedisClient();
    if (_redisSubClient) return getRedisBusStatus();
    try {
        const Redis = require('ioredis');
        const sub = new Redis(redisUrl, {
            maxRetriesPerRequest: null,
            enableReadyCheck: true,
            connectTimeout: 8000,
            retryStrategy(times) {
                return Math.min(times * 500, 10000);
            }
        });
        sub.on('error', (err) => logRedisWarnThrottled('sub error', err));
        sub.on('ready', () => {
            sub.subscribe(REDIS_BUS_CHANNEL)
                .then(() => {
                    _redisBusSubscribed = true;
                    console.log(`[tvFleet:redis] Subscribed to ${REDIS_BUS_CHANNEL} (${NODE_INSTANCE_ID})`);
                })
                .catch((err) => logRedisWarnThrottled('subscribe failed', err));
        });
        sub.on('close', () => {
            _redisBusSubscribed = false;
        });
        sub.on('message', (channel, message) => {
            if (channel === REDIS_BUS_CHANNEL) {
                handleIncomingFleetBusMessage(message);
            }
        });
        _redisSubClient = sub;
    } catch (err) {
        logRedisWarnThrottled('sub init failed', err);
        _redisSubClient = null;
    }
    return getRedisBusStatus();
}

// ==========================================
// INTERNAL RAM STORES
// ==========================================
const presenceMap = new Map();        // key: sid (authed) | `guest:${tvId}` (guest)
const tvIdToPresenceKey = new Map();  // secondary O(1) lookup: tvId -> presenceMap key

// O(1) incremental presence counters + 1000ms lazy cached snapshot
const _presenceCounters = {
    onlineTotal: 0,
    onlineAuthed: 0,
    onlineGuest: 0,
    watchingCount: 0
};
let _onlineStatsCache = null;
let _onlineStatsCacheTs = 0;

const sessionCheckCache = new Map();  // key: session_id -> { revoked, banned, reason, doc, userId, tvId, hardwareId, ts }
const userProfileCache = new Map();   // key: user_id -> { profile, ts }
const profileInflight = new Map();    // key: user_id -> Promise<profile>
const userTierCache = new Map();      // key: user_id -> { isVip, isAdmin, vipPlan, ts }

let bannedByTvId = new Map();         // key: tv_id -> banDoc
let bannedByHwId = new Map();         // key: hardware_id -> banDoc
let bannedCacheLoadedAt = 0;
let bannedRefreshPromise = null;

let policyCache = { value: null, ts: 0 };
let remoteConfigCache = { value: null, ts: 0 };
let remoteConfigInflight = null;
const configUpdatedHooks = new Set();

// Persistent IP / Subnet (/24) blocklist RAM cache (30s TTL)
let tvIpBlocklistCache = {
    items: [],
    exactMap: new Map(),
    subnet24Map: new Map(),
    ts: 0
};
let tvIpBlocklistInflight = null;

// Single-use short-lived SSE tickets (max 10,000 entries, 30s TTL)
const tvStreamTickets = new Map();

// Bounded SSE realtime connection registries, O(1) secondary indices & recent activity ring buffer
const adminStreamClients = new Set(); // { id, res, adminId, connectedAt, _cleanup }
const tvStreamClients = new Set();    // { id, res, sid, tvId, hardwareId, userId, userEmail, isGuest, deviceName, brand, model, platform, appVersion, ip, connectedAt, _cleanup, _replaced }
const tvClientsBySid = new Map();     // sid -> Set<client>
const tvClientsByTvId = new Map();    // tvId -> Set<client>
const tvClientsByIp = new Map();      // ip -> Set<client>
const tvClientsByHwId = new Map();    // hardwareId -> Set<client>
const tvClientsByUserId = new Map();  // userId -> Set<client>
let tvGuestStreamCount = 0;

const recentRealtimeEvents = [];      // ring buffer max 25: { id, type, title, detail, brand, tvId, userEmail, level, ts }
let _sseIdCounter = 0;
let _sharedSseHeartbeatTimer = null;
let _lastPresenceBroadcastAt = 0;
let _presenceBroadcastTimer = null;
let _pendingPresencePayload = null;
let _pendingPresenceActivity = null;

function nextSseId(prefix = 'sse') {
    _sseIdCounter = (_sseIdCounter + 1) % 1000000000;
    return `${prefix}_${Date.now().toString(36)}_${_sseIdCounter}`;
}

function addClientToIndex(indexMap, key, client) {
    if (!key) return;
    let bucket = indexMap.get(key);
    if (!bucket) {
        bucket = new Set();
        indexMap.set(key, bucket);
    }
    bucket.add(client);
}

function removeClientFromIndex(indexMap, key, client) {
    if (!key) return;
    const bucket = indexMap.get(key);
    if (!bucket) return;
    bucket.delete(client);
    if (bucket.size === 0) {
        indexMap.delete(key);
    }
}

function addTvClientToIndices(client) {
    if (!client || tvStreamClients.has(client)) return false;
    tvStreamClients.add(client);
    if (client.isGuest) {
        tvGuestStreamCount++;
    }
    addClientToIndex(tvClientsBySid, client.sid, client);
    addClientToIndex(tvClientsByTvId, client.tvId, client);
    addClientToIndex(tvClientsByIp, client.ip, client);
    addClientToIndex(tvClientsByHwId, client.hardwareId, client);
    addClientToIndex(tvClientsByUserId, client.userId, client);
    return true;
}

function removeTvClientFromIndices(client) {
    if (!client || !tvStreamClients.has(client)) return false;
    tvStreamClients.delete(client);
    if (client.isGuest) {
        tvGuestStreamCount = Math.max(0, tvGuestStreamCount - 1);
    }
    removeClientFromIndex(tvClientsBySid, client.sid, client);
    removeClientFromIndex(tvClientsByTvId, client.tvId, client);
    removeClientFromIndex(tvClientsByIp, client.ip, client);
    removeClientFromIndex(tvClientsByHwId, client.hardwareId, client);
    removeClientFromIndex(tvClientsByUserId, client.userId, client);
    return true;
}

function isSseSocketHealthy(res) {
    if (!res || res.writableEnded || res.destroyed) return false;
    const buffered = Number(res.writableLength || 0);
    if (buffered > SSE_BACKPRESSURE_HIGH_WATER_BYTES) return false;
    return true;
}

function hasLiveClientInBucket(bucket) {
    if (!bucket || bucket.size === 0) return false;
    for (const c of bucket) {
        if (c && isSseSocketHealthy(c.res)) return true;
    }
    return false;
}

function forceCloseTvClient(client) {
    if (!client) return;
    removeTvClientFromIndices(client);
    try {
        if (client.res && !client.res.destroyed) {
            if (typeof client.res.destroy === 'function') {
                client.res.destroy();
            } else if (typeof client.res.end === 'function') {
                client.res.end();
            }
        }
    } catch (_) {}
    try {
        if (typeof client._cleanup === 'function') {
            client._cleanup();
        }
    } catch (_) {}
}

function forceCloseAdminClient(client) {
    if (!client) return;
    adminStreamClients.delete(client);
    try {
        if (client.res && !client.res.destroyed) {
            if (typeof client.res.destroy === 'function') {
                client.res.destroy();
            } else if (typeof client.res.end === 'function') {
                client.res.end();
            }
        }
    } catch (_) {}
    try {
        if (typeof client._cleanup === 'function') {
            client._cleanup();
        }
    } catch (_) {}
}

function formatSseFrame(eventName, payload) {
    const cleanEvent = cleanStr(eventName, 64) || 'update';
    try {
        return `event: ${cleanEvent}\ndata: ${JSON.stringify(payload ?? {})}\n\n`;
    } catch (_) {
        return `event: ${cleanEvent}\ndata: {}\n\n`;
    }
}

function writeRawSseFrame(res, frameStr) {
    if (!isSseSocketHealthy(res)) return false;
    try {
        res.write(frameStr);
        if (typeof res.flush === 'function') {
            res.flush();
        }
        if (Number(res.writableLength || 0) > SSE_BACKPRESSURE_HIGH_WATER_BYTES) {
            return false;
        }
        return true;
    } catch (_) {
        return false;
    }
}

function writeSseFrame(res, eventName, payload) {
    return writeRawSseFrame(res, formatSseFrame(eventName, payload));
}

function pruneDeadSseClients(clientSet) {
    if (!clientSet) return 0;
    let pruned = 0;
    if (clientSet === tvStreamClients) {
        for (const client of Array.from(tvStreamClients)) {
            if (!client || !isSseSocketHealthy(client.res)) {
                forceCloseTvClient(client);
                pruned++;
            }
        }
        return pruned;
    }
    if (clientSet === adminStreamClients) {
        for (const client of Array.from(adminStreamClients)) {
            if (!client || !isSseSocketHealthy(client.res)) {
                forceCloseAdminClient(client);
                pruned++;
            }
        }
        return pruned;
    }
    for (const client of Array.from(clientSet)) {
        if (!client || !isSseSocketHealthy(client.res)) {
            clientSet.delete(client);
            pruned++;
        }
    }
    return pruned;
}

function pruneDeadClientsInBucket(bucket) {
    if (!bucket || bucket.size === 0) return 0;
    let pruned = 0;
    for (const client of Array.from(bucket)) {
        if (!client || !isSseSocketHealthy(client.res)) {
            forceCloseTvClient(client);
            pruned++;
        }
    }
    return pruned;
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
    const localTvStreamCount = tvStreamClients.size;
    const localGuestCount = Math.min(tvGuestStreamCount, localTvStreamCount);
    let remoteTvStreamCount = 0;
    let remoteGuestCount = 0;
    let remoteAdminCount = 0;
    const now = Date.now();
    for (const [nodeId, st] of _remoteNodeSseStats.entries()) {
        if (!st || (now - Number(st.ts || 0) > REDIS_NODE_STATS_TTL_MS)) {
            _remoteNodeSseStats.delete(nodeId);
            continue;
        }
        remoteTvStreamCount += Math.max(0, Number(st.tvStreamCount) || 0);
        remoteGuestCount += Math.max(0, Number(st.tvGuestStreamCount) || 0);
        remoteAdminCount += Math.max(0, Number(st.adminStreamCount) || 0);
    }
    const tvStreamCount = localTvStreamCount + remoteTvStreamCount;
    const guestCount = Math.min(localGuestCount + remoteGuestCount, tvStreamCount);
    return {
        tvStreamCount,
        tvGuestStreamCount: guestCount,
        tvAuthedStreamCount: Math.max(0, tvStreamCount - guestCount),
        adminStreamCount: adminStreamClients.size + remoteAdminCount,
        localTvStreamCount,
        remoteTvStreamCount,
        maxTvSseClients: MAX_TV_SSE_CLIENTS,
        maxTvSsePerIp: MAX_TV_SSE_PER_IP,
        maxTvSseGuests: MAX_TV_SSE_GUESTS,
        redisBus: getRedisBusStatus()
    };
}

function broadcastAdminEvent(eventName, payload = {}, activityMeta = null, _opts = {}) {
    const cleanEvent = cleanStr(eventName, 64) || 'update';
    const activity = activityMeta ? pushRecentRealtimeEvent(activityMeta) : null;

    if (!_opts || _opts._fromRedis !== true) {
        publishFleetBus({
            kind: 'admin_event',
            eventName: cleanEvent,
            payload: (payload && typeof payload === 'object') ? payload : { data: payload },
            activityMeta: activityMeta || null
        });
    }

    if (adminStreamClients.size === 0) return 0;

    const wirePayload = (payload && typeof payload === 'object') ? { ...payload } : { data: payload };
    if (activity && !wirePayload.activity) {
        wirePayload.activity = activity;
    }
    if (!wirePayload.ts) {
        wirePayload.ts = activity?.ts || Date.now();
    }

    const frameStr = formatSseFrame(cleanEvent, wirePayload);
    let deliveredCount = 0;
    for (const client of Array.from(adminStreamClients)) {
        const ok = writeRawSseFrame(client.res, frameStr);
        if (ok) {
            deliveredCount++;
        } else {
            forceCloseAdminClient(client);
        }
    }
    return deliveredCount;
}

function flushPendingPresenceBroadcast() {
    const payloadMeta = _pendingPresencePayload;
    const activity = _pendingPresenceActivity;
    _pendingPresencePayload = null;
    _pendingPresenceActivity = null;
    _lastPresenceBroadcastAt = Date.now();

    if (adminStreamClients.size === 0) return 0;

    const stats = getOnlineStats();
    const sseStats = getSseStats();
    const wirePayload = {
        ...(payloadMeta && typeof payloadMeta === 'object' ? payloadMeta : {}),
        stats,
        onlineStats: stats,
        sseStats
    };
    if (activity && !wirePayload.activity) {
        wirePayload.activity = activity;
    }
    return broadcastAdminEvent('presence_update', wirePayload, null, { _fromRedis: true });
}

function schedulePresenceBroadcast(payloadMeta = {}, activityMeta = null) {
    const activity = activityMeta ? pushRecentRealtimeEvent(activityMeta) : null;
    if (adminStreamClients.size === 0) {
        _pendingPresencePayload = null;
        _pendingPresenceActivity = null;
        if (activityMeta && _redisClient && _redisClient.status === 'ready') {
            publishFleetBus({
                kind: 'admin_event',
                eventName: 'presence_update',
                payload: (payloadMeta && typeof payloadMeta === 'object') ? { ...payloadMeta } : {},
                activityMeta
            });
        }
        return 0;
    }

    _pendingPresencePayload = (payloadMeta && typeof payloadMeta === 'object') ? { ...payloadMeta } : {};
    if (activity) {
        _pendingPresenceActivity = activity;
    }

    const elapsed = Date.now() - _lastPresenceBroadcastAt;
    if (elapsed >= PRESENCE_BROADCAST_COALESCE_MS && !_presenceBroadcastTimer) {
        return flushPendingPresenceBroadcast();
    }

    if (!_presenceBroadcastTimer) {
        const delayMs = Math.max(50, PRESENCE_BROADCAST_COALESCE_MS - Math.max(0, elapsed));
        _presenceBroadcastTimer = setTimeout(() => {
            _presenceBroadcastTimer = null;
            flushPendingPresenceBroadcast();
        }, delayMs);
        if (typeof _presenceBroadcastTimer.unref === 'function') {
            _presenceBroadcastTimer.unref();
        }
    }
    return 0;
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

function deliverFrameToTvClient(client, frameStr, closeAfterMs) {
    const ok = writeRawSseFrame(client?.res, frameStr);
    if (!ok) {
        forceCloseTvClient(client);
        return false;
    }
    if (closeAfterMs > 0) {
        removeTvClientFromIndices(client);
        const t = setTimeout(() => {
            try { client.res?.end?.(); } catch (_) {}
            try { client._cleanup?.(); } catch (_) {}
        }, closeAfterMs);
        if (typeof t.unref === 'function') t.unref();
    }
    return true;
}

function pushToTvClients(filter = {}, eventName, payload = {}, opts = {}) {
    const cleanEvent = cleanStr(eventName, 64) || 'update';
    const broadcastAll = Boolean(filter && filter.broadcastAll === true);
    const sidSet = toCleanMatchSet(filter?.sid ?? filter?.sessionId ?? filter?.sessionIds);
    const tvIdSet = toCleanMatchSet(filter?.tvId ?? filter?.tv_id ?? filter?.tvIds);
    const hwIdSet = toCleanMatchSet(filter?.hardwareId ?? filter?.hardware_id ?? filter?.hardwareIds);
    const userIdSet = toCleanMatchSet(filter?.userId ?? filter?.user_id ?? filter?.userIds);
    const ipSet = toCleanMatchSet(filter?.ip ?? filter?.ips);

    if (!broadcastAll && sidSet.size === 0 && tvIdSet.size === 0 && hwIdSet.size === 0 && userIdSet.size === 0 && ipSet.size === 0) {
        return 0;
    }

    if (!opts || opts._fromRedis !== true) {
        publishFleetBus({
            kind: 'tv_push',
            filter: filter || {},
            eventName: cleanEvent,
            payload: payload || {},
            opts: {
                onlyAuthed: opts?.onlyAuthed === true,
                onlyGuests: opts?.onlyGuests === true,
                closeAfterMs: Number(opts?.closeAfterMs) || 0
            }
        });
    }

    let targets;
    if (broadcastAll) {
        targets = Array.from(tvStreamClients);
    } else {
        const targetSet = new Set();
        for (const sid of sidSet) {
            const bucket = tvClientsBySid.get(sid);
            if (bucket) for (const c of bucket) targetSet.add(c);
        }
        for (const tvId of tvIdSet) {
            const bucket = tvClientsByTvId.get(tvId);
            if (bucket) for (const c of bucket) targetSet.add(c);
        }
        for (const hwId of hwIdSet) {
            const bucket = tvClientsByHwId.get(hwId);
            if (bucket) for (const c of bucket) targetSet.add(c);
        }
        for (const userId of userIdSet) {
            const bucket = tvClientsByUserId.get(userId);
            if (bucket) for (const c of bucket) targetSet.add(c);
        }
        for (const ip of ipSet) {
            const bucket = tvClientsByIp.get(ip);
            if (bucket) for (const c of bucket) targetSet.add(c);
        }
        targets = Array.from(targetSet);
    }

    if (opts?.onlyAuthed === true) {
        targets = targets.filter((c) => c && !c.isGuest);
    } else if (opts?.onlyGuests === true) {
        targets = targets.filter((c) => c && c.isGuest);
    }

    if (targets.length === 0) return 0;

    // Serialize frame string ONCE outside loop
    const frameStr = formatSseFrame(cleanEvent, payload);
    const closeAfterMs = Number(opts?.closeAfterMs) || 0;
    const onComplete = typeof opts?.onComplete === 'function' ? opts.onComplete : null;

    if (targets.length <= SSE_PUSH_BATCH_SIZE) {
        let deliveredCount = 0;
        for (let i = 0; i < targets.length; i++) {
            if (deliverFrameToTvClient(targets[i], frameStr, closeAfterMs)) {
                deliveredCount++;
            }
        }
        if (onComplete) {
            try { onComplete(deliveredCount); } catch (_) {}
        }
        return deliveredCount;
    }

    // Batch flush in chunks of 500 via setImmediate so event loop never stalls
    let syncDelivered = 0;
    for (let i = 0; i < SSE_PUSH_BATCH_SIZE; i++) {
        if (deliverFrameToTvClient(targets[i], frameStr, closeAfterMs)) {
            syncDelivered++;
        }
    }

    const remainingHealthy = [];
    for (let i = SSE_PUSH_BATCH_SIZE; i < targets.length; i++) {
        const client = targets[i];
        if (!client || !isSseSocketHealthy(client.res)) {
            forceCloseTvClient(client);
        } else {
            remainingHealthy.push(client);
        }
    }

    const estimatedDelivered = syncDelivered + remainingHealthy.length;

    if (remainingHealthy.length > 0) {
        let offset = 0;
        let asyncDelivered = 0;
        const flushNextChunk = () => {
            const end = Math.min(offset + SSE_PUSH_BATCH_SIZE, remainingHealthy.length);
            for (let i = offset; i < end; i++) {
                if (deliverFrameToTvClient(remainingHealthy[i], frameStr, closeAfterMs)) {
                    asyncDelivered++;
                }
            }
            offset = end;
            if (offset < remainingHealthy.length) {
                setImmediate(flushNextChunk);
            } else if (onComplete) {
                try { onComplete(syncDelivered + asyncDelivered); } catch (_) {}
            }
        };
        setImmediate(flushNextChunk);
    } else if (onComplete) {
        try { onComplete(syncDelivered); } catch (_) {}
    }

    return estimatedDelivered;
}

function runSharedSseHeartbeatTick() {
    const pingFrame = ': ping\n\n';
    _sharedSseTickCount += 1;
    const shouldMirrorPresenceToRedis = (_sharedSseTickCount % 3 === 0);

    // 1. TV SSE clients: write ping, skip touchTvStreamPresence on backpressure (res.write === false), prune dead/slow sockets
    for (const client of Array.from(tvStreamClients)) {
        const res = client?.res;
        if (!res || !isSseSocketHealthy(res)) {
            forceCloseTvClient(client);
            continue;
        }
        try {
            const ok = res.write(pingFrame);
            if (typeof res.flush === 'function') {
                res.flush();
            }
            if (Number(res.writableLength || 0) > SSE_BACKPRESSURE_HIGH_WATER_BYTES) {
                forceCloseTvClient(client);
                continue;
            }
            if (ok !== false) {
                touchTvStreamPresence(client.sid, client.tvId, shouldMirrorPresenceToRedis);
            }
        } catch (_) {
            forceCloseTvClient(client);
        }
    }

    // 2. Admin SSE clients: write ping, prune dead/slow sockets
    for (const client of Array.from(adminStreamClients)) {
        const res = client?.res;
        if (!res || !isSseSocketHealthy(res)) {
            forceCloseAdminClient(client);
            continue;
        }
        try {
            res.write(pingFrame);
            if (typeof res.flush === 'function') {
                res.flush();
            }
            if (Number(res.writableLength || 0) > SSE_BACKPRESSURE_HIGH_WATER_BYTES) {
                forceCloseAdminClient(client);
            }
        } catch (_) {
            forceCloseAdminClient(client);
        }
    }

    // 3. Reclaim expired single-use SSE tickets opportunistically & sync multi-node SSE stats
    if (tvStreamTickets.size > 0) {
        pruneExpiredStreamTickets(Date.now());
    }
    syncNodeSseStatsToRedis();
}

function startSharedSseHeartbeat() {
    if (_sharedSseHeartbeatTimer) return _sharedSseHeartbeatTimer;
    _sharedSseHeartbeatTimer = setInterval(runSharedSseHeartbeatTick, SSE_HEARTBEAT_INTERVAL_MS);
    if (typeof _sharedSseHeartbeatTimer.unref === 'function') {
        _sharedSseHeartbeatTimer.unref();
    }
    return _sharedSseHeartbeatTimer;
}

// Start ONE shared 25s heartbeat timer at module load (.unref() ensures clean Node exit)
startSharedSseHeartbeat();

function registerAdminStreamClient(res, adminId = '') {
    startSharedSseHeartbeat();
    pruneDeadSseClients(adminStreamClients);
    while (adminStreamClients.size >= MAX_ADMIN_SSE_CLIENTS) {
        const oldest = adminStreamClients.values().next().value;
        if (!oldest) break;
        forceCloseAdminClient(oldest);
    }

    const client = {
        id: nextSseId('adm'),
        res,
        adminId: cleanStr(adminId, 128),
        connectedAt: Date.now(),
        _cleanup: null
    };
    adminStreamClients.add(client);

    let cleaned = false;
    function cleanup() {
        if (cleaned) return;
        cleaned = true;
        adminStreamClients.delete(client);
    }
    client._cleanup = cleanup;
    return cleanup;
}

function touchTvStreamPresence(sid = '', tvId = '', mirrorToRedis = false) {
    const entry = getPresenceEntry(sid, tvId);
    if (!entry) return false;
    const now = Date.now();
    entry.lastSeenAt = now;
    entry.updatedAt = now;
    if (entry.sid && (now - (entry._lastDirtyAt || 0) >= 120 * 1000)) {
        entry.dirty = true;
        entry._lastDirtyAt = now;
    }
    if (mirrorToRedis && !entry._remoteMirror) {
        syncPresenceToRedis(entry, false);
    }
    return true;
}

function registerTvStreamClient(res, meta = {}) {
    startSharedSseHeartbeat();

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
    const isGuest = typeof meta.isGuest === 'boolean' ? meta.isGuest : !cleanUserId;

    // 1. Per-tvId replacement (O(1)): close older socket(s) for same tvId before checking caps
    // Security guard: an unauthenticated guest never replaces an authenticated socket of the same tvId
    if (cleanTvId) {
        const sameTvBucket = tvClientsByTvId.get(cleanTvId);
        if (sameTvBucket && sameTvBucket.size > 0) {
            for (const oldClient of Array.from(sameTvBucket)) {
                if (!oldClient || !isSseSocketHealthy(oldClient.res)) {
                    forceCloseTvClient(oldClient);
                    continue;
                }
                if (isGuest && !oldClient.isGuest) {
                    continue;
                }
                oldClient._replaced = true;
                removeTvClientFromIndices(oldClient);
                try { oldClient.res?.end?.(); } catch (_) {}
            }
        }
    }

    // 2. Per-IP concurrent SSE cap (O(1))
    if (cleanIp) {
        const ipBucket = tvClientsByIp.get(cleanIp);
        if (ipBucket && ipBucket.size >= MAX_TV_SSE_PER_IP) {
            pruneDeadClientsInBucket(ipBucket);
        }
        const liveIpCount = tvClientsByIp.get(cleanIp)?.size || 0;
        if (liveIpCount >= MAX_TV_SSE_PER_IP) {
            return {
                ok: false,
                code: 'ip_limit',
                message: 'Quá nhiều kết nối Smart TV đồng thời từ cùng một địa chỉ IP.',
                cleanup: null
            };
        }
    }

    // 3. Guest SSE cap (max 30% of MAX_TV_SSE_CLIENTS)
    if (isGuest) {
        if (tvGuestStreamCount >= MAX_TV_SSE_GUESTS) {
            pruneDeadSseClients(tvStreamClients);
            if (tvGuestStreamCount >= MAX_TV_SSE_GUESTS) {
                return {
                    ok: false,
                    code: 'guest_busy',
                    message: 'Hệ thống đang ưu tiên kết nối realtime cho thành viên đăng nhập.',
                    cleanup: null
                };
            }
        }
    }

    // 4. Global TV SSE cap (protects OS file descriptors)
    if (tvStreamClients.size >= MAX_TV_SSE_CLIENTS) {
        pruneDeadSseClients(tvStreamClients);
        if (tvStreamClients.size >= MAX_TV_SSE_CLIENTS) {
            return {
                ok: false,
                code: 'server_busy',
                message: 'Hệ thống đang quá tải kết nối realtime, tự chuyển sang chế độ đồng bộ định kỳ.',
                cleanup: null
            };
        }
    }

    const client = {
        id: nextSseId('tv'),
        res,
        sid: cleanSid,
        tvId: cleanTvId,
        hardwareId: cleanHwId,
        userId: cleanUserId,
        userEmail: cleanUserEmail,
        isGuest,
        deviceName: cleanDeviceName,
        brand: cleanBrand,
        model: cleanModel,
        platform: cleanPlatform,
        appVersion: cleanAppVersion,
        ip: cleanIp,
        connectedAt: Date.now(),
        _replaced: false,
        _cleanup: null
    };

    const hadOnlineBefore = Boolean(getPresenceEntry(cleanSid, cleanTvId));
    addTvClientToIndices(client);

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

    if (hadOnlineBefore && entry && !entry._justBroadcasted) {
        schedulePresenceBroadcast({
            action: 'connected',
            item: serializePresenceItem(entry, true)
        });
    }

    let cleaned = false;
    function cleanup() {
        if (cleaned) return;
        cleaned = true;
        removeTvClientFromIndices(client);

        // If replaced by a newer socket for the same tvId or torn down during shutdown/logout, skip offline churn
        if (client._replaced) {
            return;
        }

        // O(1) secondary index lookup instead of O(N) full scan
        const hasOtherSameSid = Boolean(client.sid && hasLiveClientInBucket(tvClientsBySid.get(client.sid)));
        const hasOtherSameTv = Boolean(client.tvId && hasLiveClientInBucket(tvClientsByTvId.get(client.tvId)));

        if (!hasOtherSameSid && !hasOtherSameTv) {
            const prevEntry = getPresenceEntry(client.sid, client.tvId);
            const removed = removePresenceBySidOrTvId(client.sid, client.tvId);

            if (removed && prevEntry) {
                const devLabel = formatDeviceDisplayLabel(prevEntry);
                const actorLabel = prevEntry.userEmail || (prevEntry.isGuest ? 'Khách chưa đăng nhập' : prevEntry.userId || 'Khách');
                schedulePresenceBroadcast(
                    {
                        action: 'offline',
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
                schedulePresenceBroadcast({ action: 'disconnected' });
            }
            return;
        }

        // Same tvId still has another live socket (e.g. Guest <-> Authed transition): remove stale sid key only
        if (client.sid && !hasOtherSameSid && presenceMap.has(client.sid)) {
            deletePresenceEntry(client.sid);
        }
        schedulePresenceBroadcast({ action: 'updated' });
    }

    client._cleanup = cleanup;
    cleanup.ok = true;
    cleanup.cleanup = cleanup;
    cleanup.clientId = client.id;
    return cleanup;
}

function removeTvPresenceAndCloseStream(tvId = '', sessionId = '', _opts = {}) {
    let rawTvId = tvId;
    let rawSid = sessionId;
    if (tvId && typeof tvId === 'object') {
        rawTvId = tvId.tvId || tvId.tv_id || '';
        rawSid = tvId.sessionId || tvId.sid || sessionId || '';
    }
    const cleanTvId = cleanStr(rawTvId, 128);
    const cleanSid = cleanStr(rawSid, 128);
    if (!cleanTvId && !cleanSid) {
        return { removed: false, closedStreams: 0 };
    }

    if (!_opts || _opts._fromRedis !== true) {
        publishFleetBus({
            kind: 'presence_remove',
            tvId: cleanTvId,
            sid: cleanSid,
            closeStream: true
        });
    }

    const matchedClients = new Set();
    if (cleanSid && tvClientsBySid.has(cleanSid)) {
        for (const c of tvClientsBySid.get(cleanSid)) matchedClients.add(c);
    }
    if (cleanTvId && tvClientsByTvId.has(cleanTvId)) {
        for (const c of tvClientsByTvId.get(cleanTvId)) matchedClients.add(c);
    }

    let closedStreams = 0;
    for (const client of matchedClients) {
        client._replaced = true;
        removeTvClientFromIndices(client);
        try {
            if (client.res && !client.res.writableEnded && !client.res.destroyed) {
                client.res.end();
            }
        } catch (_) {}
        closedStreams++;
    }

    const fromRedisFlag = Boolean(_opts && _opts._fromRedis === true);
    if (cleanSid) {
        invalidateSessionCache(cleanSid, { _fromRedis: fromRedisFlag });
    }
    const removed = removePresenceBySidOrTvId(cleanSid, cleanTvId, { _fromRedis: fromRedisFlag });

    if (removed || closedStreams > 0) {
        schedulePresenceBroadcast({
            action: 'offline',
            tvId: cleanTvId,
            sid: cleanSid
        });
    }

    return { removed, closedStreams };
}

function closeGuestTvStreams(reason = 'guest_tv_disabled', _opts = {}) {
    const cleanReason = cleanStr(reason, 64) || 'guest_tv_disabled';
    if (!_opts || _opts._fromRedis !== true) {
        publishFleetBus({
            kind: 'cache_invalidate',
            scope: 'close_guests',
            reason: cleanReason
        });
    }
    const guestClients = [];
    for (const client of tvStreamClients) {
        if (client && client.isGuest) {
            guestClients.push(client);
        }
    }

    const removedGuestKeys = [];
    for (const [key, entry] of Array.from(presenceMap.entries())) {
        if (entry && (entry.isGuest || (!entry.userId && String(key).startsWith('guest:')))) {
            deletePresenceEntry(key);
            removedGuestKeys.push(key);
        }
    }
    if (removedGuestKeys.length > 0) {
        removePresenceFromRedis(removedGuestKeys);
    }

    if (guestClients.length === 0) {
        tvGuestStreamCount = 0;
        if (removedGuestKeys.length > 0) {
            schedulePresenceBroadcast({
                action: 'guest_streams_closed',
                closedStreams: 0,
                removedPresence: removedGuestKeys.length,
                reason: cleanReason
            });
        }
        return { closedStreams: 0 };
    }

    const frameStr = formatSseFrame('guest_disabled', {
        reason: cleanReason,
        disableGuestTv: true,
        ts: Date.now()
    });

    let closedStreams = 0;
    const extraGuestKeys = [];
    for (const client of guestClients) {
        client._replaced = true;
        removeTvClientFromIndices(client);
        try {
            if (client.res && !client.res.writableEnded && !client.res.destroyed) {
                writeRawSseFrame(client.res, frameStr);
                client.res.end();
            }
        } catch (_) {}
        try {
            if (typeof client._cleanup === 'function') {
                client._cleanup();
            }
        } catch (_) {}

        if (client.tvId) {
            const guestKey = `guest:${client.tvId}`;
            extraGuestKeys.push(guestKey);
            if (presenceMap.has(guestKey)) {
                deletePresenceEntry(guestKey);
            } else {
                const hasOtherSameTv = hasLiveClientInBucket(tvClientsByTvId.get(client.tvId));
                if (!hasOtherSameTv) {
                    const mappedKey = tvIdToPresenceKey.get(client.tvId);
                    const mappedEntry = mappedKey ? presenceMap.get(mappedKey) : null;
                    if (mappedEntry && (mappedEntry.isGuest || !mappedEntry.userId)) {
                        deletePresenceEntry(mappedKey);
                        extraGuestKeys.push(mappedKey);
                    }
                }
            }
        }
        closedStreams++;
    }
    if (extraGuestKeys.length > 0) {
        removePresenceFromRedis(extraGuestKeys);
    }

    let remainingGuests = 0;
    for (const c of tvStreamClients) {
        if (c && c.isGuest) remainingGuests++;
    }
    tvGuestStreamCount = remainingGuests;

    if (closedStreams > 0 || removedGuestKeys.length > 0) {
        schedulePresenceBroadcast({
            action: 'guest_streams_closed',
            closedStreams,
            reason: cleanReason
        });
    }

    return { closedStreams };
}

async function shutdownTvSseAndFlush() {
    if (_sharedSseHeartbeatTimer) {
        clearInterval(_sharedSseHeartbeatTimer);
        _sharedSseHeartbeatTimer = null;
    }
    if (_presenceFlushTimer) {
        clearInterval(_presenceFlushTimer);
        _presenceFlushTimer = null;
    }
    if (_presenceBroadcastTimer) {
        clearTimeout(_presenceBroadcastTimer);
        _presenceBroadcastTimer = null;
    }
    _pendingPresencePayload = null;
    _pendingPresenceActivity = null;

    const shutdownFrame = 'event: shutdown\ndata: {"reason":"server_restarting"}\n\n';
    let closedTvSockets = 0;
    const localPresenceKeys = [];
    for (const [key, entry] of presenceMap.entries()) {
        if (entry && !entry._remoteMirror) {
            localPresenceKeys.push(key);
        }
    }
    for (const client of Array.from(tvStreamClients)) {
        client._replaced = true;
        removeTvClientFromIndices(client);
        try {
            if (client.res && !client.res.writableEnded && !client.res.destroyed) {
                client.res.write(shutdownFrame);
                if (typeof client.res.flush === 'function') client.res.flush();
                client.res.end();
            }
        } catch (_) {}
        closedTvSockets++;
    }

    tvStreamClients.clear();
    tvClientsBySid.clear();
    tvClientsByTvId.clear();
    tvClientsByIp.clear();
    tvClientsByHwId.clear();
    tvClientsByUserId.clear();
    tvGuestStreamCount = 0;

    let closedAdminSockets = 0;
    for (const client of Array.from(adminStreamClients)) {
        adminStreamClients.delete(client);
        try {
            if (client.res && !client.res.writableEnded && !client.res.destroyed) {
                client.res.write(shutdownFrame);
                if (typeof client.res.flush === 'function') client.res.flush();
                client.res.end();
            }
        } catch (_) {}
        closedAdminSockets++;
    }

    tvStreamTickets.clear();

    const flushResult = await flushDirtyPresenceToDb().catch((err) => ({
        flushed: 0,
        error: err?.message || 'flush_failed'
    }));

    try {
        if (_redisClient && _redisClient.status === 'ready') {
            if (localPresenceKeys.length > 0) {
                await _redisClient.hdel(REDIS_PRESENCE_HASH, ...localPresenceKeys).catch(() => {});
            }
            await _redisClient.hdel(REDIS_NODE_STATS_HASH, NODE_INSTANCE_ID).catch(() => {});
        }
    } catch (_) {}

    try {
        if (_redisSubClient) {
            await _redisSubClient.quit().catch(() => _redisSubClient.disconnect());
            _redisSubClient = null;
            _redisBusSubscribed = false;
        }
        if (_redisClient) {
            await _redisClient.quit().catch(() => _redisClient.disconnect());
            _redisClient = null;
        }
    } catch (_) {}

    return {
        ok: true,
        closedTvSockets,
        closedAdminSockets,
        flushResult
    };
}

// ==========================================
// SINGLE-USE SHORT-LIVED SSE TICKETS (P0-3)
// ==========================================
function pruneExpiredStreamTickets(now = Date.now()) {
    let pruned = 0;
    for (const [key, entry] of tvStreamTickets.entries()) {
        if (!entry || !entry.expiresAt || entry.expiresAt <= now) {
            tvStreamTickets.delete(key);
            pruned++;
        }
    }
    return pruned;
}

function issueTvStreamTicket({
    tvId = '',
    sessionId = '',
    sid = '',
    userId = '',
    email = '',
    userEmail = '',
    role = '',
    isGuest = undefined,
    hardwareId = '',
    ip = ''
} = {}) {
    const now = Date.now();
    if (tvStreamTickets.size >= MAX_TV_STREAM_TICKETS) {
        pruneExpiredStreamTickets(now);
        if (tvStreamTickets.size >= MAX_TV_STREAM_TICKETS) {
            const oldestKey = tvStreamTickets.keys().next().value;
            if (oldestKey !== undefined) {
                tvStreamTickets.delete(oldestKey);
            }
        }
    }

    const cleanTvId = cleanStr(tvId, 128);
    const cleanSessionId = cleanStr(sessionId || sid, 128);
    const cleanUserId = cleanStr(userId, 128);
    const cleanEmail = cleanStr(email || userEmail, 160);
    const cleanRole = cleanStr(role, 32);
    const cleanHwId = cleanStr(hardwareId, 128);
    const cleanIp = cleanStr(ip, 64);
    const resolvedIsGuest = typeof isGuest === 'boolean'
        ? isGuest
        : (!cleanSessionId && !cleanUserId);

    const ticket = crypto.randomBytes(24).toString('base64url');
    const expiresAt = now + TV_STREAM_TICKET_TTL_MS;

    tvStreamTickets.set(ticket, {
        ticket,
        tvId: cleanTvId,
        sessionId: cleanSessionId,
        sid: cleanSessionId,
        userId: cleanUserId,
        email: cleanEmail,
        userEmail: cleanEmail,
        role: cleanRole,
        isGuest: resolvedIsGuest,
        hardwareId: cleanHwId,
        ip: cleanIp,
        issuedAt: now,
        expiresAt
    });

    return {
        ticket,
        expiresAt,
        ttlMs: TV_STREAM_TICKET_TTL_MS
    };
}

function consumeTvStreamTicket(ticket) {
    const raw = cleanStr(ticket, 128);
    if (!raw) return null;
    const record = tvStreamTickets.get(raw);
    if (!record) return null;
    // Atomic single-use deletion before returning
    tvStreamTickets.delete(raw);
    if (!record.expiresAt || Date.now() > record.expiresAt) {
        return null;
    }
    return record;
}

// ==========================================
// GENERAL HELPERS, SANITIZATION & STRICT URL VALIDATION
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

function stripHtmlAndControl(str, maxLen = 500, opts = {}) {
    if (str === null || str === undefined) return '';
    let s = String(str);
    // Remove null bytes first
    s = s.replace(/\u0000/g, '');
    // Iteratively strip HTML tags to neutralize nested tag tricks like <<script>>
    let prev;
    let guard = 0;
    do {
        prev = s;
        s = s.replace(/<[^>]*>/g, '');
        guard++;
    } while (s !== prev && guard < 10);
    // Strip any leftover angle brackets
    s = s.replace(/[<>]/g, '');

    if (opts && opts.allowNewlines === true) {
        s = s.replace(/\r\n?/g, '\n');
        // Strip all ASCII control chars except \n (\x0A)
        s = s.replace(/[\x00-\x09\x0B-\x1F\x7F]/g, '');
    } else {
        s = s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
        s = s.replace(/[\r\n\t]+/g, ' ').replace(/[ ]{2,}/g, ' ');
    }

    const limit = clampInt(maxLen, 500, 0, 10000);
    return s.trim().slice(0, limit);
}

function isDisallowedPrivateOrRawHost(hostname) {
    const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
    if (!host) return true;
    const bare = host.replace(/^\[|\]$/g, '');
    if (!bare) return true;

    // Block all raw IPv4 / IPv6 addresses (including private, loopback, link-local, metadata)
    if (net.isIP(bare) !== 0 || bare.includes(':')) {
        return true;
    }
    // Block integer / hex IPv4 representations
    if (/^(\d+|0x[0-9a-f]+)$/i.test(bare)) {
        return true;
    }
    // Must contain at least one dot (blocks single-label internal hosts like "localhost", "metadata", "redis")
    if (!bare.includes('.')) {
        return true;
    }
    // Block localhost, loopback, local/internal/metadata suffixes
    const blockedExact = new Set([
        'localhost',
        'localhost.localdomain',
        'ip6-localhost',
        'ip6-loopback',
        'metadata.google.internal',
        'metadata.goog',
        'instance-data',
        '0.0.0.0'
    ]);
    if (blockedExact.has(bare)) return true;

    const blockedSuffixes = [
        '.localhost',
        '.local',
        '.localdomain',
        '.internal',
        '.lan',
        '.home',
        '.corp',
        '.arpa',
        '.nip.io',
        '.sslip.io'
    ];
    for (const suffix of blockedSuffixes) {
        if (bare.endsWith(suffix)) return true;
    }
    return false;
}

function validateSafeApkUrl(rawUrl) {
    if (typeof rawUrl !== 'string') {
        return { ok: false, error: 'Đường dẫn tải APK không hợp lệ.' };
    }
    const trimmed = rawUrl.trim();
    if (!trimmed) {
        return { ok: false, error: 'Đường dẫn tải APK không được để trống.' };
    }
    if (trimmed.length > 500) {
        return { ok: false, error: 'Đường dẫn tải APK vượt quá giới hạn 500 ký tự.' };
    }
    if (/[<>"'\\\s\x00-\x1F\x7F]/.test(trimmed)) {
        return { ok: false, error: 'Đường dẫn tải APK chứa ký tự hoặc khoảng trắng không hợp lệ.' };
    }
    if (!/^https:\/\//i.test(trimmed)) {
        return { ok: false, error: 'Đường dẫn tải APK bắt buộc phải dùng giao thức https://.' };
    }

    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch (_) {
        return { ok: false, error: 'Định dạng URL tải APK không hợp lệ.' };
    }

    if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Đường dẫn tải APK bắt buộc phải dùng giao thức https://.' };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, error: 'Đường dẫn tải APK không được chứa thông tin xác thực.' };
    }

    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (isDisallowedPrivateOrRawHost(hostname)) {
        return { ok: false, error: 'Không cho phép dùng IP trực tiếp, localhost hoặc tên miền nội bộ cho link APK.' };
    }

    const allowedHostsRaw = String(process.env.ALLOWED_APK_HOSTS || '').trim();
    if (allowedHostsRaw) {
        const allowedList = allowedHostsRaw
            .split(',')
            .map((h) => h.trim().toLowerCase().replace(/^\*\./, '').replace(/^\.+|\.+$/g, ''))
            .filter(Boolean);
        if (allowedList.length > 0) {
            const matched = allowedList.some((allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`));
            if (!matched) {
                return { ok: false, error: 'Tên miền tải APK không nằm trong danh sách ALLOWED_APK_HOSTS được phép.' };
            }
        }
    }

    const normalizedUrl = parsed.toString();
    if (normalizedUrl.length > 500 || /[<>"'\\\s\x00-\x1F\x7F]/.test(normalizedUrl)) {
        return { ok: false, error: 'Đường dẫn tải APK không hợp lệ sau khi chuẩn hóa.' };
    }
    return { ok: true, url: normalizedUrl };
}

function validateSafeHttpsOrigin(rawOrigin) {
    if (rawOrigin === null || rawOrigin === undefined) {
        return { ok: true, origin: '' };
    }
    if (typeof rawOrigin !== 'string') {
        return { ok: false, error: 'tvWebOrigin không hợp lệ.' };
    }
    const trimmed = rawOrigin.trim();
    if (!trimmed) {
        return { ok: true, origin: '' };
    }
    if (trimmed.length > 200 || /[<>"'\\\s\x00-\x1F\x7F]/.test(trimmed) || !/^https:\/\//i.test(trimmed)) {
        return { ok: false, error: 'tvWebOrigin phải là URL https:// hợp lệ.' };
    }
    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch (_) {
        return { ok: false, error: 'Định dạng tvWebOrigin không hợp lệ.' };
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        return { ok: false, error: 'tvWebOrigin phải dùng https:// và không chứa thông tin đăng nhập.' };
    }
    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (isDisallowedPrivateOrRawHost(hostname)) {
        return { ok: false, error: 'tvWebOrigin không được trỏ tới localhost, IP trực tiếp hoặc tên miền nội bộ.' };
    }
    return { ok: true, origin: parsed.origin };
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
// IP, MASKING, COUNTRY, NETWORK RISK & TV IP BLOCKLIST
// ==========================================
function isTrustedProxyRemoteAddress(remoteAddr) {
    const raw = String(remoteAddr || '').trim().toLowerCase();
    if (!raw) return false;
    const addr = raw.replace(/^::ffff:/, '');
    if (addr === '::1' || addr === '127.0.0.1' || addr.startsWith('127.')) return true;
    if (addr.startsWith('10.')) return true;
    if (addr.startsWith('192.168.')) return true;
    if (addr.startsWith('172.')) {
        const secondOctet = Number(addr.split('.')[1]);
        if (Number.isInteger(secondOctet) && secondOctet >= 16 && secondOctet <= 31) {
            return true;
        }
    }
    return false;
}

function extractClientIp(req) {
    if (!req) return '';
    if (typeof req === 'string') {
        return req.replace(/^::ffff:/i, '').trim();
    }
    const socketRaw = String(req.socket?.remoteAddress || req.connection?.remoteAddress || '').trim();
    const enforceCloudflareOnly = String(process.env.ENFORCE_CLOUDFLARE_ONLY || '').trim().toLowerCase() === 'true';
    const trustForwardedHeaders = enforceCloudflareOnly || isTrustedProxyRemoteAddress(socketRaw);

    if (trustForwardedHeaders) {
        const headers = req.headers || {};
        const cfIp = headers['cf-connecting-ip'];
        if (cfIp && typeof cfIp === 'string' && cfIp.trim()) {
            return cfIp.split(',')[0].trim().replace(/^::ffff:/i, '').slice(0, 64);
        }
        const realIp = headers['x-real-ip'];
        if (realIp && typeof realIp === 'string' && realIp.trim()) {
            return realIp.split(',')[0].trim().replace(/^::ffff:/i, '').slice(0, 64);
        }
        const xff = headers['x-forwarded-for'];
        if (xff && typeof xff === 'string' && xff.trim()) {
            return xff.split(',')[0].trim().replace(/^::ffff:/i, '').slice(0, 64);
        }
    }

    if (socketRaw) {
        return socketRaw.replace(/^::ffff:/i, '').trim().slice(0, 64);
    }
    const fallback = req.ip || '';
    return String(fallback).replace(/^::ffff:/i, '').trim().slice(0, 64);
}

function normalizeBlocklistTarget(rawTarget, forceSubnet24 = false) {
    const raw = String(rawTarget || '').trim().toLowerCase().replace(/^::ffff:/, '');
    if (!raw || raw.length > 64) {
        return { ok: false, error: 'Địa chỉ IP hoặc dải /24 không hợp lệ.' };
    }

    const hasSlash24 = raw.endsWith('/24');
    const isSubnet24 = Boolean(forceSubnet24 || hasSlash24);
    const baseIp = hasSlash24 ? raw.slice(0, -3).trim() : raw;

    if (isSubnet24) {
        if (!net.isIPv4(baseIp)) {
            return { ok: false, error: 'Chặn theo dải /24 chỉ áp dụng cho địa chỉ IPv4 hợp lệ.' };
        }
        const parts = baseIp.split('.');
        if (parts[0] === '127') {
            return { ok: false, error: 'Không thể chặn dải loopback nội bộ 127.x.x.x.' };
        }
        const prefix24 = `${parts[0]}.${parts[1]}.${parts[2]}`;
        return {
            ok: true,
            target: `${prefix24}.0/24`,
            isSubnet24: true,
            prefix24
        };
    }

    const ipVer = net.isIP(baseIp);
    if (ipVer === 0) {
        return { ok: false, error: 'Địa chỉ IPv4/IPv6 không đúng định dạng.' };
    }
    if (baseIp === '127.0.0.1' || baseIp === '::1' || baseIp.startsWith('127.')) {
        return { ok: false, error: 'Không thể chặn địa chỉ loopback nội bộ.' };
    }
    return {
        ok: true,
        target: baseIp,
        isSubnet24: false,
        prefix24: ''
    };
}

function rebuildTvIpBlocklistCache(rawItems, now = Date.now()) {
    const activeItems = [];
    const exactMap = new Map();
    const subnet24Map = new Map();

    const list = Array.isArray(rawItems) ? rawItems : [];
    for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const norm = normalizeBlocklistTarget(raw.target, Boolean(raw.isSubnet24));
        if (!norm.ok) continue;

        let expiresIso = null;
        if (raw.expiresAt) {
            const d = new Date(raw.expiresAt);
            if (!Number.isNaN(d.getTime())) {
                if (d.getTime() <= now) continue; // Auto-ignore expired entries
                expiresIso = d.toISOString();
            }
        }

        const item = {
            target: norm.target,
            isSubnet24: norm.isSubnet24,
            prefix24: norm.prefix24,
            reason: stripHtmlAndControl(raw.reason, 300) || 'Chặn IP bởi quản trị viên Smart TV',
            expiresAt: expiresIso,
            createdAt: raw.createdAt || new Date(now).toISOString(),
            updatedAt: raw.updatedAt || raw.createdAt || new Date(now).toISOString(),
            adminId: cleanStr(raw.adminId, 128),
            adminEmail: cleanStr(raw.adminEmail, 160)
        };

        if (norm.isSubnet24) {
            if (!subnet24Map.has(norm.prefix24)) {
                subnet24Map.set(norm.prefix24, item);
                activeItems.push(item);
            }
        } else {
            if (!exactMap.has(norm.target)) {
                exactMap.set(norm.target, item);
                activeItems.push(item);
            }
        }
    }

    tvIpBlocklistCache = {
        items: activeItems,
        exactMap,
        subnet24Map,
        ts: now
    };
    return activeItems;
}

async function loadTvBlockedIps(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && tvIpBlocklistCache.ts > 0 && (now - tvIpBlocklistCache.ts < IP_BLOCKLIST_CACHE_TTL_MS)) {
        return tvIpBlocklistCache.items.slice();
    }

    if (!isDbConnected(SiteSetting)) {
        return tvIpBlocklistCache.items.slice();
    }

    if (tvIpBlocklistInflight) {
        return tvIpBlocklistInflight;
    }

    tvIpBlocklistInflight = (async () => {
        try {
            const doc = await SiteSetting.findOne({ key: SETTING_KEY_IP_BLOCKLIST }).maxTimeMS(2500).lean();
            const rawItems = Array.isArray(doc?.value?.items)
                ? doc.value.items
                : (Array.isArray(doc?.value) ? doc.value : []);
            const active = rebuildTvIpBlocklistCache(rawItems, Date.now());
            return active.slice();
        } catch (err) {
            console.warn('[tvFleet] loadTvBlockedIps warn:', err.message);
            return tvIpBlocklistCache.items.slice();
        } finally {
            tvIpBlocklistInflight = null;
        }
    })();

    return tvIpBlocklistInflight;
}

async function listTvBlockedIps(opts = {}) {
    const items = await loadTvBlockedIps(Boolean(opts?.forceRefresh));
    const now = Date.now();
    return items
        .filter((item) => !item.expiresAt || new Date(item.expiresAt).getTime() > now)
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
        .map((item) => ({ ...item }));
}

async function isTvIpBlocked(ip) {
    const cleanIp = normalizeIpForCompare(ip);
    if (!cleanIp || cleanIp === '127.0.0.1' || cleanIp === '::1') {
        return { blocked: false, reason: '', entry: null, matchType: '' };
    }

    const now = Date.now();
    if (tvIpBlocklistCache.ts === 0 || (now - tvIpBlocklistCache.ts >= IP_BLOCKLIST_CACHE_TTL_MS)) {
        await loadTvBlockedIps(false);
    }

    // 1. Exact IPv4 / IPv6 match
    const exactEntry = tvIpBlocklistCache.exactMap.get(cleanIp);
    if (exactEntry) {
        if (!exactEntry.expiresAt || new Date(exactEntry.expiresAt).getTime() > now) {
            return {
                blocked: true,
                reason: exactEntry.reason || 'Địa chỉ IP này đã bị chặn truy cập Smart TV.',
                entry: { ...exactEntry },
                matchType: 'exact'
            };
        }
        tvIpBlocklistCache.exactMap.delete(cleanIp);
    }

    // 2. IPv4 /24 subnet prefix match
    if (net.isIPv4(cleanIp)) {
        const parts = cleanIp.split('.');
        const prefix24 = `${parts[0]}.${parts[1]}.${parts[2]}`;
        const subnetEntry = tvIpBlocklistCache.subnet24Map.get(prefix24);
        if (subnetEntry) {
            if (!subnetEntry.expiresAt || new Date(subnetEntry.expiresAt).getTime() > now) {
                return {
                    blocked: true,
                    reason: subnetEntry.reason || 'Dải mạng IP này đã bị chặn truy cập Smart TV.',
                    entry: { ...subnetEntry },
                    matchType: 'subnet24'
                };
            }
            tvIpBlocklistCache.subnet24Map.delete(prefix24);
        }
    }

    return { blocked: false, reason: '', entry: null, matchType: '' };
}

async function blockTvIp({
    target = '',
    isSubnet24 = false,
    reason = '',
    expiresAt = null,
    adminId = '',
    adminEmail = ''
} = {}) {
    const norm = normalizeBlocklistTarget(target, Boolean(isSubnet24));
    if (!norm.ok) {
        const err = new Error(norm.error);
        err.statusCode = 400;
        err.code = 'INVALID_IP_TARGET';
        throw err;
    }

    const now = Date.now();
    let parsedExpiresIso = null;
    if (expiresAt) {
        const d = new Date(expiresAt);
        if (Number.isNaN(d.getTime()) || d.getTime() <= now) {
            const err = new Error('Thời hạn expiresAt phải là thời điểm hợp lệ ở tương lai.');
            err.statusCode = 400;
            err.code = 'INVALID_EXPIRES_AT';
            throw err;
        }
        parsedExpiresIso = d.toISOString();
    }

    const cleanReason = stripHtmlAndControl(reason, 300) || 'Chặn IP bởi quản trị viên Smart TV';
    const cleanAdminId = cleanStr(adminId, 128);
    const cleanAdminEmail = cleanStr(adminEmail, 160);
    const nowIso = new Date(now).toISOString();

    const currentItems = await loadTvBlockedIps(true);
    const existing = currentItems.find((item) => item.target === norm.target);
    const filtered = currentItems.filter((item) => {
        if (item.target === norm.target) return false;
        if (item.expiresAt && new Date(item.expiresAt).getTime() <= now) return false;
        return true;
    });

    const entry = {
        target: norm.target,
        isSubnet24: norm.isSubnet24,
        prefix24: norm.prefix24,
        reason: cleanReason,
        expiresAt: parsedExpiresIso,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        adminId: cleanAdminId,
        adminEmail: cleanAdminEmail
    };

    const nextItems = [entry, ...filtered].slice(0, MAX_IP_BLOCKLIST_ENTRIES);

    if (isDbConnected(SiteSetting)) {
        await SiteSetting.findOneAndUpdate(
            { key: SETTING_KEY_IP_BLOCKLIST },
            { $set: { value: { items: nextItems, updatedAt: nowIso } } },
            { upsert: true, returnDocument: 'after' }
        );
    }

    // Immediate RAM cache invalidation / rebuild
    rebuildTvIpBlocklistCache(nextItems, Date.now());
    publishFleetBus({
        kind: 'cache_invalidate',
        scope: 'ip_blocklist',
        blockedTarget: norm.target,
        isSubnet24: norm.isSubnet24,
        prefix24: norm.prefix24,
        reason: cleanReason
    });

    // Immediately terminate matching live TV SSE streams
    const matchedIps = [];
    if (norm.isSubnet24) {
        const prefixDot = `${norm.prefix24}.`;
        for (const ipKey of tvClientsByIp.keys()) {
            if (ipKey && normalizeIpForCompare(ipKey).startsWith(prefixDot)) {
                matchedIps.push(ipKey);
            }
        }
    } else {
        for (const ipKey of tvClientsByIp.keys()) {
            if (ipKey && normalizeIpForCompare(ipKey) === norm.target) {
                matchedIps.push(ipKey);
            }
        }
    }

    let disconnectedStreams = 0;
    if (matchedIps.length > 0) {
        disconnectedStreams = pushToTvClients(
            { ips: matchedIps },
            'ip_blocked',
            { target: norm.target, reason: cleanReason },
            { closeAfterMs: 200 }
        );
    }

    broadcastAdminEvent(
        'ip_blocklist_updated',
        {
            action: 'blocked',
            entry,
            total: nextItems.length,
            disconnectedStreams
        },
        {
            type: 'ip_blocked',
            title: norm.isSubnet24 ? 'Đã chặn dải IP (/24) Smart TV' : 'Đã chặn IP Smart TV',
            detail: `${norm.target} — ${cleanReason}${disconnectedStreams > 0 ? ` (ngắt ${disconnectedStreams} kết nối)` : ''}`,
            userEmail: cleanAdminEmail,
            level: 'danger'
        }
    );

    return {
        ok: true,
        success: true,
        entry,
        total: nextItems.length,
        disconnectedStreams
    };
}

async function unblockTvIp(target) {
    const raw = String(target || '').trim().toLowerCase().replace(/^::ffff:/, '');
    if (!raw) {
        return { ok: false, success: false, removed: false, removedCount: 0, target: '', total: tvIpBlocklistCache.items.length };
    }

    const norm = normalizeBlocklistTarget(raw, raw.endsWith('/24'));
    const canonical = norm.ok ? norm.target : raw;

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const currentItems = await loadTvBlockedIps(true);

    const nextItems = [];
    let removedCount = 0;
    for (const item of currentItems) {
        if (item.expiresAt && new Date(item.expiresAt).getTime() <= now) continue;
        if (item.target === canonical || item.target === raw) {
            removedCount++;
            continue;
        }
        nextItems.push(item);
    }

    if (isDbConnected(SiteSetting)) {
        await SiteSetting.findOneAndUpdate(
            { key: SETTING_KEY_IP_BLOCKLIST },
            { $set: { value: { items: nextItems, updatedAt: nowIso } } },
            { upsert: true, returnDocument: 'after' }
        );
    }

    // Immediate RAM cache invalidation / rebuild
    rebuildTvIpBlocklistCache(nextItems, Date.now());
    publishFleetBus({
        kind: 'cache_invalidate',
        scope: 'ip_blocklist'
    });

    if (removedCount > 0) {
        broadcastAdminEvent(
            'ip_blocklist_updated',
            {
                action: 'unblocked',
                target: canonical,
                total: nextItems.length
            },
            {
                type: 'ip_unblocked',
                title: 'Đã gỡ chặn IP Smart TV',
                detail: canonical,
                level: 'success'
            }
        );
    }

    return {
        ok: true,
        success: true,
        removed: removedCount > 0,
        removedCount,
        target: canonical,
        total: nextItems.length
    };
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
function deletePresenceEntry(key) {
    if (!key || !presenceMap.has(key)) return false;
    const old = presenceMap.get(key);
    presenceMap.delete(key);
    if (old) {
        _presenceCounters.onlineTotal = Math.max(0, _presenceCounters.onlineTotal - 1);
        if (old.isGuest || !old.userId) {
            _presenceCounters.onlineGuest = Math.max(0, _presenceCounters.onlineGuest - 1);
        } else {
            _presenceCounters.onlineAuthed = Math.max(0, _presenceCounters.onlineAuthed - 1);
        }
        if (old.state === 'watching') {
            _presenceCounters.watchingCount = Math.max(0, _presenceCounters.watchingCount - 1);
        }
        if (old.tvId && tvIdToPresenceKey.get(old.tvId) === key) {
            tvIdToPresenceKey.delete(old.tvId);
        }
    }
    return true;
}

function setPresenceEntry(key, entry) {
    if (!key || !entry) return;
    if (presenceMap.has(key)) {
        deletePresenceEntry(key);
    }
    presenceMap.set(key, entry);
    _presenceCounters.onlineTotal++;
    if (entry.isGuest || !entry.userId) {
        _presenceCounters.onlineGuest++;
    } else {
        _presenceCounters.onlineAuthed++;
    }
    if (entry.state === 'watching') {
        _presenceCounters.watchingCount++;
    }
    if (entry.tvId) {
        tvIdToPresenceKey.set(entry.tvId, key);
    }
}

function evictOldestGuestPresence() {
    for (const [key, entry] of presenceMap.entries()) {
        if (!entry || entry.isGuest || !entry.userId) {
            deletePresenceEntry(key);
            return true;
        }
    }
    return false;
}

function pruneExpiredPresence(now = Date.now()) {
    let pruned = 0;
    for (const [key, entry] of presenceMap.entries()) {
        if (!entry || (now - entry.lastSeenAt > PRESENCE_TTL_MS)) {
            deletePresenceEntry(key);
            pruned++;
        }
    }
    return pruned;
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
        const staleRedisGuestKeys = [];
        if (guestKey && presenceMap.has(guestKey)) {
            deletePresenceEntry(guestKey);
            staleRedisGuestKeys.push(guestKey);
        } else if (guestKey) {
            staleRedisGuestKeys.push(guestKey);
        }
        if (mappedKey && mappedKey !== key && presenceMap.has(mappedKey)) {
            const prevEntry = presenceMap.get(mappedKey);
            if (prevEntry && prevEntry.isGuest) {
                deletePresenceEntry(mappedKey);
                staleRedisGuestKeys.push(mappedKey);
            }
        }
        if (staleRedisGuestKeys.length > 0) {
            removePresenceFromRedis(staleRedisGuestKeys);
        }
    } else if (!cleanSid && cleanTvId) {
        if (mappedKey && mappedKey !== key && presenceMap.has(mappedKey)) {
            const prevEntry = presenceMap.get(mappedKey);
            // Only replace if prior entry was guest or expired
            if (!prevEntry || prevEntry.isGuest || (now - prevEntry.lastSeenAt > PRESENCE_TTL_MS)) {
                deletePresenceEntry(mappedKey);
            }
        }
    }

    const cleanUserId = cleanSid
        ? (cleanStr(userId, 128) || existing?.userId || '')
        : '';
    const cleanUserEmail = cleanSid
        ? (cleanStr(userEmail, 160) || existing?.userEmail || '')
        : '';
    const isGuestEntry = !cleanUserId;

    // Protect authenticated TVs from unauthenticated guest heartbeat floods
    if (isGuestEntry && !presenceMap.has(key) && _presenceCounters.onlineGuest >= MAX_GUEST_PRESENCE_ENTRIES) {
        pruneExpiredPresence(now);
        if (_presenceCounters.onlineGuest >= MAX_GUEST_PRESENCE_ENTRIES) {
            if (!evictOldestGuestPresence()) {
                return null;
            }
        }
    }

    if (!presenceMap.has(key) && presenceMap.size >= MAX_PRESENCE_ENTRIES) {
        pruneExpiredPresence(now);
        if (presenceMap.size >= MAX_PRESENCE_ENTRIES) {
            const evictedGuest = evictOldestGuestPresence();
            if (!evictedGuest) {
                if (isGuestEntry) {
                    // Never evict authenticated TVs to make room for unauthenticated guests
                    return null;
                }
                const oldestKey = presenceMap.keys().next().value;
                if (oldestKey !== undefined) {
                    deletePresenceEntry(oldestKey);
                }
            }
        }
    }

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

    const watchingStartedAt = resolvedState === 'watching'
        ? (prevState === 'watching' && existing?.watchingStartedAt ? existing.watchingStartedAt : now)
        : 0;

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
        watchingStartedAt,
        isGuest: isGuestEntry,
        lastSeenAt: now,
        updatedAt: now,
        dirty: Boolean(cleanSid),
        _lastDirtyAt: cleanSid ? now : (existing?._lastDirtyAt || 0)
    };

    // Re-insert for LRU recency ordering + keep O(1) counters synced
    setPresenceEntry(key, entry);

    // Coalesced admin realtime presence_update (at most once per 1000ms)
    const cameOnline = !wasOnline;
    const authChanged = wasOnline && (prevIsGuest !== entry.isGuest || prevUserId !== entry.userId);
    const stateChanged = wasOnline && (prevState !== entry.state);
    const slugChanged = wasOnline && entry.state === 'watching' && (prevSlug !== entry.watchingSlug);

    syncPresenceToRedis(entry, Boolean(cameOnline || authChanged || stateChanged || slugChanged));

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

        schedulePresenceBroadcast(
            {
                action,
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

function getOnlineStats(forceRefresh = false) {
    const now = Date.now();
    // O(1) path within 1000ms window using live incremental counters + cached uniqueOnlineUsers
    if (!forceRefresh && _onlineStatsCache && (now - _onlineStatsCacheTs < PRESENCE_STATS_CACHE_MS)) {
        const onlineTotal = _presenceCounters.onlineTotal;
        const onlineAuthed = _presenceCounters.onlineAuthed;
        const onlineGuest = _presenceCounters.onlineGuest;
        const watchingTotal = _presenceCounters.watchingCount;
        return {
            onlineTotal,
            onlineAuthed,
            onlineGuest,
            watchingTotal,
            watchingCount: watchingTotal,
            uniqueOnlineUsers: Math.min(_onlineStatsCache.uniqueOnlineUsers, onlineAuthed),
            ttlMs: PRESENCE_TTL_MS
        };
    }

    // Lazy full recompute + expiry prune + drift self-healing at most once per 1000ms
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

    _presenceCounters.onlineTotal = onlineTotal;
    _presenceCounters.onlineAuthed = onlineAuthed;
    _presenceCounters.onlineGuest = onlineGuest;
    _presenceCounters.watchingCount = watchingTotal;

    const snapshot = {
        onlineTotal,
        onlineAuthed,
        onlineGuest,
        watchingTotal,
        watchingCount: watchingTotal,
        uniqueOnlineUsers: onlineUsers.size,
        ttlMs: PRESENCE_TTL_MS
    };
    _onlineStatsCache = snapshot;
    _onlineStatsCacheTs = now;
    return { ...snapshot };
}

function getPresenceEntry(sid, tvId) {
    const now = Date.now();
    const cleanSid = cleanStr(sid, 128);
    if (cleanSid && presenceMap.has(cleanSid)) {
        const entry = presenceMap.get(cleanSid);
        if (entry && (now - entry.lastSeenAt <= PRESENCE_TTL_MS)) {
            return entry;
        }
        deletePresenceEntry(cleanSid);
    }

    const cleanTvId = cleanStr(tvId, 128);
    if (cleanTvId) {
        const mappedKey = tvIdToPresenceKey.get(cleanTvId);
        if (mappedKey && presenceMap.has(mappedKey)) {
            const entry = presenceMap.get(mappedKey);
            if (entry && (now - entry.lastSeenAt <= PRESENCE_TTL_MS)) {
                return entry;
            }
            deletePresenceEntry(mappedKey);
            tvIdToPresenceKey.delete(cleanTvId);
        }
        const guestKey = `guest:${cleanTvId}`;
        if (presenceMap.has(guestKey)) {
            const entry = presenceMap.get(guestKey);
            if (entry && (now - entry.lastSeenAt <= PRESENCE_TTL_MS)) {
                return entry;
            }
            deletePresenceEntry(guestKey);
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
            deletePresenceEntry(key);
            continue;
        }
        if (entry.userId !== cleanUserId) continue;
        if (entry.state !== 'watching') continue;
        if (cleanExcludeTvId && entry.tvId && entry.tvId === cleanExcludeTvId) continue;
        seenDevices.add(entry.tvId || entry.sid || key);
    }

    return seenDevices.size;
}

async function resolveTvUserTierCachedInternal(userId) {
    const cleanId = cleanStr(userId, 128);
    if (!cleanId) return { isVip: false, isAdmin: false, vipPlan: '' };

    const now = Date.now();
    const cached = userTierCache.get(cleanId);
    if (cached && (now - cached.ts < USER_TIER_CACHE_TTL_MS)) {
        return { isVip: cached.isVip, isAdmin: cached.isAdmin, vipPlan: cached.vipPlan };
    }

    try {
        const [profile, subRes] = await Promise.all([
            getCachedTvUserProfile(cleanId),
            supabaseAdmin
                ? supabaseAdmin
                    .from('vip_subscriptions')
                    .select('plan, status, expires_at')
                    .eq('user_id', cleanId)
                    .eq('status', 'active')
                    .gt('expires_at', new Date(now).toISOString())
                    .order('expires_at', { ascending: false })
                    .limit(1)
                    .maybeSingle()
                    .then(({ data }) => data || null)
                    .catch(() => null)
                : Promise.resolve(null)
        ]);
        const role = String(profile?.role || '').trim().toLowerCase();
        const isAdmin = ['admin', 'superadmin', 'moderator'].includes(role);
        const activeSub = Boolean(
            subRes &&
            subRes.status === 'active' &&
            String(subRes.plan || 'VIP').toUpperCase() !== 'FREE' &&
            (!subRes.expires_at || new Date(subRes.expires_at).getTime() > now)
        );
        const info = {
            isVip: Boolean(isAdmin || activeSub),
            isAdmin,
            vipPlan: activeSub ? String(subRes.plan || 'VIP') : (isAdmin ? 'ADMIN' : 'FREE')
        };
        touchMapLru(userTierCache, cleanId, { ...info, ts: Date.now() }, MAX_USER_TIER_CACHE_ENTRIES);
        return info;
    } catch (_) {
        return { isVip: false, isAdmin: false, vipPlan: '' };
    }
}

async function getConcurrentStreamViolators(opts = {}) {
    const now = Date.now();
    pruneExpiredPresence(now);

    const policy = (opts && opts.policy) ? opts.policy : await getTvPolicy();
    const byUser = new Map(); // userId -> Map<deviceKey, entry>

    for (const [key, entry] of presenceMap.entries()) {
        if (!entry || entry.isGuest || !entry.userId) continue;
        if (entry.state !== 'watching') continue;
        let userDevices = byUser.get(entry.userId);
        if (!userDevices) {
            userDevices = new Map();
            byUser.set(entry.userId, userDevices);
        }
        const devKey = entry.tvId || entry.sid || key;
        const prev = userDevices.get(devKey);
        if (!prev || (entry.lastSeenAt > prev.lastSeenAt)) {
            userDevices.set(devKey, entry);
        }
    }

    const limitsMap = policy?.maxConcurrentStreams || DEFAULT_TV_POLICY.maxConcurrentStreams;
    const minPossibleLimit = Math.min(
        Number(limitsMap.free || 1),
        Number(limitsMap.vip || 2),
        Number(limitsMap.vip_year || 3),
        Number(limitsMap.admin || 10)
    );

    const candidates = [];
    for (const [userId, devMap] of byUser.entries()) {
        if (devMap.size > minPossibleLimit) {
            candidates.push({ userId, devices: Array.from(devMap.values()) });
        }
    }
    if (candidates.length === 0) return [];

    // Cap lookup burst to top 100 multi-screen watchers
    candidates.sort((a, b) => b.devices.length - a.devices.length);
    const capped = candidates.slice(0, 100);
    const violators = [];

    for (const cand of capped) {
        let tierInfo = { isVip: false, isAdmin: false, vipPlan: '' };
        if (typeof opts?.resolveTier === 'function') {
            try {
                tierInfo = (await opts.resolveTier(cand.userId)) || tierInfo;
            } catch (_) {}
        } else if (opts?.skipTierLookup !== true) {
            tierInfo = await resolveTvUserTierCachedInternal(cand.userId);
        }

        const limits = getUserTvLimits(tierInfo, policy);
        const allowedStreams = Number(limits.maxConcurrentStreams || 1);
        if (cand.devices.length <= allowedStreams) continue;

        const sortedDevices = cand.devices
            .slice()
            .sort((a, b) => (a.watchingStartedAt || a.lastSeenAt || 0) - (b.watchingStartedAt || b.lastSeenAt || 0));

        violators.push({
            userId: cand.userId,
            userEmail: sortedDevices.find((d) => d.userEmail)?.userEmail || '',
            tier: limits.tier,
            allowedStreams,
            watchingCount: sortedDevices.length,
            excessCount: sortedDevices.length - allowedStreams,
            devices: sortedDevices.map((d) => ({
                sid: d.sid || '',
                sessionId: d.sid || '',
                tvId: d.tvId || '',
                deviceName: d.deviceName || 'Smart TV',
                brand: d.brand || 'Unknown',
                model: d.model || '',
                platform: d.platform || 'web-tv',
                maskedIp: d.maskedIp || maskIp(d.ip),
                watchingSlug: d.watchingSlug || '',
                watchingTitle: d.watchingTitle || '',
                watchingStartedAt: d.watchingStartedAt || d.lastSeenAt || now,
                lastSeenAt: d.lastSeenAt || now
            }))
        });
    }

    violators.sort((a, b) => (b.excessCount - a.excessCount) || (b.watchingCount - a.watchingCount));
    return violators;
}

async function kickOldestWatchingSession(userId, excludeTvId = '', opts = {}) {
    const cleanUserId = cleanStr(userId, 128);
    if (!cleanUserId) {
        return { kicked: false, reason: 'missing_user_id', session: null, deliveredCount: 0 };
    }
    const cleanExcludeTvId = cleanStr(excludeTvId, 128);
    const cleanReason = stripHtmlAndControl(opts?.reason, 160) || 'concurrent_stream_limit';
    const shouldRevoke = opts?.revokeSession !== false;
    const now = Date.now();

    const watchingEntries = [];
    for (const [key, entry] of presenceMap.entries()) {
        if (!entry || (now - entry.lastSeenAt > PRESENCE_TTL_MS)) {
            deletePresenceEntry(key);
            continue;
        }
        if (entry.userId !== cleanUserId) continue;
        if (entry.state !== 'watching') continue;
        if (cleanExcludeTvId && entry.tvId && entry.tvId === cleanExcludeTvId) continue;
        watchingEntries.push(entry);
    }

    if (watchingEntries.length === 0) {
        return { kicked: false, reason: 'no_other_watching_session', session: null, deliveredCount: 0 };
    }

    watchingEntries.sort((a, b) => (a.watchingStartedAt || a.updatedAt || a.lastSeenAt || 0) - (b.watchingStartedAt || b.updatedAt || b.lastSeenAt || 0));
    const oldest = watchingEntries[0];

    let deliveredCount = 0;
    if (shouldRevoke && oldest.sid) {
        const revRes = await revokeSession(oldest.sid, {
            reason: cleanReason,
            adminId: cleanStr(opts?.adminId, 128) || 'system'
        });
        deliveredCount = Number(revRes?.deliveredCount || 0);
    } else {
        // Soft kick: clear watching state in presence + push SSE signal to stop playback
        const limitNum = Number(opts?.limit || 0);
        const cleanNewDeviceName = cleanStr(opts?.newDeviceName, 80);
        const softMessage = cleanNewDeviceName
            ? (limitNum > 0
                ? `Tài khoản đang phát phim trên ${cleanNewDeviceName} vượt giới hạn ${limitNum} Smart TV cùng lúc. Thiết bị này đã tạm dừng phát để nhường luồng.`
                : `Tài khoản đang phát phim trên ${cleanNewDeviceName} vượt giới hạn màn hình đồng thời. Thiết bị này đã tạm dừng phát.`)
            : (limitNum > 0
                ? `Tài khoản đang xem vượt quá giới hạn ${limitNum} Smart TV cùng lúc. Thiết bị này đã tạm dừng phát để nhường luồng cho TV mới.`
                : 'Tài khoản đang phát phim vượt quá số màn hình đồng thời cho phép. Thiết bị này đã tạm dừng phát.');
        const updatedEntry = {
            ...oldest,
            state: 'idle',
            watchingSlug: '',
            watchingTitle: '',
            watchingStartedAt: 0,
            updatedAt: now
        };
        setPresenceEntry(oldest.key, updatedEntry);
        if (!shouldRevoke) {
            syncPresenceToRedis(updatedEntry, true);
        }
        deliveredCount = pushToTvClients(
            { sid: oldest.sid, tvId: oldest.tvId },
            shouldRevoke ? 'session_revoked' : 'concurrent_stream_kicked',
            {
                sid: oldest.sid || '',
                tvId: oldest.tvId || '',
                reason: cleanReason,
                tier: cleanStr(opts?.tier, 32) || '',
                limit: limitNum > 0 ? limitNum : undefined,
                newDeviceName: cleanNewDeviceName,
                message: softMessage
            },
            shouldRevoke ? { closeAfterMs: 300 } : {}
        );
        if (shouldRevoke) {
            removePresenceBySidOrTvId(oldest.sid, oldest.tvId);
        }
        schedulePresenceBroadcast({
            action: shouldRevoke ? 'offline' : 'idle',
            tvId: oldest.tvId || '',
            sid: oldest.sid || ''
        });
    }

    return {
        kicked: true,
        reason: cleanReason,
        session: {
            sid: oldest.sid || '',
            sessionId: oldest.sid || '',
            tvId: oldest.tvId || '',
            deviceName: oldest.deviceName || 'Smart TV',
            brand: oldest.brand || 'Unknown',
            watchingSlug: oldest.watchingSlug || '',
            watchingTitle: oldest.watchingTitle || ''
        },
        deliveredCount
    };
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
let _presenceFlushTimer = setInterval(() => {
    flushDirtyPresenceToDb().catch(() => {});
}, FLUSH_INTERVAL_MS);
if (typeof _presenceFlushTimer.unref === 'function') {
    _presenceFlushTimer.unref();
}

// ==========================================
// BANNED DEVICE CACHE & LOOKUP
// ==========================================
async function refreshBannedCache() {
    if (!isDbConnected(TvBannedDevice)) {
        return { tvCount: bannedByTvId.size, hwCount: bannedByHwId.size, skipped: true };
    }
    if (bannedRefreshPromise) return bannedRefreshPromise;

    bannedRefreshPromise = (async () => {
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
function invalidateSessionCache(sessionId, _opts = {}) {
    const cleanSid = cleanStr(sessionId, 128);
    if (!cleanSid) return;
    sessionCheckCache.delete(cleanSid);
    if (!_opts || _opts._fromRedis !== true) {
        publishFleetBus({ kind: 'cache_invalidate', scope: 'session', sid: cleanSid });
    }
}

function invalidateUserTvCache(userId, _opts = {}) {
    const cleanUserId = cleanStr(userId, 128);
    if (!cleanUserId) return;
    userProfileCache.delete(cleanUserId);
    userTierCache.delete(cleanUserId);
    for (const [sid, entry] of sessionCheckCache.entries()) {
        if (entry && entry.userId === cleanUserId) {
            sessionCheckCache.delete(sid);
        }
    }
    if (!_opts || _opts._fromRedis !== true) {
        publishFleetBus({ kind: 'cache_invalidate', scope: 'user', userId: cleanUserId });
    }
}

function invalidateDeviceSessionCaches(tvId, hardwareId, _opts = {}) {
    const cleanTvId = cleanStr(tvId, 128);
    const cleanHwId = cleanStr(hardwareId, 128);
    if (!cleanTvId && !cleanHwId) return;
    for (const [sid, entry] of sessionCheckCache.entries()) {
        if (!entry) continue;
        if ((cleanTvId && entry.tvId === cleanTvId) || (cleanHwId && entry.hardwareId === cleanHwId)) {
            sessionCheckCache.delete(sid);
        }
    }
    if (!_opts || _opts._fromRedis !== true) {
        publishFleetBus({ kind: 'cache_invalidate', scope: 'device', tvId: cleanTvId, hardwareId: cleanHwId });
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
function registerConfigUpdatedHook(fn) {
    if (typeof fn !== 'function') return () => {};
    configUpdatedHooks.add(fn);
    return () => {
        configUpdatedHooks.delete(fn);
    };
}

function notifyConfigUpdatedHooks(kind, payload) {
    for (const fn of Array.from(configUpdatedHooks)) {
        try {
            fn(kind, payload);
        } catch (err) {
            console.warn('[tvFleet] configUpdatedHook warn:', err?.message || err);
        }
    }
}

function mergeTvPolicy(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const reg = (src.maxRegisteredTvs && typeof src.maxRegisteredTvs === 'object') ? src.maxRegisteredTvs : {};
    const streams = (src.maxConcurrentStreams && typeof src.maxConcurrentStreams === 'object') ? src.maxConcurrentStreams : {};

    const limitMode = VALID_LIMIT_MODES.has(src.limitMode) ? src.limitMode : DEFAULT_TV_POLICY.limitMode;
    const concurrentStreamAction = VALID_CONCURRENT_STREAM_ACTIONS.has(src.concurrentStreamAction)
        ? src.concurrentStreamAction
        : DEFAULT_TV_POLICY.concurrentStreamAction;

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
        qrRatePer10mAlert: clampInt(src.qrRatePer10mAlert, DEFAULT_TV_POLICY.qrRatePer10mAlert, 1, 1000),
        qrCreateLimitPer5mPerTv: clampInt(src.qrCreateLimitPer5mPerTv, DEFAULT_TV_POLICY.qrCreateLimitPer5mPerTv, 2, 60),
        qrCreateLimitPer5mPerIp: clampInt(src.qrCreateLimitPer5mPerIp, DEFAULT_TV_POLICY.qrCreateLimitPer5mPerIp, 5, 200),
        concurrentStreamAction
    };
}

function sanitizeTvNotifications(rawList) {
    if (!Array.isArray(rawList)) return [];
    const out = [];
    const seenIds = new Set();

    for (const item of rawList) {
        if (out.length >= MAX_TV_NOTIFICATIONS) break;
        if (!item || typeof item !== 'object') continue;

        const title = stripHtmlAndControl(item.title, 120);
        const body = stripHtmlAndControl(item.body, 400);
        if (!title && !body) continue;

        let id = String(item.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
        if (!id || seenIds.has(id)) {
            id = `notif_${crypto.randomBytes(4).toString('hex')}`;
        }
        seenIds.add(id);

        let rawLevel = String(item.level || 'info').trim().toLowerCase();
        if (rawLevel === 'danger' || rawLevel === 'critical') rawLevel = 'urgent';
        const level = VALID_NOTIFICATION_LEVELS.has(rawLevel) ? rawLevel : 'info';

        let createdAt = new Date().toISOString();
        if (item.createdAt) {
            const parsedCreated = new Date(item.createdAt);
            if (!Number.isNaN(parsedCreated.getTime())) {
                createdAt = parsedCreated.toISOString();
            }
        }

        let expiresAt = null;
        if (item.expiresAt) {
            const parsedExp = new Date(item.expiresAt);
            if (!Number.isNaN(parsedExp.getTime())) {
                expiresAt = parsedExp.toISOString();
            }
        }

        const rawRoute = String(item.actionRoute || '').trim().toLowerCase();
        const actionRoute = VALID_NOTIFICATION_ROUTES.has(rawRoute) ? rawRoute : '';

        out.push({
            id,
            title: title || 'Thông báo từ APhim TV',
            body,
            level,
            createdAt,
            expiresAt,
            actionRoute
        });
    }

    return out;
}

function filterActiveTvNotifications(list, nowMs = Date.now()) {
    const clean = sanitizeTvNotifications(list);
    return clean.filter((item) => {
        if (!item.expiresAt) return true;
        const expMs = Date.parse(item.expiresAt);
        return Number.isNaN(expMs) || expMs > nowMs;
    });
}

function mergeTvRemoteConfig(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const ticker = (src.broadcastTicker && typeof src.broadcastTicker === 'object') ? src.broadcastTicker : {};
    let rawLevel = String(ticker.level || DEFAULT_TV_REMOTE_CONFIG.broadcastTicker.level).trim().toLowerCase();
    if (rawLevel === 'danger') rawLevel = 'urgent';
    const level = VALID_TICKER_LEVELS.has(rawLevel) ? rawLevel : DEFAULT_TV_REMOTE_CONFIG.broadcastTicker.level;

    let expiresAt = null;
    if (ticker.expiresAt) {
        const d = new Date(ticker.expiresAt);
        if (!Number.isNaN(d.getTime())) {
            expiresAt = d.toISOString();
        }
    }

    let apkDownloadUrl = '';
    if (typeof src.apkDownloadUrl === 'string' && src.apkDownloadUrl.trim()) {
        const apkCheck = validateSafeApkUrl(src.apkDownloadUrl);
        if (apkCheck.ok) {
            apkDownloadUrl = apkCheck.url;
        }
    }

    let apkSha256 = '';
    if (typeof src.apkSha256 === 'string' && src.apkSha256.trim()) {
        const cleanSha = src.apkSha256.trim().toLowerCase();
        if (/^[a-f0-9]{64}$/.test(cleanSha)) {
            apkSha256 = cleanSha;
        }
    }

    let tvWebOrigin = '';
    if (typeof src.tvWebOrigin === 'string' && src.tvWebOrigin.trim()) {
        const originCheck = validateSafeHttpsOrigin(src.tvWebOrigin);
        if (originCheck.ok) {
            tvWebOrigin = originCheck.origin;
        }
    }

    const rawTabs = (src.taiAppEnabledTabs && typeof src.taiAppEnabledTabs === 'object')
        ? src.taiAppEnabledTabs
        : {};
    const taiAppEnabledTabs = {
        androidTv: rawTabs.androidTv !== undefined ? Boolean(rawTabs.androidTv) : DEFAULT_TV_REMOTE_CONFIG.taiAppEnabledTabs.androidTv,
        smartTv: rawTabs.smartTv !== undefined ? Boolean(rawTabs.smartTv) : DEFAULT_TV_REMOTE_CONFIG.taiAppEnabledTabs.smartTv,
        ios: rawTabs.ios !== undefined ? Boolean(rawTabs.ios) : DEFAULT_TV_REMOTE_CONFIG.taiAppEnabledTabs.ios,
        androidPhone: rawTabs.androidPhone !== undefined ? Boolean(rawTabs.androidPhone) : DEFAULT_TV_REMOTE_CONFIG.taiAppEnabledTabs.androidPhone
    };

    const tvHeroMode = VALID_TV_HERO_MODES.has(src.tvHeroMode)
        ? src.tvHeroMode
        : DEFAULT_TV_REMOTE_CONFIG.tvHeroMode;

    const notifications = sanitizeTvNotifications(src.notifications);

    return {
        configVersion: clampInt(src.configVersion, DEFAULT_TV_REMOTE_CONFIG.configVersion, 1, 999999999),
        minAppBuild: clampInt(src.minAppBuild, DEFAULT_TV_REMOTE_CONFIG.minAppBuild, 1, 999999),
        latestAppBuild: clampInt(src.latestAppBuild, DEFAULT_TV_REMOTE_CONFIG.latestAppBuild, 0, 999999),
        latestAppVersion: stripHtmlAndControl(src.latestAppVersion, 32) || DEFAULT_TV_REMOTE_CONFIG.latestAppVersion,
        webBuildVersion: stripHtmlAndControl(src.webBuildVersion, 48),
        forceUpdate: Boolean(src.forceUpdate),
        apkDownloadUrl,
        apkSha256,
        apkSizeMb: stripHtmlAndControl(src.apkSizeMb, 24),
        downloaderCode: stripHtmlAndControl(src.downloaderCode, 32),
        releaseNotes: stripHtmlAndControl(src.releaseNotes, 2000, { allowNewlines: true }),
        maintenanceMode: Boolean(src.maintenanceMode),
        maintenanceMessage: stripHtmlAndControl(src.maintenanceMessage, 500, { allowNewlines: true }),
        broadcastTicker: {
            enabled: Boolean(ticker.enabled),
            text: stripHtmlAndControl(ticker.text, 280),
            level,
            expiresAt
        },
        notifications,
        activationCodeEnabled: Boolean(src.activationCodeEnabled),
        pausePairing: Boolean(src.pausePairing),
        pauseTvLogin: Boolean(src.pauseTvLogin),
        pauseTaiAppDownload: Boolean(src.pauseTaiAppDownload),
        disableGuestTv: Boolean(src.disableGuestTv),
        pauseTvEnrichment: Boolean(src.pauseTvEnrichment),
        blockCountryMismatchPair: Boolean(src.blockCountryMismatchPair),
        taiAppBanner: stripHtmlAndControl(src.taiAppBanner, 240),
        taiAppEnabledTabs,
        tvHeroMode,
        tvWebOrigin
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
        { upsert: true, returnDocument: 'after' }
    );

    policyCache = { value: merged, ts: Date.now() };
    notifyConfigUpdatedHooks('policy', merged);
    publishFleetBus({ kind: 'cache_invalidate', scope: 'policy', value: merged });

    broadcastAdminEvent(
        'policy_updated',
        { policy: merged },
        {
            type: 'policy_updated',
            title: 'Cập nhật chính sách giới hạn TV',
            detail: `Chế độ ${merged.limitMode} · Luồng ${merged.concurrentStreamAction} · Free ${merged.maxRegisteredTvs.free} TV · VIP ${merged.maxRegisteredTvs.vip} TV · VIP Năm ${merged.maxRegisteredTvs.vip_year} TV`,
            userEmail: cleanStr(adminInfo?.adminEmail || adminInfo?.email || '', 160),
            level: 'info'
        }
    );

    return merged;
}

const getTvPolicyConfig = getTvPolicy;
const updateTvPolicyConfig = updateTvPolicy;

function refreshRemoteConfigFromDb(forceNewQuery = false) {
    if (!forceNewQuery && remoteConfigInflight) return remoteConfigInflight;
    if (!isDbConnected(SiteSetting)) {
        return Promise.resolve(remoteConfigCache.value || mergeTvRemoteConfig({}));
    }
    const promise = (async () => {
        try {
            const doc = await SiteSetting.findOne({ key: SETTING_KEY_REMOTE }).maxTimeMS(2500).lean();
            const merged = mergeTvRemoteConfig(doc?.value);
            remoteConfigCache = { value: merged, ts: Date.now() };
            return merged;
        } catch (err) {
            console.warn('[tvFleet] getTvRemoteConfig warn:', err.message);
            return remoteConfigCache.value || mergeTvRemoteConfig({});
        } finally {
            if (remoteConfigInflight === promise) {
                remoteConfigInflight = null;
            }
        }
    })();
    remoteConfigInflight = promise;
    return promise;
}

function getCachedTvRemoteConfig() {
    const now = Date.now();
    if (remoteConfigCache.value) {
        if (now - remoteConfigCache.ts >= CONFIG_CACHE_TTL_MS && isDbConnected(SiteSetting) && !remoteConfigInflight) {
            refreshRemoteConfigFromDb(false).catch(() => {});
        }
        return remoteConfigCache.value;
    }
    if (isDbConnected(SiteSetting) && !remoteConfigInflight) {
        refreshRemoteConfigFromDb(false).catch(() => {});
    }
    return null;
}

async function getTvRemoteConfig(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && remoteConfigCache.value) {
        // SWR + Single-Flight: đã có cache trong RAM -> trả về tức thì (~0ms) kể cả khi quá 60s,
        // đồng thời âm thầm refresh nền bằng đúng 1 promise duy nhất chống Cache Stampede
        if (now - remoteConfigCache.ts >= CONFIG_CACHE_TTL_MS && isDbConnected(SiteSetting) && !remoteConfigInflight) {
            refreshRemoteConfigFromDb(false).catch(() => {});
        }
        return remoteConfigCache.value;
    }

    if (!isDbConnected(SiteSetting)) {
        return remoteConfigCache.value || mergeTvRemoteConfig({});
    }

    // Chỉ await MongoDB khi forceRefresh hoặc khi RAM cache hoàn toàn trống lần đầu (Single-Flight)
    return refreshRemoteConfigFromDb(Boolean(forceRefresh));
}

async function updateTvRemoteConfig(partial = {}, adminInfo = {}) {
    const current = await getTvRemoteConfig(true);
    const input = (partial && typeof partial === 'object') ? { ...partial } : {};

    // Strict input validation for security-sensitive fields before saving
    if (input.apkDownloadUrl !== undefined) {
        const rawUrl = String(input.apkDownloadUrl || '').trim();
        if (rawUrl) {
            const apkValidation = validateSafeApkUrl(rawUrl);
            if (!apkValidation.ok) {
                const err = new Error(apkValidation.error);
                err.statusCode = 400;
                err.code = 'INVALID_APK_URL';
                throw err;
            }
            input.apkDownloadUrl = apkValidation.url;
        } else {
            input.apkDownloadUrl = '';
        }
    }

    if (input.apkSha256 !== undefined) {
        const rawSha = String(input.apkSha256 || '').trim().toLowerCase();
        if (rawSha && !/^[a-f0-9]{64}$/.test(rawSha)) {
            const err = new Error('apkSha256 phải là chuỗi hex SHA-256 hợp lệ gồm đúng 64 ký tự.');
            err.statusCode = 400;
            err.code = 'INVALID_APK_SHA256';
            throw err;
        }
        input.apkSha256 = rawSha;
    }

    if (input.tvWebOrigin !== undefined) {
        const rawOrigin = String(input.tvWebOrigin || '').trim();
        if (rawOrigin) {
            const originCheck = validateSafeHttpsOrigin(rawOrigin);
            if (!originCheck.ok) {
                const err = new Error(originCheck.error);
                err.statusCode = 400;
                err.code = 'INVALID_TV_WEB_ORIGIN';
                throw err;
            }
            input.tvWebOrigin = originCheck.origin;
        } else {
            input.tvWebOrigin = '';
        }
    }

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
        },
        notifications: Array.isArray(input.notifications)
            ? sanitizeTvNotifications(input.notifications)
            : (Array.isArray(current.notifications) ? current.notifications : []),
        taiAppEnabledTabs: {
            ...current.taiAppEnabledTabs,
            ...(input.taiAppEnabledTabs && typeof input.taiAppEnabledTabs === 'object' ? input.taiAppEnabledTabs : {})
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
        { upsert: true, returnDocument: 'after' }
    );

    remoteConfigCache = { value: merged, ts: Date.now() };
    notifyConfigUpdatedHooks('remote', merged);
    publishFleetBus({ kind: 'cache_invalidate', scope: 'remote', value: merged });

    const deliveredCount = pushToTvClients(
        { broadcastAll: true },
        'config_updated',
        {
            configVersion: merged.configVersion,
            remote: merged
        }
    );

    const prev = current || DEFAULT_TV_REMOTE_CONFIG;
    let closedGuestStreams = 0;
    if (prev.disableGuestTv !== true && merged.disableGuestTv === true) {
        const closedRes = closeGuestTvStreams('guest_tv_disabled');
        closedGuestStreams = Number(closedRes?.closedStreams || 0);
    }

    const KILL_SWITCH_LABELS = [
        ['maintenanceMode', 'Chế độ bảo trì Smart TV'],
        ['forceUpdate', `Ép cập nhật bắt buộc (≥ build #${merged.minAppBuild})`],
        ['pausePairing', 'Tạm dừng ghép nối QR'],
        ['pauseTvLogin', 'Tạm dừng đăng nhập mật khẩu TV'],
        ['pauseTaiAppDownload', 'Tạm ẩn nút tải APK trên /tai-app'],
        ['disableGuestTv', 'Tắt chế độ Khách không đăng nhập'],
        ['pauseTvEnrichment', 'Tiết kiệm tải — tắt tra TMDB/Wiki'],
        ['blockCountryMismatchPair', 'Chặn cứng ghép QR khác quốc gia']
    ];

    const changedSwitches = [];
    for (const [key, label] of KILL_SWITCH_LABELS) {
        if (Boolean(prev[key]) !== Boolean(merged[key])) {
            changedSwitches.push({
                key,
                label,
                enabled: Boolean(merged[key])
            });
        }
    }

    const prevTicker = (prev && prev.broadcastTicker && typeof prev.broadcastTicker === 'object') ? prev.broadcastTicker : {};
    const nextTicker = (merged && merged.broadcastTicker && typeof merged.broadcastTicker === 'object') ? merged.broadcastTicker : {};
    const tickerChanged =
        Boolean(prevTicker.enabled) !== Boolean(nextTicker.enabled) ||
        String(prevTicker.text || '') !== String(nextTicker.text || '') ||
        String(prevTicker.level || 'info') !== String(nextTicker.level || 'info') ||
        String(prevTicker.expiresAt || '') !== String(nextTicker.expiresAt || '');

    let detail = `Phiên bản v${merged.configVersion} — đã đồng bộ tức thì tới ${deliveredCount} Smart TV đang mở`;
    if (changedSwitches.length > 0) {
        const parts = changedSwitches.map((s) => `${s.enabled ? 'BẬT' : 'TẮT'} ${s.label}`);
        const tickerSuffix = tickerChanged
            ? (nextTicker.enabled ? '; bật thanh thông báo TV' : '; tắt thanh thông báo TV')
            : '';
        const guestSuffix = closedGuestStreams > 0 ? ` (đã ngắt ${closedGuestStreams} luồng khách)` : '';
        detail = `Đã ${parts.join(', ')}${tickerSuffix}${guestSuffix} — đồng bộ tới ${deliveredCount} TV`;
    } else if (tickerChanged) {
        detail = merged.broadcastTicker.enabled
            ? `Phát thông báo (${merged.broadcastTicker.level}): "${merged.broadcastTicker.text.slice(0, 80)}" — tới ${deliveredCount} TV`
            : `Đã tắt thanh thông báo TV — đồng bộ tới ${deliveredCount} TV`;
    }

    const hasWarningSwitchEnabled = changedSwitches.some((s) => s.enabled && s.key !== 'pauseTvEnrichment');
    const eventLevel = (merged.maintenanceMode || hasWarningSwitchEnabled) ? 'warning' : 'success';

    broadcastAdminEvent(
        'config_updated',
        {
            configVersion: merged.configVersion,
            remote: merged,
            deliveredCount,
            closedGuestStreams
        },
        {
            type: 'config_updated',
            title: 'Đồng bộ cấu hình TV tức thì',
            detail,
            userEmail: cleanStr(adminInfo?.adminEmail || adminInfo?.email || '', 160),
            level: eventLevel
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
        limitMode: safePolicy.limitMode || DEFAULT_TV_POLICY.limitMode,
        concurrentStreamAction: safePolicy.concurrentStreamAction || DEFAULT_TV_POLICY.concurrentStreamAction
    };
}

async function enforceDeviceLimitOnLogin({
    userId = '',
    isVip = false,
    isAdmin = false,
    vipPlan = '',
    currentTvId = '',
    newDeviceName = ''
} = {}) {
    const cleanUserId = cleanStr(userId, 128);
    const cleanCurrentTvId = cleanStr(currentTvId, 128);
    const cleanNewDeviceName = stripHtmlAndControl(newDeviceName, 80);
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
                const fifoMessage = cleanNewDeviceName
                    ? `Tài khoản vừa đăng nhập trên ${cleanNewDeviceName}. Thiết bị này đã tự động đăng xuất theo giới hạn gói (${limit} TV).`
                    : `Tài khoản vừa đăng nhập trên Smart TV mới. Thiết bị này đã tự động đăng xuất theo giới hạn gói (${limit} TV).`;
                await TvDeviceSession.updateMany(
                    { session_id: { $in: kickIds }, revoked: false },
                    {
                        $set: {
                            revoked: true,
                            revoked_at: now,
                            revoked_reason: 'device_limit_fifo',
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
                        {
                            sid: s.session_id,
                            tvId: s.tv_id || '',
                            reason: 'device_limit_fifo',
                            tier,
                            limit,
                            newDeviceName: cleanNewDeviceName,
                            message: fifoMessage
                        },
                        { closeAfterMs: 350 }
                    );
                }
                const stats = getOnlineStats();
                broadcastAdminEvent(
                    'session_revoked',
                    {
                        userId: cleanUserId,
                        sessionIds: kickIds,
                        reason: 'device_limit_fifo',
                        tier,
                        limit,
                        stats,
                        onlineStats: stats,
                        sseStats: getSseStats()
                    },
                    {
                        type: 'session_revoked',
                        title: 'Tự động ngắt TV cũ (FIFO) do vượt giới hạn gói',
                        detail: `Ngắt ${kickIds.length} thiết bị cũ (gói ${tier}: tối đa ${limit} TV) để nhường chỗ cho ${cleanNewDeviceName || 'TV mới'}`,
                        level: 'warning'
                    }
                );
                if (presenceRemoved) {
                    schedulePresenceBroadcast({ action: 'offline' });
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
// REVOKE, BAN & PANIC / BULK FLEET OPERATIONS
// ==========================================
function removePresenceBySidOrTvId(sid, tvId, _opts = {}) {
    const cleanSid = cleanStr(sid, 128);
    const cleanTvId = cleanStr(tvId, 128);
    let removed = false;
    const removedKeys = [];
    if (cleanSid && presenceMap.has(cleanSid)) {
        if (deletePresenceEntry(cleanSid)) {
            removed = true;
            removedKeys.push(cleanSid);
        }
    }
    if (cleanTvId) {
        const mapped = tvIdToPresenceKey.get(cleanTvId);
        if (mapped) {
            if (deletePresenceEntry(mapped)) {
                removed = true;
                removedKeys.push(mapped);
            }
            tvIdToPresenceKey.delete(cleanTvId);
        }
        const guestKey = `guest:${cleanTvId}`;
        if (deletePresenceEntry(guestKey)) {
            removed = true;
            removedKeys.push(guestKey);
        }
    }
    if (!_opts || _opts._fromRedis !== true) {
        if (cleanSid) removedKeys.push(cleanSid);
        if (cleanTvId) removedKeys.push(`guest:${cleanTvId}`);
        removePresenceFromRedis(removedKeys);
        if (removed || cleanSid || cleanTvId) {
            publishFleetBus({
                kind: 'presence_remove',
                sid: cleanSid,
                tvId: cleanTvId,
                closeStream: false
            });
        }
    }
    return removed;
}

async function revokeSession(sessionId, { reason = 'admin_revoke', adminId = '' } = {}) {
    const cleanSid = cleanStr(sessionId, 128);
    if (!cleanSid) return { success: false, revoked: false, session: null, deliveredCount: 0 };

    const now = new Date();
    const cleanReason = stripHtmlAndControl(reason, 160) || 'admin_revoke';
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
        { returnDocument: 'after' }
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
        schedulePresenceBroadcast({ action: 'offline', sid: cleanSid, tvId: doc?.tv_id || '' });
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
    const cleanReason = stripHtmlAndControl(reason, 160) || 'admin_revoke_all';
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
        schedulePresenceBroadcast({ action: 'offline', userId: cleanUserId });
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
    const cleanReason = stripHtmlAndControl(reason, 160) || 'device_revoke';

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
        schedulePresenceBroadcast({ action: 'offline', tvId: cleanTvId });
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
    const cleanReason = stripHtmlAndControl(reason, 300) || 'Vi phạm điều khoản sử dụng Smart TV';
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
        { returnDocument: 'after' }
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
    publishFleetBus({ kind: 'cache_invalidate', scope: 'banned' });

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
        schedulePresenceBroadcast({ action: 'offline', tvId: cleanTvId });
    }

    return {
        ...banDoc,
        success: true,
        ban: banDoc,
        revokedCount,
        deliveredCount
    };
}

// ==========================================
// TIER 1 & 2 PANIC / BULK FLEET OPERATIONS
// ==========================================
async function revokeAllFleetSessions({
    reason = 'admin_panic_revoke_all',
    adminId = '',
    adminEmail = ''
} = {}) {
    const now = new Date();
    const cleanReason = stripHtmlAndControl(reason, 160) || 'admin_panic_revoke_all';
    const cleanAdminId = cleanStr(adminId, 128);
    const cleanAdminEmail = cleanStr(adminEmail, 160);

    let revokedCount = 0;
    if (isDbConnected(TvDeviceSession)) {
        const result = await TvDeviceSession.updateMany(
            { revoked: false },
            {
                $set: {
                    revoked: true,
                    revoked_at: now,
                    revoked_reason: cleanReason,
                    revoked_by: cleanAdminId || cleanAdminEmail || 'admin'
                }
            },
            { maxTimeMS: 5000 }
        );
        revokedCount = Number(result?.modifiedCount ?? result?.nModified ?? 0);
    }

    // Clear all session check cache entries immediately (local + cross-node via Redis)
    sessionCheckCache.clear();

    // Remove all authenticated entries from presenceMap + Redis
    const removedAuthedKeys = [];
    for (const [key, entry] of Array.from(presenceMap.entries())) {
        if (!entry || !entry.isGuest || entry.sid) {
            deletePresenceEntry(key);
            removedAuthedKeys.push(key);
        }
    }
    if (removedAuthedKeys.length > 0) {
        removePresenceFromRedis(removedAuthedKeys);
    }
    publishFleetBus({
        kind: 'cache_invalidate',
        scope: 'all_sessions',
        reason: cleanReason
    });

    // Broadcast session_revoked ONLY to authenticated TV SSE clients across all nodes & close them cleanly
    const deliveredCount = pushToTvClients(
        { broadcastAll: true },
        'session_revoked',
        {
            globalRevoke: true,
            reason: cleanReason,
            revokedAt: now.toISOString()
        },
        { onlyAuthed: true, closeAfterMs: 300 }
    );

    // Close all authenticated TV SSE sockets cleanly after brief flush window
    const authedClients = [];
    for (const client of Array.from(tvStreamClients)) {
        if (client && (!client.isGuest || client.sid || client.userId)) {
            client._replaced = true;
            removeTvClientFromIndices(client);
            authedClients.push(client);
        }
    }
    if (authedClients.length > 0) {
        const closeTimer = setTimeout(() => {
            for (const client of authedClients) {
                try { client.res?.end?.(); } catch (_) {}
            }
        }, 300);
        if (typeof closeTimer.unref === 'function') closeTimer.unref();
    }

    const stats = getOnlineStats(true);
    const sseStats = getSseStats();
    broadcastAdminEvent(
        'session_revoked',
        {
            globalRevoke: true,
            revokedCount,
            deliveredCount,
            closedAuthedStreams: authedClients.length,
            reason: cleanReason,
            stats,
            onlineStats: stats,
            sseStats
        },
        {
            type: 'session_revoked',
            title: 'Thu hồi khẩn cấp toàn bộ phiên Smart TV',
            detail: `Đã thu hồi ${revokedCount} phiên — đẩy lệnh tới ${deliveredCount} TV`,
            userEmail: cleanAdminEmail,
            level: 'danger'
        }
    );
    schedulePresenceBroadcast({ action: 'offline', globalRevoke: true });

    return {
        ok: true,
        success: true,
        revokedCount,
        deliveredCount,
        closedAuthedStreams: authedClients.length
    };
}

async function cancelAllLivePairSessions({
    reason = 'admin_cancel_all_pairs',
    adminId = '',
    adminEmail = ''
} = {}) {
    const now = new Date();
    const cleanReason = stripHtmlAndControl(reason, 160) || 'admin_cancel_all_pairs';
    const cleanAdminId = cleanStr(adminId, 128);
    const cleanAdminEmail = cleanStr(adminEmail, 160);

    const affectedTvSet = new Set();
    let cancelledCount = 0;
    let auditUpdatedCount = 0;

    if (isDbConnected(TvPairSession)) {
        const liveSessions = await TvPairSession.find({}, { tv_id: 1 })
            .limit(10000)
            .maxTimeMS(5000)
            .lean();
        for (const s of liveSessions || []) {
            const tid = cleanStr(s?.tv_id, 128);
            if (tid) affectedTvSet.add(tid);
        }
        const delRes = await TvPairSession.deleteMany({}, { maxTimeMS: 5000 });
        cancelledCount = Number(delRes?.deletedCount ?? (liveSessions ? liveSessions.length : 0));
    }

    if (isDbConnected(TvPairAuditLog)) {
        const pendingAudits = await TvPairAuditLog.find(
            { final_status: { $in: ['pending', 'scanned'] } },
            { tv_id: 1 }
        ).limit(10000).maxTimeMS(5000).lean();
        for (const a of pendingAudits || []) {
            const tid = cleanStr(a?.tv_id, 128);
            if (tid) affectedTvSet.add(tid);
        }
        const auditRes = await TvPairAuditLog.updateMany(
            { final_status: { $in: ['pending', 'scanned'] } },
            {
                $set: {
                    final_status: 'cancelled',
                    rejected_at: now,
                    audit_expire_at: new Date(now.getTime() + (cleanAdminId ? PAIR_AUDIT_TTL_LONG_MS : PAIR_AUDIT_TTL_SHORT_MS))
                },
                $addToSet: {
                    risk_flags: 'admin_cancelled'
                }
            },
            { maxTimeMS: 5000 }
        );
        auditUpdatedCount = Number(auditRes?.modifiedCount ?? auditRes?.nModified ?? 0);
    }

    const affectedTvIds = Array.from(affectedTvSet);
    const deliveredCount = affectedTvIds.length > 0
        ? pushToTvClients(
            { tvIds: affectedTvIds },
            'pair_cancelled',
            {
                status: 'cancelled',
                reason: cleanReason,
                cancelledAll: true,
                cancelledAt: now.toISOString()
            }
        )
        : 0;

    broadcastAdminEvent(
        'pair_event',
        {
            action: 'cancelled_all',
            cancelledCount,
            auditUpdatedCount,
            deliveredCount,
            reason: cleanReason
        },
        {
            type: 'pair_cancelled',
            title: 'Hủy khẩn cấp toàn bộ mã QR đang chờ',
            detail: `Đã hủy ${cancelledCount} phiên QR sống · cập nhật ${auditUpdatedCount} log · thông báo ${deliveredCount} TV`,
            userEmail: cleanAdminEmail,
            level: 'warning'
        }
    );

    return {
        ok: true,
        success: true,
        cancelledCount,
        auditUpdatedCount,
        deliveredCount
    };
}

async function bulkRevokeSessions(sessionIds = [], opts = {}) {
    const cleanIds = Array.from(new Set(
        (Array.isArray(sessionIds) ? sessionIds : [sessionIds])
            .map((id) => cleanStr(id, 128))
            .filter(Boolean)
    )).slice(0, 500);

    if (cleanIds.length === 0) {
        return { ok: true, success: true, requested: 0, revokedCount: 0, deliveredCount: 0, sessionIds: [] };
    }

    const now = new Date();
    const cleanReason = stripHtmlAndControl(opts?.reason, 160) || 'admin_bulk_revoke';
    const cleanAdminId = cleanStr(opts?.adminId, 128);
    const cleanAdminEmail = cleanStr(opts?.adminEmail, 160);

    let activeDocs = [];
    let revokedCount = 0;
    if (isDbConnected(TvDeviceSession)) {
        activeDocs = await TvDeviceSession.find({ session_id: { $in: cleanIds }, revoked: false })
            .select('session_id tv_id')
            .maxTimeMS(5000)
            .lean();

        const res = await TvDeviceSession.updateMany(
            { session_id: { $in: cleanIds }, revoked: false },
            {
                $set: {
                    revoked: true,
                    revoked_at: now,
                    revoked_reason: cleanReason,
                    revoked_by: cleanAdminId || cleanAdminEmail || 'admin'
                }
            },
            { maxTimeMS: 5000 }
        );
        revokedCount = Number(res?.modifiedCount ?? res?.nModified ?? activeDocs.length);
    }

    let presenceRemoved = false;
    const tvIds = [];
    for (const sid of cleanIds) {
        invalidateSessionCache(sid);
        if (removePresenceBySidOrTvId(sid, '')) presenceRemoved = true;
    }
    for (const doc of activeDocs) {
        const tid = cleanStr(doc?.tv_id, 128);
        if (tid) {
            tvIds.push(tid);
            if (removePresenceBySidOrTvId(doc.session_id, tid)) presenceRemoved = true;
        }
    }

    const deliveredCount = pushToTvClients(
        { sessionIds: cleanIds },
        'session_revoked',
        {
            sessionIds: cleanIds,
            reason: cleanReason,
            bulk: true
        },
        { closeAfterMs: 300 }
    );

    const stats = getOnlineStats();
    const sseStats = getSseStats();
    broadcastAdminEvent(
        'session_revoked',
        {
            bulk: true,
            sessionIds: cleanIds,
            tvIds,
            revokedCount,
            deliveredCount,
            reason: cleanReason,
            stats,
            onlineStats: stats,
            sseStats
        },
        {
            type: 'session_revoked',
            title: 'Thu hồi hàng loạt phiên Smart TV',
            detail: `Đã thu hồi ${revokedCount}/${cleanIds.length} phiên — đẩy lệnh tới ${deliveredCount} TV`,
            userEmail: cleanAdminEmail,
            level: 'warning'
        }
    );

    if (presenceRemoved) {
        schedulePresenceBroadcast({ action: 'offline', bulk: true });
    }

    return {
        ok: true,
        success: true,
        requested: cleanIds.length,
        revokedCount,
        deliveredCount,
        sessionIds: cleanIds
    };
}

async function bulkCancelPairLogs(pairIds = [], opts = {}) {
    const cleanIds = Array.from(new Set(
        (Array.isArray(pairIds) ? pairIds : [pairIds])
            .map((id) => cleanStr(id, 128))
            .filter(Boolean)
    )).slice(0, 500);

    if (cleanIds.length === 0) {
        return { ok: true, success: true, requested: 0, cancelledCount: 0, auditUpdatedCount: 0, deliveredCount: 0, pairIds: [] };
    }

    const now = new Date();
    const cleanReason = stripHtmlAndControl(opts?.reason, 160) || 'admin_bulk_cancel_pair';
    const cleanAdminId = cleanStr(opts?.adminId, 128);
    const cleanAdminEmail = cleanStr(opts?.adminEmail, 160);

    const affectedTvSet = new Set();
    let cancelledCount = 0;
    let auditUpdatedCount = 0;

    if (isDbConnected(TvPairSession)) {
        const liveSessions = await TvPairSession.find({ pair_id: { $in: cleanIds } }, { tv_id: 1 })
            .maxTimeMS(5000)
            .lean();
        for (const s of liveSessions || []) {
            const tid = cleanStr(s?.tv_id, 128);
            if (tid) affectedTvSet.add(tid);
        }
        const delRes = await TvPairSession.deleteMany({ pair_id: { $in: cleanIds } }, { maxTimeMS: 5000 });
        cancelledCount = Number(delRes?.deletedCount ?? 0);
    }

    if (isDbConnected(TvPairAuditLog)) {
        const matchedLogs = await TvPairAuditLog.find(
            { pair_id: { $in: cleanIds }, final_status: { $in: ['pending', 'scanned'] } },
            { tv_id: 1 }
        ).maxTimeMS(5000).lean();
        for (const l of matchedLogs || []) {
            const tid = cleanStr(l?.tv_id, 128);
            if (tid) affectedTvSet.add(tid);
        }
        const auditRes = await TvPairAuditLog.updateMany(
            { pair_id: { $in: cleanIds }, final_status: { $in: ['pending', 'scanned'] } },
            {
                $set: {
                    final_status: 'cancelled',
                    rejected_at: now,
                    audit_expire_at: new Date(now.getTime() + (cleanAdminId ? PAIR_AUDIT_TTL_LONG_MS : PAIR_AUDIT_TTL_SHORT_MS))
                },
                $addToSet: {
                    risk_flags: cleanAdminId ? 'admin_cancelled' : 'cancelled'
                }
            },
            { maxTimeMS: 5000 }
        );
        auditUpdatedCount = Number(auditRes?.modifiedCount ?? auditRes?.nModified ?? 0);
    }

    const affectedTvIds = Array.from(affectedTvSet);
    const deliveredCount = affectedTvIds.length > 0
        ? pushToTvClients(
            { tvIds: affectedTvIds },
            'pair_cancelled',
            {
                pairIds: cleanIds,
                status: 'cancelled',
                reason: cleanReason,
                bulk: true
            }
        )
        : 0;

    broadcastAdminEvent(
        'pair_event',
        {
            action: 'bulk_cancelled',
            pairIds: cleanIds,
            cancelledCount,
            auditUpdatedCount,
            deliveredCount,
            reason: cleanReason
        },
        {
            type: 'pair_cancelled',
            title: 'Hủy hàng loạt mã QR Smart TV',
            detail: `Đã hủy ${cancelledCount} phiên sống · cập nhật ${auditUpdatedCount}/${cleanIds.length} log`,
            userEmail: cleanAdminEmail,
            level: 'warning'
        }
    );

    return {
        ok: true,
        success: true,
        requested: cleanIds.length,
        cancelledCount,
        auditUpdatedCount,
        deliveredCount,
        pairIds: cleanIds
    };
}

async function bulkBanDevices(tvIds = [], opts = {}) {
    const rawList = Array.isArray(tvIds) ? tvIds : [tvIds];
    const normalizedTargets = [];
    const seenTvIds = new Set();

    for (const item of rawList) {
        if (normalizedTargets.length >= 200) break;
        const tid = typeof item === 'object' && item ? cleanStr(item.tvId || item.tv_id, 128) : cleanStr(item, 128);
        const hid = typeof item === 'object' && item ? cleanStr(item.hardwareId || item.hardware_id, 128) : '';
        if (!tid || seenTvIds.has(tid)) continue;
        seenTvIds.add(tid);
        normalizedTargets.push({
            tvId: tid,
            hardwareId: hid,
            deviceName: typeof item === 'object' && item ? cleanStr(item.deviceName || item.device_name, 80) : '',
            brand: typeof item === 'object' && item ? cleanStr(item.brand, 60) : '',
            model: typeof item === 'object' && item ? cleanStr(item.model, 80) : '',
            ip: typeof item === 'object' && item ? cleanStr(item.ip, 64) : ''
        });
    }

    if (normalizedTargets.length === 0) {
        return { ok: true, success: true, requested: 0, bannedCount: 0, revokedCount: 0, deliveredCount: 0, tvIds: [] };
    }

    const now = new Date();
    const cleanReason = stripHtmlAndControl(opts?.reason, 300) || 'Vi phạm điều khoản sử dụng Smart TV';
    const cleanAdminId = cleanStr(opts?.adminId, 128);
    const cleanAdminEmail = cleanStr(opts?.adminEmail, 160);
    let parsedExpiresAt = null;
    if (opts?.expiresAt) {
        const d = new Date(opts.expiresAt);
        if (!Number.isNaN(d.getTime())) parsedExpiresAt = d;
    }

    const targetTvIds = normalizedTargets.map((t) => t.tvId);
    const latestByTvId = new Map();
    if (isDbConnected(TvDeviceSession)) {
        const recentSessions = await TvDeviceSession.find({ tv_id: { $in: targetTvIds } })
            .sort({ last_active_at: -1, created_at: -1 })
            .limit(targetTvIds.length * 3)
            .maxTimeMS(5000)
            .lean();
        for (const s of recentSessions || []) {
            if (s?.tv_id && !latestByTvId.has(s.tv_id)) {
                latestByTvId.set(s.tv_id, s);
            }
        }
    }

    const allHwIds = new Set();
    const banOps = normalizedTargets.map((t) => {
        const latest = latestByTvId.get(t.tvId) || null;
        const hwId = t.hardwareId || cleanStr(latest?.hardware_id, 128);
        if (hwId) allHwIds.add(hwId);
        return {
            updateOne: {
                filter: { tv_id: t.tvId, is_active: true },
                update: {
                    $set: {
                        tv_id: t.tvId,
                        hardware_id: hwId,
                        device_name: t.deviceName || latest?.device_name || 'Smart TV',
                        brand: t.brand || latest?.brand || 'Unknown',
                        model: t.model || latest?.model || '',
                        ip_last_seen: t.ip || latest?.ip_address || '',
                        reason: cleanReason,
                        banned_by: cleanAdminId || cleanAdminEmail || 'admin',
                        banned_at: now,
                        expires_at: parsedExpiresAt,
                        is_active: true
                    }
                },
                upsert: true
            }
        };
    });

    let bannedCount = 0;
    if (isDbConnected(TvBannedDevice) && banOps.length > 0) {
        const bwRes = await TvBannedDevice.bulkWrite(banOps, { ordered: false });
        bannedCount = Number((bwRes?.upsertedCount || 0) + (bwRes?.modifiedCount || 0) + (bwRes?.matchedCount || 0));
        if (bannedCount === 0) bannedCount = banOps.length;
    }

    const hwIdList = Array.from(allHwIds);
    const sessionOr = [{ tv_id: { $in: targetTvIds } }];
    if (hwIdList.length > 0) sessionOr.push({ hardware_id: { $in: hwIdList } });
    const sessionQuery = sessionOr.length === 1 ? sessionOr[0] : { $or: sessionOr };

    let revokedCount = 0;
    let affectedSessions = [];
    if (isDbConnected(TvDeviceSession)) {
        affectedSessions = await TvDeviceSession.find(sessionQuery)
            .select('session_id tv_id')
            .maxTimeMS(5000)
            .lean();
        const updRes = await TvDeviceSession.updateMany(
            sessionQuery,
            {
                $set: {
                    revoked: true,
                    revoked_at: now,
                    revoked_reason: 'device_banned',
                    revoked_by: cleanAdminId || cleanAdminEmail || 'admin',
                    is_banned: true,
                    ban_reason: cleanReason
                }
            },
            { maxTimeMS: 5000 }
        );
        revokedCount = Number(updRes?.modifiedCount ?? updRes?.nModified ?? affectedSessions.length);
    }

    if (isDbConnected(TvPairSession)) {
        TvPairSession.deleteMany({ tv_id: { $in: targetTvIds } }).catch(() => {});
    }
    if (isDbConnected(TvPairAuditLog)) {
        TvPairAuditLog.updateMany(
            { tv_id: { $in: targetTvIds }, final_status: { $in: ['pending', 'scanned'] } },
            { $set: { final_status: 'blocked', rejected_at: now } }
        ).catch(() => {});
    }

    let presenceRemoved = false;
    for (const s of affectedSessions) {
        invalidateSessionCache(s.session_id);
        if (removePresenceBySidOrTvId(s.session_id, s.tv_id)) presenceRemoved = true;
    }
    for (const tid of targetTvIds) {
        invalidateDeviceSessionCaches(tid, '');
        if (removePresenceBySidOrTvId('', tid)) presenceRemoved = true;
    }
    for (const hid of hwIdList) {
        invalidateDeviceSessionCaches('', hid);
    }

    await refreshBannedCache();
    publishFleetBus({ kind: 'cache_invalidate', scope: 'banned' });

    const deliveredCount = pushToTvClients(
        { tvIds: targetTvIds, hardwareIds: hwIdList },
        'device_banned',
        { tvIds: targetTvIds, reason: cleanReason, bulk: true },
        { closeAfterMs: 300 }
    );

    const stats = getOnlineStats();
    const sseStats = getSseStats();
    broadcastAdminEvent(
        'device_banned',
        {
            bulk: true,
            tvIds: targetTvIds,
            bannedCount,
            revokedCount,
            deliveredCount,
            reason: cleanReason,
            stats,
            onlineStats: stats,
            sseStats
        },
        {
            type: 'device_banned',
            title: 'Khóa cứng hàng loạt thiết bị Smart TV',
            detail: `Đã khóa ${targetTvIds.length} TV (${revokedCount} phiên) — đẩy lệnh tới ${deliveredCount} TV`,
            userEmail: cleanAdminEmail,
            level: 'danger'
        }
    );

    if (presenceRemoved) {
        schedulePresenceBroadcast({ action: 'offline', bulk: true });
    }

    return {
        ok: true,
        success: true,
        requested: targetTvIds.length,
        bannedCount,
        revokedCount,
        deliveredCount,
        tvIds: targetTvIds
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
    publishFleetBus({ kind: 'cache_invalidate', scope: 'banned' });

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
            { upsert: true, returnDocument: 'after' }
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
            { returnDocument: 'after' }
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
            { returnDocument: 'after' }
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
            { returnDocument: 'after' }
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
            { returnDocument: 'after' }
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
        { returnDocument: 'after' }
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
    DEFAULT_TV_POLICY_CONFIG,
    DEFAULT_TV_REMOTE_CONFIG,
    PRESENCE_TTL_MS,
    MAX_GUEST_PRESENCE_ENTRIES,
    MAX_TV_SSE_CLIENTS,
    MAX_TV_SSE_PER_IP,
    MAX_TV_SSE_GUESTS,
    MAX_ADMIN_SSE_CLIENTS,
    resolveUserTier,
    getUserTvLimits,
    getOptionalRedisClient,
    initRedisFleetBus,
    getRedisBusStatus,
    publishCatalogCacheInvalidation,
    publishWebAnnouncementInvalidation,
    publishWebSystemNotification,
    broadcastCatalogUpdated,
    stripHtmlAndControl,
    sanitizeTvNotifications,
    filterActiveTvNotifications,
    mergeTvRemoteConfig,
    validateSafeApkUrl,
    validateSafeHttpsOrigin,

    // Device & Network Parsing & IP Blocklist
    parseTvDeviceMeta,
    maskIp,
    extractClientIp,
    extractCountry,
    loadTvBlockedIps,
    listTvBlockedIps,
    isTvIpBlocked,
    blockTvIp,
    unblockTvIp,

    // Presence, Concurrent Streams & Batch Flush
    recordPresence,
    getOnlineMap,
    getOnlineStats,
    isSessionOnline,
    getConcurrentWatchingCount,
    getConcurrentStreamViolators,
    kickOldestWatchingSession,
    flushDirtyPresenceToDb,

    // Realtime SSE Hub (O(1) indices, shared heartbeat, backpressure & tickets)
    registerAdminStreamClient,
    registerTvStreamClient,
    touchTvStreamPresence,
    startSharedSseHeartbeat,
    schedulePresenceBroadcast,
    removeTvPresenceAndCloseStream,
    closeGuestTvStreams,
    shutdownTvSseAndFlush,
    issueTvStreamTicket,
    consumeTvStreamTicket,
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
    getTvPolicyConfig,
    updateTvPolicy,
    updateTvPolicyConfig,
    getTvRemoteConfig,
    getCachedTvRemoteConfig,
    updateTvRemoteConfig,
    registerConfigUpdatedHook,

    // Device Limits & Enforcement
    enforceDeviceLimitOnLogin,

    // Revoke, Ban & Panic / Bulk Fleet Operations
    revokeSession,
    revokeAllUserSessions,
    revokeAllDeviceSessions,
    banDevice,
    unbanDevice,
    revokeAllFleetSessions,
    cancelAllLivePairSessions,
    bulkRevokeSessions,
    bulkCancelPairLogs,
    bulkBanDevices,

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

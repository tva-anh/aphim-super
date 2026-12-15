/**
 * routes/adminTv.routes.js
 * Admin API quản trị toàn diện hệ sinh thái Smart TV APhim (Fleet, Presence, QR Audit, Device Ban, Policy & Remote Config)
 * Mounted at: /api/admin/tv
 */
const express = require('express');
const router = express.Router();

const { requireAdmin } = require('../middleware/adminAuth.middleware');
const { supabaseAdmin } = require('../lib/supabase');
const adminDeletePin = require('../lib/adminDeletePin.service');
const tvFleet = require('../lib/tvFleet.service');
const TvDeviceSession = require('../models/TvDeviceSession');
const TvPairSession = require('../models/TvPairSession');
const TvPairAuditLog = require('../models/TvPairAuditLog');
const TvBannedDevice = require('../models/TvBannedDevice');
const AdminLog = require('../models/AdminLog');

// Cho phép EventSource của Admin truyền ?token=... (SSE không hỗ trợ custom Authorization header)
router.use((req, res, next) => {
    if (req.method === 'GET' && req.path === '/stream' && !req.headers.authorization && req.query && req.query.token) {
        const qToken = String(req.query.token).trim();
        if (qToken && qToken !== 'null' && qToken !== 'undefined') {
            req.headers.authorization = `Bearer ${qToken}`;
        }
    }
    next();
});

// Bảo vệ 100% endpoint quản trị Smart TV bằng requireAdmin
router.use(requireAdmin);

const VALID_PLATFORMS = ['android-tv', 'android-box', 'tizen', 'webos', 'web-tv', 'unknown'];
const PLATFORM_LABELS = {
    'android-tv': 'Android TV',
    'android-box': 'Android TV Box',
    'tizen': 'Samsung Tizen',
    'webos': 'LG webOS',
    'web-tv': 'Web TV / Trình duyệt',
    'unknown': 'Khác'
};
const VALID_LOGIN_METHODS = new Set(['qr', 'password', 'activation_code']);
const VALID_LIMIT_MODES = new Set(['strict_block', 'auto_kick_oldest']);
const VALID_TICKER_LEVELS = new Set(['info', 'warning', 'urgent', 'critical']);
const PROTECTED_ADMIN_ROLES = new Set(['admin', 'superadmin', 'moderator']);

function getAdminActor(req) {
    const adminId = String(req.admin?.id || req.admin?.profile?.id || '').trim();
    const adminName = String(
        req.admin?.profile?.name || req.admin?.user_metadata?.name || req.admin?.email || 'Admin'
    ).trim();
    const adminEmail = String(req.admin?.profile?.email || req.admin?.email || adminName).trim();
    const ip = typeof tvFleet.extractClientIp === 'function'
        ? tvFleet.extractClientIp(req)
        : String(
            req.headers['cf-connecting-ip']
            || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
            || req.ip
            || ''
        ).trim();
    return { adminId, adminName, adminEmail, ip };
}

function logAdminAction(req, payload = {}) {
    try {
        const actor = getAdminActor(req);
        Promise.resolve(AdminLog.create({
            admin_id: actor.adminId || 'admin',
            admin_name: actor.adminName || 'Admin',
            action: String(payload.action || 'tv_admin_action'),
            target_type: String(payload.target_type || 'tv'),
            target_id: String(payload.target_id || ''),
            target_name: String(payload.target_name || ''),
            before: payload.before ?? {},
            after: payload.after ?? {},
            note: String(payload.note || '').slice(0, 500),
            ip: actor.ip || ''
        })).catch((err) => {
            console.warn('[Admin TV] AdminLog write warn:', err?.message || err);
        });
        try {
            const adminRoutes = require('./admin.routes');
            if (adminRoutes && typeof adminRoutes.invalidateAdminCache === 'function') {
                adminRoutes.invalidateAdminCache('admin_logs');
            }
        } catch (_) {}
    } catch (_) {}
}

function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clampInt(val, fallback, min, max) {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

function isObjectIdString(val) {
    return typeof val === 'string' && /^[a-fA-F0-9]{24}$/.test(val.trim());
}

function normalizeOnlineStats(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const onlineAuthed = Number(s.onlineAuthed ?? s.authed ?? s.authenticated ?? 0) || 0;
    const onlineGuest = Number(s.onlineGuest ?? s.guest ?? s.guests ?? 0) || 0;
    const onlineTotal = Number(s.onlineTotal ?? s.total ?? (onlineAuthed + onlineGuest)) || 0;
    const watchingTotal = Number(s.watchingTotal ?? s.watching ?? s.watchingCount ?? 0) || 0;
    return { onlineTotal, onlineAuthed, onlineGuest, watchingTotal, watchingCount: watchingTotal };
}

function buildPresenceLookups() {
    const bySid = new Map();
    const byTvId = new Map();
    const guestEntries = [];
    const onlineUserSids = new Map();
    const now = Date.now();

    let rawMap = null;
    try {
        rawMap = typeof tvFleet.getOnlineMap === 'function' ? tvFleet.getOnlineMap() : null;
    } catch (_) {
        rawMap = null;
    }

    const entries = [];
    if (rawMap instanceof Map) {
        for (const [k, v] of rawMap.entries()) {
            if (v && typeof v === 'object') entries.push([k, v]);
        }
    } else if (rawMap && typeof rawMap === 'object') {
        for (const [k, v] of Object.entries(rawMap)) {
            if (v && typeof v === 'object') entries.push([k, v]);
        }
    }

    for (const [key, entry] of entries) {
        const sid = String(entry.sid || entry.sessionId || entry.session_id || '').trim();
        const tvId = String(entry.tvId || entry.tv_id || '').trim();
        const userId = String(entry.userId || entry.user_id || '').trim();
        const normalized = {
            key: String(key),
            sid,
            tvId,
            hardwareId: String(entry.hardwareId || entry.hardware_id || '').trim(),
            userId,
            userEmail: String(entry.userEmail || entry.user_email || '').trim(),
            deviceName: String(entry.deviceName || entry.device_name || '').trim(),
            brand: String(entry.brand || 'Unknown').trim(),
            model: String(entry.model || '').trim(),
            platform: String(entry.platform || 'web-tv').trim(),
            appVersion: String(entry.appVersion || entry.app_version || '').trim(),
            ip: String(entry.ip || entry.ip_address || '').trim(),
            state: String(entry.state || 'idle').trim() === 'watching' ? 'watching' : 'idle',
            watchingSlug: String(entry.watchingSlug || entry.watching_slug || '').trim(),
            watchingTitle: String(entry.watchingTitle || entry.watching_title || '').trim(),
            lastSeenAt: Number(entry.lastSeenAt || entry.lastHeartbeatAt || entry.updatedAt || now) || now
        };

        if (sid) {
            bySid.set(sid, normalized);
        }
        if (tvId) {
            const existing = byTvId.get(tvId);
            if (!existing || normalized.lastSeenAt >= existing.lastSeenAt) {
                byTvId.set(tvId, normalized);
            }
        }
        if (userId) {
            if (!onlineUserSids.has(userId)) onlineUserSids.set(userId, new Set());
            onlineUserSids.get(userId).add(sid || tvId || key);
        } else {
            guestEntries.push(normalized);
        }
    }

    const onlineCountByUserId = new Map();
    for (const [uid, set] of onlineUserSids.entries()) {
        onlineCountByUserId.set(uid, set.size);
    }

    return { bySid, byTvId, guestEntries, onlineCountByUserId };
}

async function getActiveBannedLookups() {
    const now = new Date();
    const activeBans = await TvBannedDevice.find({
        is_active: true,
        $or: [{ expires_at: null }, { expires_at: { $gt: now } }]
    }).lean().catch(() => []);

    const bannedByTvId = new Map();
    const bannedByHwId = new Map();
    for (const b of activeBans) {
        if (b.tv_id) bannedByTvId.set(String(b.tv_id), b);
        if (b.hardware_id) bannedByHwId.set(String(b.hardware_id), b);
    }
    return { activeBans, bannedByTvId, bannedByHwId };
}

function classifyUserTier({ role, isVip, vipPlan }) {
    const roleLower = String(role || 'user').trim().toLowerCase();
    if (PROTECTED_ADMIN_ROLES.has(roleLower)) return 'admin';
    if (isVip) {
        const planStr = String(vipPlan || '').toLowerCase();
        if (/year|annual|nam|12m|365|lifetime|vip_year/i.test(planStr)) {
            return 'vip_year';
        }
        return 'vip';
    }
    return 'free';
}

function resolveUserTvLimit({ role, isVip, vipPlan, policy }) {
    const isAdmin = PROTECTED_ADMIN_ROLES.has(String(role || 'user').trim().toLowerCase());
    if (typeof tvFleet.getUserTvLimits === 'function') {
        const res = tvFleet.getUserTvLimits({ isVip: Boolean(isVip), isAdmin, vipPlan }, policy);
        return {
            tier: res.tier,
            limit: Number(res.maxRegisteredTvs) || 1
        };
    }
    const limits = policy?.maxRegisteredTvs || { free: 1, vip: 3, vip_year: 5, admin: 20 };
    const tier = classifyUserTier({ role, isVip, vipPlan });
    const fallback = tier === 'admin' ? 20 : (tier === 'vip_year' ? 5 : (tier === 'vip' ? 3 : 1));
    return {
        tier,
        limit: Number(limits[tier]) || fallback
    };
}

function resolveUserConcurrentLimit({ role, isVip, vipPlan, policy }) {
    const isAdmin = PROTECTED_ADMIN_ROLES.has(String(role || 'user').trim().toLowerCase());
    if (typeof tvFleet.getUserTvLimits === 'function') {
        const res = tvFleet.getUserTvLimits({ isVip: Boolean(isVip), isAdmin, vipPlan }, policy);
        return Number(res.maxConcurrentStreams) || 1;
    }
    const limits = policy?.maxConcurrentStreams || { free: 1, vip: 2, vip_year: 3, admin: 10 };
    const tier = classifyUserTier({ role, isVip, vipPlan });
    const fallback = tier === 'admin' ? 10 : (tier === 'vip_year' ? 3 : (tier === 'vip' ? 2 : 1));
    return Number(limits[tier]) || fallback;
}

async function resolveUsersProfilesAndVip(userIds) {
    const map = new Map();
    const uniqueIds = Array.from(new Set(
        (Array.isArray(userIds) ? userIds : [])
            .map((id) => String(id || '').trim())
            .filter(Boolean)
    ));
    if (uniqueIds.length === 0) return map;

    const nowIso = new Date().toISOString();
    const chunkSize = 100;
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const [profilesRes, subsRes] = await Promise.all([
            supabaseAdmin
                .from('profiles')
                .select('id, name, email, role, avatar_url, is_blocked')
                .in('id', chunk)
                .then((r) => r?.data || [], () => []),
            supabaseAdmin
                .from('vip_subscriptions')
                .select('user_id, plan, status, expires_at')
                .in('user_id', chunk)
                .eq('status', 'active')
                .gt('expires_at', nowIso)
                .order('expires_at', { ascending: false })
                .then((r) => r?.data || [], () => [])
        ]);

        const subByUser = new Map();
        for (const sub of subsRes) {
            if (!sub || !sub.user_id) continue;
            const uid = String(sub.user_id);
            if (!subByUser.has(uid)) {
                subByUser.set(uid, sub);
            }
        }

        for (const p of profilesRes) {
            if (!p || !p.id) continue;
            const uid = String(p.id);
            const sub = subByUser.get(uid) || null;
            const roleLower = String(p.role || 'user').trim().toLowerCase();
            const isAdmin = PROTECTED_ADMIN_ROLES.has(roleLower);
            const hasActiveSub = Boolean(sub && String(sub.plan || 'VIP').toUpperCase() !== 'FREE');
            const isVip = Boolean(isAdmin || hasActiveSub || roleLower === 'vip');
            const vipPlan = hasActiveSub
                ? String(sub.plan || 'VIP')
                : (isAdmin ? 'ADMIN' : (roleLower === 'vip' ? 'VIP' : 'FREE'));

            map.set(uid, {
                id: uid,
                name: String(p.name || '').trim() || (p.email ? String(p.email).split('@')[0] : 'Thành viên'),
                email: String(p.email || '').trim(),
                role: roleLower,
                avatar_url: String(p.avatar_url || '').trim(),
                is_blocked: Boolean(p.is_blocked),
                isAdmin,
                isVip,
                vipPlan,
                vipExpiresAt: sub?.expires_at || null
            });
        }
    }

    return map;
}

function enrichSessionDoc(doc, { bySid, byTvId, bannedByTvId, bannedByHwId, userMap }) {
    const sid = String(doc.session_id || '');
    const tvId = String(doc.tv_id || '');
    const hwId = String(doc.hardware_id || '');
    const userId = String(doc.user_id || '');

    let presence = null;
    if (!doc.revoked) {
        presence = bySid.get(sid) || null;
        if (!presence && tvId) {
            const byTv = byTvId.get(tvId);
            if (byTv && (!byTv.sid || byTv.sid === sid) && (!byTv.userId || byTv.userId === userId)) {
                presence = byTv;
            }
        }
    }

    const isOnline = Boolean(!doc.revoked && presence);
    const banRecord = bannedByTvId.get(tvId) || (hwId ? bannedByHwId.get(hwId) : null) || null;
    const isBannedDevice = Boolean(doc.is_banned || banRecord);
    const userInfo = userMap ? userMap.get(userId) : null;

    return {
        ...doc,
        platform: doc.platform || 'web-tv',
        platform_label: PLATFORM_LABELS[doc.platform || 'web-tv'] || PLATFORM_LABELS.unknown,
        brand: doc.brand || 'Unknown',
        model: doc.model || '',
        app_version: doc.app_version || '1.1.0',
        user_email: doc.user_email || userInfo?.email || '',
        user_name: userInfo?.name || (doc.user_email ? String(doc.user_email).split('@')[0] : ''),
        user_avatar: userInfo?.avatar_url || '',
        user_role: userInfo?.role || 'user',
        user_is_vip: Boolean(userInfo?.isVip),
        user_vip_plan: userInfo?.vipPlan || 'FREE',
        user_is_blocked: Boolean(userInfo?.is_blocked),
        isOnline,
        presenceState: isOnline ? (presence.state || 'idle') : 'offline',
        watchingSlug: isOnline ? (presence.watchingSlug || '') : '',
        watchingTitle: isOnline ? (presence.watchingTitle || '') : '',
        lastPresenceAt: presence?.lastSeenAt ? new Date(presence.lastSeenAt).toISOString() : null,
        isBannedDevice,
        banReason: banRecord?.reason || doc.ban_reason || '',
        banId: banRecord?._id ? String(banRecord._id) : null
    };
}

function mapGuestPresenceToDevice(entry, { bannedByTvId, bannedByHwId }) {
    const banRecord = bannedByTvId.get(entry.tvId) || (entry.hardwareId ? bannedByHwId.get(entry.hardwareId) : null) || null;
    const maskedIp = typeof tvFleet.maskIp === 'function' ? tvFleet.maskIp(entry.ip) : '';
    const fallbackName = [entry.brand !== 'Unknown' ? entry.brand : '', entry.model].filter(Boolean).join(' ').trim();
    return {
        _id: `guest:${entry.tvId || entry.key}`,
        isGuest: true,
        session_id: '',
        user_id: '',
        user_email: '',
        user_name: 'Khách chưa đăng nhập',
        tv_id: entry.tvId || entry.key,
        hardware_id: entry.hardwareId || '',
        device_name: entry.deviceName || fallbackName || 'Smart TV Khách',
        platform: entry.platform || 'web-tv',
        platform_label: PLATFORM_LABELS[entry.platform || 'web-tv'] || PLATFORM_LABELS.unknown,
        brand: entry.brand || 'Unknown',
        model: entry.model || '',
        app_version: entry.appVersion || '',
        ip_address: entry.ip || '',
        masked_ip: maskedIp,
        login_method: 'guest',
        revoked: false,
        isOnline: true,
        presenceState: entry.state || 'idle',
        watchingSlug: entry.watchingSlug || '',
        watchingTitle: entry.watchingTitle || '',
        last_heartbeat_at: new Date(entry.lastSeenAt).toISOString(),
        last_active_at: new Date(entry.lastSeenAt).toISOString(),
        isBannedDevice: Boolean(banRecord),
        banReason: banRecord?.reason || '',
        banId: banRecord?._id ? String(banRecord._id) : null
    };
}

function computePairEffectiveStatus(log, nowMs = Date.now()) {
    const rawStatus = String(log?.final_status || 'pending');
    if ((rawStatus === 'pending' || rawStatus === 'scanned') && log?.expires_at) {
        const expMs = new Date(log.expires_at).getTime();
        if (Number.isFinite(expMs) && expMs <= nowMs) {
            return 'expired';
        }
    }
    return rawStatus;
}

function getVietnamDateKey(dateObj) {
    // Shift UTC -> UTC+7
    const shifted = new Date(dateObj.getTime() + 7 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
}

// ============================================================================
// 0. GET /api/admin/tv/stream — SSE Realtime 2 chiều cho Trang Quản Trị Smart TV
// ============================================================================
router.get('/stream', async (req, res) => {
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

    const actor = getAdminActor(req);
    const adminId = String(req.adminUser?.id || actor.adminId || '').trim();
    const cleanup = tvFleet.registerAdminStreamClient(res, adminId);

    let closed = false;
    let pingTimer = null;
    const onClose = () => {
        if (closed) return;
        closed = true;
        if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
        }
        try { cleanup(); } catch (_) {}
    };

    req.on('close', onClose);
    res.on('close', onClose);
    res.on('error', onClose);

    try {
        const remote = await tvFleet.getTvRemoteConfig();
        if (closed || req.destroyed || res.writableEnded) {
            onClose();
            return;
        }

        const initPayload = {
            onlineStats: normalizeOnlineStats(tvFleet.getOnlineStats ? tvFleet.getOnlineStats() : {}),
            sseStats: typeof tvFleet.getSseStats === 'function'
                ? tvFleet.getSseStats()
                : { tvStreamCount: 0, adminStreamCount: 0 },
            recentEvents: typeof tvFleet.getRecentRealtimeEvents === 'function'
                ? tvFleet.getRecentRealtimeEvents()
                : [],
            configVersion: Number(remote?.configVersion || 1),
            serverTime: Date.now()
        };

        res.write(`event: init\ndata: ${JSON.stringify(initPayload)}\n\n`);
        if (typeof res.flush === 'function') res.flush();

        pingTimer = setInterval(() => {
            if (closed || res.writableEnded || res.destroyed) {
                onClose();
                return;
            }
            try {
                res.write(': ping\n\n');
                if (typeof res.flush === 'function') res.flush();
            } catch (_) {
                onClose();
            }
        }, 25000);
        if (typeof pingTimer.unref === 'function') {
            pingTimer.unref();
        }
    } catch (err) {
        console.error('[Admin TV Stream SSE] Error:', err);
        onClose();
        if (!res.writableEnded && !res.destroyed) {
            try { res.end(); } catch (_) {}
        }
    }
});

// ============================================================================
// 0B. POST /api/admin/tv/broadcast-now — Phát thông báo Ticker tức thì (<300ms) tới toàn bộ Smart TV
// ============================================================================
router.post('/broadcast-now', async (req, res) => {
    try {
        const actor = getAdminActor(req);
        const body = req.body || {};
        const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
        const text = String(body.text || '').trim().slice(0, 500);

        if (enabled && !text) {
            return res.status(400).json({
                success: false,
                message: 'Vui lòng nhập nội dung thông báo trước khi phát sóng tới Smart TV.'
            });
        }

        let rawLevel = String(body.level || 'info').trim().toLowerCase();
        if (rawLevel === 'danger') rawLevel = 'urgent';
        const level = VALID_TICKER_LEVELS.has(rawLevel) ? rawLevel : 'info';

        let expiresAt = null;
        const rawExp = body.expiresAt ?? body.expires_at ?? null;
        if (rawExp) {
            const parsed = new Date(rawExp);
            if (!Number.isNaN(parsed.getTime())) {
                expiresAt = parsed.toISOString();
            }
        }

        const beforeRemote = await tvFleet.getTvRemoteConfig();
        const updatedRemote = await tvFleet.updateTvRemoteConfig(
            {
                broadcastTicker: {
                    enabled,
                    text,
                    level,
                    expiresAt
                }
            },
            {
                adminId: actor.adminId,
                adminEmail: actor.adminEmail,
                adminName: actor.adminName
            }
        );

        const deliveredCount = Number(updatedRemote?._deliveredCount ?? 0);
        const configVersion = Number(updatedRemote?.configVersion || 1);

        logAdminAction(req, {
            action: 'tv_broadcast_now',
            target_type: 'tv_broadcast',
            target_id: 'broadcast_ticker',
            target_name: enabled ? 'Phát Thông Báo Smart TV Tức Thì' : 'Tắt Thông Báo Smart TV',
            before: { broadcastTicker: beforeRemote?.broadcastTicker || null },
            after: {
                broadcastTicker: updatedRemote?.broadcastTicker || null,
                configVersion,
                deliveredCount
            },
            note: enabled
                ? `Phát sóng ticker tức thì (${level}): "${text.slice(0, 120)}" tới ${deliveredCount} Smart TV đang mở`
                : `Tắt thanh thông báo TV và đồng bộ tới ${deliveredCount} Smart TV đang mở`
        });

        return res.json({
            success: true,
            message: enabled
                ? `Đã đồng bộ tức thì thông báo tới ${deliveredCount} Smart TV đang mở.`
                : `Đã tắt thông báo và đồng bộ tức thì tới ${deliveredCount} Smart TV đang mở.`,
            deliveredCount,
            configVersion,
            remote: updatedRemote
        });
    } catch (err) {
        console.error('[Admin TV Broadcast Now] Error:', err);
        return res.status(500).json({
            success: false,
            message: 'Lỗi máy chủ khi phát sóng thông báo tức thì tới Smart TV.'
        });
    }
});

// ============================================================================
// 1. GET /api/admin/tv/overview — KPIs, Charts, Top Users, QR Spam Alerts
// ============================================================================
router.get('/overview', async (req, res) => {
    try {
        const now = new Date();
        const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        const since10m = new Date(now.getTime() - 10 * 60 * 1000);
        const since7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

        const policy = await tvFleet.getTvPolicy();
        const spamThreshold = clampInt(policy?.qrRatePer10mAlert, 10, 1, 1000);
        const onlineStats = normalizeOnlineStats(tvFleet.getOnlineStats ? tvFleet.getOnlineStats() : {});
        const { onlineCountByUserId } = buildPresenceLookups();

        const [
            distinctTvAgg,
            activeSessions,
            qr24hAgg,
            bannedDevicesCount,
            platformAgg,
            brandAgg,
            qrTrendAgg,
            usersTvAgg,
            qrSpamAgg
        ] = await Promise.all([
            TvDeviceSession.aggregate([
                { $match: { tv_id: { $nin: ['', null] } } },
                { $group: { _id: '$tv_id' } },
                { $count: 'total' }
            ]).catch(() => []),
            TvDeviceSession.countDocuments({ revoked: false }).catch(() => 0),
            TvPairAuditLog.aggregate([
                { $match: { created_at: { $gte: since24h } } },
                {
                    $group: {
                        _id: null,
                        total: { $sum: 1 },
                        confirmed: {
                            $sum: {
                                $cond: [{ $in: ['$final_status', ['confirmed', 'consumed']] }, 1, 0]
                            }
                        }
                    }
                }
            ]).catch(() => []),
            TvBannedDevice.countDocuments({
                is_active: true,
                $or: [{ expires_at: null }, { expires_at: { $gt: now } }]
            }).catch(() => 0),
            TvDeviceSession.aggregate([
                { $match: { revoked: false } },
                { $group: { _id: { $ifNull: ['$platform', 'web-tv'] }, count: { $sum: 1 } } },
                { $sort: { count: -1 } }
            ]).catch(() => []),
            TvDeviceSession.aggregate([
                { $match: { revoked: false } },
                { $group: { _id: { $ifNull: ['$brand', 'Unknown'] }, count: { $sum: 1 } } },
                { $sort: { count: -1 } },
                { $limit: 12 }
            ]).catch(() => []),
            TvPairAuditLog.aggregate([
                { $match: { created_at: { $gte: since7d } } },
                {
                    $group: {
                        _id: {
                            $dateToString: {
                                format: '%Y-%m-%d',
                                date: '$created_at',
                                timezone: '+07:00'
                            }
                        },
                        total: { $sum: 1 },
                        confirmed: {
                            $sum: {
                                $cond: [{ $in: ['$final_status', ['confirmed', 'consumed']] }, 1, 0]
                            }
                        },
                        rejected: {
                            $sum: {
                                $cond: [{ $in: ['$final_status', ['rejected', 'blocked', 'cancelled']] }, 1, 0]
                            }
                        },
                        mismatch: {
                            $sum: {
                                $cond: [
                                    {
                                        $or: [
                                            { $eq: ['$ip_mismatch', true] },
                                            { $eq: ['$subnet_mismatch', true] },
                                            { $eq: ['$country_mismatch', true] }
                                        ]
                                    },
                                    1,
                                    0
                                ]
                            }
                        }
                    }
                },
                { $sort: { _id: 1 } }
            ]).catch(() => []),
            TvDeviceSession.aggregate([
                { $match: { revoked: false, user_id: { $nin: ['', null] } } },
                {
                    $group: {
                        _id: '$user_id',
                        tvCount: { $sum: 1 },
                        userEmail: { $first: '$user_email' },
                        lastActiveAt: { $max: '$last_active_at' }
                    }
                },
                { $sort: { tvCount: -1, lastActiveAt: -1 } },
                { $limit: 200 }
            ]).catch(() => []),
            TvPairAuditLog.aggregate([
                { $match: { created_at: { $gte: since10m }, tv_ip: { $nin: ['', null] } } },
                {
                    $group: {
                        _id: '$tv_ip',
                        count: { $sum: 1 },
                        maskedIp: { $first: '$tv_masked_ip' },
                        lastAt: { $max: '$created_at' },
                        tvIds: { $addToSet: '$tv_id' }
                    }
                },
                { $match: { count: { $gte: spamThreshold } } },
                { $sort: { count: -1 } },
                { $limit: 20 }
            ]).catch(() => [])
        ]);

        const totalRegisteredTvs = Number(distinctTvAgg?.[0]?.total || 0);
        const qrPairs24h = Number(qr24hAgg?.[0]?.total || 0);
        const qrConfirmed24h = Number(qr24hAgg?.[0]?.confirmed || 0);

        // Platform breakdown (đủ các nền tảng chính + giữ thứ tự gọn)
        const platformCountMap = new Map();
        for (const p of platformAgg) {
            const key = VALID_PLATFORMS.includes(p._id) ? p._id : 'unknown';
            platformCountMap.set(key, (platformCountMap.get(key) || 0) + Number(p.count || 0));
        }
        const platformBreakdown = ['android-tv', 'android-box', 'tizen', 'webos', 'web-tv'].map((plat) => ({
            platform: plat,
            label: PLATFORM_LABELS[plat],
            count: platformCountMap.get(plat) || 0
        }));
        if ((platformCountMap.get('unknown') || 0) > 0) {
            platformBreakdown.push({
                platform: 'unknown',
                label: PLATFORM_LABELS.unknown,
                count: platformCountMap.get('unknown')
            });
        }

        // Brand breakdown
        const brandBreakdown = brandAgg
            .filter((b) => Number(b.count || 0) > 0)
            .map((b) => ({
                brand: String(b._id || 'Unknown').trim() || 'Unknown',
                count: Number(b.count || 0)
            }));

        // QR 7-day trend (contiguous 7 days in VN timezone)
        const trendByDate = new Map();
        for (const row of qrTrendAgg) {
            trendByDate.set(row._id, {
                date: row._id,
                total: Number(row.total || 0),
                confirmed: Number(row.confirmed || 0),
                rejected: Number(row.rejected || 0),
                mismatch: Number(row.mismatch || 0)
            });
        }
        const qrTrend7d = [];
        for (let offset = 6; offset >= 0; offset--) {
            const d = new Date(now.getTime() - offset * 24 * 60 * 60 * 1000);
            const key = getVietnamDateKey(d);
            const parts = key.split('-');
            const label = `${parts[2]}/${parts[1]}`;
            const item = trendByDate.get(key) || { date: key, total: 0, confirmed: 0, rejected: 0, mismatch: 0 };
            qrTrend7d.push({ ...item, label });
        }

        // Enrich users for topUsers + overLimitUsersCount
        const candidateUserIds = usersTvAgg
            .filter((u, idx) => idx < 10 || Number(u.tvCount || 0) > 1)
            .map((u) => String(u._id));
        const userMap = await resolveUsersProfilesAndVip(candidateUserIds);

        let overLimitUsersCount = 0;
        const enrichedUsers = [];
        for (const row of usersTvAgg) {
            const uid = String(row._id);
            const profile = userMap.get(uid) || null;
            const { tier, limit } = resolveUserTvLimit({
                role: profile?.role || 'user',
                isVip: Boolean(profile?.isVip),
                vipPlan: profile?.vipPlan || 'FREE',
                policy
            });
            const tvCount = Number(row.tvCount || 0);
            const isOverLimit = tvCount > limit;
            if (isOverLimit) overLimitUsersCount++;

            if (enrichedUsers.length < 10) {
                enrichedUsers.push({
                    user_id: uid,
                    user_email: profile?.email || row.userEmail || '',
                    user_name: profile?.name || (row.userEmail ? String(row.userEmail).split('@')[0] : uid.slice(0, 8)),
                    avatar_url: profile?.avatar_url || '',
                    role: profile?.role || 'user',
                    tvCount,
                    onlineCount: onlineCountByUserId.get(uid) || 0,
                    isVip: Boolean(profile?.isVip),
                    vipPlan: profile?.vipPlan || 'FREE',
                    tier,
                    limit,
                    isOverLimit,
                    lastActiveAt: row.lastActiveAt || null
                });
            }
        }

        const qrSpamAlerts = qrSpamAgg.map((item) => ({
            ip: String(item._id || ''),
            maskedIp: item.maskedIp || (typeof tvFleet.maskIp === 'function' ? tvFleet.maskIp(item._id) : String(item._id || '')),
            count: Number(item.count || 0),
            threshold: spamThreshold,
            lastAt: item.lastAt || null,
            sampleTvIds: Array.isArray(item.tvIds) ? item.tvIds.filter(Boolean).slice(0, 5) : []
        }));

        const kpis = {
            totalRegisteredTvs,
            activeSessions,
            onlineTotal: onlineStats.onlineTotal,
            onlineAuthed: onlineStats.onlineAuthed,
            onlineGuest: onlineStats.onlineGuest,
            watchingCount: onlineStats.watchingCount,
            qrPairs24h,
            qrConfirmed24h,
            bannedDevicesCount,
            overLimitUsersCount
        };

        return res.json({
            success: true,
            kpis,
            ...kpis,
            platformBreakdown,
            brandBreakdown,
            qrTrend7d,
            topUsers: enrichedUsers,
            qrSpamAlerts,
            qrRateThreshold: spamThreshold,
            recentEvents: typeof tvFleet.getRecentRealtimeEvents === 'function'
                ? tvFleet.getRecentRealtimeEvents()
                : [],
            sseStats: typeof tvFleet.getSseStats === 'function'
                ? tvFleet.getSseStats()
                : { tvStreamCount: 0, adminStreamCount: 0 }
        });
    } catch (err) {
        console.error('[Admin TV Overview] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải tổng quan Smart TV.' });
    }
});

// ============================================================================
// 2. GET /api/admin/tv/devices — Danh sách thiết bị Smart TV + Guest Online
// ============================================================================
router.get('/devices', async (req, res) => {
    try {
        const page = clampInt(req.query.page, 1, 1, 10000);
        const limit = clampInt(req.query.limit, 25, 1, 100);
        const q = String(req.query.q || '').trim();
        const platform = String(req.query.platform || 'all').trim().toLowerCase();
        const brand = String(req.query.brand || 'all').trim();
        const loginMethod = String(req.query.loginMethod || req.query.login_method || 'all').trim().toLowerCase();
        const status = String(req.query.status || 'all').trim().toLowerCase();
        const overLimitOnly = req.query.overLimit === '1' || req.query.overLimit === 'true';

        const presence = buildPresenceLookups();
        const onlineStats = normalizeOnlineStats(tvFleet.getOnlineStats ? tvFleet.getOnlineStats() : {});
        const { activeBans, bannedByTvId, bannedByHwId } = await getActiveBannedLookups();

        // Filter guest online devices from RAM presenceMap
        const qLower = q.toLowerCase();
        let guestOnlineDevices = presence.guestEntries
            .map((entry) => mapGuestPresenceToDevice(entry, { bannedByTvId, bannedByHwId }))
            .filter((g) => {
                if (platform && platform !== 'all' && g.platform !== platform) return false;
                if (brand && brand !== 'all' && g.brand.toLowerCase() !== brand.toLowerCase()) return false;
                if (qLower) {
                    const hay = `${g.tv_id} ${g.hardware_id} ${g.device_name} ${g.brand} ${g.model} ${g.ip_address}`.toLowerCase();
                    if (!hay.includes(qLower)) return false;
                }
                return true;
            })
            .sort((a, b) => new Date(b.last_heartbeat_at).getTime() - new Date(a.last_heartbeat_at).getTime());

        // Distinct brands list for filter dropdown
        const rawBrands = await TvDeviceSession.distinct('brand').catch(() => []);
        const brandSet = new Set(
            rawBrands
                .map((b) => String(b || '').trim())
                .filter((b) => b && b !== 'null' && b !== 'undefined')
        );
        for (const g of presence.guestEntries) {
            if (g.brand) brandSet.add(g.brand);
        }
        const availableBrands = Array.from(brandSet).sort((a, b) => a.localeCompare(b, 'vi'));

        // Nếu chỉ xem tab Khách chưa đăng nhập
        if (status === 'guest') {
            const totalGuests = guestOnlineDevices.length;
            const start = (page - 1) * limit;
            const pagedGuests = guestOnlineDevices.slice(start, start + limit);
            return res.json({
                success: true,
                devices: [],
                guestOnlineDevices: pagedGuests,
                availableBrands,
                onlineStats,
                pagination: {
                    total: totalGuests,
                    page,
                    limit,
                    totalPages: Math.max(1, Math.ceil(totalGuests / limit))
                }
            });
        }

        const filter = {};
        const andConditions = [];

        if (platform && platform !== 'all' && VALID_PLATFORMS.includes(platform)) {
            filter.platform = platform;
        }
        if (brand && brand !== 'all') {
            filter.brand = new RegExp(`^${escapeRegex(brand)}$`, 'i');
        }
        if (loginMethod && loginMethod !== 'all' && VALID_LOGIN_METHODS.has(loginMethod)) {
            filter.login_method = loginMethod;
        }

        if (q) {
            const rx = new RegExp(escapeRegex(q), 'i');
            andConditions.push({
                $or: [
                    { tv_id: rx },
                    { hardware_id: rx },
                    { user_email: rx },
                    { user_id: rx },
                    { device_name: rx },
                    { brand: rx },
                    { model: rx },
                    { ip_address: rx },
                    { masked_ip: rx }
                ]
            });
        }

        if (status === 'active') {
            filter.revoked = false;
        } else if (status === 'revoked') {
            filter.revoked = true;
        } else if (status === 'banned') {
            const bannedTvIds = activeBans.map((b) => b.tv_id).filter(Boolean);
            const bannedHwIds = activeBans.map((b) => b.hardware_id).filter(Boolean);
            const banOr = [{ is_banned: true }];
            if (bannedTvIds.length > 0) banOr.push({ tv_id: { $in: bannedTvIds } });
            if (bannedHwIds.length > 0) banOr.push({ hardware_id: { $in: bannedHwIds } });
            andConditions.push({ $or: banOr });
        } else if (status === 'online') {
            filter.revoked = false;
            const onlineSids = Array.from(presence.bySid.keys()).filter(Boolean);
            const onlineAuthedTvIds = [];
            for (const entry of presence.byTvId.values()) {
                if (entry.userId && entry.tvId) onlineAuthedTvIds.push(entry.tvId);
            }
            if (onlineSids.length === 0 && onlineAuthedTvIds.length === 0) {
                return res.json({
                    success: true,
                    devices: [],
                    guestOnlineDevices,
                    availableBrands,
                    onlineStats,
                    pagination: { total: 0, page, limit, totalPages: 1 }
                });
            }
            const onlineOr = [];
            if (onlineSids.length > 0) onlineOr.push({ session_id: { $in: onlineSids } });
            if (onlineAuthedTvIds.length > 0) onlineOr.push({ tv_id: { $in: onlineAuthedTvIds } });
            andConditions.push({ $or: onlineOr });
        }

        if (overLimitOnly) {
            filter.revoked = false;
            const policy = await tvFleet.getTvPolicy();
            const activeByUser = await TvDeviceSession.aggregate([
                { $match: { revoked: false, user_id: { $nin: ['', null] } } },
                { $group: { _id: '$user_id', tvCount: { $sum: 1 } } },
                { $match: { tvCount: { $gt: 1 } } }
            ]).catch(() => []);
            const checkUserIds = activeByUser.map((u) => String(u._id));
            const uMap = await resolveUsersProfilesAndVip(checkUserIds);
            const overUserIds = [];
            for (const row of activeByUser) {
                const uid = String(row._id);
                const prof = uMap.get(uid);
                const { limit: uLimit } = resolveUserTvLimit({
                    role: prof?.role || 'user',
                    isVip: Boolean(prof?.isVip),
                    vipPlan: prof?.vipPlan || 'FREE',
                    policy
                });
                if (Number(row.tvCount || 0) > uLimit) overUserIds.push(uid);
            }
            if (overUserIds.length === 0) {
                return res.json({
                    success: true,
                    devices: [],
                    guestOnlineDevices: [],
                    availableBrands,
                    onlineStats,
                    pagination: { total: 0, page, limit, totalPages: 1 }
                });
            }
            filter.user_id = { $in: overUserIds };
        }

        if (andConditions.length > 0) {
            filter.$and = andConditions;
        }

        const [total, rawDocs] = await Promise.all([
            TvDeviceSession.countDocuments(filter),
            TvDeviceSession.find(filter)
                .sort({ revoked: 1, last_heartbeat_at: -1, last_active_at: -1, created_at: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .lean()
        ]);

        const pageUserIds = rawDocs.map((d) => d.user_id).filter(Boolean);
        const userMap = await resolveUsersProfilesAndVip(pageUserIds);
        const devices = rawDocs.map((doc) => enrichSessionDoc(doc, {
            bySid: presence.bySid,
            byTvId: presence.byTvId,
            bannedByTvId,
            bannedByHwId,
            userMap
        }));

        const shouldReturnGuests = status === 'online' || status === 'all' || req.query.includeGuests === '1';

        return res.json({
            success: true,
            devices,
            guestOnlineDevices: shouldReturnGuests ? guestOnlineDevices : [],
            availableBrands,
            onlineStats,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        });
    } catch (err) {
        console.error('[Admin TV Devices] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải danh sách thiết bị Smart TV.' });
    }
});

// ============================================================================
// 3. GET /api/admin/tv/devices/:sessionId — Chi tiết Slide-over Device Inspector
// ============================================================================
router.get('/devices/:sessionId', async (req, res) => {
    try {
        const rawParam = decodeURIComponent(String(req.params.sessionId || '').trim());
        if (!rawParam) {
            return res.status(400).json({ success: false, message: 'Thiếu mã phiên hoặc mã thiết bị TV.' });
        }

        const presence = buildPresenceLookups();
        const { bannedByTvId, bannedByHwId } = await getActiveBannedLookups();

        let doc = await TvDeviceSession.findOne({ session_id: rawParam }).lean();
        if (!doc && isObjectIdString(rawParam)) {
            doc = await TvDeviceSession.findById(rawParam).lean().catch(() => null);
        }
        if (!doc && !rawParam.startsWith('guest:')) {
            doc = await TvDeviceSession.findOne({ tv_id: rawParam })
                .sort({ revoked: 1, last_heartbeat_at: -1, last_active_at: -1 })
                .lean();
        }

        // Hỗ trợ kiểm tra cả thiết bị khách chưa đăng nhập đang online trong RAM presenceMap
        if (!doc) {
            const guestTvId = rawParam.startsWith('guest:') ? rawParam.slice(6) : rawParam;
            const guestPresence = presence.byTvId.get(guestTvId)
                || presence.guestEntries.find((g) => g.tvId === guestTvId || g.key === guestTvId);

            if (!guestPresence) {
                return res.status(404).json({ success: false, message: 'Không tìm thấy phiên thiết bị Smart TV.' });
            }

            const [pairLogs, banRecord] = await Promise.all([
                TvPairAuditLog.find({ tv_id: guestPresence.tvId })
                    .sort({ created_at: -1 })
                    .limit(10)
                    .lean()
                    .catch(() => []),
                TvBannedDevice.findOne({
                    is_active: true,
                    $or: [
                        { tv_id: guestPresence.tvId },
                        ...(guestPresence.hardwareId ? [{ hardware_id: guestPresence.hardwareId }] : [])
                    ]
                }).lean().catch(() => null)
            ]);

            const nowMs = Date.now();
            return res.json({
                success: true,
                device: mapGuestPresenceToDevice(guestPresence, { bannedByTvId, bannedByHwId }),
                user: null,
                otherUserDevices: [],
                pairHistory: pairLogs.map((l) => ({ ...l, effectiveStatus: computePairEffectiveStatus(l, nowMs) })),
                banRecord: banRecord || null
            });
        }

        const banOr = [{ tv_id: doc.tv_id }];
        if (doc.hardware_id) banOr.push({ hardware_id: doc.hardware_id });

        const [userMap, policy, otherDocs, pairLogs, banRecord] = await Promise.all([
            doc.user_id ? resolveUsersProfilesAndVip([doc.user_id]) : Promise.resolve(new Map()),
            tvFleet.getTvPolicy(),
            doc.user_id
                ? TvDeviceSession.find({
                    user_id: doc.user_id,
                    session_id: { $ne: doc.session_id }
                })
                    .sort({ revoked: 1, last_heartbeat_at: -1, last_active_at: -1 })
                    .limit(20)
                    .lean()
                    .catch(() => [])
                : Promise.resolve([]),
            doc.tv_id
                ? TvPairAuditLog.find({ tv_id: doc.tv_id })
                    .sort({ created_at: -1 })
                    .limit(10)
                    .lean()
                    .catch(() => [])
                : Promise.resolve([]),
            TvBannedDevice.findOne({
                is_active: true,
                $or: banOr
            }).lean().catch(() => null)
        ]);

        const enriched = enrichSessionDoc(doc, {
            bySid: presence.bySid,
            byTvId: presence.byTvId,
            bannedByTvId,
            bannedByHwId,
            userMap
        });

        const otherUserDevices = otherDocs.map((o) => enrichSessionDoc(o, {
            bySid: presence.bySid,
            byTvId: presence.byTvId,
            bannedByTvId,
            bannedByHwId,
            userMap
        }));

        const profile = doc.user_id ? userMap.get(String(doc.user_id)) : null;
        const limitInfo = resolveUserTvLimit({
            role: profile?.role || 'user',
            isVip: Boolean(profile?.isVip),
            vipPlan: profile?.vipPlan || 'FREE',
            policy
        });
        const activeUserTvCount = (doc.revoked ? 0 : 1) + otherDocs.filter((o) => !o.revoked).length;
        const nowMs = Date.now();

        return res.json({
            success: true,
            device: enriched,
            user: doc.user_id ? {
                id: String(doc.user_id),
                name: profile?.name || enriched.user_name || 'Thành viên',
                email: profile?.email || doc.user_email || '',
                role: profile?.role || 'user',
                avatar_url: profile?.avatar_url || '',
                isVip: Boolean(profile?.isVip),
                vipPlan: profile?.vipPlan || 'FREE',
                is_blocked: Boolean(profile?.is_blocked),
                tier: limitInfo.tier,
                limit: limitInfo.limit,
                activeTvCount: activeUserTvCount
            } : null,
            otherUserDevices,
            pairHistory: pairLogs.map((l) => ({
                ...l,
                effectiveStatus: computePairEffectiveStatus(l, nowMs)
            })),
            banRecord: banRecord || null
        });
    } catch (err) {
        console.error('[Admin TV Device Detail] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải chi tiết thiết bị Smart TV.' });
    }
});

// ============================================================================
// 4. POST /api/admin/tv/sessions/:sessionId/revoke — Đăng xuất từ xa 1 TV
// ============================================================================
router.post('/sessions/:sessionId/revoke', async (req, res) => {
    try {
        const rawParam = decodeURIComponent(String(req.params.sessionId || '').trim());
        const reason = String(req.body?.reason || 'admin_revoked').trim().slice(0, 300) || 'admin_revoked';
        const actor = getAdminActor(req);

        let doc = await TvDeviceSession.findOne({ session_id: rawParam }).lean();
        if (!doc && isObjectIdString(rawParam)) {
            doc = await TvDeviceSession.findById(rawParam).lean().catch(() => null);
        }
        if (!doc) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy phiên Smart TV cần đăng xuất.' });
        }

        const result = await tvFleet.revokeSession(doc.session_id, {
            reason,
            adminId: actor.adminId
        });

        logAdminAction(req, {
            action: 'tv_revoke_session',
            target_type: 'tv_session',
            target_id: doc.session_id,
            target_name: doc.device_name || doc.tv_id || doc.session_id,
            before: {
                revoked: Boolean(doc.revoked),
                tv_id: doc.tv_id,
                user_id: doc.user_id,
                user_email: doc.user_email || ''
            },
            after: {
                revoked: true,
                revoked_reason: reason,
                revoked_by: actor.adminId
            },
            note: `Đăng xuất từ xa Smart TV "${doc.device_name || doc.tv_id}" (${doc.user_email || doc.user_id}). Lý do: ${reason}`
        });

        const deliveredCount = Number(result?.deliveredCount ?? 0);

        return res.json({
            success: true,
            message: deliveredCount > 0
                ? `Đã đăng xuất từ xa thiết bị "${doc.device_name || doc.tv_id}" và đồng bộ tức thì tới ${deliveredCount} Smart TV đang mở.`
                : `Đã đăng xuất từ xa thiết bị "${doc.device_name || doc.tv_id}".`,
            sessionId: doc.session_id,
            tvId: doc.tv_id,
            revoked: true,
            deliveredCount,
            result
        });
    } catch (err) {
        console.error('[Admin TV Revoke Session] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi đăng xuất phiên Smart TV.' });
    }
});

// ============================================================================
// 5. DELETE /api/admin/tv/sessions/:sessionId — Xóa hẳn bản ghi phiên TV
// ============================================================================
router.delete('/sessions/:sessionId', async (req, res) => {
    try {
        const rawParam = decodeURIComponent(String(req.params.sessionId || '').trim());
        const reason = String(req.body?.reason || '').trim().slice(0, 300);

        let doc = await TvDeviceSession.findOne({ session_id: rawParam }).lean();
        if (!doc && isObjectIdString(rawParam)) {
            doc = await TvDeviceSession.findById(rawParam).lean().catch(() => null);
        }
        if (!doc) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy bản ghi phiên Smart TV để xóa.' });
        }

        // Dọn sạch RAM presenceMap + sessionCheckCache trước khi xóa cứng bản ghi
        if (typeof tvFleet.revokeSession === 'function') {
            await tvFleet.revokeSession(doc.session_id, {
                reason: reason || 'admin_deleted',
                adminId: getAdminActor(req).adminId
            }).catch(() => {});
        }
        await TvDeviceSession.deleteOne({ _id: doc._id });
        if (typeof tvFleet.invalidateSessionCache === 'function') {
            tvFleet.invalidateSessionCache(doc.session_id);
        }

        logAdminAction(req, {
            action: 'tv_delete_session',
            target_type: 'tv_session',
            target_id: doc.session_id,
            target_name: doc.device_name || doc.tv_id || doc.session_id,
            before: {
                session_id: doc.session_id,
                tv_id: doc.tv_id,
                hardware_id: doc.hardware_id || '',
                user_id: doc.user_id,
                user_email: doc.user_email || '',
                device_name: doc.device_name || '',
                revoked: Boolean(doc.revoked)
            },
            after: { deleted: true },
            note: reason || `Xóa vĩnh viễn bản ghi phiên Smart TV "${doc.device_name || doc.tv_id}"`
        });

        return res.json({
            success: true,
            message: `Đã xóa bản ghi phiên thiết bị "${doc.device_name || doc.tv_id}".`,
            deletedSessionId: doc.session_id
        });
    } catch (err) {
        console.error('[Admin TV Delete Session] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi xóa bản ghi phiên Smart TV.' });
    }
});

// ============================================================================
// 6. POST /api/admin/tv/users/:userId/revoke-all — Đăng xuất toàn bộ TV của 1 user
// ============================================================================
router.post('/users/:userId/revoke-all', async (req, res) => {
    try {
        const userId = String(req.params.userId || '').trim();
        if (!userId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã người dùng.' });
        }

        const actor = getAdminActor(req);
        const rawPin = req.body?.pin ?? req.body?.deletePin;
        const requirePin = Boolean(req.body?.requirePin);
        const hasPinInput = rawPin !== undefined && rawPin !== null && String(rawPin).trim() !== '';

        // Xác thực mã PIN 6 số nếu chế độ requirePin bật hoặc Admin có truyền PIN
        if (requirePin || hasPinInput) {
            const pinCheck = await adminDeletePin.verifyAdminDeletePin({
                pin: rawPin,
                adminId: actor.adminId,
                ip: actor.ip
            });
            if (!pinCheck.ok) {
                if (pinCheck.code === 'PIN_MISMATCH' || pinCheck.code === 'PIN_LOCKED') {
                    logAdminAction(req, {
                        action: 'tv_revoke_all_pin_failed',
                        target_type: 'user',
                        target_id: userId,
                        target_name: userId,
                        after: { code: pinCheck.code, remainingAttempts: pinCheck.remainingAttempts },
                        note: `Nhập sai mã PIN khi thu hồi toàn bộ Smart TV của user ${userId}`
                    });
                }
                const statusCode = pinCheck.code === 'PIN_LOCKED' ? 429 : (pinCheck.code === 'PIN_MISMATCH' ? 403 : 400);
                return res.status(statusCode).json({
                    success: false,
                    code: pinCheck.code,
                    message: pinCheck.message,
                    remainingAttempts: pinCheck.remainingAttempts,
                    retryAfterSeconds: pinCheck.retryAfterSeconds
                });
            }
        }

        const cleanReason = String(req.body?.reason || '').trim().slice(0, 300) || 'admin_revoke_all';
        const result = await tvFleet.revokeAllUserSessions(userId, {
            reason: cleanReason,
            adminId: actor.adminId
        });

        const revokedCount = typeof result === 'number'
            ? result
            : Number(result?.revokedCount ?? result?.modifiedCount ?? result?.count ?? 0);
        const deliveredCount = Number(result?.deliveredCount ?? 0);

        logAdminAction(req, {
            action: 'tv_revoke_all_user_sessions',
            target_type: 'user',
            target_id: userId,
            target_name: String(req.body?.userEmail || req.body?.userName || userId),
            after: { revokedCount, deliveredCount, reason: cleanReason },
            note: `Đăng xuất toàn bộ ${revokedCount} thiết bị Smart TV của tài khoản ${userId}. Lý do: ${cleanReason}`
        });

        return res.json({
            success: true,
            message: revokedCount > 0
                ? (deliveredCount > 0
                    ? `Đã đăng xuất toàn bộ ${revokedCount} thiết bị Smart TV và đẩy lệnh tức thì tới ${deliveredCount} TV đang mở.`
                    : `Đã đăng xuất toàn bộ ${revokedCount} thiết bị Smart TV của thành viên này.`)
                : 'Thành viên này hiện không có phiên Smart TV nào đang hoạt động.',
            userId,
            revokedCount,
            deliveredCount
        });
    } catch (err) {
        console.error('[Admin TV Revoke All User Sessions] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi đăng xuất toàn bộ Smart TV của người dùng.' });
    }
});

// ============================================================================
// 7. GET /api/admin/tv/users/:userId/devices — Tab Smart TV (N) trong User Inspector Drawer
// ============================================================================
router.get('/users/:userId/devices', async (req, res) => {
    try {
        const userId = String(req.params.userId || '').trim();
        if (!userId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã người dùng.' });
        }

        const presence = buildPresenceLookups();
        const [docs, userMap, policy, banLookups] = await Promise.all([
            TvDeviceSession.find({ user_id: userId })
                .sort({ revoked: 1, last_heartbeat_at: -1, last_active_at: -1, created_at: -1 })
                .limit(50)
                .lean(),
            resolveUsersProfilesAndVip([userId]),
            tvFleet.getTvPolicy(),
            getActiveBannedLookups()
        ]);

        const profile = userMap.get(userId) || null;
        const limitInfo = resolveUserTvLimit({
            role: profile?.role || 'user',
            isVip: Boolean(profile?.isVip),
            vipPlan: profile?.vipPlan || 'FREE',
            policy
        });
        const concurrentLimit = resolveUserConcurrentLimit({
            role: profile?.role || 'user',
            isVip: Boolean(profile?.isVip),
            vipPlan: profile?.vipPlan || 'FREE',
            policy
        });

        const devices = docs.map((doc) => enrichSessionDoc(doc, {
            bySid: presence.bySid,
            byTvId: presence.byTvId,
            bannedByTvId: banLookups.bannedByTvId,
            bannedByHwId: banLookups.bannedByHwId,
            userMap
        }));

        const activeDevices = devices.filter((d) => !d.revoked);
        const activeCount = activeDevices.length;
        const onlineCount = activeDevices.filter((d) => d.isOnline).length;

        return res.json({
            success: true,
            userId,
            limit: limitInfo.limit,
            concurrentLimit,
            tier: limitInfo.tier,
            isVip: Boolean(profile?.isVip),
            vipPlan: profile?.vipPlan || 'FREE',
            activeCount,
            onlineCount,
            totalCount: devices.length,
            isOverLimit: activeCount > limitInfo.limit,
            devices
        });
    } catch (err) {
        console.error('[Admin TV User Devices] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải danh sách Smart TV của thành viên.' });
    }
});

// ============================================================================
// 8. POST /api/admin/tv/devices/:tvId/ban — Khóa cứng thiết bị TV (BẮT BUỘC PIN 6 SỐ)
// ============================================================================
router.post('/devices/:tvId/ban', async (req, res) => {
    try {
        const tvId = decodeURIComponent(String(req.params.tvId || '').trim());
        if (!tvId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã thiết bị Smart TV (tv_id).' });
        }

        const actor = getAdminActor(req);
        const pin = req.body?.pin ?? req.body?.deletePin;

        // Chốt bảo vệ bắt buộc: Xác thực Mã PIN 6 số phía Server (chung 1 cơ chế với DELETE /users/:id)
        const pinCheck = await adminDeletePin.verifyAdminDeletePin({
            pin,
            adminId: actor.adminId,
            ip: actor.ip
        });

        if (!pinCheck.ok) {
            if (pinCheck.code === 'PIN_MISMATCH' || pinCheck.code === 'PIN_LOCKED') {
                logAdminAction(req, {
                    action: 'tv_ban_device_pin_failed',
                    target_type: 'tv_device',
                    target_id: tvId,
                    target_name: tvId,
                    after: {
                        code: pinCheck.code,
                        failedCount: pinCheck.failedCount,
                        remainingAttempts: pinCheck.remainingAttempts
                    },
                    note: `Nhập sai mã PIN 6 số khi khóa cứng Smart TV ${tvId}`
                });
            }
            const statusCode = pinCheck.code === 'PIN_LOCKED' ? 429 : (pinCheck.code === 'PIN_MISMATCH' ? 403 : 400);
            return res.status(statusCode).json({
                success: false,
                code: pinCheck.code,
                message: pinCheck.message,
                remainingAttempts: pinCheck.remainingAttempts,
                retryAfterSeconds: pinCheck.retryAfterSeconds
            });
        }

        // Bổ sung thông tin phần cứng từ session gần nhất hoặc presenceMap nếu body chưa gửi đủ
        const [latestSession, latestPair] = await Promise.all([
            TvDeviceSession.findOne({ tv_id: tvId }).sort({ last_active_at: -1 }).lean().catch(() => null),
            TvPairAuditLog.findOne({ tv_id: tvId }).sort({ created_at: -1 }).lean().catch(() => null)
        ]);
        const presence = buildPresenceLookups();
        const liveEntry = presence.byTvId.get(tvId) || null;

        const hardwareId = String(
            req.body?.hardwareId || req.body?.hardware_id || latestSession?.hardware_id || latestPair?.hardware_id || liveEntry?.hardwareId || ''
        ).trim();
        const deviceName = String(
            req.body?.deviceName || req.body?.device_name || latestSession?.device_name || latestPair?.device_name || liveEntry?.deviceName || 'Smart TV'
        ).trim().slice(0, 140);
        const brand = String(
            req.body?.brand || latestSession?.brand || latestPair?.brand || liveEntry?.brand || 'Unknown'
        ).trim().slice(0, 80);
        const model = String(
            req.body?.model || latestSession?.model || latestPair?.model || liveEntry?.model || ''
        ).trim().slice(0, 100);
        const ip = String(
            req.body?.ip || req.body?.ip_last_seen || latestSession?.ip_address || latestPair?.tv_ip || liveEntry?.ip || ''
        ).trim();
        const reason = String(req.body?.reason || '').trim().slice(0, 300) || 'Vi phạm chính sách sử dụng Smart TV';

        let expiresAt = null;
        const rawExp = req.body?.expiresAt ?? req.body?.expires_at ?? null;
        if (rawExp) {
            const parsedExp = new Date(rawExp);
            if (!Number.isNaN(parsedExp.getTime())) {
                expiresAt = parsedExp;
            }
        }

        const banResult = await tvFleet.banDevice({
            tvId,
            hardwareId,
            deviceName,
            brand,
            model,
            ip,
            reason,
            adminId: actor.adminId,
            expiresAt
        });
        const banDoc = banResult?.ban || banResult;
        const revokedCount = Number(banResult?.revokedCount || 0);
        const deliveredCount = Number(banResult?.deliveredCount ?? 0);

        logAdminAction(req, {
            action: 'tv_ban_device',
            target_type: 'tv_device',
            target_id: tvId,
            target_name: deviceName || tvId,
            before: { is_banned: false },
            after: {
                is_banned: true,
                tv_id: tvId,
                hardware_id: hardwareId,
                brand,
                model,
                reason,
                revoked_sessions: revokedCount,
                deliveredCount,
                expires_at: expiresAt
            },
            note: `Khóa cứng thiết bị Smart TV "${deviceName}" (${tvId}) — xác thực PIN 6 số. Lý do: ${reason}`
        });

        return res.json({
            success: true,
            message: deliveredCount > 0
                ? `Đã khóa cứng thiết bị Smart TV "${deviceName}" (${tvId}) và khóa tức thì ${deliveredCount} TV đang mở.`
                : `Đã khóa cứng thiết bị Smart TV "${deviceName}" (${tvId}) và thu hồi toàn bộ phiên đang hoạt động.`,
            data: banDoc,
            ban: banDoc,
            revokedCount,
            deliveredCount
        });
    } catch (err) {
        console.error('[Admin TV Ban Device] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi khóa cứng thiết bị Smart TV.' });
    }
});

// ============================================================================
// 9. DELETE /api/admin/tv/devices/:tvId/ban — Mở khóa thiết bị Smart TV
// ============================================================================
router.delete('/devices/:tvId/ban', async (req, res) => {
    try {
        const tvIdOrBanId = decodeURIComponent(String(req.params.tvId || '').trim());
        if (!tvIdOrBanId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã thiết bị cần mở khóa.' });
        }

        const actor = getAdminActor(req);
        const reason = String(req.body?.reason || '').trim().slice(0, 300);

        const unbanned = await tvFleet.unbanDevice(tvIdOrBanId, { adminId: actor.adminId });
        const firstDoc = Array.isArray(unbanned?.unbannedDocs) ? unbanned.unbannedDocs[0] : null;
        const displayName = firstDoc?.device_name || firstDoc?.tv_id || unbanned?.device_name || unbanned?.tv_id || tvIdOrBanId;
        const unbannedCount = Number(unbanned?.unbannedCount ?? (firstDoc ? 1 : 0));

        logAdminAction(req, {
            action: 'tv_unban_device',
            target_type: 'tv_device',
            target_id: tvIdOrBanId,
            target_name: displayName,
            before: { is_active: true },
            after: { is_active: false, unbannedCount },
            note: reason || `Mở khóa thiết bị Smart TV ${firstDoc?.tv_id || tvIdOrBanId}`
        });

        return res.json({
            success: true,
            message: unbannedCount > 0
                ? `Đã mở khóa thiết bị Smart TV "${displayName}".`
                : `Thiết bị "${displayName}" hiện không nằm trong danh sách khóa.`,
            unbannedCount,
            data: unbanned
        });
    } catch (err) {
        console.error('[Admin TV Unban Device] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi mở khóa thiết bị Smart TV.' });
    }
});

// ============================================================================
// 10. GET /api/admin/tv/banned — Danh sách thiết bị bị khóa cứng
// ============================================================================
router.get('/banned', async (req, res) => {
    try {
        const page = clampInt(req.query.page, 1, 1, 10000);
        const limit = clampInt(req.query.limit, 50, 1, 100);
        const q = String(req.query.q || '').trim();
        const includeInactive = req.query.includeInactive === '1' || req.query.includeInactive === 'true';

        const filter = {};
        if (!includeInactive) {
            filter.is_active = true;
        }
        if (q) {
            const rx = new RegExp(escapeRegex(q), 'i');
            filter.$or = [
                { tv_id: rx },
                { hardware_id: rx },
                { device_name: rx },
                { brand: rx },
                { model: rx },
                { ip_last_seen: rx },
                { reason: rx }
            ];
        }

        const [total, devices] = await Promise.all([
            TvBannedDevice.countDocuments(filter),
            TvBannedDevice.find(filter)
                .sort({ banned_at: -1, created_at: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .lean()
        ]);

        return res.json({
            success: true,
            devices,
            total,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        });
    } catch (err) {
        console.error('[Admin TV Banned List] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải danh sách thiết bị bị khóa.' });
    }
});

// ============================================================================
// 11. GET /api/admin/tv/pair-logs — Nhật ký ghép mã QR (có phân trang & phát hiện bất thường)
// ============================================================================
router.get('/pair-logs', async (req, res) => {
    try {
        const page = clampInt(req.query.page, 1, 1, 10000);
        const limit = clampInt(req.query.limit, 25, 1, 100);
        const q = String(req.query.q || '').trim();
        const status = String(req.query.status || 'all').trim().toLowerCase();

        const now = new Date();
        const nowMs = now.getTime();
        const since24h = new Date(nowMs - 24 * 60 * 60 * 1000);

        const filter = {};
        const andConditions = [];

        if (q) {
            const rx = new RegExp(escapeRegex(q), 'i');
            andConditions.push({
                $or: [
                    { pair_id: rx },
                    { code_hint: rx },
                    { tv_id: rx },
                    { hardware_id: rx },
                    { device_name: rx },
                    { brand: rx },
                    { model: rx },
                    { tv_ip: rx },
                    { tv_masked_ip: rx },
                    { phone_ip: rx },
                    { phone_masked_ip: rx },
                    { user_email: rx },
                    { user_id: rx }
                ]
            });
        }

        if (status === 'live') {
            andConditions.push({
                final_status: { $in: ['pending', 'scanned'] },
                expires_at: { $gt: now }
            });
        } else if (status === 'confirmed') {
            andConditions.push({
                final_status: { $in: ['confirmed', 'consumed'] }
            });
        } else if (status === 'rejected') {
            andConditions.push({
                final_status: { $in: ['rejected', 'blocked', 'cancelled'] }
            });
        } else if (status === 'expired') {
            andConditions.push({
                $or: [
                    { final_status: 'expired' },
                    {
                        final_status: { $in: ['pending', 'scanned'] },
                        expires_at: { $lte: now }
                    }
                ]
            });
        } else if (status === 'mismatch') {
            andConditions.push({
                $or: [
                    { ip_mismatch: true },
                    { subnet_mismatch: true },
                    { country_mismatch: true },
                    { risk_score: { $gt: 0 } }
                ]
            });
        }

        if (andConditions.length > 0) {
            filter.$and = andConditions;
        }

        const [total, rawLogs, liveCount, mismatchCount24h] = await Promise.all([
            TvPairAuditLog.countDocuments(filter),
            TvPairAuditLog.find(filter)
                .sort({ created_at: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .lean(),
            TvPairAuditLog.countDocuments({
                final_status: { $in: ['pending', 'scanned'] },
                expires_at: { $gt: now }
            }).catch(() => 0),
            TvPairAuditLog.countDocuments({
                created_at: { $gte: since24h },
                $or: [
                    { ip_mismatch: true },
                    { subnet_mismatch: true },
                    { country_mismatch: true }
                ]
            }).catch(() => 0)
        ]);

        const logs = rawLogs.map((log) => ({
            ...log,
            effectiveStatus: computePairEffectiveStatus(log, nowMs)
        }));

        return res.json({
            success: true,
            logs,
            liveCount,
            mismatchCount24h,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        });
    } catch (err) {
        console.error('[Admin TV Pair Logs] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải nhật ký ghép mã QR.' });
    }
});

// ============================================================================
// 12. POST /api/admin/tv/pair-logs/:pairId/cancel — Hủy ngay 1 mã QR đang sống
// ============================================================================
router.post('/pair-logs/:pairId/cancel', async (req, res) => {
    try {
        const rawPairId = decodeURIComponent(String(req.params.pairId || '').trim());
        if (!rawPairId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã phiên ghép nối QR (pairId).' });
        }

        const actor = getAdminActor(req);
        const reason = String(req.body?.reason || 'admin_cancelled').trim().slice(0, 300) || 'admin_cancelled';

        let log = await TvPairAuditLog.findOne({ pair_id: rawPairId }).lean();
        if (!log && isObjectIdString(rawPairId)) {
            log = await TvPairAuditLog.findById(rawPairId).lean().catch(() => null);
        }
        const targetPairId = log?.pair_id || rawPairId;

        const [pairSessionDel] = await Promise.all([
            TvPairSession.deleteMany({ pair_id: targetPairId }).catch(() => ({ deletedCount: 0 })),
            typeof tvFleet.cancelPairAudit === 'function'
                ? tvFleet.cancelPairAudit(targetPairId, { adminId: actor.adminId, reason }).catch(() => null)
                : TvPairAuditLog.updateOne(
                    { pair_id: targetPairId },
                    { $set: { final_status: 'cancelled', rejected_at: new Date() } }
                ).catch(() => null)
        ]);

        if (!log && !(pairSessionDel && pairSessionDel.deletedCount > 0)) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy mã ghép nối QR cần hủy.' });
        }

        logAdminAction(req, {
            action: 'tv_cancel_pair_code',
            target_type: 'tv_pair',
            target_id: targetPairId,
            target_name: log?.code_hint || log?.tv_id || targetPairId,
            before: { final_status: log?.final_status || 'pending' },
            after: { final_status: 'cancelled', deletedLiveSessions: Number(pairSessionDel?.deletedCount || 0) },
            note: `Hủy mã ghép nối QR (${log?.code_hint || targetPairId}) cho TV ${log?.tv_id || ''}. Lý do: ${reason}`
        });

        return res.json({
            success: true,
            message: 'Đã hủy mã ghép nối QR thành công.',
            pairId: targetPairId
        });
    } catch (err) {
        console.error('[Admin TV Cancel Pair] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi hủy mã ghép nối QR.' });
    }
});

// ============================================================================
// 13. GET & PUT /api/admin/tv/config — Chính sách giới hạn TV & Remote Config / APK / Ticker
// ============================================================================
router.get('/config', async (req, res) => {
    try {
        const [policy, remote] = await Promise.all([
            tvFleet.getTvPolicy(),
            tvFleet.getTvRemoteConfig()
        ]);
        return res.json({
            success: true,
            policy,
            remote
        });
    } catch (err) {
        console.error('[Admin TV Get Config] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi đọc cấu hình Smart TV.' });
    }
});

router.put('/config', async (req, res) => {
    try {
        const actor = getAdminActor(req);
        const body = req.body || {};
        const incomingPolicy = body.policy && typeof body.policy === 'object' ? body.policy : null;
        const incomingRemote = body.remote && typeof body.remote === 'object' ? body.remote : null;

        if (!incomingPolicy && !incomingRemote) {
            return res.status(400).json({
                success: false,
                message: 'Vui lòng cung cấp dữ liệu policy hoặc remote để cập nhật.'
            });
        }

        const [beforePolicy, beforeRemote] = await Promise.all([
            tvFleet.getTvPolicy(),
            tvFleet.getTvRemoteConfig()
        ]);

        let updatedPolicy = beforePolicy;
        let updatedRemote = beforeRemote;
        let deliveredCount = 0;

        if (incomingPolicy) {
            const cleanPolicy = {};
            if (incomingPolicy.maxRegisteredTvs && typeof incomingPolicy.maxRegisteredTvs === 'object') {
                cleanPolicy.maxRegisteredTvs = {
                    free: clampInt(incomingPolicy.maxRegisteredTvs.free, beforePolicy?.maxRegisteredTvs?.free ?? 1, 1, 50),
                    vip: clampInt(incomingPolicy.maxRegisteredTvs.vip, beforePolicy?.maxRegisteredTvs?.vip ?? 3, 1, 100),
                    vip_year: clampInt(incomingPolicy.maxRegisteredTvs.vip_year, beforePolicy?.maxRegisteredTvs?.vip_year ?? 5, 1, 100),
                    admin: clampInt(incomingPolicy.maxRegisteredTvs.admin, beforePolicy?.maxRegisteredTvs?.admin ?? 20, 1, 200)
                };
            }
            if (incomingPolicy.maxConcurrentStreams && typeof incomingPolicy.maxConcurrentStreams === 'object') {
                cleanPolicy.maxConcurrentStreams = {
                    free: clampInt(incomingPolicy.maxConcurrentStreams.free, beforePolicy?.maxConcurrentStreams?.free ?? 1, 1, 20),
                    vip: clampInt(incomingPolicy.maxConcurrentStreams.vip, beforePolicy?.maxConcurrentStreams?.vip ?? 2, 1, 50),
                    vip_year: clampInt(incomingPolicy.maxConcurrentStreams.vip_year, beforePolicy?.maxConcurrentStreams?.vip_year ?? 3, 1, 50),
                    admin: clampInt(incomingPolicy.maxConcurrentStreams.admin, beforePolicy?.maxConcurrentStreams?.admin ?? 10, 1, 100)
                };
            }
            if (incomingPolicy.limitMode !== undefined) {
                const mode = String(incomingPolicy.limitMode || '').trim();
                if (!VALID_LIMIT_MODES.has(mode)) {
                    return res.status(400).json({
                        success: false,
                        message: 'Chế độ giới hạn thiết bị không hợp lệ (chỉ chấp nhận strict_block hoặc auto_kick_oldest).'
                    });
                }
                cleanPolicy.limitMode = mode;
            }
            if (incomingPolicy.qrRatePer10mAlert !== undefined) {
                cleanPolicy.qrRatePer10mAlert = clampInt(
                    incomingPolicy.qrRatePer10mAlert,
                    beforePolicy?.qrRatePer10mAlert ?? 10,
                    1,
                    1000
                );
            }

            updatedPolicy = await tvFleet.updateTvPolicy(cleanPolicy, {
                adminId: actor.adminId,
                adminEmail: actor.adminEmail,
                adminName: actor.adminName
            });
        }

        if (incomingRemote) {
            const cleanRemote = {};
            if (incomingRemote.minAppBuild !== undefined) {
                cleanRemote.minAppBuild = clampInt(incomingRemote.minAppBuild, beforeRemote?.minAppBuild ?? 1, 1, 1000000);
            }
            if (incomingRemote.latestAppVersion !== undefined) {
                cleanRemote.latestAppVersion = String(incomingRemote.latestAppVersion || '').trim().slice(0, 40) || '1.1.0';
            }
            if (incomingRemote.forceUpdate !== undefined) {
                cleanRemote.forceUpdate = Boolean(incomingRemote.forceUpdate);
            }
            if (incomingRemote.apkDownloadUrl !== undefined) {
                const rawUrl = String(incomingRemote.apkDownloadUrl || '').trim().slice(0, 600);
                if (rawUrl && !/^https?:\/\//i.test(rawUrl)) {
                    return res.status(400).json({
                        success: false,
                        message: 'Đường dẫn tải APK phải bắt đầu bằng http:// hoặc https://.'
                    });
                }
                cleanRemote.apkDownloadUrl = rawUrl;
            }
            if (incomingRemote.releaseNotes !== undefined) {
                cleanRemote.releaseNotes = String(incomingRemote.releaseNotes || '').trim().slice(0, 2000);
            }
            if (incomingRemote.maintenanceMode !== undefined) {
                cleanRemote.maintenanceMode = Boolean(incomingRemote.maintenanceMode);
            }
            if (incomingRemote.maintenanceMessage !== undefined) {
                cleanRemote.maintenanceMessage = String(incomingRemote.maintenanceMessage || '').trim().slice(0, 500);
            }
            if (incomingRemote.activationCodeEnabled !== undefined) {
                cleanRemote.activationCodeEnabled = Boolean(incomingRemote.activationCodeEnabled);
            }
            if (incomingRemote.broadcastTicker && typeof incomingRemote.broadcastTicker === 'object') {
                const bt = incomingRemote.broadcastTicker;
                let rawLevel = String(bt.level || beforeRemote?.broadcastTicker?.level || 'info').trim().toLowerCase();
                if (rawLevel === 'danger') rawLevel = 'urgent';
                let expIso = null;
                if (bt.expiresAt) {
                    const parsed = new Date(bt.expiresAt);
                    if (!Number.isNaN(parsed.getTime())) expIso = parsed.toISOString();
                }
                cleanRemote.broadcastTicker = {
                    enabled: Boolean(bt.enabled),
                    text: String(bt.text || '').trim().slice(0, 500),
                    level: VALID_TICKER_LEVELS.has(rawLevel) ? rawLevel : 'info',
                    expiresAt: expIso
                };
            }

            const prevVersion = Number(beforeRemote?.configVersion || 1);
            updatedRemote = await tvFleet.updateTvRemoteConfig(cleanRemote, {
                adminId: actor.adminId,
                adminEmail: actor.adminEmail,
                adminName: actor.adminName
            });

            // Đảm bảo configVersion tự động tăng khi remote thay đổi (phòng trường hợp service chưa tăng sẵn)
            if (updatedRemote && Number(updatedRemote.configVersion || 0) <= prevVersion) {
                updatedRemote = await tvFleet.updateTvRemoteConfig(
                    { configVersion: prevVersion + 1 },
                    { adminId: actor.adminId, adminEmail: actor.adminEmail, adminName: actor.adminName }
                );
            }
            deliveredCount = Number(updatedRemote?._deliveredCount ?? 0);
        }

        logAdminAction(req, {
            action: 'tv_update_config',
            target_type: 'setting',
            target_id: 'tv_config',
            target_name: 'Cấu Hình Smart TV & APK',
            before: {
                policy: incomingPolicy ? beforePolicy : undefined,
                remote: incomingRemote ? beforeRemote : undefined
            },
            after: {
                policy: incomingPolicy ? updatedPolicy : undefined,
                remote: incomingRemote ? updatedRemote : undefined,
                deliveredCount
            },
            note: String(body.note || '').trim().slice(0, 300) || 'Cập nhật chính sách & cấu hình từ xa Smart TV'
        });

        return res.json({
            success: true,
            message: incomingRemote && deliveredCount > 0
                ? `Đã lưu cấu hình và đồng bộ tức thì tới ${deliveredCount} Smart TV đang mở!`
                : 'Đã lưu cấu hình Smart TV thành công!',
            deliveredCount,
            configVersion: Number(updatedRemote?.configVersion || 1),
            policy: updatedPolicy,
            remote: updatedRemote
        });
    } catch (err) {
        console.error('[Admin TV Update Config] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi lưu cấu hình Smart TV.' });
    }
});

module.exports = router;

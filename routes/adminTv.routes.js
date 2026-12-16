/**
 * routes/adminTv.routes.js
 * Admin API quản trị toàn diện hệ sinh thái Smart TV APhim (Fleet, Presence, QR Audit, Device Ban, Policy & Remote Config)
 * Mounted at: /api/admin/tv
 */
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const dns = require('dns');
const net = require('net');
const axios = require('axios');

const { requireAdmin } = require('../middleware/adminAuth.middleware');
const { supabaseAdmin } = require('../lib/supabase');
const { TV_QUERY_MAX_TIME_MS } = require('../lib/mongodb');
const adminDeletePin = require('../lib/adminDeletePin.service');
const tvFleet = require('../lib/tvFleet.service');
const securityShield = require('../lib/securityShield');
const TvDeviceSession = require('../models/TvDeviceSession');
const TvPairSession = require('../models/TvPairSession');
const TvPairAuditLog = require('../models/TvPairAuditLog');
const TvBannedDevice = require('../models/TvBannedDevice');
const AdminLog = require('../models/AdminLog');

const QUERY_MAX_TIME_MS = Number(TV_QUERY_MAX_TIME_MS || 3000) || 3000;
const EXPORT_MAX_TIME_MS = 5000;
const EXPORT_MAX_ROWS = 2000;
const OVERVIEW_CACHE_FRESH_TTL_MS = 20 * 1000;
const OVERVIEW_CACHE_STALE_TTL_MS = 60 * 1000;
const APK_CHECK_TIMEOUT_MS = 8000;
const APK_CHECK_MAX_REDIRECTS = 2;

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
const VALID_CONCURRENT_STREAM_ACTIONS = new Set(['warn_only', 'kick_oldest']);
const VALID_TV_HERO_MODES = new Set(['auto', 'featured_sync']);
const VALID_TICKER_LEVELS = new Set(['info', 'warning', 'urgent', 'critical']);
const PROTECTED_ADMIN_ROLES = new Set(['admin', 'superadmin', 'moderator']);
const TV_AUDIT_TARGET_TYPES = ['tv', 'tv_device', 'tv_session', 'tv_pair', 'tv_config', 'tv_fleet', 'tv_ip', 'tv_broadcast'];

// 20s SWR RAM cache + single-flight dedup map cho GET /api/admin/tv/overview
const overviewCacheStore = new Map();
const overviewInFlight = new Map();
let overviewCacheEpoch = 0;

function invalidateOverviewCache() {
    overviewCacheEpoch++;
    overviewCacheStore.clear();
    overviewInFlight.clear();
}

if (typeof tvFleet.registerConfigUpdatedHook === 'function') {
    tvFleet.registerConfigUpdatedHook(() => {
        invalidateOverviewCache();
    });
}

function getAdminRole(req) {
    return String(req.adminRole || req.admin?.profile?.role || req.admin?.role || 'admin').trim().toLowerCase();
}

function requireTvSuperAdmin(req, res, next) {
    if (getAdminRole(req) === 'tv_operator') {
        return res.status(403).json({
            success: false,
            code: 'FORBIDDEN_TV_OPERATOR',
            message: 'Tài khoản vận hành (tv_operator) không có quyền thực hiện thao tác cấp cao này.'
        });
    }
    return next();
}

function getAdminActor(req) {
    const adminId = String(req.admin?.id || req.admin?.profile?.id || '').trim();
    const adminName = String(
        req.admin?.profile?.name || req.admin?.user_metadata?.name || req.admin?.email || 'Admin'
    ).trim();
    const adminEmail = String(req.admin?.profile?.email || req.admin?.email || adminName).trim();
    const adminRole = getAdminRole(req);
    const ip = typeof tvFleet.extractClientIp === 'function'
        ? tvFleet.extractClientIp(req)
        : String(
            req.headers['cf-connecting-ip']
            || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
            || req.ip
            || ''
        ).trim();
    return { adminId, adminName, adminEmail, adminRole, ip };
}

function sendSelfLockoutGuard(res) {
    return res.status(400).json({
        success: false,
        code: 'SELF_LOCKOUT_GUARD',
        message: 'Không thể tự khóa/thu hồi chính tài khoản Admin đang thao tác.'
    });
}

/**
 * Xác thực nghiêm ngặt Mã PIN 6 số phía Server (KHÔNG BAO GIỜ opt-in theo client)
 * Ghi nhật ký mọi lần sai / bị khóa vào AdminLog.
 */
async function enforceAdminPin(req, res, actionName, targetLabel, opts = {}) {
    const actor = getAdminActor(req);
    const rawPin = req.body?.pin ?? req.body?.deletePin ?? req.headers['x-admin-pin'];
    const cleanPin = rawPin === undefined || rawPin === null ? '' : String(rawPin).trim();
    const targetIdStr = String(targetLabel || '').trim() || String(actionName || 'tv_action');
    const targetType = String(opts.targetType || 'tv_fleet');

    // Kiểm tra trạng thái đang bị khóa brute-force trước tiên
    if (typeof adminDeletePin.getLockoutStatus === 'function') {
        const lock = adminDeletePin.getLockoutStatus(actor.adminId, actor.ip);
        if (lock && lock.locked) {
            logAdminAction(req, {
                action: `${actionName}_pin_failed`,
                target_type: targetType,
                target_id: targetIdStr,
                target_name: targetIdStr,
                after: { code: 'PIN_LOCKED', retryAfterSeconds: lock.retryAfterSeconds },
                note: `Tài khoản đang bị khóa PIN khi thực hiện ${actionName} (${targetIdStr})`
            });
            res.status(429).json({
                success: false,
                code: 'PIN_LOCKED',
                message: `Bạn đã nhập sai mã PIN quá ${adminDeletePin.MAX_FAILED_ATTEMPTS || 5} lần. Vui lòng thử lại sau ${Math.ceil(lock.retryAfterSeconds / 60)} phút.`,
                remainingAttempts: 0,
                retryAfterSeconds: lock.retryAfterSeconds
            });
            return { ok: false };
        }
    }

    if (!cleanPin) {
        logAdminAction(req, {
            action: `${actionName}_pin_failed`,
            target_type: targetType,
            target_id: targetIdStr,
            target_name: targetIdStr,
            after: { code: 'PIN_REQUIRED' },
            note: `Thiếu mã PIN 6 số khi thực hiện ${actionName} (${targetIdStr})`
        });
        res.status(400).json({
            success: false,
            code: 'PIN_REQUIRED',
            message: opts.requiredMessage || 'Thao tác này yêu cầu xác thực Mã PIN quản trị 6 số.'
        });
        return { ok: false };
    }

    const pinCheck = await adminDeletePin.verifyAdminDeletePin({
        pin: cleanPin,
        adminId: actor.adminId,
        ip: actor.ip
    });

    if (!pinCheck || !pinCheck.ok) {
        const rawCode = pinCheck?.code || 'PIN_MISMATCH';
        const mappedCode = rawCode === 'PIN_LOCKED' ? 'PIN_LOCKED' : 'INVALID_PIN';
        const statusCode = rawCode === 'PIN_LOCKED' ? 429 : (rawCode === 'PIN_MISMATCH' ? 403 : 400);

        logAdminAction(req, {
            action: `${actionName}_pin_failed`,
            target_type: targetType,
            target_id: targetIdStr,
            target_name: targetIdStr,
            after: {
                code: mappedCode,
                rawCode,
                failedCount: pinCheck?.failedCount,
                remainingAttempts: pinCheck?.remainingAttempts
            },
            note: `Nhập sai mã PIN 6 số khi thực hiện ${actionName} (${targetIdStr})`
        });

        res.status(statusCode).json({
            success: false,
            code: mappedCode,
            message: pinCheck?.message || 'Mã PIN 6 số không chính xác.',
            remainingAttempts: pinCheck?.remainingAttempts,
            retryAfterSeconds: pinCheck?.retryAfterSeconds || 0
        });
        return { ok: false };
    }

    return { ok: true, source: pinCheck.source };
}

function sanitizeText(val, maxLen = 300, opts = {}) {
    if (typeof tvFleet.stripHtmlAndControl === 'function') {
        return tvFleet.stripHtmlAndControl(val, maxLen, opts);
    }
    return String(val ?? '').trim().slice(0, maxLen);
}

function safeDecodeURIComponent(val) {
    const s = String(val ?? '');
    try {
        return decodeURIComponent(s);
    } catch (_) {
        return s;
    }
}

function escapeCsvCell(val) {
    const raw = val === null || val === undefined
        ? ''
        : (val instanceof Date
            ? val.toISOString()
            : (typeof val === 'object' ? JSON.stringify(val) : String(val)));
    const startsDangerous = /^[=+\-@\t\r]/.test(raw);
    let str = raw.replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
    if (startsDangerous || /^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
    }
    if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

function buildCsvPayload(columns, rows) {
    const header = columns.map((c) => escapeCsvCell(c.label || c.key)).join(',');
    const lines = rows.map((row) => columns.map((c) => {
        const value = typeof c.get === 'function' ? c.get(row) : row?.[c.key];
        return escapeCsvCell(value);
    }).join(','));
    return `\uFEFF${header}\r\n${lines.join('\r\n')}`;
}

function hasCriticalConfigChanges(incomingRemote, beforeRemote) {
    if (!incomingRemote || typeof incomingRemote !== 'object') return [];
    const changed = [];
    const prev = beforeRemote || {};

    if (incomingRemote.apkDownloadUrl !== undefined) {
        const nextUrl = String(incomingRemote.apkDownloadUrl || '').trim();
        const prevUrl = String(prev.apkDownloadUrl || '').trim();
        if (nextUrl !== prevUrl) changed.push('apkDownloadUrl');
    }

    if (incomingRemote.apkSha256 !== undefined) {
        const nextSha = String(incomingRemote.apkSha256 || '').trim().toLowerCase();
        const prevSha = String(prev.apkSha256 || '').trim().toLowerCase();
        if (nextSha !== prevSha) changed.push('apkSha256');
    }

    const criticalBoolFields = [
        'maintenanceMode',
        'forceUpdate',
        'pausePairing',
        'pauseTvLogin',
        'pauseTaiAppDownload',
        'disableGuestTv',
        'pauseTvEnrichment',
        'blockCountryMismatchPair'
    ];
    for (const field of criticalBoolFields) {
        if (incomingRemote[field] !== undefined && Boolean(incomingRemote[field]) !== Boolean(prev[field])) {
            changed.push(field);
        }
    }

    if (incomingRemote.broadcastTicker && typeof incomingRemote.broadcastTicker === 'object') {
        const bt = incomingRemote.broadcastTicker;
        const nextEnabled = Boolean(bt.enabled);
        let rawLevel = String(bt.level || prev?.broadcastTicker?.level || 'info').trim().toLowerCase();
        if (rawLevel === 'danger') rawLevel = 'urgent';
        const nextLevel = VALID_TICKER_LEVELS.has(rawLevel) ? rawLevel : 'info';
        if (nextEnabled && (nextLevel === 'urgent' || nextLevel === 'critical')) {
            const prevTicker = prev.broadcastTicker || {};
            const nextText = sanitizeText(bt.text, 280);
            let nextExp = null;
            if (bt.expiresAt) {
                const parsed = new Date(bt.expiresAt);
                if (!Number.isNaN(parsed.getTime())) nextExp = parsed.toISOString();
            }
            const tickerChanged = (
                Boolean(prevTicker.enabled) !== nextEnabled ||
                String(prevTicker.level || 'info') !== nextLevel ||
                String(prevTicker.text || '') !== nextText ||
                String(prevTicker.expiresAt || '') !== String(nextExp || '')
            );
            if (tickerChanged) {
                changed.push(`broadcastTicker(${nextLevel})`);
            }
        }
    }

    return changed;
}

function isPrivateIpForApkCheck(ip) {
    if (!ip || typeof ip !== 'string') return true;
    const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
    if (!clean) return true;
    if (typeof securityShield.isPrivateOrReservedIp === 'function' && securityShield.isPrivateOrReservedIp(clean)) {
        return true;
    }
    if (clean.startsWith('::ffff:')) {
        const suffix = clean.slice(7);
        if (net.isIPv4(suffix)) return isPrivateIpForApkCheck(suffix);
        const hexPair = suffix.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
        if (hexPair) {
            const hi = parseInt(hexPair[1], 16);
            const lo = parseInt(hexPair[2], 16);
            return isPrivateIpForApkCheck(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
        }
        return true;
    }
    if (net.isIPv6(clean)) {
        if (clean === '::' || clean === '::1' || clean.startsWith('::')) return true;
        const firstHextet = parseInt(clean.split(':')[0], 16);
        if (Number.isNaN(firstHextet)) return true;
        if ((firstHextet & 0xfe00) === 0xfc00) return true;
        if ((firstHextet & 0xffc0) === 0xfe80) return true;
        if ((firstHextet & 0xff00) === 0xff00) return true;
    }
    return false;
}

async function assertSafeApkUrlWithDns(rawUrl) {
    const check = tvFleet.validateSafeApkUrl(rawUrl);
    if (!check.ok) {
        return { ok: false, code: 'INVALID_APK_URL', error: check.error };
    }
    let parsed;
    try {
        parsed = new URL(check.url);
    } catch (_) {
        return { ok: false, code: 'INVALID_APK_URL', error: 'URL tải APK không hợp lệ.' };
    }
    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (typeof securityShield.isTrapDomain === 'function' && securityShield.isTrapDomain(hostname)) {
        return { ok: false, code: 'INVALID_APK_URL', error: 'Tên miền tải APK nằm trong danh sách bị chặn.' };
    }
    try {
        const records = await dns.promises.lookup(hostname, { all: true });
        if (!records || records.length === 0) {
            return { ok: false, code: 'DNS_LOOKUP_FAILED', error: 'Không thể phân giải tên miền tải APK.' };
        }
        for (const rec of records) {
            if (isPrivateIpForApkCheck(rec.address)) {
                return { ok: false, code: 'UNSAFE_APK_HOST', error: 'Tên miền tải APK phân giải về địa chỉ IP nội bộ không được phép.' };
            }
        }
    } catch (_) {
        return { ok: false, code: 'DNS_LOOKUP_FAILED', error: 'Không thể phân giải tên miền tải APK.' };
    }
    return { ok: true, url: check.url };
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
    }).maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => []);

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
    const adminId = actor.adminId;
    const cleanup = tvFleet.registerAdminStreamClient(res, adminId);

    let closed = false;
    const onClose = () => {
        if (closed) return;
        closed = true;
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
        // Heartbeat ping 25s được quản lý tập trung bởi tvFleet.startSharedSseHeartbeat()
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
        const text = sanitizeText(body.text, 280);

        if (enabled && !text) {
            return res.status(400).json({
                success: false,
                message: 'Vui lòng nhập nội dung thông báo trước khi phát sóng tới Smart TV.'
            });
        }

        let rawLevel = String(body.level || 'info').trim().toLowerCase();
        if (rawLevel === 'danger') rawLevel = 'urgent';
        const level = VALID_TICKER_LEVELS.has(rawLevel) ? rawLevel : 'info';

        // Bắt buộc xác thực PIN 6 số cho thông báo mức urgent / critical
        if (level === 'urgent' || level === 'critical') {
            const pinGuard = await enforceAdminPin(req, res, 'tv_broadcast_now', `broadcast:${level}`, {
                targetType: 'tv_broadcast',
                requiredMessage: `Phát thông báo khẩn cấp (${level}) tới toàn bộ Smart TV yêu cầu xác thực Mã PIN 6 số.`
            });
            if (!pinGuard.ok) return;
        }

        let expiresAt = null;
        const rawExp = body.expiresAt ?? body.expires_at ?? null;
        if (rawExp) {
            const parsed = new Date(rawExp);
            if (!Number.isNaN(parsed.getTime())) {
                expiresAt = parsed.toISOString();
            }
        }

        const beforeRemote = await tvFleet.getTvRemoteConfig();
        const saveToBellInbox = Boolean(body.saveToBellInbox);
        const bellTitle = sanitizeText(body.title || body.bellTitle, 120);
        const bellActionRoute = String(body.actionRoute || '').trim().toLowerCase();
        const remotePatch = {
            broadcastTicker: {
                enabled,
                text,
                level,
                expiresAt
            }
        };

        let savedNotification = null;
        if (enabled && saveToBellInbox) {
            const rawNotifLvl = String(body.notificationLevel || level || 'info').trim().toLowerCase();
            const notifLevel = (rawNotifLvl === 'critical' || rawNotifLvl === 'urgent' || rawNotifLvl === 'danger')
                ? 'urgent'
                : (rawNotifLvl === 'warning' ? 'warning' : (rawNotifLvl === 'gold' ? 'gold' : 'info'));
            const candidate = {
                id: `notif_${crypto.randomBytes(4).toString('hex')}`,
                title: bellTitle || 'Thông báo từ APhim TV',
                body: text,
                level: notifLevel,
                createdAt: new Date().toISOString(),
                expiresAt,
                actionRoute: bellActionRoute
            };
            const existingNotifs = Array.isArray(beforeRemote?.notifications) ? beforeRemote.notifications : [];
            const nextNotifs = typeof tvFleet.sanitizeTvNotifications === 'function'
                ? tvFleet.sanitizeTvNotifications([candidate, ...existingNotifs])
                : [candidate, ...existingNotifs].slice(0, 10);
            remotePatch.notifications = nextNotifs;
            savedNotification = nextNotifs[0] || null;
        }

        const updatedRemote = await tvFleet.updateTvRemoteConfig(
            remotePatch,
            {
                adminId: actor.adminId,
                adminEmail: actor.adminEmail,
                adminName: actor.adminName
            }
        );

        invalidateOverviewCache();
        try { global.invalidateTaiAppCache?.(); } catch (_) {}

        const deliveredCount = Number(updatedRemote?._deliveredCount ?? 0);
        const configVersion = Number(updatedRemote?.configVersion || 1);

        logAdminAction(req, {
            action: 'tv_broadcast_now',
            target_type: 'tv_broadcast',
            target_id: 'broadcast_ticker',
            target_name: enabled
                ? (savedNotification ? 'Phát Thông Báo Smart TV & Lưu Hộp Chuông' : 'Phát Thông Báo Smart TV Tức Thì')
                : 'Tắt Thông Báo Smart TV',
            before: {
                broadcastTicker: beforeRemote?.broadcastTicker || null,
                notificationsCount: Array.isArray(beforeRemote?.notifications) ? beforeRemote.notifications.length : 0
            },
            after: {
                broadcastTicker: updatedRemote?.broadcastTicker || null,
                savedNotification,
                notificationsCount: Array.isArray(updatedRemote?.notifications) ? updatedRemote.notifications.length : 0,
                configVersion,
                deliveredCount
            },
            note: enabled
                ? `Phát sóng ticker tức thì (${level})${savedNotification ? ' + lưu Chuông TV' : ''}: "${text.slice(0, 120)}" tới ${deliveredCount} Smart TV đang mở`
                : `Tắt thanh thông báo TV và đồng bộ tới ${deliveredCount} Smart TV đang mở`
        });

        return res.json({
            success: true,
            message: enabled
                ? (savedNotification
                    ? `Đã phát sóng tức thì & lưu vào Chuông Thông báo trên ${deliveredCount} Smart TV đang mở.`
                    : `Đã đồng bộ tức thì thông báo tới ${deliveredCount} Smart TV đang mở.`)
                : `Đã tắt thông báo và đồng bộ tức thì tới ${deliveredCount} Smart TV đang mở.`,
            deliveredCount,
            configVersion,
            savedNotification,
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
// 1. GET /api/admin/tv/overview — KPIs, Charts, Top Users, QR Spam Alerts (20s SWR + Single-Flight)
// ============================================================================
async function computeTvOverviewPayload() {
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
        qrSpamAgg,
        appVersionAgg,
        topAbusiveIps24hAgg,
        concurrentViolators,
        blockedIpsList,
        pinStatus
    ] = await Promise.all([
        TvDeviceSession.aggregate([
            { $match: { tv_id: { $nin: ['', null] } } },
            { $group: { _id: '$tv_id' } },
            { $count: 'total' }
        ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []),
        TvDeviceSession.countDocuments({ revoked: false }).maxTimeMS(QUERY_MAX_TIME_MS).catch(() => 0),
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
        ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []),
        TvBannedDevice.countDocuments({
            is_active: true,
            $or: [{ expires_at: null }, { expires_at: { $gt: now } }]
        }).maxTimeMS(QUERY_MAX_TIME_MS).catch(() => 0),
        TvDeviceSession.aggregate([
            { $match: { revoked: false } },
            { $group: { _id: { $ifNull: ['$platform', 'web-tv'] }, count: { $sum: 1 } } },
            { $sort: { count: -1 } }
        ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []),
        TvDeviceSession.aggregate([
            { $match: { revoked: false } },
            { $group: { _id: { $ifNull: ['$brand', 'Unknown'] }, count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 12 }
        ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []),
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
        ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []),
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
        ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []),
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
        ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []),
        TvDeviceSession.aggregate([
            { $match: { revoked: false } },
            {
                $group: {
                    _id: {
                        app_version: { $ifNull: ['$app_version', '1.1.0'] },
                        app_build: { $ifNull: ['$app_build', 1] }
                    },
                    count: { $sum: 1 }
                }
            },
            { $sort: { count: -1, '_id.app_build': -1 } },
            { $limit: 15 }
        ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []),
        TvPairAuditLog.aggregate([
            { $match: { created_at: { $gte: since24h }, tv_ip: { $nin: ['', null] } } },
            {
                $group: {
                    _id: '$tv_ip',
                    maskedIp: { $first: '$tv_masked_ip' },
                    total: { $sum: 1 },
                    rejected: {
                        $sum: {
                            $cond: [{ $in: ['$final_status', ['rejected', 'blocked', 'cancelled']] }, 1, 0]
                        }
                    },
                    expired: {
                        $sum: {
                            $cond: [
                                {
                                    $or: [
                                        { $eq: ['$final_status', 'expired'] },
                                        {
                                            $and: [
                                                { $in: ['$final_status', ['pending', 'scanned']] },
                                                { $lte: ['$expires_at', now] }
                                            ]
                                        }
                                    ]
                                },
                                1,
                                0
                            ]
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
                    },
                    lastAt: { $max: '$created_at' },
                    tvIds: { $addToSet: '$tv_id' }
                }
            },
            { $match: { total: { $gte: 5 } } },
            { $sort: { total: -1, mismatch: -1, rejected: -1 } },
            { $limit: 10 }
        ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []),
        typeof tvFleet.getConcurrentStreamViolators === 'function'
            ? tvFleet.getConcurrentStreamViolators({ policy }).catch(() => [])
            : Promise.resolve([]),
        typeof tvFleet.listTvBlockedIps === 'function'
            ? tvFleet.listTvBlockedIps().catch(() => [])
            : Promise.resolve([]),
        typeof adminDeletePin.getPinSecurityStatus === 'function'
            ? adminDeletePin.getPinSecurityStatus().catch(() => ({ source: 'unknown', isDefault: false, updatedAt: null }))
            : Promise.resolve({ source: 'unknown', isDefault: false, updatedAt: null })
    ]);

    const totalRegisteredTvs = Number(distinctTvAgg?.[0]?.total || 0);
    const qrPairs24h = Number(qr24hAgg?.[0]?.total || 0);
    const qrConfirmed24h = Number(qr24hAgg?.[0]?.confirmed || 0);
    const blockedIpsCount = Array.isArray(blockedIpsList) ? blockedIpsList.length : 0;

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

    // App version breakdown
    const appVersionBreakdown = (appVersionAgg || [])
        .filter((row) => Number(row?.count || 0) > 0)
        .map((row) => ({
            app_version: String(row?._id?.app_version || '1.1.0').trim() || '1.1.0',
            app_build: Number(row?._id?.app_build || 1) || 1,
            count: Number(row.count || 0)
        }));

    // Top abusive IPs in last 24h (count >= 5)
    const topAbusiveIps24h = (topAbusiveIps24hAgg || []).map((item) => ({
        ip: String(item._id || ''),
        maskedIp: item.maskedIp || (typeof tvFleet.maskIp === 'function' ? tvFleet.maskIp(item._id) : String(item._id || '')),
        total: Number(item.total || 0),
        rejected: Number(item.rejected || 0),
        expired: Number(item.expired || 0),
        mismatch: Number(item.mismatch || 0),
        lastAt: item.lastAt || null,
        sampleTvIds: Array.isArray(item.tvIds) ? item.tvIds.filter(Boolean).slice(0, 5) : []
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
        overLimitUsersCount,
        blockedIpsCount,
        concurrentViolatorsCount: Array.isArray(concurrentViolators) ? concurrentViolators.length : 0
    };

    return {
        success: true,
        kpis,
        ...kpis,
        platformBreakdown,
        brandBreakdown,
        appVersionBreakdown,
        qrTrend7d,
        topUsers: enrichedUsers,
        qrSpamAlerts,
        topAbusiveIps24h,
        concurrentViolators: Array.isArray(concurrentViolators) ? concurrentViolators : [],
        blockedIpsCount,
        pinStatus,
        qrRateThreshold: spamThreshold,
        recentEvents: typeof tvFleet.getRecentRealtimeEvents === 'function'
            ? tvFleet.getRecentRealtimeEvents()
            : [],
        sseStats: typeof tvFleet.getSseStats === 'function'
            ? tvFleet.getSseStats()
            : { tvStreamCount: 0, adminStreamCount: 0 },
        generatedAt: now.toISOString()
    };
}

function overlayLiveOverviewStats(basePayload, pinStatusOverride = null) {
    if (!basePayload || typeof basePayload !== 'object') return basePayload;
    const onlineStats = normalizeOnlineStats(tvFleet.getOnlineStats ? tvFleet.getOnlineStats() : {});
    const sseStats = typeof tvFleet.getSseStats === 'function'
        ? tvFleet.getSseStats()
        : (basePayload.sseStats || { tvStreamCount: 0, adminStreamCount: 0 });
    const recentEvents = typeof tvFleet.getRecentRealtimeEvents === 'function'
        ? tvFleet.getRecentRealtimeEvents()
        : (basePayload.recentEvents || []);
    const mergedKpis = {
        ...(basePayload.kpis || {}),
        onlineTotal: onlineStats.onlineTotal,
        onlineAuthed: onlineStats.onlineAuthed,
        onlineGuest: onlineStats.onlineGuest,
        watchingCount: onlineStats.watchingCount
    };
    return {
        ...basePayload,
        kpis: mergedKpis,
        ...mergedKpis,
        pinStatus: pinStatusOverride || basePayload.pinStatus,
        sseStats,
        recentEvents
    };
}

async function getOverviewWithSwr(forceFresh = false) {
    const cacheKey = 'tv_overview:v1';
    const now = Date.now();
    const cached = !forceFresh ? overviewCacheStore.get(cacheKey) : null;

    if (cached) {
        const ageMs = now - cached.cachedAt;
        if (ageMs < OVERVIEW_CACHE_FRESH_TTL_MS) {
            return { data: cached.data, fromCache: true, stale: false, ageMs };
        }
        if (ageMs < OVERVIEW_CACHE_STALE_TTL_MS) {
            const reqEpoch = overviewCacheEpoch;
            const existing = overviewInFlight.get(cacheKey);
            if (!existing || existing.epoch !== reqEpoch) {
                const bg = Promise.resolve()
                    .then(() => computeTvOverviewPayload())
                    .then((fresh) => {
                        if (fresh && reqEpoch === overviewCacheEpoch) {
                            overviewCacheStore.set(cacheKey, { data: fresh, cachedAt: Date.now() });
                        }
                        return fresh;
                    })
                    .catch((err) => {
                        console.warn('[Admin TV Overview SWR] Background refresh warn:', err?.message || err);
                    })
                    .finally(() => {
                        const cur = overviewInFlight.get(cacheKey);
                        if (cur && cur.promise === bg) overviewInFlight.delete(cacheKey);
                    });
                overviewInFlight.set(cacheKey, { epoch: reqEpoch, promise: bg });
            }
            return { data: cached.data, fromCache: true, stale: true, ageMs };
        }
    }

    const reqEpoch = overviewCacheEpoch;
    const inflightKey = forceFresh ? `${cacheKey}:fresh` : cacheKey;
    const existing = overviewInFlight.get(inflightKey);
    if (existing && existing.epoch === reqEpoch) {
        const data = await existing.promise;
        return { data, fromCache: false, stale: false, ageMs: 0 };
    }

    const p = Promise.resolve()
        .then(() => computeTvOverviewPayload())
        .then((fresh) => {
            if (fresh && reqEpoch === overviewCacheEpoch) {
                overviewCacheStore.set(cacheKey, { data: fresh, cachedAt: Date.now() });
            }
            return fresh;
        })
        .finally(() => {
            const cur = overviewInFlight.get(inflightKey);
            if (cur && cur.promise === p) overviewInFlight.delete(inflightKey);
        });
    overviewInFlight.set(inflightKey, { epoch: reqEpoch, promise: p });
    const data = await p;
    return { data, fromCache: false, stale: false, ageMs: 0 };
}

router.get('/overview', async (req, res) => {
    try {
        const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true' || req.query.force === '1';
        const swr = await getOverviewWithSwr(forceFresh);
        let payload = swr.data;
        if (swr.fromCache) {
            const livePinStatus = typeof adminDeletePin.getPinSecurityStatus === 'function'
                ? await adminDeletePin.getPinSecurityStatus().catch(() => null)
                : null;
            payload = overlayLiveOverviewStats(payload, livePinStatus);
        }
        return res.json(payload);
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
        const watchingOnly = status === 'watching' || req.query.watching === '1' || req.query.watching === 'true';
        const overLimitOnly = req.query.overLimit === '1' || req.query.overLimit === 'true';

        const presence = buildPresenceLookups();
        const onlineStats = normalizeOnlineStats(tvFleet.getOnlineStats ? tvFleet.getOnlineStats() : {});
        const { activeBans, bannedByTvId, bannedByHwId } = await getActiveBannedLookups();

        // Filter guest online devices from RAM presenceMap
        const qLower = q.toLowerCase();
        let guestOnlineDevices = presence.guestEntries
            .map((entry) => mapGuestPresenceToDevice(entry, { bannedByTvId, bannedByHwId }))
            .filter((g) => {
                if (watchingOnly && g.presenceState !== 'watching') return false;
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
        const rawBrands = await TvDeviceSession.distinct('brand').maxTimeMS(QUERY_MAX_TIME_MS).catch(() => []);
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
        } else if (status === 'online' && !watchingOnly) {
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

        if (watchingOnly) {
            filter.revoked = false;
            const watchingSids = [];
            for (const [sidKey, entry] of presence.bySid.entries()) {
                if (sidKey && entry && entry.state === 'watching') watchingSids.push(sidKey);
            }
            const watchingAuthedTvIds = [];
            for (const entry of presence.byTvId.values()) {
                if (entry && entry.state === 'watching' && entry.userId && entry.tvId) {
                    watchingAuthedTvIds.push(entry.tvId);
                }
            }
            if (watchingSids.length === 0 && watchingAuthedTvIds.length === 0) {
                return res.json({
                    success: true,
                    devices: [],
                    guestOnlineDevices,
                    availableBrands,
                    onlineStats,
                    pagination: { total: 0, page, limit, totalPages: 1 }
                });
            }
            const watchingOr = [];
            if (watchingSids.length > 0) watchingOr.push({ session_id: { $in: watchingSids } });
            if (watchingAuthedTvIds.length > 0) watchingOr.push({ tv_id: { $in: watchingAuthedTvIds } });
            andConditions.push({ $or: watchingOr });
        }

        if (overLimitOnly) {
            filter.revoked = false;
            const policy = await tvFleet.getTvPolicy();
            const activeByUser = await TvDeviceSession.aggregate([
                { $match: { revoked: false, user_id: { $nin: ['', null] } } },
                { $group: { _id: '$user_id', tvCount: { $sum: 1 } } },
                { $match: { tvCount: { $gt: 1 } } }
            ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => []);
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
            TvDeviceSession.countDocuments(filter).maxTimeMS(QUERY_MAX_TIME_MS),
            TvDeviceSession.find(filter)
                .sort({ revoked: 1, last_heartbeat_at: -1, last_active_at: -1, created_at: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .maxTimeMS(QUERY_MAX_TIME_MS)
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

        const shouldReturnGuests = status === 'online' || status === 'watching' || status === 'all' || watchingOnly || req.query.includeGuests === '1';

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

        let doc = await TvDeviceSession.findOne({ session_id: rawParam }).maxTimeMS(QUERY_MAX_TIME_MS).lean();
        if (!doc && isObjectIdString(rawParam)) {
            doc = await TvDeviceSession.findById(rawParam).maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null);
        }
        if (!doc && !rawParam.startsWith('guest:')) {
            doc = await TvDeviceSession.findOne({ tv_id: rawParam })
                .sort({ revoked: 1, last_heartbeat_at: -1, last_active_at: -1 })
                .maxTimeMS(QUERY_MAX_TIME_MS)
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
                    .maxTimeMS(QUERY_MAX_TIME_MS)
                    .lean()
                    .catch(() => []),
                TvBannedDevice.findOne({
                    is_active: true,
                    $or: [
                        { tv_id: guestPresence.tvId },
                        ...(guestPresence.hardwareId ? [{ hardware_id: guestPresence.hardwareId }] : [])
                    ]
                }).maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null)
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
                    .maxTimeMS(QUERY_MAX_TIME_MS)
                    .lean()
                    .catch(() => [])
                : Promise.resolve([]),
            doc.tv_id
                ? TvPairAuditLog.find({ tv_id: doc.tv_id })
                    .sort({ created_at: -1 })
                    .limit(10)
                    .maxTimeMS(QUERY_MAX_TIME_MS)
                    .lean()
                    .catch(() => [])
                : Promise.resolve([]),
            TvBannedDevice.findOne({
                is_active: true,
                $or: banOr
            }).maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null)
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
// 4A. POST /api/admin/tv/sessions/revoke-all-fleet — Thu hồi KHẨN CẤP toàn bộ phiên Smart TV (PIN + SuperAdmin)
// ============================================================================
router.post('/sessions/revoke-all-fleet', requireTvSuperAdmin, async (req, res) => {
    try {
        const actor = getAdminActor(req);
        const pinGuard = await enforceAdminPin(req, res, 'tv_revoke_all_fleet', 'all_fleet_sessions', {
            targetType: 'tv_fleet',
            requiredMessage: 'Thu hồi khẩn cấp toàn bộ phiên Smart TV yêu cầu xác thực Mã PIN 6 số.'
        });
        if (!pinGuard.ok) return;

        const reason = sanitizeText(req.body?.reason, 160) || 'admin_panic_revoke_all';
        const result = await tvFleet.revokeAllFleetSessions({
            reason,
            adminId: actor.adminId,
            adminEmail: actor.adminEmail
        });

        invalidateOverviewCache();

        const revokedCount = Number(result?.revokedCount ?? 0);
        const deliveredCount = Number(result?.deliveredCount ?? 0);
        const closedAuthedStreams = Number(result?.closedAuthedStreams ?? 0);

        logAdminAction(req, {
            action: 'tv_revoke_all_fleet',
            target_type: 'tv_fleet',
            target_id: 'all_fleet',
            target_name: 'Toàn bộ phiên Smart TV',
            after: { revokedCount, deliveredCount, closedAuthedStreams, reason },
            note: `Thu hồi khẩn cấp toàn bộ ${revokedCount} phiên Smart TV — đồng bộ ${deliveredCount} TV (đóng ${closedAuthedStreams} luồng). Lý do: ${reason}`
        });

        return res.json({
            success: true,
            message: `Đã thu hồi khẩn cấp toàn bộ ${revokedCount} phiên Smart TV và đẩy lệnh tức thì tới ${deliveredCount} thiết bị đang mở.`,
            revokedCount,
            deliveredCount,
            closedAuthedStreams
        });
    } catch (err) {
        console.error('[Admin TV Revoke All Fleet] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi thu hồi khẩn cấp toàn bộ phiên Smart TV.' });
    }
});

// ============================================================================
// 4. POST /api/admin/tv/sessions/:sessionId/revoke — Đăng xuất từ xa 1 TV
// ============================================================================
router.post('/sessions/:sessionId/revoke', async (req, res) => {
    try {
        const rawParam = safeDecodeURIComponent(String(req.params.sessionId || '').trim());
        const reason = sanitizeText(req.body?.reason, 300) || 'admin_revoked';
        const actor = getAdminActor(req);

        let doc = await TvDeviceSession.findOne({ session_id: rawParam }).maxTimeMS(QUERY_MAX_TIME_MS).lean();
        if (!doc && isObjectIdString(rawParam)) {
            doc = await TvDeviceSession.findById(rawParam).maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null);
        }
        if (!doc) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy phiên Smart TV cần đăng xuất.' });
        }

        // Chống tự khóa/thu hồi chính tài khoản Admin đang thao tác
        if (actor.adminId && doc.user_id && String(doc.user_id) === actor.adminId) {
            if (req.body?.allowSelf !== true) {
                return sendSelfLockoutGuard(res);
            }
            const pinGuard = await enforceAdminPin(req, res, 'tv_revoke_session_self', doc.session_id, {
                targetType: 'tv_session',
                requiredMessage: 'Tự thu hồi phiên Smart TV của chính bạn yêu cầu xác thực Mã PIN 6 số.'
            });
            if (!pinGuard.ok) return;
        }

        const result = await tvFleet.revokeSession(doc.session_id, {
            reason,
            adminId: actor.adminId
        });

        invalidateOverviewCache();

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
// 5. DELETE /api/admin/tv/sessions/:sessionId — Xóa hẳn bản ghi phiên TV (BẮT BUỘC PIN 6 SỐ)
// ============================================================================
router.delete('/sessions/:sessionId', async (req, res) => {
    try {
        const rawParam = safeDecodeURIComponent(String(req.params.sessionId || '').trim());
        const reason = sanitizeText(req.body?.reason, 300);
        const actor = getAdminActor(req);

        let doc = await TvDeviceSession.findOne({ session_id: rawParam }).maxTimeMS(QUERY_MAX_TIME_MS).lean();
        if (!doc && isObjectIdString(rawParam)) {
            doc = await TvDeviceSession.findById(rawParam).maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null);
        }
        if (!doc) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy bản ghi phiên Smart TV để xóa.' });
        }

        // Chống tự khóa/xóa chính tài khoản Admin đang thao tác
        if (actor.adminId && doc.user_id && String(doc.user_id) === actor.adminId && req.body?.allowSelf !== true) {
            return sendSelfLockoutGuard(res);
        }

        const pinGuard = await enforceAdminPin(req, res, 'tv_delete_session', doc.session_id, {
            targetType: 'tv_session',
            requiredMessage: 'Xóa vĩnh viễn bản ghi phiên Smart TV yêu cầu xác thực Mã PIN 6 số.'
        });
        if (!pinGuard.ok) return;

        // Dọn sạch RAM presenceMap + sessionCheckCache trước khi xóa cứng bản ghi
        let deliveredCount = 0;
        if (typeof tvFleet.revokeSession === 'function') {
            const revRes = await tvFleet.revokeSession(doc.session_id, {
                reason: reason || 'admin_deleted',
                adminId: actor.adminId
            }).catch(() => null);
            deliveredCount = Number(revRes?.deliveredCount ?? 0);
        }
        await TvDeviceSession.deleteOne({ _id: doc._id }, { maxTimeMS: QUERY_MAX_TIME_MS });
        if (typeof tvFleet.invalidateSessionCache === 'function') {
            tvFleet.invalidateSessionCache(doc.session_id);
        }

        invalidateOverviewCache();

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
            after: { deleted: true, deliveredCount },
            note: reason || `Xóa vĩnh viễn bản ghi phiên Smart TV "${doc.device_name || doc.tv_id}"`
        });

        return res.json({
            success: true,
            message: deliveredCount > 0
                ? `Đã xóa bản ghi phiên thiết bị "${doc.device_name || doc.tv_id}" và đồng bộ tức thì tới ${deliveredCount} TV đang mở.`
                : `Đã xóa bản ghi phiên thiết bị "${doc.device_name || doc.tv_id}".`,
            deletedSessionId: doc.session_id,
            deliveredCount
        });
    } catch (err) {
        console.error('[Admin TV Delete Session] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi xóa bản ghi phiên Smart TV.' });
    }
});

// ============================================================================
// 6. POST /api/admin/tv/users/:userId/revoke-all — Đăng xuất toàn bộ TV của 1 user (BẮT BUỘC PIN 6 SỐ)
// ============================================================================
router.post('/users/:userId/revoke-all', async (req, res) => {
    try {
        const userId = String(req.params.userId || '').trim();
        if (!userId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã người dùng.' });
        }

        const actor = getAdminActor(req);

        // Chống tự thu hồi toàn bộ TV của chính tài khoản Admin đang thao tác
        if (actor.adminId && userId === actor.adminId && req.body?.allowSelf !== true) {
            return sendSelfLockoutGuard(res);
        }

        // Bắt buộc xác thực Mã PIN 6 số vô điều kiện phía Server (không cho phép opt-in từ client)
        const pinGuard = await enforceAdminPin(req, res, 'tv_revoke_all', userId, {
            targetType: 'user',
            requiredMessage: 'Thu hồi toàn bộ Smart TV của tài khoản này yêu cầu xác thực Mã PIN 6 số.'
        });
        if (!pinGuard.ok) return;

        const cleanReason = sanitizeText(req.body?.reason, 300) || 'admin_revoke_all';
        const result = await tvFleet.revokeAllUserSessions(userId, {
            reason: cleanReason,
            adminId: actor.adminId
        });

        invalidateOverviewCache();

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
                .maxTimeMS(QUERY_MAX_TIME_MS)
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
// 8. POST /api/admin/tv/devices/:tvId/ban — Khóa cứng thiết bị TV (BẮT BUỘC PIN 6 SỐ + SuperAdmin)
// ============================================================================
router.post('/devices/:tvId/ban', requireTvSuperAdmin, async (req, res) => {
    try {
        const tvId = safeDecodeURIComponent(String(req.params.tvId || '').trim());
        if (!tvId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã thiết bị Smart TV (tv_id).' });
        }

        const actor = getAdminActor(req);

        // Bổ sung thông tin phần cứng + kiểm tra tự khóa chính thiết bị của Admin đang thao tác
        const [latestSession, latestPair, adminOwnedSession] = await Promise.all([
            TvDeviceSession.findOne({ tv_id: tvId }).sort({ last_active_at: -1 }).maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null),
            TvPairAuditLog.findOne({ tv_id: tvId }).sort({ created_at: -1 }).maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null),
            actor.adminId
                ? TvDeviceSession.findOne({ tv_id: tvId, user_id: actor.adminId, revoked: false })
                    .select('session_id user_id')
                    .maxTimeMS(QUERY_MAX_TIME_MS)
                    .lean()
                    .catch(() => null)
                : Promise.resolve(null)
        ]);
        const presence = buildPresenceLookups();
        const liveEntry = presence.byTvId.get(tvId) || null;

        const isAdminOwnDevice = Boolean(
            actor.adminId && (
                adminOwnedSession ||
                (latestSession && !latestSession.revoked && String(latestSession.user_id || '') === actor.adminId) ||
                (liveEntry && String(liveEntry.userId || '') === actor.adminId)
            )
        );
        if (isAdminOwnDevice && req.body?.allowSelf !== true) {
            return sendSelfLockoutGuard(res);
        }

        // Chốt bảo vệ bắt buộc: Xác thực Mã PIN 6 số phía Server
        const pinGuard = await enforceAdminPin(req, res, 'tv_ban_device', tvId, {
            targetType: 'tv_device',
            requiredMessage: 'Khóa cứng thiết bị Smart TV yêu cầu xác thực Mã PIN 6 số.'
        });
        if (!pinGuard.ok) return;

        const hardwareId = String(
            req.body?.hardwareId || req.body?.hardware_id || latestSession?.hardware_id || latestPair?.hardware_id || liveEntry?.hardwareId || ''
        ).trim();
        const deviceName = sanitizeText(
            req.body?.deviceName || req.body?.device_name || latestSession?.device_name || latestPair?.device_name || liveEntry?.deviceName || 'Smart TV',
            140
        ) || 'Smart TV';
        const brand = sanitizeText(
            req.body?.brand || latestSession?.brand || latestPair?.brand || liveEntry?.brand || 'Unknown',
            80
        ) || 'Unknown';
        const model = sanitizeText(
            req.body?.model || latestSession?.model || latestPair?.model || liveEntry?.model || '',
            100
        );
        const ip = String(
            req.body?.ip || req.body?.ip_last_seen || latestSession?.ip_address || latestPair?.tv_ip || liveEntry?.ip || ''
        ).trim();
        const reason = sanitizeText(req.body?.reason, 300) || 'Vi phạm chính sách sử dụng Smart TV';

        let expiresAt = null;
        const rawExp = req.body?.expiresAt ?? req.body?.expires_at ?? null;
        if (rawExp) {
            const parsedExp = new Date(rawExp);
            if (Number.isNaN(parsedExp.getTime())) {
                return res.status(400).json({ success: false, message: 'Thời hạn khóa (expiresAt) không hợp lệ.' });
            }
            expiresAt = parsedExp;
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

        invalidateOverviewCache();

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
// 9. DELETE /api/admin/tv/devices/:tvId/ban — Mở khóa thiết bị Smart TV (BẮT BUỘC PIN 6 SỐ)
// ============================================================================
router.delete('/devices/:tvId/ban', requireTvSuperAdmin, async (req, res) => {
    try {
        const tvIdOrBanId = safeDecodeURIComponent(String(req.params.tvId || '').trim());
        if (!tvIdOrBanId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã thiết bị cần mở khóa.' });
        }

        const pinGuard = await enforceAdminPin(req, res, 'tv_unban_device', tvIdOrBanId, {
            targetType: 'tv_device',
            requiredMessage: 'Mở khóa thiết bị Smart TV yêu cầu xác thực Mã PIN 6 số.'
        });
        if (!pinGuard.ok) return;

        const actor = getAdminActor(req);
        const reason = sanitizeText(req.body?.reason, 300);

        const unbanned = await tvFleet.unbanDevice(tvIdOrBanId, { adminId: actor.adminId });
        const firstDoc = Array.isArray(unbanned?.unbannedDocs) ? unbanned.unbannedDocs[0] : null;
        const displayName = firstDoc?.device_name || firstDoc?.tv_id || unbanned?.device_name || unbanned?.tv_id || tvIdOrBanId;
        const unbannedCount = Number(unbanned?.unbannedCount ?? (firstDoc ? 1 : 0));

        invalidateOverviewCache();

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
            TvBannedDevice.countDocuments(filter).maxTimeMS(QUERY_MAX_TIME_MS),
            TvBannedDevice.find(filter)
                .sort({ banned_at: -1, created_at: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .maxTimeMS(QUERY_MAX_TIME_MS)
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
            TvPairAuditLog.countDocuments(filter).maxTimeMS(QUERY_MAX_TIME_MS),
            TvPairAuditLog.find(filter)
                .sort({ created_at: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .maxTimeMS(QUERY_MAX_TIME_MS)
                .lean(),
            TvPairAuditLog.countDocuments({
                final_status: { $in: ['pending', 'scanned'] },
                expires_at: { $gt: now }
            }).maxTimeMS(QUERY_MAX_TIME_MS).catch(() => 0),
            TvPairAuditLog.countDocuments({
                created_at: { $gte: since24h },
                $or: [
                    { ip_mismatch: true },
                    { subnet_mismatch: true },
                    { country_mismatch: true }
                ]
            }).maxTimeMS(QUERY_MAX_TIME_MS).catch(() => 0)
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
// 12A. POST /api/admin/tv/pair-logs/cancel-all-live — Hủy KHẨN CẤP toàn bộ mã QR đang sống (PIN + SuperAdmin)
// ============================================================================
router.post('/pair-logs/cancel-all-live', requireTvSuperAdmin, async (req, res) => {
    try {
        const actor = getAdminActor(req);
        const pinGuard = await enforceAdminPin(req, res, 'tv_cancel_all_live_pairs', 'all_live_pairs', {
            targetType: 'tv_pair',
            requiredMessage: 'Hủy khẩn cấp toàn bộ mã QR đang sống yêu cầu xác thực Mã PIN 6 số.'
        });
        if (!pinGuard.ok) return;

        const reason = sanitizeText(req.body?.reason, 160) || 'admin_cancel_all_pairs';
        const result = await tvFleet.cancelAllLivePairSessions({
            reason,
            adminId: actor.adminId,
            adminEmail: actor.adminEmail
        });

        invalidateOverviewCache();

        const cancelledCount = Number(result?.cancelledCount ?? 0);
        const auditUpdatedCount = Number(result?.auditUpdatedCount ?? 0);
        const deliveredCount = Number(result?.deliveredCount ?? 0);

        logAdminAction(req, {
            action: 'tv_cancel_all_live_pairs',
            target_type: 'tv_pair',
            target_id: 'all_live_pairs',
            target_name: 'Toàn bộ mã QR đang sống',
            after: { cancelledCount, auditUpdatedCount, deliveredCount, reason },
            note: `Hủy khẩn cấp ${cancelledCount} phiên QR sống (${auditUpdatedCount} log) — thông báo ${deliveredCount} TV. Lý do: ${reason}`
        });

        return res.json({
            success: true,
            message: `Đã hủy khẩn cấp ${cancelledCount} phiên QR đang sống (cập nhật ${auditUpdatedCount} bản ghi, thông báo ${deliveredCount} TV).`,
            cancelledCount,
            auditUpdatedCount,
            deliveredCount
        });
    } catch (err) {
        console.error('[Admin TV Cancel All Live Pairs] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi hủy toàn bộ mã QR đang sống.' });
    }
});

// ============================================================================
// 12. POST /api/admin/tv/pair-logs/:pairId/cancel — Hủy ngay 1 mã QR đang sống
// ============================================================================
router.post('/pair-logs/:pairId/cancel', async (req, res) => {
    try {
        const rawPairId = safeDecodeURIComponent(String(req.params.pairId || '').trim());
        if (!rawPairId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã phiên ghép nối QR (pairId).' });
        }

        const actor = getAdminActor(req);
        const reason = sanitizeText(req.body?.reason, 300) || 'admin_cancelled';

        let log = await TvPairAuditLog.findOne({ pair_id: rawPairId }).maxTimeMS(QUERY_MAX_TIME_MS).lean();
        if (!log && isObjectIdString(rawPairId)) {
            log = await TvPairAuditLog.findById(rawPairId).maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null);
        }
        const targetPairId = log?.pair_id || rawPairId;

        const [pairSessionDel] = await Promise.all([
            TvPairSession.deleteMany({ pair_id: targetPairId }, { maxTimeMS: QUERY_MAX_TIME_MS }).catch(() => ({ deletedCount: 0 })),
            typeof tvFleet.cancelPairAudit === 'function'
                ? tvFleet.cancelPairAudit(targetPairId, { adminId: actor.adminId, reason }).catch(() => null)
                : TvPairAuditLog.updateOne(
                    { pair_id: targetPairId },
                    { $set: { final_status: 'cancelled', rejected_at: new Date() } },
                    { maxTimeMS: QUERY_MAX_TIME_MS }
                ).catch(() => null)
        ]);

        if (!log && !(pairSessionDel && pairSessionDel.deletedCount > 0)) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy mã ghép nối QR cần hủy.' });
        }

        invalidateOverviewCache();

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
        const [policy, remote, pinStatus] = await Promise.all([
            tvFleet.getTvPolicy(),
            tvFleet.getTvRemoteConfig(),
            typeof adminDeletePin.getPinSecurityStatus === 'function'
                ? adminDeletePin.getPinSecurityStatus().catch(() => ({ source: 'unknown', isDefault: false, updatedAt: null }))
                : Promise.resolve({ source: 'unknown', isDefault: false, updatedAt: null })
        ]);
        return res.json({
            success: true,
            policy,
            remote,
            pinStatus
        });
    } catch (err) {
        console.error('[Admin TV Get Config] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi đọc cấu hình Smart TV.' });
    }
});

router.put('/config', requireTvSuperAdmin, async (req, res) => {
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

        // Kiểm tra trường có độ ảnh hưởng lớn (blast radius cao) -> bắt buộc xác thực Mã PIN 6 số
        const changedCriticalFields = hasCriticalConfigChanges(incomingRemote, beforeRemote);
        if (changedCriticalFields.length > 0) {
            const pinGuard = await enforceAdminPin(req, res, 'tv_update_config_critical', changedCriticalFields.join(','), {
                targetType: 'tv_config',
                requiredMessage: `Thay đổi cấu hình quan trọng (${changedCriticalFields.join(', ')}) yêu cầu xác thực Mã PIN 6 số.`
            });
            if (!pinGuard.ok) return;
        }

        // Validate trước toàn bộ policy và remote trước khi ghi DB để đảm bảo nguyên tử
        let cleanPolicy = null;
        if (incomingPolicy) {
            cleanPolicy = {};
            if (incomingPolicy.maxRegisteredTvs && typeof incomingPolicy.maxRegisteredTvs === 'object') {
                cleanPolicy.maxRegisteredTvs = {
                    free: clampInt(incomingPolicy.maxRegisteredTvs.free, beforePolicy?.maxRegisteredTvs?.free ?? 1, 1, 100),
                    vip: clampInt(incomingPolicy.maxRegisteredTvs.vip, beforePolicy?.maxRegisteredTvs?.vip ?? 3, 1, 100),
                    vip_year: clampInt(incomingPolicy.maxRegisteredTvs.vip_year, beforePolicy?.maxRegisteredTvs?.vip_year ?? 5, 1, 100),
                    admin: clampInt(incomingPolicy.maxRegisteredTvs.admin, beforePolicy?.maxRegisteredTvs?.admin ?? 20, 1, 200)
                };
            }
            if (incomingPolicy.maxConcurrentStreams && typeof incomingPolicy.maxConcurrentStreams === 'object') {
                cleanPolicy.maxConcurrentStreams = {
                    free: clampInt(incomingPolicy.maxConcurrentStreams.free, beforePolicy?.maxConcurrentStreams?.free ?? 1, 1, 50),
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
            if (incomingPolicy.concurrentStreamAction !== undefined) {
                const actionMode = String(incomingPolicy.concurrentStreamAction || '').trim();
                if (!VALID_CONCURRENT_STREAM_ACTIONS.has(actionMode)) {
                    return res.status(400).json({
                        success: false,
                        message: 'Hành động xử lý vượt luồng đồng thời không hợp lệ (chỉ chấp nhận warn_only hoặc kick_oldest).'
                    });
                }
                cleanPolicy.concurrentStreamAction = actionMode;
            }
            if (incomingPolicy.qrRatePer10mAlert !== undefined) {
                cleanPolicy.qrRatePer10mAlert = clampInt(
                    incomingPolicy.qrRatePer10mAlert,
                    beforePolicy?.qrRatePer10mAlert ?? 10,
                    1,
                    1000
                );
            }
            if (incomingPolicy.qrCreateLimitPer5mPerTv !== undefined) {
                cleanPolicy.qrCreateLimitPer5mPerTv = clampInt(
                    incomingPolicy.qrCreateLimitPer5mPerTv,
                    beforePolicy?.qrCreateLimitPer5mPerTv ?? 6,
                    2,
                    60
                );
            }
            if (incomingPolicy.qrCreateLimitPer5mPerIp !== undefined) {
                cleanPolicy.qrCreateLimitPer5mPerIp = clampInt(
                    incomingPolicy.qrCreateLimitPer5mPerIp,
                    beforePolicy?.qrCreateLimitPer5mPerIp ?? 20,
                    5,
                    200
                );
            }
        }

        let cleanRemote = null;
        if (incomingRemote) {
            cleanRemote = {};
            if (incomingRemote.minAppBuild !== undefined) {
                cleanRemote.minAppBuild = clampInt(incomingRemote.minAppBuild, beforeRemote?.minAppBuild ?? 1, 1, 999999);
            }
            if (incomingRemote.latestAppBuild !== undefined) {
                cleanRemote.latestAppBuild = clampInt(incomingRemote.latestAppBuild, beforeRemote?.latestAppBuild ?? 0, 0, 999999);
            }
            if (incomingRemote.latestAppVersion !== undefined) {
                cleanRemote.latestAppVersion = sanitizeText(incomingRemote.latestAppVersion, 32) || '1.1.0';
            }
            if (incomingRemote.webBuildVersion !== undefined) {
                cleanRemote.webBuildVersion = sanitizeText(incomingRemote.webBuildVersion, 48);
            }
            if (incomingRemote.notifications !== undefined) {
                if (!Array.isArray(incomingRemote.notifications)) {
                    return res.status(400).json({
                        success: false,
                        code: 'INVALID_NOTIFICATIONS',
                        message: 'Danh sách thông báo Chuông TV (notifications) phải là một mảng hợp lệ.'
                    });
                }
                cleanRemote.notifications = typeof tvFleet.sanitizeTvNotifications === 'function'
                    ? tvFleet.sanitizeTvNotifications(incomingRemote.notifications)
                    : [];
            }
            if (incomingRemote.forceUpdate !== undefined) {
                cleanRemote.forceUpdate = Boolean(incomingRemote.forceUpdate);
            }
            if (incomingRemote.apkDownloadUrl !== undefined) {
                const rawUrl = String(incomingRemote.apkDownloadUrl || '').trim();
                if (rawUrl) {
                    const apkCheck = tvFleet.validateSafeApkUrl(rawUrl);
                    if (!apkCheck.ok) {
                        return res.status(400).json({
                            success: false,
                            code: 'INVALID_APK_URL',
                            message: apkCheck.error || 'Đường dẫn tải APK không hợp lệ.'
                        });
                    }
                    cleanRemote.apkDownloadUrl = apkCheck.url;
                } else {
                    cleanRemote.apkDownloadUrl = '';
                }
            }
            if (incomingRemote.apkSha256 !== undefined) {
                const rawSha = String(incomingRemote.apkSha256 || '').trim().toLowerCase();
                if (rawSha && !/^[a-f0-9]{64}$/.test(rawSha)) {
                    return res.status(400).json({
                        success: false,
                        code: 'INVALID_APK_SHA256',
                        message: 'apkSha256 phải là chuỗi hex SHA-256 hợp lệ gồm đúng 64 ký tự.'
                    });
                }
                cleanRemote.apkSha256 = rawSha;
            }
            if (incomingRemote.apkSizeMb !== undefined) {
                cleanRemote.apkSizeMb = sanitizeText(incomingRemote.apkSizeMb, 24);
            }
            if (incomingRemote.downloaderCode !== undefined) {
                cleanRemote.downloaderCode = sanitizeText(incomingRemote.downloaderCode, 32);
            }
            if (incomingRemote.releaseNotes !== undefined) {
                cleanRemote.releaseNotes = sanitizeText(incomingRemote.releaseNotes, 2000, { allowNewlines: true });
            }
            if (incomingRemote.maintenanceMode !== undefined) {
                cleanRemote.maintenanceMode = Boolean(incomingRemote.maintenanceMode);
            }
            if (incomingRemote.maintenanceMessage !== undefined) {
                cleanRemote.maintenanceMessage = sanitizeText(incomingRemote.maintenanceMessage, 500, { allowNewlines: true });
            }
            if (incomingRemote.activationCodeEnabled !== undefined) {
                cleanRemote.activationCodeEnabled = Boolean(incomingRemote.activationCodeEnabled);
            }
            if (incomingRemote.pausePairing !== undefined) {
                cleanRemote.pausePairing = Boolean(incomingRemote.pausePairing);
            }
            if (incomingRemote.pauseTvLogin !== undefined) {
                cleanRemote.pauseTvLogin = Boolean(incomingRemote.pauseTvLogin);
            }
            if (incomingRemote.pauseTaiAppDownload !== undefined) {
                cleanRemote.pauseTaiAppDownload = Boolean(incomingRemote.pauseTaiAppDownload);
            }
            if (incomingRemote.disableGuestTv !== undefined) {
                cleanRemote.disableGuestTv = Boolean(incomingRemote.disableGuestTv);
            }
            if (incomingRemote.pauseTvEnrichment !== undefined) {
                cleanRemote.pauseTvEnrichment = Boolean(incomingRemote.pauseTvEnrichment);
            }
            if (incomingRemote.blockCountryMismatchPair !== undefined) {
                cleanRemote.blockCountryMismatchPair = Boolean(incomingRemote.blockCountryMismatchPair);
            }
            if (incomingRemote.taiAppBanner !== undefined) {
                cleanRemote.taiAppBanner = sanitizeText(incomingRemote.taiAppBanner, 240);
            }
            if (incomingRemote.taiAppEnabledTabs && typeof incomingRemote.taiAppEnabledTabs === 'object') {
                const rawTabs = incomingRemote.taiAppEnabledTabs;
                const prevTabs = beforeRemote?.taiAppEnabledTabs || { androidTv: true, smartTv: true, ios: true, androidPhone: true };
                cleanRemote.taiAppEnabledTabs = {
                    androidTv: rawTabs.androidTv !== undefined ? Boolean(rawTabs.androidTv) : Boolean(prevTabs.androidTv),
                    smartTv: rawTabs.smartTv !== undefined ? Boolean(rawTabs.smartTv) : Boolean(prevTabs.smartTv),
                    ios: rawTabs.ios !== undefined ? Boolean(rawTabs.ios) : Boolean(prevTabs.ios),
                    androidPhone: rawTabs.androidPhone !== undefined ? Boolean(rawTabs.androidPhone) : Boolean(prevTabs.androidPhone)
                };
            }
            if (incomingRemote.tvHeroMode !== undefined) {
                const heroMode = String(incomingRemote.tvHeroMode || '').trim();
                if (!VALID_TV_HERO_MODES.has(heroMode)) {
                    return res.status(400).json({
                        success: false,
                        message: 'tvHeroMode không hợp lệ (chỉ chấp nhận auto hoặc featured_sync).'
                    });
                }
                cleanRemote.tvHeroMode = heroMode;
            }
            if (incomingRemote.tvWebOrigin !== undefined) {
                const rawOrigin = String(incomingRemote.tvWebOrigin || '').trim();
                if (rawOrigin) {
                    const originCheck = typeof tvFleet.validateSafeHttpsOrigin === 'function'
                        ? tvFleet.validateSafeHttpsOrigin(rawOrigin)
                        : { ok: /^https:\/\//i.test(rawOrigin), origin: rawOrigin, error: 'tvWebOrigin phải là URL https:// hợp lệ.' };
                    if (!originCheck.ok) {
                        return res.status(400).json({
                            success: false,
                            code: 'INVALID_TV_WEB_ORIGIN',
                            message: originCheck.error || 'tvWebOrigin không hợp lệ.'
                        });
                    }
                    cleanRemote.tvWebOrigin = originCheck.origin;
                } else {
                    cleanRemote.tvWebOrigin = '';
                }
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
                    text: sanitizeText(bt.text, 280),
                    level: VALID_TICKER_LEVELS.has(rawLevel) ? rawLevel : 'info',
                    expiresAt: expIso
                };
            }
        }

        let updatedPolicy = beforePolicy;
        let updatedRemote = beforeRemote;
        let deliveredCount = 0;

        if (cleanPolicy) {
            updatedPolicy = await tvFleet.updateTvPolicy(cleanPolicy, {
                adminId: actor.adminId,
                adminEmail: actor.adminEmail,
                adminName: actor.adminName
            });
        }

        if (cleanRemote) {
            const prevVersion = Number(beforeRemote?.configVersion || 1);
            updatedRemote = await tvFleet.updateTvRemoteConfig(cleanRemote, {
                adminId: actor.adminId,
                adminEmail: actor.adminEmail,
                adminName: actor.adminName
            });

            // Đảm bảo configVersion tự động tăng khi remote thay đổi
            if (updatedRemote && Number(updatedRemote.configVersion || 0) <= prevVersion) {
                updatedRemote = await tvFleet.updateTvRemoteConfig(
                    { configVersion: prevVersion + 1 },
                    { adminId: actor.adminId, adminEmail: actor.adminEmail, adminName: actor.adminName }
                );
            }
            deliveredCount = Number(updatedRemote?._deliveredCount ?? 0);
        }

        // Tự động đồng bộ xóa cache /tai-app và cache tổng quan Smart TV
        try { global.invalidateTaiAppCache?.(); } catch (_) {}
        invalidateOverviewCache();

        logAdminAction(req, {
            action: 'tv_update_config',
            target_type: 'tv_config',
            target_id: 'tv_config',
            target_name: 'Cấu Hình Smart TV & APK',
            before: {
                policy: incomingPolicy ? beforePolicy : undefined,
                remote: incomingRemote ? beforeRemote : undefined
            },
            after: {
                policy: incomingPolicy ? updatedPolicy : undefined,
                remote: incomingRemote ? updatedRemote : undefined,
                deliveredCount,
                changedCriticalFields
            },
            note: sanitizeText(body.note, 300)
                || (changedCriticalFields.length > 0
                    ? `Cập nhật cấu hình Smart TV (trường quan trọng: ${changedCriticalFields.join(', ')})`
                    : 'Cập nhật chính sách & cấu hình từ xa Smart TV')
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
        if (err && Number(err.statusCode) === 400) {
            return res.status(400).json({
                success: false,
                code: err.code || 'BAD_REQUEST',
                message: err.message || 'Dữ liệu cấu hình Smart TV không hợp lệ.'
            });
        }
        console.error('[Admin TV Update Config] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi lưu cấu hình Smart TV.' });
    }
});

// ============================================================================
// 14. POST /api/admin/tv/apk/check — Kiểm tra liên kết tải APK phía Server (chống SSRF + max 2 redirects)
// ============================================================================
router.post('/apk/check', async (req, res) => {
    try {
        const rawUrl = String(req.body?.url || '').trim();
        if (!rawUrl) {
            return res.status(400).json({
                success: false,
                code: 'INVALID_APK_URL',
                message: 'Vui lòng cung cấp đường dẫn tải APK (https://).'
            });
        }

        const initialCheck = await assertSafeApkUrlWithDns(rawUrl);
        if (!initialCheck.ok) {
            return res.status(400).json({
                success: false,
                code: initialCheck.code || 'INVALID_APK_URL',
                message: initialCheck.error || 'Đường dẫn tải APK không hợp lệ hoặc không an toàn.'
            });
        }

        let currentUrl = initialCheck.url;
        let response = null;

        try {
            for (let hop = 0; hop <= APK_CHECK_MAX_REDIRECTS; hop++) {
                response = await axios.head(currentUrl, {
                    timeout: APK_CHECK_TIMEOUT_MS,
                    maxRedirects: 0,
                    validateStatus: () => true,
                    headers: {
                        'User-Agent': 'APhim-Admin-APK-Checker/1.0',
                        Accept: '*/*'
                    }
                });

                const status = Number(response?.status || 0);
                const loc = response?.headers?.location;
                if ([301, 302, 303, 307, 308].includes(status) && loc && hop < APK_CHECK_MAX_REDIRECTS) {
                    let nextUrl = '';
                    try {
                        nextUrl = new URL(String(loc), currentUrl).toString();
                    } catch (_) {
                        return res.status(400).json({
                            success: false,
                            code: 'UNSAFE_REDIRECT',
                            message: 'Liên kết chuyển hướng APK không hợp lệ.'
                        });
                    }
                    const nextCheck = await assertSafeApkUrlWithDns(nextUrl);
                    if (!nextCheck.ok) {
                        return res.status(400).json({
                            success: false,
                            code: 'UNSAFE_REDIRECT',
                            message: nextCheck.error || 'Liên kết chuyển hướng APK không an toàn.'
                        });
                    }
                    currentUrl = nextCheck.url;
                    continue;
                }
                break;
            }
        } catch (netErr) {
            return res.json({
                success: true,
                reachable: false,
                status: 0,
                contentType: '',
                contentLength: 0,
                sizeMb: null,
                finalUrl: currentUrl,
                error: netErr?.code || netErr?.message || 'Không thể kết nối tới máy chủ tải APK.'
            });
        }

        const status = Number(response?.status || 0);
        const contentType = String(response?.headers?.['content-type'] || '').trim();
        const contentLengthRaw = Number(response?.headers?.['content-length'] || 0);
        const contentLength = Number.isFinite(contentLengthRaw) && contentLengthRaw > 0 ? contentLengthRaw : 0;
        const sizeMb = contentLength > 0 ? Number((contentLength / (1024 * 1024)).toFixed(2)) : null;
        const reachable = status >= 200 && status < 400;

        return res.json({
            success: true,
            reachable,
            status,
            contentType,
            contentLength,
            sizeMb,
            finalUrl: currentUrl
        });
    } catch (err) {
        console.error('[Admin TV APK Check] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi kiểm tra đường dẫn APK.' });
    }
});

// ============================================================================
// 15. POST /api/admin/tv/cache/clear — Xóa toàn bộ bộ nhớ đệm Smart TV, Stream Hidden & /tai-app
// ============================================================================
router.post('/cache/clear', async (req, res) => {
    try {
        try { global.invalidateTvCatalogCaches?.(); } catch (_) {}
        try { global.invalidateStreamHiddenCache?.(); } catch (_) {}
        try { global.invalidateTaiAppCache?.(); } catch (_) {}
        try {
            if (typeof tvFleet.publishCatalogCacheInvalidation === 'function') {
                tvFleet.publishCatalogCacheInvalidation({ scope: 'tv_all' });
            }
        } catch (_) {}
        invalidateOverviewCache();

        const clearedAt = new Date().toISOString();

        logAdminAction(req, {
            action: 'tv_clear_cache',
            target_type: 'tv_fleet',
            target_id: 'tv_caches',
            target_name: 'Bộ nhớ đệm Smart TV & Trang Tải App',
            after: { clearedAt },
            note: 'Xóa toàn bộ bộ nhớ đệm Smart TV catalog, Stream hidden, /tai-app và Overview SWR'
        });

        return res.json({
            success: true,
            message: 'Đã xóa toàn bộ bộ nhớ đệm Smart TV, Stream & Trang Tải App.',
            clearedAt
        });
    } catch (err) {
        console.error('[Admin TV Cache Clear] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi xóa bộ nhớ đệm Smart TV.' });
    }
});

// ============================================================================
// 16. BULK OPERATIONS: /bulk/revoke, /bulk/ban, /bulk/cancel-pairs
// ============================================================================
router.post('/bulk/revoke', async (req, res) => {
    try {
        const actor = getAdminActor(req);
        const rawIds = Array.isArray(req.body?.sessionIds) ? req.body.sessionIds : [];
        const cleanIds = Array.from(new Set(
            rawIds.map((id) => String(id || '').trim()).filter(Boolean)
        ));

        if (cleanIds.length === 0) {
            return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất 1 phiên Smart TV cần thu hồi.' });
        }
        if (cleanIds.length > 100) {
            return res.status(400).json({ success: false, message: 'Chỉ được thu hồi tối đa 100 phiên trong 1 lần thao tác.' });
        }

        // Chống tự thu hồi phiên của chính tài khoản Admin đang thao tác
        if (actor.adminId && req.body?.allowSelf !== true) {
            const ownSession = await TvDeviceSession.findOne({
                session_id: { $in: cleanIds },
                user_id: actor.adminId
            }).select('session_id').maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null);
            if (ownSession) {
                return sendSelfLockoutGuard(res);
            }
        }

        const pinGuard = await enforceAdminPin(req, res, 'tv_bulk_revoke', `${cleanIds.length}_sessions`, {
            targetType: 'tv_session',
            requiredMessage: `Thu hồi hàng loạt ${cleanIds.length} phiên Smart TV yêu cầu xác thực Mã PIN 6 số.`
        });
        if (!pinGuard.ok) return;

        const reason = sanitizeText(req.body?.reason, 160) || 'admin_bulk_revoke';
        const result = await tvFleet.bulkRevokeSessions(cleanIds, {
            reason,
            adminId: actor.adminId,
            adminEmail: actor.adminEmail
        });

        invalidateOverviewCache();

        const revokedCount = Number(result?.revokedCount ?? 0);
        const deliveredCount = Number(result?.deliveredCount ?? 0);

        logAdminAction(req, {
            action: 'tv_bulk_revoke',
            target_type: 'tv_session',
            target_id: cleanIds.slice(0, 10).join(','),
            target_name: `Thu hồi hàng loạt ${cleanIds.length} phiên Smart TV`,
            after: { requested: cleanIds.length, revokedCount, deliveredCount, reason, sampleIds: cleanIds.slice(0, 20) },
            note: `Thu hồi hàng loạt ${revokedCount}/${cleanIds.length} phiên Smart TV — đồng bộ ${deliveredCount} TV. Lý do: ${reason}`
        });

        return res.json({
            success: true,
            message: `Đã thu hồi ${revokedCount}/${cleanIds.length} phiên Smart TV (đẩy lệnh tới ${deliveredCount} TV đang mở).`,
            requested: cleanIds.length,
            revokedCount,
            deliveredCount,
            sessionIds: result?.sessionIds || cleanIds
        });
    } catch (err) {
        console.error('[Admin TV Bulk Revoke] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi thu hồi hàng loạt phiên Smart TV.' });
    }
});

router.post('/bulk/ban', requireTvSuperAdmin, async (req, res) => {
    try {
        const actor = getAdminActor(req);
        const rawList = Array.isArray(req.body?.tvIds) ? req.body.tvIds : [];
        const dedupedItems = [];
        const targetTvIds = [];
        const seen = new Set();

        for (const item of rawList) {
            const tid = typeof item === 'object' && item
                ? String(item.tvId || item.tv_id || '').trim()
                : String(item || '').trim();
            if (!tid || seen.has(tid)) continue;
            seen.add(tid);
            targetTvIds.push(tid);
            dedupedItems.push(typeof item === 'object' && item ? { ...item, tvId: tid } : tid);
        }

        if (targetTvIds.length === 0) {
            return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất 1 thiết bị Smart TV cần khóa.' });
        }
        if (targetTvIds.length > 50) {
            return res.status(400).json({ success: false, message: 'Chỉ được khóa cứng tối đa 50 thiết bị trong 1 lần thao tác.' });
        }

        let expiresAt = null;
        const rawExp = req.body?.expiresAt ?? req.body?.expires_at ?? null;
        if (rawExp) {
            const parsed = new Date(rawExp);
            if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
                return res.status(400).json({ success: false, message: 'Thời hạn khóa (expiresAt) phải là thời điểm hợp lệ ở tương lai.' });
            }
            expiresAt = parsed.toISOString();
        }

        // Chống tự khóa thiết bị của chính tài khoản Admin đang thao tác
        if (actor.adminId && req.body?.allowSelf !== true) {
            const ownDeviceSession = await TvDeviceSession.findOne({
                tv_id: { $in: targetTvIds },
                user_id: actor.adminId,
                revoked: false
            }).select('tv_id').maxTimeMS(QUERY_MAX_TIME_MS).lean().catch(() => null);
            const presence = buildPresenceLookups();
            const ownLiveDevice = targetTvIds.some((tid) => {
                const live = presence.byTvId.get(tid);
                return live && String(live.userId || '') === actor.adminId;
            });
            if (ownDeviceSession || ownLiveDevice) {
                return sendSelfLockoutGuard(res);
            }
        }

        const pinGuard = await enforceAdminPin(req, res, 'tv_bulk_ban', `${targetTvIds.length}_devices`, {
            targetType: 'tv_device',
            requiredMessage: `Khóa cứng hàng loạt ${targetTvIds.length} thiết bị Smart TV yêu cầu xác thực Mã PIN 6 số.`
        });
        if (!pinGuard.ok) return;

        const reason = sanitizeText(req.body?.reason, 300) || 'Vi phạm chính sách sử dụng Smart TV';
        const result = await tvFleet.bulkBanDevices(dedupedItems, {
            reason,
            expiresAt,
            adminId: actor.adminId,
            adminEmail: actor.adminEmail
        });

        invalidateOverviewCache();

        const bannedCount = Number(result?.bannedCount ?? 0);
        const revokedCount = Number(result?.revokedCount ?? 0);
        const deliveredCount = Number(result?.deliveredCount ?? 0);

        logAdminAction(req, {
            action: 'tv_bulk_ban',
            target_type: 'tv_device',
            target_id: targetTvIds.slice(0, 10).join(','),
            target_name: `Khóa cứng hàng loạt ${targetTvIds.length} thiết bị Smart TV`,
            after: { requested: targetTvIds.length, bannedCount, revokedCount, deliveredCount, reason, expiresAt, sampleTvIds: targetTvIds.slice(0, 20) },
            note: `Khóa cứng hàng loạt ${targetTvIds.length} Smart TV (thu hồi ${revokedCount} phiên, đẩy lệnh ${deliveredCount} TV). Lý do: ${reason}`
        });

        return res.json({
            success: true,
            message: `Đã khóa cứng ${bannedCount} thiết bị Smart TV, thu hồi ${revokedCount} phiên và đồng bộ tức thì tới ${deliveredCount} TV.`,
            requested: targetTvIds.length,
            bannedCount,
            revokedCount,
            deliveredCount,
            tvIds: result?.tvIds || targetTvIds
        });
    } catch (err) {
        console.error('[Admin TV Bulk Ban] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi khóa cứng hàng loạt thiết bị Smart TV.' });
    }
});

router.post('/bulk/cancel-pairs', async (req, res) => {
    try {
        const actor = getAdminActor(req);
        const rawIds = Array.isArray(req.body?.pairIds) ? req.body.pairIds : [];
        const cleanIds = Array.from(new Set(
            rawIds.map((id) => String(id || '').trim()).filter(Boolean)
        ));

        if (cleanIds.length === 0) {
            return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất 1 mã ghép nối QR cần hủy.' });
        }
        if (cleanIds.length > 100) {
            return res.status(400).json({ success: false, message: 'Chỉ được hủy tối đa 100 mã QR trong 1 lần thao tác.' });
        }

        const reason = sanitizeText(req.body?.reason, 160) || 'admin_bulk_cancel_pair';
        const result = await tvFleet.bulkCancelPairLogs(cleanIds, {
            reason,
            adminId: actor.adminId,
            adminEmail: actor.adminEmail
        });

        invalidateOverviewCache();

        const cancelledCount = Number(result?.cancelledCount ?? 0);
        const auditUpdatedCount = Number(result?.auditUpdatedCount ?? 0);
        const deliveredCount = Number(result?.deliveredCount ?? 0);

        logAdminAction(req, {
            action: 'tv_bulk_cancel_pairs',
            target_type: 'tv_pair',
            target_id: cleanIds.slice(0, 10).join(','),
            target_name: `Hủy hàng loạt ${cleanIds.length} mã QR`,
            after: { requested: cleanIds.length, cancelledCount, auditUpdatedCount, deliveredCount, reason },
            note: `Hủy hàng loạt ${cleanIds.length} mã QR (${cancelledCount} phiên sống, ${auditUpdatedCount} log). Lý do: ${reason}`
        });

        return res.json({
            success: true,
            message: `Đã hủy ${cancelledCount} phiên QR sống (cập nhật ${auditUpdatedCount}/${cleanIds.length} nhật ký, thông báo ${deliveredCount} TV).`,
            requested: cleanIds.length,
            cancelledCount,
            auditUpdatedCount,
            deliveredCount,
            pairIds: result?.pairIds || cleanIds
        });
    } catch (err) {
        console.error('[Admin TV Bulk Cancel Pairs] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi hủy hàng loạt mã ghép nối QR.' });
    }
});

// ============================================================================
// 17. TV IP / /24 SUBNET BLOCKLIST: GET / POST / DELETE /api/admin/tv/blocked-ips
// ============================================================================
router.get('/blocked-ips', async (req, res) => {
    try {
        const forceRefresh = req.query.fresh === '1' || req.query.fresh === 'true';
        const items = await tvFleet.listTvBlockedIps({ forceRefresh });
        return res.json({
            success: true,
            items,
            blockedIps: items,
            total: items.length
        });
    } catch (err) {
        console.error('[Admin TV List Blocked IPs] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải danh sách IP bị chặn.' });
    }
});

router.post('/blocked-ips', requireTvSuperAdmin, async (req, res) => {
    try {
        const actor = getAdminActor(req);
        const body = req.body || {};
        const target = String(body.target || body.ip || '').trim();
        if (!target) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập địa chỉ IP hoặc dải mạng /24 cần chặn.' });
        }

        const isSubnet24 = Boolean(body.isSubnet24 ?? body.subnet24 ?? target.endsWith('/24'));
        const reason = sanitizeText(body.reason, 300);
        const expiresAt = body.expiresAt ?? body.expires_at ?? null;

        const result = await tvFleet.blockTvIp({
            target,
            isSubnet24,
            reason,
            expiresAt,
            adminId: actor.adminId,
            adminEmail: actor.adminEmail
        });

        invalidateOverviewCache();

        const entry = result?.entry || { target };
        logAdminAction(req, {
            action: 'tv_ip_block',
            target_type: 'tv_ip',
            target_id: entry.target || target,
            target_name: entry.target || target,
            after: {
                entry,
                total: result?.total || 0,
                disconnectedStreams: Number(result?.disconnectedStreams || 0)
            },
            note: `Chặn ${entry.isSubnet24 ? 'dải mạng /24' : 'IP'} Smart TV: ${entry.target} — ${entry.reason || reason || 'Không rõ lý do'}`
        });

        return res.json({
            success: true,
            message: `Đã chặn ${entry.isSubnet24 ? 'dải mạng' : 'địa chỉ IP'} ${entry.target}${result?.disconnectedStreams > 0 ? ` và ngắt tức thì ${result.disconnectedStreams} kết nối TV` : ''}.`,
            entry,
            total: Number(result?.total || 0),
            disconnectedStreams: Number(result?.disconnectedStreams || 0)
        });
    } catch (err) {
        if (err && Number(err.statusCode) === 400) {
            return res.status(400).json({
                success: false,
                code: err.code || 'INVALID_IP_TARGET',
                message: err.message
            });
        }
        console.error('[Admin TV Block IP] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi chặn địa chỉ IP Smart TV.' });
    }
});

async function handleUnblockTvIp(req, res, rawTarget) {
    try {
        const target = safeDecodeURIComponent(String(rawTarget || '').trim());
        if (!target) {
            return res.status(400).json({ success: false, message: 'Thiếu địa chỉ IP hoặc dải mạng cần gỡ chặn.' });
        }

        const result = await tvFleet.unblockTvIp(target);
        invalidateOverviewCache();

        logAdminAction(req, {
            action: 'tv_ip_unblock',
            target_type: 'tv_ip',
            target_id: result?.target || target,
            target_name: result?.target || target,
            after: {
                removed: Boolean(result?.removed),
                removedCount: Number(result?.removedCount || 0),
                total: Number(result?.total || 0)
            },
            note: `Gỡ chặn IP Smart TV: ${result?.target || target}`
        });

        return res.json({
            success: true,
            message: result?.removed
                ? `Đã gỡ chặn ${result.target || target}.`
                : `Không tìm thấy ${result?.target || target} trong danh sách chặn.`,
            removed: Boolean(result?.removed),
            removedCount: Number(result?.removedCount || 0),
            target: result?.target || target,
            total: Number(result?.total || 0)
        });
    } catch (err) {
        console.error('[Admin TV Unblock IP] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi gỡ chặn địa chỉ IP Smart TV.' });
    }
}

router.delete('/blocked-ips/:target', requireTvSuperAdmin, (req, res) => handleUnblockTvIp(req, res, req.params.target));
router.delete('/blocked-ips/:ip/:cidr', requireTvSuperAdmin, (req, res) => handleUnblockTvIp(req, res, `${req.params.ip}/${req.params.cidr}`));

// ============================================================================
// 18. GET /api/admin/tv/audit-logs — Nhật ký thao tác Quản trị Smart TV
// ============================================================================
function buildTvAuditLogFilter(query = {}) {
    const andConditions = [
        {
            $or: [
                { action: /^tv_/i },
                { target_type: { $in: TV_AUDIT_TARGET_TYPES } }
            ]
        }
    ];

    const action = String(query.action || '').trim();
    if (action && action !== 'all') {
        andConditions.push({ action });
    }

    const q = String(query.q || '').trim();
    if (q) {
        const rx = new RegExp(escapeRegex(q), 'i');
        andConditions.push({
            $or: [
                { admin_name: rx },
                { admin_id: rx },
                { admin_email: rx },
                { action: rx },
                { target_type: rx },
                { target_id: rx },
                { target_name: rx },
                { note: rx },
                { details: rx },
                { ip: rx }
            ]
        });
    }

    const fromRaw = String(query.from || '').trim();
    const toRaw = String(query.to || '').trim();
    const dateCond = {};
    if (fromRaw) {
        const d = new Date(fromRaw);
        if (!Number.isNaN(d.getTime())) dateCond.$gte = d;
    }
    if (toRaw) {
        const d = new Date(toRaw);
        if (!Number.isNaN(d.getTime())) {
            if (/^\d{4}-\d{2}-\d{2}$/.test(toRaw)) {
                d.setUTCHours(23, 59, 59, 999);
            }
            dateCond.$lte = d;
        }
    }
    if (Object.keys(dateCond).length > 0) {
        andConditions.push({ created_at: dateCond });
    }

    return { $and: andConditions };
}

router.get('/audit-logs', async (req, res) => {
    try {
        const page = clampInt(req.query.page, 1, 1, 10000);
        const limit = clampInt(req.query.limit, 25, 1, 100);
        const filter = buildTvAuditLogFilter(req.query);

        const [total, logs] = await Promise.all([
            AdminLog.countDocuments(filter).maxTimeMS(QUERY_MAX_TIME_MS),
            AdminLog.find(filter)
                .sort({ created_at: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .maxTimeMS(QUERY_MAX_TIME_MS)
                .lean()
        ]);

        return res.json({
            success: true,
            logs,
            total,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        });
    } catch (err) {
        console.error('[Admin TV Audit Logs] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải nhật ký quản trị Smart TV.' });
    }
});

// ============================================================================
// 19. GET /api/admin/tv/export — Xuất dữ liệu CSV (UTF-8 BOM, chống Formula Injection) / JSON (tối đa 2000 dòng)
// ============================================================================
const VALID_EXPORT_TYPES = new Set(['devices', 'pair-logs', 'banned', 'audit-logs']);
const VALID_EXPORT_FORMATS = new Set(['csv', 'json']);

router.get('/export', async (req, res) => {
    try {
        const type = String(req.query.type || '').trim().toLowerCase();
        const format = String(req.query.format || 'csv').trim().toLowerCase();

        if (!VALID_EXPORT_TYPES.has(type)) {
            return res.status(400).json({
                success: false,
                message: 'Loại dữ liệu xuất không hợp lệ (chỉ chấp nhận: devices, pair-logs, banned, audit-logs).'
            });
        }
        if (!VALID_EXPORT_FORMATS.has(format)) {
            return res.status(400).json({
                success: false,
                message: 'Định dạng xuất không hợp lệ (chỉ chấp nhận: csv, json).'
            });
        }

        let rows = [];
        let columns = [];
        const nowMs = Date.now();

        if (type === 'devices') {
            const filter = {};
            const status = String(req.query.status || 'all').trim().toLowerCase();
            if (status === 'active') filter.revoked = false;
            else if (status === 'revoked') filter.revoked = true;
            else if (status === 'banned') filter.is_banned = true;

            rows = await TvDeviceSession.find(filter)
                .sort({ revoked: 1, last_heartbeat_at: -1, last_active_at: -1, created_at: -1 })
                .limit(EXPORT_MAX_ROWS)
                .maxTimeMS(EXPORT_MAX_TIME_MS)
                .lean();

            columns = [
                { key: 'session_id', label: 'session_id' },
                { key: 'tv_id', label: 'tv_id' },
                { key: 'hardware_id', label: 'hardware_id' },
                { key: 'device_name', label: 'device_name' },
                { key: 'platform', label: 'platform' },
                { key: 'brand', label: 'brand' },
                { key: 'model', label: 'model' },
                { key: 'app_version', label: 'app_version' },
                { key: 'app_build', label: 'app_build' },
                { key: 'user_id', label: 'user_id' },
                { key: 'user_email', label: 'user_email' },
                { key: 'login_method', label: 'login_method' },
                { key: 'ip_address', label: 'ip_address' },
                { key: 'masked_ip', label: 'masked_ip' },
                { key: 'revoked', label: 'revoked' },
                { key: 'is_banned', label: 'is_banned' },
                { key: 'ban_reason', label: 'ban_reason' },
                { key: 'last_heartbeat_at', label: 'last_heartbeat_at' },
                { key: 'last_active_at', label: 'last_active_at' },
                { key: 'created_at', label: 'created_at' }
            ];
        } else if (type === 'pair-logs') {
            const rawLogs = await TvPairAuditLog.find({})
                .sort({ created_at: -1 })
                .limit(EXPORT_MAX_ROWS)
                .maxTimeMS(EXPORT_MAX_TIME_MS)
                .lean();
            rows = rawLogs.map((l) => ({
                ...l,
                effective_status: computePairEffectiveStatus(l, nowMs)
            }));
            columns = [
                { key: 'pair_id', label: 'pair_id' },
                { key: 'code_hint', label: 'code_hint' },
                { key: 'tv_id', label: 'tv_id' },
                { key: 'device_name', label: 'device_name' },
                { key: 'platform', label: 'platform' },
                { key: 'brand', label: 'brand' },
                { key: 'model', label: 'model' },
                { key: 'app_version', label: 'app_version' },
                { key: 'tv_ip', label: 'tv_ip' },
                { key: 'tv_masked_ip', label: 'tv_masked_ip' },
                { key: 'tv_country', label: 'tv_country' },
                { key: 'phone_ip', label: 'phone_ip' },
                { key: 'phone_masked_ip', label: 'phone_masked_ip' },
                { key: 'phone_country', label: 'phone_country' },
                { key: 'ip_mismatch', label: 'ip_mismatch' },
                { key: 'subnet_mismatch', label: 'subnet_mismatch' },
                { key: 'country_mismatch', label: 'country_mismatch' },
                { key: 'risk_score', label: 'risk_score' },
                { key: 'final_status', label: 'final_status' },
                { key: 'effective_status', label: 'effective_status' },
                { key: 'user_id', label: 'user_id' },
                { key: 'user_email', label: 'user_email' },
                { key: 'created_at', label: 'created_at' },
                { key: 'confirmed_at', label: 'confirmed_at' }
            ];
        } else if (type === 'banned') {
            const includeInactive = req.query.includeInactive === '1' || req.query.includeInactive === 'true';
            const filter = includeInactive ? {} : { is_active: true };
            rows = await TvBannedDevice.find(filter)
                .sort({ banned_at: -1, created_at: -1 })
                .limit(EXPORT_MAX_ROWS)
                .maxTimeMS(EXPORT_MAX_TIME_MS)
                .lean();
            columns = [
                { key: 'tv_id', label: 'tv_id' },
                { key: 'hardware_id', label: 'hardware_id' },
                { key: 'device_name', label: 'device_name' },
                { key: 'brand', label: 'brand' },
                { key: 'model', label: 'model' },
                { key: 'ip_last_seen', label: 'ip_last_seen' },
                { key: 'reason', label: 'reason' },
                { key: 'banned_by', label: 'banned_by' },
                { key: 'banned_at', label: 'banned_at' },
                { key: 'expires_at', label: 'expires_at' },
                { key: 'is_active', label: 'is_active' }
            ];
        } else if (type === 'audit-logs') {
            const filter = buildTvAuditLogFilter(req.query);
            rows = await AdminLog.find(filter)
                .sort({ created_at: -1 })
                .limit(EXPORT_MAX_ROWS)
                .maxTimeMS(EXPORT_MAX_TIME_MS)
                .lean();
            columns = [
                { key: 'created_at', label: 'created_at' },
                { key: 'admin_id', label: 'admin_id' },
                { key: 'admin_name', label: 'admin_name' },
                { key: 'action', label: 'action' },
                { key: 'target_type', label: 'target_type' },
                { key: 'target_id', label: 'target_id' },
                { key: 'target_name', label: 'target_name' },
                { key: 'note', label: 'note' },
                { key: 'ip', label: 'ip' }
            ];
        }

        const dateStamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

        logAdminAction(req, {
            action: 'tv_export_data',
            target_type: 'tv_fleet',
            target_id: type,
            target_name: `Xuất dữ liệu Smart TV (${type}.${format})`,
            after: { type, format, rowCount: rows.length },
            note: `Xuất ${rows.length} dòng dữ liệu Smart TV (${type}) định dạng ${format.toUpperCase()}`
        });

        res.setHeader('Cache-Control', 'no-store');
        if (format === 'json') {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="aphim-tv-${type}-${dateStamp}.json"`);
            return res.send(JSON.stringify({
                success: true,
                type,
                exportedAt: new Date().toISOString(),
                count: rows.length,
                maxRows: EXPORT_MAX_ROWS,
                rows
            }, null, 2));
        }

        const csvContent = buildCsvPayload(columns, rows);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="aphim-tv-${type}-${dateStamp}.csv"`);
        return res.send(csvContent);
    } catch (err) {
        console.error('[Admin TV Export] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi xuất dữ liệu Smart TV.' });
    }
});

router.invalidateOverviewCache = invalidateOverviewCache;
module.exports = router;
module.exports.invalidateOverviewCache = invalidateOverviewCache;

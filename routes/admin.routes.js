/**
 * routes/admin.routes.js
 * Admin: Dashboard KPI thật, Quản lý Users, Logs
 */
const express = require('express');
const router  = express.Router();
const crypto  = require('crypto');
const dns     = require('dns');
const net     = require('net');
const axios   = require('axios');
const {
    requireAdmin,
    signAdminSessionToken,
    verifyAdminSessionToken,
    invalidateAdminAuthCache,
    extractCookieValue
} = require('../middleware/adminAuth.middleware');
const { supabase, supabaseAdmin, createStatelessSupabaseClient } = require('../lib/supabase');
const { isBase64ImageDataUrl, uploadAvatarIfBase64, stripBase64FromMetadata } = require('../lib/avatarStorage');
const Gamification = require('../models/Gamification');
const CoinLedger   = require('../models/CoinLedger');
const { COIN_LEDGER_SOURCES } = CoinLedger;
const AdminLog     = require('../models/AdminLog');
const SiteSetting  = require('../models/SiteSetting');
const DeletedAccount = require('../models/DeletedAccount');
const {
    LEADERBOARD_REWARDS,
    getVietnamWeekKey,
    getVietnamMonthKey,
    recordCoinLedgerEntry
} = require('../lib/coinLedger.service');
const { grantOrExtendVip } = require('../lib/vip.service');
const { pickDefaultAnimeAvatar, isLegacyDicebearUrl } = require('../lib/defaultAvatars');

const ADMIN_ROLE_ALLOWLIST = new Set(['user', 'vip', 'mod', 'admin']);
const COIN_LEDGER_SOURCE_SET = new Set(Array.isArray(COIN_LEDGER_SOURCES) ? COIN_LEDGER_SOURCES : []);

function parseStrictInteger(val) {
    if (typeof val === 'number') {
        return Number.isSafeInteger(val) ? val : null;
    }
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!/^-?\d+$/.test(trimmed)) return null;
        const n = Number(trimmed);
        return Number.isSafeInteger(n) ? n : null;
    }
    return null;
}

function safeInvalidatePaymentCache() {
    try {
        const paymentRoutes = require('./payment.routes');
        if (paymentRoutes && typeof paymentRoutes.invalidatePaymentCache === 'function') {
            paymentRoutes.invalidatePaymentCache();
        }
    } catch (_) {}
}

const ADMIN_RANKS_DEF = [
    { minLvl: 1, maxLvl: 5, rank: 'Tân Thủ APhim' },
    { minLvl: 6, maxLvl: 15, rank: 'Người Khám Phá' },
    { minLvl: 16, maxLvl: 30, rank: 'Tín Đồ Điện Ảnh' },
    { minLvl: 31, maxLvl: 50, rank: 'Bậc Thầy Phim Ảnh' },
    { minLvl: 51, maxLvl: 999, rank: 'Huyền Thoại VIP' }
];
const SEASON_KEY_REGEX = /^\d{4}-(W\d{2}|\d{2})$/;

function calcAdminLevel(xp) {
    let level = 1;
    let needed = 0;
    const safeXp = Math.max(0, Number(xp) || 0);
    while (safeXp >= needed + level * 50) {
        needed += level * 50;
        level++;
    }
    return level;
}

function calcAdminRank(level) {
    return ADMIN_RANKS_DEF.find(r => level >= r.minLvl && level <= r.maxLvl)?.rank || 'Tân Thủ APhim';
}

function escapeRegexSafe(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
const framesMap    = require('../public/js/admin/frames-map.json');
const trendsControl = require('../lib/trendsControl');
const customStreams = require('../lib/customStreams');
const regAntiSpam   = require('../lib/regAntiSpam.service');
const adminDeletePin = require('../lib/adminDeletePin.service');
const tvFleet       = require('../lib/tvFleet.service');
const securityShield = require('../lib/securityShield');
const TvDeviceSession = require('../models/TvDeviceSession');

function getStatelessAuthClient() {
    if (typeof createStatelessSupabaseClient === 'function') {
        return createStatelessSupabaseClient();
    }
    return supabase;
}

function invalidateUserSyncCaches(userId) {
    try {
        if (typeof global.clearUserProfileCache === 'function') global.clearUserProfileCache(userId);
        if (typeof global.clearCommentProfileCache === 'function') global.clearCommentProfileCache(userId);
        if (typeof global.invalidateCommunityHubCache === 'function') global.invalidateCommunityHubCache();
        if (typeof global.invalidateHomeShowcaseCommentsCache === 'function') global.invalidateHomeShowcaseCommentsCache();
        if (typeof global.clearLeaderboardMetaCache === 'function') global.clearLeaderboardMetaCache();
        if (userId) {
            const tvFleet = require('../lib/tvFleet.service');
            if (typeof tvFleet.invalidateUserTvCache === 'function') {
                tvFleet.invalidateUserTvCache(userId);
            }
        }
    } catch (_) {}
}

function resolveAdminFramePayload(profile, gamif, meta) {
    try {
        const communityHub = require('../lib/communityHub.service');
        if (communityHub && communityHub._internal && typeof communityHub._internal.resolveUserFrame === 'function') {
            const g = gamif || {};
            const m = meta || {};
            const authMetaObj = {
                gamifEquippedFrame: typeof g.equipped_frame === 'string' ? g.equipped_frame.trim() : '',
                gamifEquippedFrameUrl: typeof g.equipped_frame_url === 'string' ? g.equipped_frame_url.trim() : '',
                gamifEquippedFrameClass: typeof g.equipped_frame_class === 'string' ? g.equipped_frame_class.trim() : '',
                equippedFrame: String(m.equipped_frame ?? m.equippedFrame ?? '').trim(),
                equippedFrameUrl: String(m.equipped_frame_url ?? m.equippedFrameUrl ?? '').trim(),
                equippedFrameClass: String(m.equipped_frame_class ?? m.equippedFrameClass ?? '').trim()
            };
            return communityHub._internal.resolveUserFrame(profile || {}, {}, authMetaObj);
        }
    } catch (_) {}
    const frameId = String(profile?.equipped_frame ?? gamif?.equipped_frame ?? meta?.equipped_frame ?? meta?.equippedFrame ?? '').trim();
    if (frameId === 'frame_none' || frameId === 'none') {
        return { equippedFrame: 'frame_none', equippedFrameUrl: '', equippedFrameClass: '' };
    }
    const frameUrl = String(gamif?.equipped_frame_url ?? meta?.equipped_frame_url ?? meta?.equippedFrameUrl ?? '').trim();
    const frameClass = frameUrl ? '' : String(gamif?.equipped_frame_class ?? meta?.equipped_frame_class ?? meta?.equippedFrameClass ?? '').trim();
    return { equippedFrame: frameId, equippedFrameUrl: frameUrl, equippedFrameClass: frameClass };
}

function emitAdminUserRealtimeUpdate(userId, profile = {}, gamif = null, meta = null, extra = {}) {
    if (!userId || typeof global.emitUserRealtimeUpdate !== 'function') return false;
    const p = profile || {};
    const g = gamif || {};
    const m = meta || {};
    const frameInfo = resolveAdminFramePayload(p, g, m);
    const resolvedXu = Number(
        extra.xu !== undefined ? extra.xu : (typeof g.xu === 'number' ? g.xu : (p.xu || 0))
    );
    const resolvedXp = Number(
        extra.xp !== undefined ? extra.xp : (typeof g.xp === 'number' ? g.xp : (p.xp || 0))
    );
    const resolvedLevel = Number(
        extra.level !== undefined ? extra.level : (typeof g.level === 'number' ? g.level : (p.level || 1))
    );
    const resolvedColor = typeof g.equipped_color === 'string'
        ? g.equipped_color
        : String(m.equipped_color || m.equippedColor || 'color_default');
    const resolvedBadge = typeof g.equipped_badge === 'string'
        ? g.equipped_badge
        : String(m.equipped_badge || m.equippedBadge || '');
    const resolvedNameIcon = typeof g.name_icon === 'string'
        ? g.name_icon
        : String(m.nameIcon !== undefined ? m.nameIcon : (m.name_icon || ''));
    const resolvedGender = typeof g.gender === 'string'
        ? g.gender
        : String(m.gender || '');

    const payload = {
        userId: String(userId),
        name: p.name || m.name || '',
        role: extra.role !== undefined ? extra.role : (p.role || m.role || 'user'),
        is_blocked: extra.is_blocked !== undefined ? !!extra.is_blocked : !!p.is_blocked,
        avatar: p.avatar_url || m.avatar_url || m.avatar || '',
        equippedFrame: frameInfo.equippedFrame || '',
        equippedFrameUrl: frameInfo.equippedFrameUrl || '',
        equippedFrameClass: frameInfo.equippedFrameClass || '',
        equippedColor: resolvedColor,
        equippedBadge: resolvedBadge,
        nameIcon: resolvedNameIcon,
        gender: resolvedGender,
        equippedBanner: p.equipped_banner !== undefined ? p.equipped_banner : (g.equipped_banner ?? m.equipped_banner ?? m.equippedBanner ?? ''),
        profileCover: p.profile_cover !== undefined ? p.profile_cover : (g.profile_cover ?? m.profile_cover ?? m.profileCover ?? ''),
        xu: resolvedXu,
        coins: resolvedXu,
        xp: resolvedXp,
        level: resolvedLevel,
        streak_current: extra.streak_current !== undefined
            ? extra.streak_current
            : (typeof g.streak_current === 'number' ? g.streak_current : undefined),
        ...extra
    };
    return global.emitUserRealtimeUpdate(userId, payload);
}

// ── Enterprise Anti-Brute-Force & Rate Limiter for Admin Login ────────────────
const adminLoginAttempts = new Map();
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 phút

function checkLoginRateLimit(key) {
    const record = adminLoginAttempts.get(key);
    if (!record) return { allowed: true, attempts: 0 };
    const now = Date.now();
    if (record.lockedUntil && record.lockedUntil > now) {
        const remainingMs = record.lockedUntil - now;
        const remainingMin = Math.ceil(remainingMs / 60000);
        return { allowed: false, remainingMin, attempts: record.attempts };
    }
    if (record.lockedUntil && record.lockedUntil <= now) {
        adminLoginAttempts.delete(key);
        return { allowed: true, attempts: 0 };
    }
    return { allowed: true, attempts: record.attempts };
}

function recordFailedLogin(key) {
    const now = Date.now();
    let record = adminLoginAttempts.get(key) || { attempts: 0, lastAttempt: now };
    record.attempts += 1;
    record.lastAttempt = now;
    if (record.attempts >= MAX_LOGIN_ATTEMPTS) {
        record.lockedUntil = now + LOGIN_LOCKOUT_MS;
    }
    adminLoginAttempts.set(key, record);
    return record;
}

function resetLoginRateLimit(key) {
    adminLoginAttempts.delete(key);
}

// Tự động dọn dẹp bộ nhớ rate-limiter định kỳ mỗi 10 phút
setInterval(() => {
    const now = Date.now();
    for (const [key, val] of adminLoginAttempts.entries()) {
        if (val.lockedUntil && val.lockedUntil < now) {
            adminLoginAttempts.delete(key);
        } else if (!val.lockedUntil && now - val.lastAttempt > 30 * 60 * 1000) {
            adminLoginAttempts.delete(key);
        }
    }
}, 10 * 60 * 1000);

// Xác minh Cloudflare Turnstile CAPTCHA Token
async function verifyCloudflareTurnstile(token, clientIp) {
    const secretKey = process.env.TURNSTILE_SECRET_KEY || '0x4AAAAAAFg_6pLbG5HjqfB1wiFh9m4rLg8';
    if (!token) return { success: false, reason: 'missing-token' };

    try {
        const params = new URLSearchParams();
        params.append('secret', secretKey);
        params.append('response', token);
        const isPrivateOrLoopback = !clientIp || clientIp === '127.0.0.1' || clientIp === '::1' || clientIp.startsWith('192.168.') || clientIp.startsWith('10.') || clientIp.startsWith('::ffff:127.');
        if (clientIp && !isPrivateOrLoopback) {
            params.append('remoteip', clientIp);
        }

        const resp = await axios.post('https://challenges.cloudflare.com/turnstile/v0/siteverify', params.toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 7000
        });

        if (resp.data && resp.data.success) {
            return { success: true };
        }
        console.warn('[Turnstile] Cloudflare verification failed:', resp.data);
        return { success: false, reason: resp.data ? resp.data['error-codes'] : 'invalid' };
    } catch (err) {
        console.error('[Turnstile] Cloudflare verify API error:', err.message);
        return { success: false, reason: err.message };
    }
}

// Fast server-side bounded in-memory SWR cache for admin API queries
const MAX_ADMIN_CACHE_ENTRIES = 150;
const ALLOWED_DASHBOARD_RANGES = new Set(['24h', '7d', '30d', 'month', 'year']);
const COIN_LEDGER_KPI_CACHE_TTL_MS = 15 * 1000;
const MAX_COIN_LEDGER_KPI_CACHE_ENTRIES = 200;
const _coinLedgerKpiCache = new Map();

const ADMIN_CONSOLE_SETTINGS_KEY = 'admin_console_settings';
const ALLOWED_CRAWLER_INTERVALS = new Set(['5', '15', '60', 'manual']);
const DEFAULT_ADMIN_CONSOLE_SETTINGS = Object.freeze({
    primaryApi: 'https://phimapi.com',
    backupApi: 'https://ophim1.com',
    crawlerInterval: '15',
    coinRate: 100,
    streakReward: 50,
    watchXp: 25,
    autoLock: true,
    dataMask: true,
    frameGuard: true,
    updated_at: null,
    updated_by: null
});

function validateHttpUrl(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 300 || /\s/.test(trimmed)) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.toString().replace(/\/+$/, '');
    } catch (_) {
        return null;
    }
}

function normalizeAdminConsoleSettings(raw, fallbackUpdatedAt = null) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    const primaryApi = validateHttpUrl(obj.primaryApi) || DEFAULT_ADMIN_CONSOLE_SETTINGS.primaryApi;
    const backupApi = validateHttpUrl(obj.backupApi) || DEFAULT_ADMIN_CONSOLE_SETTINGS.backupApi;
    const rawInterval = obj.crawlerInterval !== undefined && obj.crawlerInterval !== null
        ? String(obj.crawlerInterval).trim()
        : DEFAULT_ADMIN_CONSOLE_SETTINGS.crawlerInterval;
    const crawlerInterval = ALLOWED_CRAWLER_INTERVALS.has(rawInterval)
        ? rawInterval
        : DEFAULT_ADMIN_CONSOLE_SETTINGS.crawlerInterval;
    const coinRateParsed = parseStrictInteger(obj.coinRate);
    const streakParsed = parseStrictInteger(obj.streakReward);
    const watchXpParsed = parseStrictInteger(obj.watchXp);
    const updatedAtRaw = obj.updated_at || fallbackUpdatedAt || null;
    return {
        primaryApi,
        backupApi,
        crawlerInterval,
        coinRate: coinRateParsed !== null && coinRateParsed > 0 ? coinRateParsed : DEFAULT_ADMIN_CONSOLE_SETTINGS.coinRate,
        streakReward: streakParsed !== null && streakParsed > 0 ? streakParsed : DEFAULT_ADMIN_CONSOLE_SETTINGS.streakReward,
        watchXp: watchXpParsed !== null && watchXpParsed > 0 ? watchXpParsed : DEFAULT_ADMIN_CONSOLE_SETTINGS.watchXp,
        autoLock: typeof obj.autoLock === 'boolean' ? obj.autoLock : DEFAULT_ADMIN_CONSOLE_SETTINGS.autoLock,
        dataMask: typeof obj.dataMask === 'boolean' ? obj.dataMask : DEFAULT_ADMIN_CONSOLE_SETTINGS.dataMask,
        frameGuard: typeof obj.frameGuard === 'boolean' ? obj.frameGuard : DEFAULT_ADMIN_CONSOLE_SETTINGS.frameGuard,
        updated_at: updatedAtRaw ? String(updatedAtRaw) : null,
        updated_by: obj.updated_by ? String(obj.updated_by) : null
    };
}

function sanitizeCsvCell(val) {
    let s = val === null || val === undefined ? '' : String(val);
    if (/^(?:\s*[=+\-@]|[\t\r\n])/.test(s)) {
        s = `'${s}`;
    }
    if (/[",\r\n]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
}

async function fetchActiveVipDistinctCount(nowIso) {
    const distinctIds = new Set();
    const BATCH_SIZE = 1000;
    const MAX_SCAN = 20000;
    for (let offset = 0; offset < MAX_SCAN; offset += BATCH_SIZE) {
        const { data: batch, error } = await supabaseAdmin
            .from('vip_subscriptions')
            .select('user_id')
            .eq('status', 'active')
            .gt('expires_at', nowIso)
            .range(offset, offset + BATCH_SIZE - 1);
        if (error || !Array.isArray(batch) || batch.length === 0) break;
        for (const row of batch) {
            if (row && row.user_id) distinctIds.add(String(row.user_id));
        }
        if (batch.length < BATCH_SIZE) break;
    }
    return distinctIds.size;
}

const adminServerCache = new Map();
const backgroundRefreshInProgress = new Set();
const adminSwrInFlight = new Map();
let adminCacheEpoch = 0;

function getAdminCacheItem(key) {
    const item = adminServerCache.get(key);
    if (!item) return null;
    // Touch entry for LRU eviction ordering
    adminServerCache.delete(key);
    adminServerCache.set(key, item);
    return item;
}

function setAdminCache(key, data, ttlMs = 30000) {
    if (adminServerCache.has(key)) {
        adminServerCache.delete(key);
    } else if (adminServerCache.size >= MAX_ADMIN_CACHE_ENTRIES) {
        const oldestKey = adminServerCache.keys().next().value;
        if (oldestKey !== undefined) adminServerCache.delete(oldestKey);
    }
    adminServerCache.set(key, {
        data,
        cachedAt: Date.now(),
        expiresAt: Date.now() + ttlMs
    });
}

function invalidateAdminCache(pattern = '') {
    adminCacheEpoch++;
    const cleanPattern = typeof pattern === 'string' ? pattern.trim() : '';
    if (!cleanPattern) {
        adminServerCache.clear();
        adminSwrInFlight.clear();
        backgroundRefreshInProgress.clear();
        _coinLedgerKpiCache.clear();
    } else {
        for (const k of adminServerCache.keys()) {
            if (k.includes(cleanPattern)) adminServerCache.delete(k);
        }
        for (const k of adminSwrInFlight.keys()) {
            if (k.includes(cleanPattern)) adminSwrInFlight.delete(k);
        }
        for (const k of backgroundRefreshInProgress.keys()) {
            if (k.includes(cleanPattern)) backgroundRefreshInProgress.delete(k);
        }
        if (cleanPattern.includes('users') || cleanPattern.includes('transactions') || cleanPattern.includes('coin')) {
            _coinLedgerKpiCache.clear();
        }
    }
}

async function getAdminSwr(cacheKey, freshTtlMs, staleTtlMs, loaderFn, force = false) {
    const cached = !force ? getAdminCacheItem(cacheKey) : null;
    const now = Date.now();

    if (cached) {
        const ageMs = now - cached.cachedAt;
        if (ageMs < freshTtlMs) {
            return { data: cached.data, fromCache: true, stale: false, ageMs };
        }
        if (ageMs < staleTtlMs) {
            const reqEpoch = adminCacheEpoch;
            const existing = adminSwrInFlight.get(cacheKey);
            if (!existing || existing.epoch !== reqEpoch) {
                const bg = Promise.resolve()
                    .then(loaderFn)
                    .then((fresh) => {
                        if (fresh !== undefined && reqEpoch === adminCacheEpoch) {
                            setAdminCache(cacheKey, fresh, freshTtlMs);
                        }
                        return fresh;
                    })
                    .catch((err) => console.warn(`[Admin SWR] Refresh error (${cacheKey}):`, err.message))
                    .finally(() => {
                        const cur = adminSwrInFlight.get(cacheKey);
                        if (cur && cur.promise === bg) adminSwrInFlight.delete(cacheKey);
                    });
                adminSwrInFlight.set(cacheKey, { epoch: reqEpoch, promise: bg });
            }
            return { data: cached.data, fromCache: true, stale: true, ageMs };
        }
    }

    const reqEpoch = adminCacheEpoch;
    const existing = adminSwrInFlight.get(cacheKey);
    if (existing && existing.epoch === reqEpoch) {
        const data = await existing.promise;
        return { data, fromCache: false, stale: false, ageMs: 0 };
    }

    const p = Promise.resolve()
        .then(loaderFn)
        .then((fresh) => {
            if (fresh !== undefined && reqEpoch === adminCacheEpoch) {
                setAdminCache(cacheKey, fresh, freshTtlMs);
            }
            return fresh;
        })
        .finally(() => {
            const cur = adminSwrInFlight.get(cacheKey);
            if (cur && cur.promise === p) adminSwrInFlight.delete(cacheKey);
        });
    adminSwrInFlight.set(cacheKey, { epoch: reqEpoch, promise: p });
    const data = await p;
    return { data, fromCache: false, stale: false, ageMs: 0 };
}

function safeEqualStrings(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function logAuditNonBlocking(model, payload) {
    try {
        if (model && typeof model.create === 'function') {
            Promise.resolve(model.create(payload)).catch(() => {});
        }
    } catch (_) {}
}

// ── Background & Parallel Dashboard Computation Engine ────────────────────────
async function computeDashboardSummary(timeRange = '7d') {
    const Comment = require('../models/Comment');
    const AdminLog = require('../models/AdminLog');
    const fs = require('fs');
    const path = require('path');
    const now = new Date();
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);

    let startDate = new Date(now);
    if (timeRange === '24h') {
        startDate.setMinutes(0, 0, 0);
        startDate.setHours(startDate.getHours() - 23);
    } else if (timeRange === '30d') {
        startDate.setDate(startDate.getDate() - 30);
        startDate.setHours(0, 0, 0, 0);
    } else if (timeRange === 'month') {
        startDate = new Date(startDate.getFullYear(), startDate.getMonth() - 11, 1);
        startDate.setHours(0, 0, 0, 0);
    } else if (timeRange === 'year') {
        startDate = new Date(startDate.getFullYear() - 3, 0, 1);
        startDate.setHours(0, 0, 0, 0);
    } else {
        startDate.setDate(startDate.getDate() - 7);
        startDate.setHours(0, 0, 0, 0);
    }

    const feedbackFile = path.join(__dirname, '..', 'data', 'feedbacks.json');
    let totalFeedbacks = 0;
    try {
        const rawFeedbacks = await fs.promises.readFile(feedbackFile, 'utf8');
        const fList = JSON.parse(rawFeedbacks);
        totalFeedbacks = Array.isArray(fList) ? fList.length : 0;
    } catch (e) {}

    const safeSupabase = async (p, fallback = {}) => {
        try {
            const res = await p;
            return res || fallback;
        } catch (e) {
            return fallback;
        }
    };

    const nowIso = now.toISOString();

    // Parallel optimized queries with timeout safety
    const [
        totalUsersRes,
        vipActiveDistinct,
        revenueRes,
        xuDataRes,
        pendingTxRes,
        newUsersTodayRes,
        recentTxRes,
        recentUsersRes,
        recentLogsRes,
        commentStatsRes,
        recentCommentsRes,
        rangeCommentsRes,
        rangeUsersRes
    ] = await Promise.all([
        safeSupabase(supabaseAdmin.from('profiles').select('*', { count: 'exact', head: true }), { count: 0, error: true }),
        fetchActiveVipDistinctCount(nowIso).catch(() => 0),
        safeSupabase(supabaseAdmin.from('transactions').select('amount_vnd, type, created_at').eq('status', 'confirmed').gt('amount_vnd', 0), { data: [] }),
        Gamification.aggregate([{ $group: { _id: null, total: { $sum: '$xu' } } }]).catch(() => []),
        safeSupabase(supabaseAdmin.from('transactions').select('*', { count: 'exact', head: true }).eq('status', 'pending'), { count: 0 }),
        safeSupabase(supabaseAdmin.from('profiles').select('*', { count: 'exact', head: true }).gte('created_at', todayStart.toISOString()), { count: 0 }),
        safeSupabase(supabaseAdmin.from('transactions').select('id, amount_vnd, type, status, created_at, user_id').order('created_at', { ascending: false }).limit(10), { data: [] }),
        safeSupabase(supabaseAdmin.from('profiles').select('id, name, email, avatar_url, role, xu, created_at').order('created_at', { ascending: false }).limit(8), { data: [] }),
        AdminLog.find().sort({ created_at: -1 }).limit(10).lean().catch(() => []),
        Comment.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]).catch(() => []),
        Comment.find().select('_id movieSlug content status createdAt user.name user.displayName user.avatarUrl user.avatar').sort({ createdAt: -1 }).limit(8).lean().catch(() => []),
        Comment.find({ createdAt: { $gte: startDate } }).select('createdAt').lean().catch(() => []),
        safeSupabase(supabaseAdmin.from('profiles').select('created_at').gte('created_at', startDate.toISOString()), { data: [] })
    ]);

    const totalUsers = totalUsersRes?.count || 0;
    const vipActive = Number(vipActiveDistinct) || 0;
    const revenue = revenueRes?.data || [];
    const totalRevenue = revenue.reduce((sum, t) => sum + (t.amount_vnd || 0), 0);
    const vipRevenue = revenue
        .filter(t => String(t.type || '').toLowerCase() === 'vip')
        .reduce((sum, t) => sum + (t.amount_vnd || 0), 0);
    const xuRevenue = Math.max(0, totalRevenue - vipRevenue);
    const totalXu = Math.max(0, Number(xuDataRes?.[0]?.total) || 0);
    const pendingTx = pendingTxRes?.count || 0;
    const newUsersToday = newUsersTodayRes?.count || 0;
    const recentTx = recentTxRes?.data || [];
    const recentUsers = recentUsersRes?.data || [];
    const recentLogs = recentLogsRes || [];

    const commentStats = Array.isArray(commentStatsRes) ? commentStatsRes : [];
    const totalComments = commentStats.reduce((sum, s) => sum + (s.count || 0), 0);
    const approvedComments = (commentStats.find(s => s._id === 'approved') || {}).count || 0;
    const pendingComments = (commentStats.find(s => s._id === 'pending') || {}).count || 0;

    const recentComments = recentCommentsRes || [];
    const rangeUsers = rangeUsersRes?.data || [];
    const rangeComments = rangeCommentsRes || [];

    const dayNames = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
    const chartDays = [];
    const revenueSeries = [];
    const commentsSeries = [];
    const usersSeries = [];

    if (timeRange === '24h') {
        const currentHourStart = new Date(now);
        currentHourStart.setMinutes(0, 0, 0);
        for (let i = 23; i >= 0; i--) {
            const d = new Date(currentHourStart.getTime() - i * 60 * 60 * 1000);
            const endD = new Date(d.getTime() + 60 * 60 * 1000 - 1);
            const hTx = revenue.filter(tx => { const t = new Date(tx.created_at); return t >= d && t <= endD; });
            const hRev = hTx.reduce((sum, t) => sum + (t.amount_vnd || 0), 0);
            const hCmts = rangeComments.filter(c => { const t = new Date(c.createdAt); return t >= d && t <= endD; }).length;
            const hUsers = rangeUsers.filter(u => { const t = new Date(u.created_at); return t >= d && t <= endD; }).length;
            const hh = String(d.getHours()).padStart(2, '0');
            chartDays.push(`${hh}:00`);
            revenueSeries.push(hRev);
            commentsSeries.push(hCmts);
            usersSeries.push(hUsers);
        }
    } else if (timeRange === 'year') {
        const currentYear = new Date().getFullYear();
        for (let y = currentYear - 3; y <= currentYear; y++) {
            const d = new Date(y, 0, 1, 0, 0, 0, 0);
            const endD = new Date(y, 11, 31, 23, 59, 59, 999);
            const yTx = revenue.filter(tx => { const t = new Date(tx.created_at); return t >= d && t <= endD; });
            const yRev = yTx.reduce((sum, t) => sum + (t.amount_vnd || 0), 0);
            const yCmts = rangeComments.filter(c => { const t = new Date(c.createdAt); return t >= d && t <= endD; }).length;
            const yUsers = rangeUsers.filter(u => { const t = new Date(u.created_at); return t >= d && t <= endD; }).length;
            chartDays.push(`Năm ${y}`);
            revenueSeries.push(yRev);
            commentsSeries.push(yCmts);
            usersSeries.push(yUsers);
        }
    } else if (timeRange === 'month') {
        const now = new Date();
        for (let i = 11; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1, 0, 0, 0, 0);
            const endD = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
            const mTx = revenue.filter(tx => { const t = new Date(tx.created_at); return t >= d && t <= endD; });
            const mRev = mTx.reduce((sum, t) => sum + (t.amount_vnd || 0), 0);
            const mCmts = rangeComments.filter(c => { const t = new Date(c.createdAt); return t >= d && t <= endD; }).length;
            const mUsers = rangeUsers.filter(u => { const t = new Date(u.created_at); return t >= d && t <= endD; }).length;
            const isThisMonth = i === 0;
            const labelStr = isThisMonth ? 'Tháng này' : `T${d.getMonth() + 1}/${d.getFullYear().toString().slice(2)}`;
            chartDays.push(labelStr);
            revenueSeries.push(mRev);
            commentsSeries.push(mCmts);
            usersSeries.push(mUsers);
        }
    } else if (timeRange === '30d') {
        for (let i = 29; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            d.setHours(0, 0, 0, 0);
            const endD = new Date(d);
            endD.setHours(23, 59, 59, 999);
            const dayTx = revenue.filter(tx => { const t = new Date(tx.created_at); return t >= d && t <= endD; });
            const dayRev = dayTx.reduce((sum, t) => sum + (t.amount_vnd || 0), 0);
            const dayCmts = rangeComments.filter(c => { const t = new Date(c.createdAt); return t >= d && t <= endD; }).length;
            const dayUsers = rangeUsers.filter(u => { const t = new Date(u.created_at); return t >= d && t <= endD; }).length;
            const isToday = i === 0;
            const labelStr = isToday ? 'Hôm nay' : `${d.getDate()}/${d.getMonth() + 1}`;
            chartDays.push(labelStr);
            revenueSeries.push(dayRev);
            commentsSeries.push(dayCmts);
            usersSeries.push(dayUsers);
        }
    } else {
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            d.setHours(0, 0, 0, 0);
            const endD = new Date(d);
            endD.setHours(23, 59, 59, 999);
            const dayTx = revenue.filter(tx => { const t = new Date(tx.created_at); return t >= d && t <= endD; });
            const dayRev = dayTx.reduce((sum, t) => sum + (t.amount_vnd || 0), 0);
            const dayCmts = rangeComments.filter(c => { const t = new Date(c.createdAt); return t >= d && t <= endD; }).length;
            const dayUsers = rangeUsers.filter(u => { const t = new Date(u.created_at); return t >= d && t <= endD; }).length;
            const isToday = i === 0;
            const labelStr = isToday ? 'Hôm nay' : `${dayNames[d.getDay()]} (${d.getDate()}/${d.getMonth() + 1})`;
            chartDays.push(labelStr);
            revenueSeries.push(dayRev);
            commentsSeries.push(dayCmts);
            usersSeries.push(dayUsers);
        }
    }

    const mem = process.memoryUsage();
    const nowMs = Date.now();
    let activeLocksCount = 0;
    for (const val of adminLoginAttempts.values()) {
        if (val && val.lockedUntil && val.lockedUntil > nowMs) activeLocksCount++;
    }
    const supabaseConnected = Boolean(totalUsersRes && !totalUsersRes.error);
    const mongoConnected = Boolean(Gamification && Gamification.db && Gamification.db.readyState === 1);
    const systemMetrics = {
        uptime_seconds: Math.floor(process.uptime()),
        heap_used_mb: Math.round(mem.heapUsed / 1024 / 1024),
        heap_total_mb: Math.round(mem.heapTotal / 1024 / 1024),
        rss_mb: Math.round(mem.rss / 1024 / 1024),
        node_version: process.version,
        supabase_status: supabaseConnected ? 'Connected' : 'Disconnected',
        mongodb_status: mongoConnected ? 'Connected' : 'Disconnected',
        active_locks_count: activeLocksCount,
        api_status: (supabaseConnected && mongoConnected) ? 'Hoạt động ổn định' : 'Cần kiểm tra kết nối'
    };

    return {
        kpi: {
            total_users:       totalUsers,
            vip_active:        vipActive,
            total_revenue:     totalRevenue,
            xu_revenue:        xuRevenue,
            vip_revenue:       vipRevenue,
            total_xu:          totalXu,
            pending_tx:        pendingTx,
            new_users_today:   newUsersToday,
            total_comments:    totalComments,
            approved_comments: approvedComments,
            pending_comments:  pendingComments,
            total_feedbacks:   totalFeedbacks
        },
        chart_data: {
            labels: chartDays,
            revenue: revenueSeries,
            comments: commentsSeries,
            users: usersSeries
        },
        system_metrics:      systemMetrics,
        recent_transactions: recentTx,
        recent_users:        recentUsers,
        recent_comments:     recentComments,
        recent_logs:         recentLogs,
        generated_at:        new Date().toISOString()
    };
}

// ── POST /api/admin/login — Xác thực đăng nhập Quản Trị Viên (Enterprise Security) ──
router.post('/login', async (req, res) => {
    try {
        const { email, password, turnstileToken, csrfToken } = req.body || {};
        const clientIp = req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '127.0.0.1';
        const userAgent = req.headers['user-agent'] || '';

        // 1. Kiểm tra Rate Limiting chống Brute-Force theo IP
        const ipLimit = checkLoginRateLimit(`ip:${clientIp}`);
        if (!ipLimit.allowed) {
            const SecurityLog = require('../models/SecurityLog');
            logAuditNonBlocking(SecurityLog, {
                email: String(email || 'unknown').toLowerCase(),
                action: 'admin_brute_force_blocked',
                ip_address: clientIp,
                user_agent: userAgent,
                status: 'blocked',
                note: `Địa chỉ IP bị chặn truy cập đăng nhập do vượt quá 5 lần nhập sai (khóa 15 phút)`
            });

            return res.status(429).json({
                success: false,
                message: `Địa chỉ IP của bạn bị tạm khóa do nhập sai quá 5 lần. Vui lòng thử lại sau ${ipLimit.remainingMin} phút.`
            });
        }

        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: 'Vui lòng nhập đầy đủ tài khoản/email và mật khẩu quản trị.'
            });
        }

        let loginEmail = String(email).trim().toLowerCase();

        // 2. Kiểm tra Rate Limiting chống Brute-Force theo Email/Tài khoản
        const emailLimit = checkLoginRateLimit(`email:${loginEmail}`);
        if (!emailLimit.allowed) {
            const SecurityLog = require('../models/SecurityLog');
            logAuditNonBlocking(SecurityLog, {
                email: loginEmail,
                action: 'admin_brute_force_blocked',
                ip_address: clientIp,
                user_agent: userAgent,
                status: 'blocked',
                note: `Tài khoản ${loginEmail} bị khóa đăng nhập tạm thời do nhập sai quá 5 lần (khóa 15 phút)`
            });

            return res.status(429).json({
                success: false,
                message: `Tài khoản này đang bị tạm khóa do nhập sai quá 5 lần. Vui lòng thử lại sau ${emailLimit.remainingMin} phút.`
            });
        }

        // 3. Kiểm tra CSRF Token bảo vệ (tự parse req.headers.cookie vì không cài cookie-parser)
        const csrfCookie = (req.cookies && req.cookies.aphim_csrf_login)
            || extractCookieValue(req.headers.cookie || '', 'aphim_csrf_login');
        if (csrfCookie) {
            if (typeof csrfToken !== 'string' || !csrfToken || !safeEqualStrings(csrfToken, String(csrfCookie))) {
                return res.status(403).json({
                    success: false,
                    message: 'Mã xác thực phiên làm việc (CSRF Token) không hợp lệ hoặc đã hết hạn. Vui lòng tải lại trang đăng nhập.'
                });
            }
        }

        // 4. Xác minh Cloudflare Turnstile CAPTCHA (Bảo vệ Bot & Tự động hóa)
        const turnstileCheck = await verifyCloudflareTurnstile(turnstileToken, clientIp);
        if (!turnstileCheck.success) {
            return res.status(400).json({
                success: false,
                message: 'Xác minh Cloudflare Turnstile không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.'
            });
        }

        // Chuẩn hóa nếu người dùng nhập username thay vì full email
        const adminEnvUser = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
        if (loginEmail === 'admin' || loginEmail === adminEnvUser) {
            loginEmail = 'admin@aphim.io.vn';
        } else if (!loginEmail.includes('@')) {
            // Thử tìm email admin trong Supabase profiles
            try {
                const { data: matchedProfile } = await supabaseAdmin
                    .from('profiles')
                    .select('email, role')
                    .or(`name.ilike.%${loginEmail}%,email.ilike.%${loginEmail}%`)
                    .eq('role', 'admin')
                    .limit(1)
                    .maybeSingle();

                if (matchedProfile && matchedProfile.email) {
                    loginEmail = matchedProfile.email.toLowerCase();
                } else {
                    loginEmail = `${loginEmail}@aphim.io.vn`;
                }
            } catch (e) {
                loginEmail = `${loginEmail}@aphim.io.vn`;
            }
        }

        // 5. Thử đăng nhập với Supabase Auth (dùng stateless client tránh ghi đè phiên dùng chung)
        let { data, error } = await getStatelessAuthClient().auth.signInWithPassword({
            email: loginEmail,
            password
        });

        // 6. Dự phòng mật khẩu quản trị từ .env (Đã loại bỏ mật khẩu hardcode trong mã nguồn)
        const envPassword = process.env.ADMIN_PASSWORD;
        const masterPasswords = [envPassword].filter(Boolean);

        if (error && masterPasswords.includes(password)) {
            try {
                const { data: userList } = await supabaseAdmin.auth.admin.listUsers();
                const targetUser = (userList?.users || []).find(u => u.email?.toLowerCase() === loginEmail);
                if (targetUser) {
                    await supabaseAdmin.auth.admin.updateUserById(targetUser.id, { password });
                    const retry = await getStatelessAuthClient().auth.signInWithPassword({
                        email: loginEmail,
                        password
                    });
                    data = retry.data;
                    error = retry.error;
                }
            } catch (syncErr) {
                console.warn('[Admin Login] Master password sync warning:', syncErr.message);
            }
        }

        // Xử lý khi xác thực thất bại: ghi nhận Brute-Force & ghi nhật ký bảo mật (non-blocking)
        if (error || !data?.session) {
            const ipRec = recordFailedLogin(`ip:${clientIp}`);
            const emailRec = recordFailedLogin(`email:${loginEmail}`);
            const currentAttempts = Math.max(ipRec.attempts, emailRec.attempts);
            const remainingTries = Math.max(0, MAX_LOGIN_ATTEMPTS - currentAttempts);

            const SecurityLog = require('../models/SecurityLog');
            logAuditNonBlocking(SecurityLog, {
                email: loginEmail,
                action: 'admin_login_failed',
                ip_address: clientIp,
                user_agent: userAgent,
                status: 'failed',
                note: `Đăng nhập sai mật khẩu (lần ${currentAttempts}/${MAX_LOGIN_ATTEMPTS})`
            });

            if (remainingTries <= 0) {
                return res.status(429).json({
                    success: false,
                    message: 'Bạn đã nhập sai mật khẩu 5 lần liên tiếp. Hệ thống tạm khóa đăng nhập trong 15 phút để bảo vệ tài khoản.'
                });
            }

            return res.status(401).json({
                success: false,
                message: `Tài khoản hoặc mật khẩu quản trị không chính xác. Bạn còn ${remainingTries} lần thử trước khi bị tạm khóa 15 phút.`
            });
        }

        // 7. Kiểm tra quyền Admin trong bảng profiles
        let { data: profile } = await supabaseAdmin
            .from('profiles')
            .select('id, email, name, role, avatar_url, is_blocked')
            .eq('id', data.user.id)
            .single();

        if (!profile || profile.role !== 'admin') {
            recordFailedLogin(`ip:${clientIp}`);
            recordFailedLogin(`email:${loginEmail}`);

            const SecurityLog = require('../models/SecurityLog');
            logAuditNonBlocking(SecurityLog, {
                user_id: data.user.id,
                email: loginEmail,
                action: 'admin_login_failed',
                ip_address: clientIp,
                user_agent: userAgent,
                status: 'failed',
                note: 'Tài khoản không có vai trò admin (chống user enumeration)'
            });

            // Trả về thông báo lỗi chung để ngăn chặn dò tìm tài khoản (Anti-User Enumeration)
            return res.status(401).json({
                success: false,
                message: 'Tài khoản hoặc mật khẩu quản trị không chính xác.'
            });
        }

        if (profile.is_blocked) {
            return res.status(403).json({
                success: false,
                message: 'Tài khoản quản trị viên hiện đang bị tạm khóa. Vui lòng liên hệ trưởng nhóm DevOps.'
            });
        }

        // Đăng nhập thành công: xóa lịch sử thất bại của IP và Email
        resetLoginRateLimit(`ip:${clientIp}`);
        resetLoginRateLimit(`email:${loginEmail}`);

        // Luôn cấp phiên HMAC Admin gọn (~220 ký tự, thời hạn 7 ngày) thay vì Supabase JWT
        // Tránh tuyệt đối lỗi JWT phình >20KB khi user_metadata lớn (gây rớt cookie/header & bị head.ejs xóa sạch)
        const signedSession = signAdminSessionToken({ id: data.user.id, email: data.user.email });
        const token = signedSession;
        const adminPayload = {
            id: data.user.id,
            email: data.user.email,
            name: profile.name || 'Super Admin',
            role: profile.role,
            avatar_url: profile.avatar_url || ''
        };

        // Ghi cookie phiên đăng nhập an toàn (SameSite=Lax, hỗ trợ cả client guard và server auth)
        const isSecureReq = process.env.NODE_ENV === 'production' || req.secure || req.headers['x-forwarded-proto'] === 'https';
        res.cookie('aphim_admin_token', signedSession, {
            path: '/',
            maxAge: 7 * 24 * 60 * 60 * 1000,
            httpOnly: false,
            sameSite: 'Lax',
            secure: isSecureReq
        });
        res.cookie('aphim_admin_session', signedSession, {
            path: '/',
            maxAge: 7 * 24 * 60 * 60 * 1000,
            httpOnly: true,
            sameSite: 'Lax',
            secure: isSecureReq
        });

        // Xóa cookie CSRF đăng nhập tạm sau khi xác thực thành công
        res.clearCookie('aphim_csrf_login', { path: '/' });

        // Ghi nhật ký đăng nhập Admin thành công (non-blocking)
        const SecurityLog = require('../models/SecurityLog');
        logAuditNonBlocking(SecurityLog, {
            user_id: data.user.id,
            email: loginEmail,
            action: 'admin_login_success',
            ip_address: clientIp,
            user_agent: userAgent,
            status: 'success',
            note: 'Đăng nhập admin thành công (Cloudflare Turnstile Verified)'
        });
        invalidateAdminCache('security_logs');

        return res.json({
            success: true,
            message: 'Đăng nhập trang quản trị thành công!',
            token,
            admin: adminPayload
        });

    } catch (err) {
        console.error('[Admin Login] Error:', err);
        return res.status(500).json({
            success: false,
            message: 'Lỗi máy chủ khi xử lý đăng nhập quản trị.'
        });
    }
});

// ── POST /api/admin/logout ────────────────────────────────────────────────────
router.post('/logout', (req, res) => {
    try {
        const cookieHeader = req.headers.cookie || '';
        const authHeader = req.headers.authorization || '';
        const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
        const sessionCookie = (req.cookies && req.cookies.aphim_admin_session) || extractCookieValue(cookieHeader, 'aphim_admin_session');
        const tokenCookieNames = ['aphim_admin_token', 'adminToken', 'cinestream_admin_token', 'sb-access-token', 'token'];

        if (bearerToken) invalidateAdminAuthCache(bearerToken);
        for (const name of tokenCookieNames) {
            const val = (req.cookies && req.cookies[name]) || extractCookieValue(cookieHeader, name);
            if (val) invalidateAdminAuthCache(val);
        }
        if (sessionCookie) {
            invalidateAdminAuthCache(sessionCookie);
            const verified = verifyAdminSessionToken(sessionCookie);
            if (verified && verified.sub) invalidateAdminAuthCache(verified.sub);
        }
    } catch (_) {}

    const isSecureReq = process.env.NODE_ENV === 'production' || req.secure || req.headers['x-forwarded-proto'] === 'https';
    const clearOpts = { path: '/', sameSite: 'Lax', secure: isSecureReq };
    res.clearCookie('aphim_admin_token', { ...clearOpts, httpOnly: false });
    res.clearCookie('aphim_admin_token', { path: '/' });
    res.clearCookie('aphim_admin_session', { ...clearOpts, httpOnly: true });
    res.clearCookie('aphim_admin_session', { path: '/' });
    res.clearCookie('cinestream_admin_token', { ...clearOpts, httpOnly: false });
    res.clearCookie('cinestream_admin_token', { path: '/' });
    res.clearCookie('adminToken', { ...clearOpts, httpOnly: false });
    res.clearCookie('adminToken', { path: '/' });
    return res.json({ success: true, message: 'Đã đăng xuất phiên làm việc admin.' });
});

// ── GET /api/admin/me ─────────────────────────────────────────────────────────
router.get('/me', requireAdmin, (req, res) => {
    return res.json({
        success: true,
        admin: {
            id: req.admin.id,
            email: req.admin.email,
            name: req.admin.profile?.name || 'Super Admin',
            role: req.admin.profile?.role || 'admin',
            avatar_url: req.admin.profile?.avatar_url || ''
        }
    });
});

// ── GET /api/admin/dashboard — KPI thật (Ultra Fast SWR Caching & Background Revalidation) ─
router.get('/dashboard', requireAdmin, async (req, res) => {
    try {
        const rawRange = String(req.query.timeRange || req.query.range || '7d').toLowerCase();
        const timeRange = ALLOWED_DASHBOARD_RANGES.has(rawRange) ? rawRange : '7d';
        const cacheKey = `admin_dashboard_summary_${timeRange}`;
        const isForce = req.query.force === 'true' || req.query.force === '1';

        const cached = getAdminCacheItem(cacheKey);

        if (cached && !isForce) {
            const ageMs = Date.now() - cached.cachedAt;
            // 1. FRESH HIT (< 20s): Phản hồi tức thì < 5ms
            if (ageMs < 20000) {
                return res.json({ success: true, data: cached.data, from_cache: true, cache_age_ms: ageMs });
            }

            // 2. STALE-WHILE-REVALIDATE (20s - 180s):
            // Phục vụ ngay cache cũ cho client (0ms chờ), âm thầm làm mới ngầm!
            if (ageMs < 180000) {
                if (!backgroundRefreshInProgress.has(cacheKey)) {
                    const reqEpoch = adminCacheEpoch;
                    backgroundRefreshInProgress.add(cacheKey);
                    computeDashboardSummary(timeRange)
                        .then(freshData => {
                            if (reqEpoch === adminCacheEpoch) {
                                setAdminCache(cacheKey, freshData, 30000);
                            }
                        })
                        .catch(err => console.warn('[Admin SWR] Background revalidation error:', err.message))
                        .finally(() => backgroundRefreshInProgress.delete(cacheKey));
                }
                return res.json({ success: true, data: cached.data, from_cache: true, revalidating: true, cache_age_ms: ageMs });
            }
        }

        // 3. Cache Miss hoặc Force Refresh
        const reqEpoch = adminCacheEpoch;
        const freshData = await computeDashboardSummary(timeRange);
        if (reqEpoch === adminCacheEpoch) {
            setAdminCache(cacheKey, freshData, 30000);
        }

        return res.json({
            success: true,
            data: freshData,
            from_cache: false
        });

    } catch (err) {
        console.error('[Admin] Dashboard error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/admin/users ──────────────────────────────────────────────────────
const ADMIN_USERS_COLUMNS = 'id, name, email, phone, avatar_url, role, xu, xp, level, equipped_frame, equipped_banner, is_blocked, created_at';

router.get('/users', requireAdmin, async (req, res) => {
    try {
        const {
            search = '',
            role = '',
            status = '',
            vip = '',
            xu_tier = '',
            frame = '',
            streak = '',
            sort = 'newest',
            page = 1,
            limit = 50,
            force = ''
        } = req.query;
        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 50));
        const offset = (pageNum - 1) * limitNum;
        const isForce = force === 'true' || force === '1';

        const cacheKey = `users:${pageNum}:${limitNum}:${sort}:${role}:${status}:${vip}:${xu_tier}:${frame}:${streak}:${String(search).trim().toLowerCase()}`;

        const swr = await getAdminSwr(cacheKey, 20000, 120000, async () => {
            let query = supabaseAdmin
                .from('profiles')
                .select(ADMIN_USERS_COLUMNS, { count: 'exact' });

            // Sorting
            if (sort === 'xu_desc') {
                query = query.order('xu', { ascending: false, nullsFirst: false });
            } else if (sort === 'level_desc') {
                query = query.order('level', { ascending: false, nullsFirst: false });
            } else if (sort === 'oldest') {
                query = query.order('created_at', { ascending: true });
            } else if (sort === 'name_asc') {
                query = query.order('name', { ascending: true });
            } else {
                query = query.order('created_at', { ascending: false });
            }

            if (role) {
                query = query.eq('role', role);
            }
            if (status === 'blocked') {
                query = query.eq('is_blocked', true);
            } else if (status === 'active') {
                query = query.eq('is_blocked', false);
            }

            if (vip === 'active') {
                query = query.eq('role', 'vip');
            } else if (vip === 'none') {
                query = query.neq('role', 'vip');
            }

            if (frame === 'equipped') {
                query = query.not('equipped_frame', 'is', null).neq('equipped_frame', 'frame_none').neq('equipped_frame', 'none');
            } else if (frame === 'none') {
                query = query.or('equipped_frame.is.null,equipped_frame.eq.frame_none,equipped_frame.eq.none');
            }

            if (xu_tier === 'high') {
                query = query.gte('xu', 500);
            } else if (xu_tier === 'mid') {
                query = query.gte('xu', 100).lt('xu', 500);
            } else if (xu_tier === 'low') {
                query = query.gt('xu', 0).lt('xu', 100);
            } else if (xu_tier === 'zero') {
                query = query.eq('xu', 0);
            }

            if (search) {
                const cleanSearch = String(search).replace(/[%,()]/g, '').trim();
                if (cleanSearch) {
                    query = query.or(`name.ilike.%${cleanSearch}%,email.ilike.%${cleanSearch}%,phone.ilike.%${cleanSearch}%,id.eq.${cleanSearch}`);
                }
            }

            // Lọc theo streak từ MongoDB Gamification TRƯỚC khi phân trang Supabase
            if (streak === '7' || streak === '3' || streak === '0') {
                if (streak === '7' || streak === '3') {
                    const streakFilter = streak === '7'
                        ? { streak_current: { $gte: 7 } }
                        : { streak_current: { $gte: 3, $lt: 7 } };
                    const matchingGamifs = await Gamification.find(streakFilter)
                        .select('user_id')
                        .lean();
                    const matchingIds = [...new Set(
                        (matchingGamifs || [])
                            .map(g => String(g.user_id || '').trim())
                            .filter(Boolean)
                    )];
                    if (matchingIds.length === 0) {
                        return {
                            success: true,
                            data: [],
                            pagination: { total: 0, page: pageNum, limit: limitNum }
                        };
                    }
                    query = query.in('id', matchingIds);
                } else if (streak === '0') {
                    const nonZeroGamifs = await Gamification.find({ streak_current: { $gt: 0 } })
                        .select('user_id')
                        .lean();
                    const nonZeroIds = [...new Set(
                        (nonZeroGamifs || [])
                            .map(g => String(g.user_id || '').trim())
                            .filter(uid => UUID_V4_REGEX.test(uid))
                    )];
                    if (nonZeroIds.length > 0 && nonZeroIds.length <= 500) {
                        query = query.not('id', 'in', `(${nonZeroIds.join(',')})`);
                    } else if (nonZeroIds.length > 500) {
                        const zeroGamifs = await Gamification.find({
                            $or: [{ streak_current: 0 }, { streak_current: { $exists: false } }]
                        }).select('user_id').lean();
                        const zeroIds = [...new Set(
                            (zeroGamifs || [])
                                .map(g => String(g.user_id || '').trim())
                                .filter(Boolean)
                        )];
                        if (zeroIds.length === 0) {
                            return {
                                success: true,
                                data: [],
                                pagination: { total: 0, page: pageNum, limit: limitNum }
                            };
                        }
                        query = query.in('id', zeroIds);
                    }
                }
            }

            query = query.range(offset, offset + limitNum - 1);

            const { data: users, count, error } = await query;
            if (error) throw error;

            // Bổ sung dữ liệu thật nhất từ MongoDB (Gamification) — chỉ kéo các cột cần thiết
            if (users && users.length > 0) {
                try {
                    const userIds = users.map(u => u.id);
                    const gamifs = await Gamification.find({ user_id: { $in: userIds } })
                        .select('user_id xu xp level streak_current')
                        .lean();

                    const gamifMap = {};
                    for (const g of gamifs) {
                        gamifMap[g.user_id] = g;
                    }

                    for (const u of users) {
                        const g = gamifMap[u.id];
                        if (g) {
                            u.xu = (typeof g.xu === 'number') ? g.xu : (u.xu || 0);
                            u.xp = (typeof g.xp === 'number') ? g.xp : (u.xp || 0);
                            u.level = (typeof g.level === 'number') ? g.level : (u.level || 1);
                            u.streak_current = (typeof g.streak_current === 'number') ? g.streak_current : (u.streak_current || 0);
                        }
                    }
                } catch (mongoErr) {
                    console.warn('[Admin Users] MongoDB gamification sync skipped:', mongoErr.message);
                }
            }

            const finalUsers = users || [];

            // Bổ sung tên tiếng Việt chuẩn của khung avatar đang mang cho từng user
            for (const u of finalUsers) {
                const fId = u.equipped_frame;
                if (fId && fId !== 'none' && fId !== 'frame_none') {
                    u.equipped_frame_name = framesMap[fId] || (fId.startsWith('disc_frame_') ? 'Khung VIP' : fId);
                } else {
                    u.equipped_frame_name = 'Mặc định';
                }
            }

            return {
                success: true,
                data: finalUsers,
                pagination: { total: count || 0, page: pageNum, limit: limitNum }
            };
        }, isForce);

        return res.json(swr.data);

    } catch (err) {
        console.error('[Admin] Get users error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/admin/users/:id/details — Chi tiết đầy đủ của 1 user ──────────────
const KNOWN_SHOP_ITEMS = {
    'disc_frame_1352691512143777956': { name: 'Cân Bằng Thái Cực (Balance)', img: 'https://cdn.discordapp.com/avatar-decoration-presets/a_82e4df4028396ad5ccaaafb397fa6248.png?size=240&passthrough=true', price: 1500 },
    'disc_frame_1352696607715360902': { name: 'Hồ Ly (Kitsune)', img: 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_be111e4303d634c55500202a61656e0b.png', price: 1500 },
    'disc_frame_1352687476317093888': { name: 'Pháo Hoa Rực Rỡ', img: 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0f4f1b40921ce680b60007e94427d1f2.png', price: 150 },
    'disc_frame_1352687418418921532': { name: 'Cầu Vồng Hugh', img: 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0c0eeb351ae2cf48c6e1eee2cae49d40.png', price: 150 },
    'disc_frame_1352687609780113562': { name: 'Tô Mì Ramen', img: 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_001e956faa73bd0410c455234c62818f.png', price: 150 },
    'color_divine_light': { name: 'Màu Tên: Divine Light (Hào Quang)', price: 500 },
    'banner_gold': { name: 'Banner: Hoàng Gia Gold', price: 200 },
    'banner_forest': { name: 'Banner: Rừng Đêm Dạ Quang', price: 300 },
    'banner_ocean': { name: 'Banner: Đại Dương Pha Lê', price: 350 },
    'banner_cyber': { name: 'Banner: Cyberpunk Neon 2026', price: 400 },
    'banner_sakura': { name: 'Banner: Hoa Anh Đào Sakura', price: 600 },
    'banner_frost': { name: 'Banner: Băng Tuyết Bắc Cực', price: 650 },
    'banner_sunset': { name: 'Banner: Sóng Biển Hoàng Hôn', price: 700 },
    'banner_velvet': { name: 'Banner: Nhung Tím Huyền Ảo', price: 750 },
    'banner_space': { name: 'Banner: Vũ Trụ Starry Night', price: 900 },
    'banner_aurora': { name: 'Banner: Cực Quang Bắc Đẩu', price: 1100 },
    'banner_meteor': { name: 'Banner: Thiên Thạch Rực Rỡ', price: 1200 },
    'banner_bloodmoon': { name: 'Banner: Huyết Nguyệt Ma Pháp', price: 1300 },
    'banner_jade': { name: 'Banner: Ngọc Bích Đế Đô', price: 1350 },
    'banner_cinema': { name: 'Banner: Bom Tấn Rạp Phim', price: 1500 },
    'banner_holo': { name: 'Banner: Hologram Prism 2026', price: 1800 },
    'banner_matrix': { name: 'Banner: Matrix Cyber Storm', price: 1900 },
    'banner_divine': { name: 'Banner: Thiên Đường Thần Thánh', price: 2200 }
};

// Đồng bộ vật phẩm đã mua bất đồng bộ ngoài luồng GET (1 bulk query + 1 bulk insert, không N+1)
function syncOwnedItemsTransactionsAsync(userId, ownedItems, existingTxs) {
    if (!userId || !Array.isArray(ownedItems) || ownedItems.length === 0) return;
    setImmediate(async () => {
        try {
            const desiredEntries = ownedItems.map((itemId) => {
                const info = KNOWN_SHOP_ITEMS[itemId] || { name: itemId, price: 500 };
                const prefix = String(info.name || itemId).split(':')[0].trim().toLowerCase();
                return {
                    itemId,
                    info,
                    prefix,
                    transferContent: `Mua vật phẩm: ${info.name}`
                };
            });

            let currentTxs = Array.isArray(existingTxs) ? existingTxs : null;
            if (!currentTxs) {
                const contents = desiredEntries.map(e => e.transferContent);
                const { data } = await supabaseAdmin
                    .from('transactions')
                    .select('id, transfer_content')
                    .eq('user_id', userId)
                    .in('transfer_content', contents);
                currentTxs = data || [];
            }

            const existingLower = currentTxs.map(t => String(t.transfer_content || '').toLowerCase());
            const missingRows = [];
            const ts = new Date(Date.now() - 3600000 * 2).toISOString();

            for (const entry of desiredEntries) {
                const alreadyExists = existingLower.some(c => c.includes(entry.prefix));
                if (!alreadyExists) {
                    missingRows.push({
                        user_id: userId,
                        type: 'admin_adjust',
                        amount_vnd: 0,
                        xu_amount: -entry.info.price,
                        status: 'confirmed',
                        transfer_content: entry.transferContent,
                        created_at: ts
                    });
                }
            }

            if (missingRows.length > 0) {
                await supabaseAdmin.from('transactions').insert(missingRows);
            }
        } catch (err) {
            console.warn('[Admin Details] Async owned_items sync skipped:', err.message);
        }
    });
}

// ── GET /api/admin/settings — Cấu hình Admin Console (MongoDB SiteSetting) ───
router.get('/settings', requireAdmin, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const doc = await SiteSetting.findOne({ key: ADMIN_CONSOLE_SETTINGS_KEY })
            .maxTimeMS(4000)
            .lean();
        const data = normalizeAdminConsoleSettings(
            doc && doc.value ? doc.value : null,
            doc && doc.updated_at ? new Date(doc.updated_at).toISOString() : null
        );
        return res.json({ success: true, data });
    } catch (err) {
        console.error('[Admin Settings] GET error:', err);
        return res.status(500).json({
            success: false,
            message: 'Không thể tải cấu hình hệ thống từ cơ sở dữ liệu.'
        });
    }
});

// ── PUT /api/admin/settings — Lưu cấu hình Admin Console (MongoDB SiteSetting) ───
router.put('/settings', requireAdmin, async (req, res) => {
    try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const primaryApi = validateHttpUrl(body.primaryApi);
        if (!primaryApi) {
            return res.status(400).json({
                success: false,
                message: 'API Phim Chính phải là URL http:// hoặc https:// hợp lệ.'
            });
        }
        const backupApi = validateHttpUrl(body.backupApi);
        if (!backupApi) {
            return res.status(400).json({
                success: false,
                message: 'API Phim Phụ phải là URL http:// hoặc https:// hợp lệ.'
            });
        }
        const crawlerInterval = String(body.crawlerInterval ?? '').trim();
        if (!ALLOWED_CRAWLER_INTERVALS.has(crawlerInterval)) {
            return res.status(400).json({
                success: false,
                message: 'Chu kỳ đồng bộ không hợp lệ (chỉ chấp nhận 5, 15, 60 hoặc manual).'
            });
        }
        const coinRate = parseStrictInteger(body.coinRate);
        if (coinRate === null || coinRate <= 0 || coinRate > 1000000) {
            return res.status(400).json({
                success: false,
                message: 'Tỷ giá nạp tiền phải là số nguyên dương hợp lệ (1 - 1.000.000).'
            });
        }
        const streakReward = parseStrictInteger(body.streakReward);
        if (streakReward === null || streakReward <= 0 || streakReward > 1000000) {
            return res.status(400).json({
                success: false,
                message: 'Thưởng Streak 7 ngày phải là số nguyên dương hợp lệ (1 - 1.000.000).'
            });
        }
        const watchXp = parseStrictInteger(body.watchXp);
        if (watchXp === null || watchXp <= 0 || watchXp > 1000000) {
            return res.status(400).json({
                success: false,
                message: 'XP mỗi tập xem xong phải là số nguyên dương hợp lệ (1 - 1.000.000).'
            });
        }
        if (typeof body.autoLock !== 'boolean' || typeof body.dataMask !== 'boolean' || typeof body.frameGuard !== 'boolean') {
            return res.status(400).json({
                success: false,
                message: 'Các tùy chọn bảo mật phải là giá trị bật/tắt (boolean) hợp lệ.'
            });
        }

        if (!SiteSetting || !SiteSetting.db || SiteSetting.db.readyState !== 1) {
            return res.status(503).json({
                success: false,
                message: 'Cơ sở dữ liệu MongoDB tạm thời chưa sẵn sàng.'
            });
        }

        const actor = getAdminRequestActor(req);
        const existingDoc = await SiteSetting.findOne({ key: ADMIN_CONSOLE_SETTINGS_KEY })
            .maxTimeMS(4000)
            .lean()
            .catch(() => null);
        const before = normalizeAdminConsoleSettings(
            existingDoc && existingDoc.value ? existingDoc.value : null,
            existingDoc && existingDoc.updated_at ? new Date(existingDoc.updated_at).toISOString() : null
        );

        const nowIso = new Date().toISOString();
        const nextData = {
            primaryApi,
            backupApi,
            crawlerInterval,
            coinRate,
            streakReward,
            watchXp,
            autoLock: body.autoLock,
            dataMask: body.dataMask,
            frameGuard: body.frameGuard,
            updated_at: nowIso,
            updated_by: actor.adminName
        };

        await SiteSetting.findOneAndUpdate(
            { key: ADMIN_CONSOLE_SETTINGS_KEY },
            { $set: { value: nextData } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        invalidateAdminCache('admin_logs');
        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: 'update_settings',
            target_type: 'setting',
            target_id: ADMIN_CONSOLE_SETTINGS_KEY,
            target_name: 'Cấu hình Admin Console',
            before,
            after: nextData,
            note: 'Cập nhật cấu hình hệ thống & bảo mật từ Admin Console',
            ip: actor.ip
        });

        return res.json({
            success: true,
            data: nextData,
            message: 'Đã lưu cấu hình lên hệ thống!'
        });
    } catch (err) {
        console.error('[Admin Settings] PUT error:', err);
        return res.status(500).json({
            success: false,
            message: 'Lỗi máy chủ khi lưu cấu hình hệ thống.'
        });
    }
});

// ── GET /api/admin/users/export-csv — Xuất danh sách thành viên CSV (UTF-8 BOM) ──
router.get('/users/export-csv', requireAdmin, async (req, res) => {
    try {
        const profiles = [];
        const MAX_EXPORT_ROWS = 5000;
        const BATCH_SIZE = 1000;

        for (let offset = 0; offset < MAX_EXPORT_ROWS; offset += BATCH_SIZE) {
            const { data: batch, error } = await supabaseAdmin
                .from('profiles')
                .select('id, name, email, phone, role, xu, xp, level, is_blocked, created_at')
                .order('created_at', { ascending: false })
                .order('id', { ascending: true })
                .range(offset, offset + BATCH_SIZE - 1);
            if (error) throw error;
            if (!Array.isArray(batch) || batch.length === 0) break;
            profiles.push(...batch);
            if (batch.length < BATCH_SIZE) break;
        }

        const gamifMap = new Map();
        const userIds = profiles.map(p => p && p.id).filter(Boolean).map(String);
        for (let i = 0; i < userIds.length; i += 1000) {
            const chunk = userIds.slice(i, i + 1000);
            try {
                const docs = await Gamification.find({ user_id: { $in: chunk } })
                    .select('user_id xu xp level streak_current')
                    .lean();
                for (const g of (docs || [])) {
                    if (g && g.user_id) gamifMap.set(String(g.user_id), g);
                }
            } catch (gErr) {
                console.warn('[Admin Export CSV] Gamification fetch warning:', gErr.message);
            }
        }

        const header = [
            'ID',
            'Họ và tên',
            'Email',
            'Số điện thoại',
            'Vai trò',
            'Trạng thái',
            'Xu',
            'XP',
            'Cấp độ',
            'Streak hiện tại',
            'Ngày tạo'
        ].map(sanitizeCsvCell).join(',');

        const lines = [header];
        for (const p of profiles) {
            const g = gamifMap.get(String(p.id)) || {};
            const xu = typeof g.xu === 'number' ? g.xu : (Number(p.xu) || 0);
            const xp = typeof g.xp === 'number' ? g.xp : (Number(p.xp) || 0);
            const level = typeof g.level === 'number' ? g.level : (Number(p.level) || 1);
            const streak = typeof g.streak_current === 'number' ? g.streak_current : 0;
            const createdIso = p.created_at ? new Date(p.created_at).toISOString() : '';

            lines.push([
                p.id || '',
                p.name || '',
                p.email || '',
                p.phone || '',
                p.role || 'user',
                p.is_blocked ? 'blocked' : 'active',
                xu,
                xp,
                level,
                streak,
                createdIso
            ].map(sanitizeCsvCell).join(','));
        }

        const dateStr = new Date().toISOString().slice(0, 10);
        const csvBody = '\uFEFF' + lines.join('\r\n');
        const actor = getAdminRequestActor(req);

        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: 'export_users_csv',
            target_type: 'user',
            target_id: 'users_export',
            target_name: `aphim-users-${dateStr}.csv`,
            before: null,
            after: { row_count: profiles.length },
            note: `Xuất danh sách ${profiles.length} thành viên ra CSV`,
            ip: actor.ip
        });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="aphim-users-${dateStr}.csv"`);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Export-Row-Count', String(profiles.length));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.status(200).send(csvBody);
    } catch (err) {
        console.error('[Admin Export CSV] error:', err);
        return res.status(500).json({
            success: false,
            message: 'Lỗi máy chủ khi xuất danh sách thành viên CSV.'
        });
    }
});

router.get('/users/:id/details', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;

        // ⚡ Parallelize all 6 independent reads into 1 RTT via Promise.all
        const [
            profileRes,
            authUserRes,
            gamif,
            vipSubsRes,
            txsRes,
            coinLedger
        ] = await Promise.all([
            supabaseAdmin
                .from('profiles')
                .select('*')
                .eq('id', id)
                .single(),
            supabaseAdmin.auth.admin.getUserById(id).catch((metaErr) => {
                console.warn('[Admin Details] Auth meta fetch warning:', metaErr.message);
                return { data: null };
            }),
            Gamification.findOne({ user_id: id }).lean().catch((mErr) => {
                console.warn('[Admin] Fetch Gamification failed for user:', id, mErr.message);
                return null;
            }),
            supabaseAdmin
                .from('vip_subscriptions')
                .select('*')
                .eq('user_id', id)
                .order('created_at', { ascending: false })
                .limit(5)
                .then(r => r, () => ({ data: [] })),
            supabaseAdmin
                .from('transactions')
                .select('id, user_id, type, amount_vnd, xu_amount, plan_code, transfer_content, status, note, confirmed_by, confirmed_at, created_at')
                .eq('user_id', id)
                .order('created_at', { ascending: false })
                .limit(500)
                .then(r => r, () => ({ data: [] })),
            CoinLedger.find({ user_id: id }).sort({ created_at: -1 }).limit(50).lean().catch(() => [])
        ]);

        const profile = profileRes?.data;
        const pErr = profileRes?.error;
        if (pErr || !profile) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ người dùng.' });
        }

        const fId = profile.equipped_frame;
        profile.equipped_frame_name = framesMap[fId] || (fId && fId !== 'none' && fId !== 'frame_none' ? (fId.startsWith('disc_frame_') ? 'Khung VIP' : fId) : 'Mặc định');

        const meta = authUserRes?.data?.user?.user_metadata || {};
        const itemDef = KNOWN_SHOP_ITEMS[profile.equipped_frame];
        profile.equipped_frame_url = profile.equipped_frame_url || meta.equipped_frame_url || meta.equippedFrameUrl || (itemDef ? itemDef.img : '');
        profile.equipped_frame_class = profile.equipped_frame_class || meta.equipped_frame_class || meta.equippedFrameClass || '';
        profile.owned_items = meta.ownedItems || meta.owned_items || [];
        profile.inventory = meta.inventory || {};

        if (gamif) {
            profile.xu = (typeof gamif.xu === 'number') ? gamif.xu : profile.xu;
            profile.xp = (typeof gamif.xp === 'number') ? gamif.xp : profile.xp;
            profile.level = (typeof gamif.level === 'number') ? gamif.level : profile.level;
            profile.streak_current = (typeof gamif.streak_current === 'number') ? gamif.streak_current : 0;
            profile.streak_max = (typeof gamif.streak_max === 'number') ? gamif.streak_max : 0;
        }

        const vipSubs = vipSubsRes?.data || [];
        const now = new Date();
        const activeVip = vipSubs.find(v => v.status === 'active' && new Date(v.expires_at) > now) || null;

        const txs = txsRes?.data || [];
        let totalVndSpent = 0;
        let totalXuSpent = 0;
        let totalXuEarned = 0;
        let countConfirmed = 0;

        for (const tx of txs) {
            if (tx.status === 'confirmed') {
                countConfirmed++;
                if (tx.amount_vnd && tx.amount_vnd > 0) {
                    totalVndSpent += Number(tx.amount_vnd);
                }
                if (tx.xu_amount && tx.xu_amount < 0) {
                    totalXuSpent += Math.abs(Number(tx.xu_amount));
                } else if (tx.xu_amount && tx.xu_amount > 0) {
                    totalXuEarned += Number(tx.xu_amount);
                }
            }
        }

        // Đã gỡ bỏ gọi syncOwnedItemsTransactionsAsync trong luồng GET để tránh tự ý chèn bản ghi giả (-500 Xu) vào lịch sử transactions của user.

        // Thống kê Smart TV đang gắn của user (non-fatal)
        let tvCount = 0;
        let tvOnlineCount = 0;
        try {
            const activeTvSessions = await TvDeviceSession.find({ user_id: id, revoked: false })
                .select('session_id tv_id')
                .lean();
            tvCount = activeTvSessions.length;
            if (tvCount > 0 && typeof tvFleet.isSessionOnline === 'function') {
                for (const s of activeTvSessions) {
                    if (tvFleet.isSessionOnline(s.session_id, s.tv_id)) {
                        tvOnlineCount++;
                    }
                }
            }
        } catch (tvErr) {
            console.warn('[Admin Details] Smart TV count lookup skipped:', tvErr.message);
        }

        profile.tvCount = tvCount;
        profile.tvOnlineCount = tvOnlineCount;

        return res.json({
            success: true,
            user: profile,
            gamification: gamif || {},
            vip: {
                active: !!activeVip,
                current: activeVip,
                history: vipSubs
            },
            transactions: txs.slice(0, 50),
            coin_ledger: coinLedger || [],
            tvCount,
            tvOnlineCount,
            stats: {
                total_spent_vnd: totalVndSpent,
                total_xu_spent: totalXuSpent,
                total_xu_earned: totalXuEarned,
                transactions_count: txs.length,
                confirmed_count: countConfirmed,
                tvCount,
                tvOnlineCount
            }
        });

    } catch (err) {
        console.error('[Admin] Get user details error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi lấy chi tiết thành viên.' });
    }
});

// ── GET /api/admin/users/:id/transactions — Lịch sử giao dịch & tiêu xu của user ─
router.get('/users/:id/transactions', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const limit = Math.min(100, parseInt(req.query.limit) || 50);

        const { data: txs, error } = await supabaseAdmin
            .from('transactions')
            .select('id, user_id, type, amount_vnd, xu_amount, plan_code, transfer_content, status, note, confirmed_by, confirmed_at, created_at')
            .eq('user_id', id)
            .order('created_at', { ascending: false })
            .limit(limit);

        if (error) throw error;

        return res.json({
            success: true,
            transactions: txs || []
        });

    } catch (err) {
        console.error('[Admin] Get user transactions error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi lấy lịch sử giao dịch.' });
    }
});

// ── GET /api/admin/transactions — Lấy danh sách giao dịch ─────────────────────
router.get('/transactions', requireAdmin, async (req, res) => {
    try {
        const { status = '', page = 1, limit = 50, force = '' } = req.query;
        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));
        const offset = (pageNum - 1) * limitNum;
        const isForce = force === 'true' || force === '1';
        const cacheKey = `transactions:${status}:${pageNum}:${limitNum}`;

        const swr = await getAdminSwr(cacheKey, 20000, 120000, async () => {
            let query = supabaseAdmin
                .from('transactions')
                .select('id, user_id, type, amount_vnd, xu_amount, plan_code, transfer_content, status, note, confirmed_by, confirmed_at, created_at, profiles(id, name, email, avatar_url)', { count: 'exact' })
                .order('created_at', { ascending: false })
                .range(offset, offset + limitNum - 1);

            if (status) query = query.eq('status', status);

            let { data: rawTxs, count, error } = await query;

            // Fallback nếu schema chưa có quan hệ join profiles
            if (error) {
                let fallbackQuery = supabaseAdmin
                    .from('transactions')
                    .select('id, user_id, type, amount_vnd, xu_amount, plan_code, transfer_content, status, note, confirmed_by, confirmed_at, created_at', { count: 'exact' })
                    .order('created_at', { ascending: false })
                    .range(offset, offset + limitNum - 1);
                if (status) fallbackQuery = fallbackQuery.eq('status', status);

                const fbRes = await fallbackQuery;
                if (fbRes.error) throw fbRes.error;
                rawTxs = fbRes.data || [];
                count = fbRes.count || 0;

                const userIds = [...new Set(rawTxs.map(t => t.user_id).filter(Boolean))];
                const userMap = {};
                if (userIds.length > 0) {
                    const { data: profs } = await supabaseAdmin
                        .from('profiles')
                        .select('id, name, email, avatar_url')
                        .in('id', userIds);
                    (profs || []).forEach(p => { userMap[p.id] = p; });
                }
                rawTxs = rawTxs.map(t => ({
                    ...t,
                    profiles: userMap[t.user_id] || { name: 'Thành viên', email: '' }
                }));
            } else {
                rawTxs = (rawTxs || []).map(t => ({
                    ...t,
                    profiles: t.profiles || { name: 'Thành viên', email: '' }
                }));
            }

            return {
                success: true,
                data: rawTxs,
                pagination: { total: count || 0, page: pageNum, limit: limitNum }
            };
        }, isForce);

        return res.json(swr.data);

    } catch (err) {
        console.error('[Admin] Get transactions error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── PUT /api/admin/users/:id/block — Khóa/Mở tài khoản ──────────────────────
router.put('/users/:id/block', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { blocked, reason = '' } = req.body;

        const { data: profile } = await supabaseAdmin.from('profiles').select('*').eq('id', id).single();
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });

        const nowIso = new Date().toISOString();
        const { error: blockErr } = await supabaseAdmin
            .from('profiles')
            .update({ is_blocked: !!blocked, updated_at: nowIso })
            .eq('id', id);
        if (blockErr) {
            console.error('[Admin Block User] Profile update error:', blockErr.message);
            return res.status(500).json({ success: false, message: 'Không thể cập nhật trạng thái tài khoản.' });
        }

        if (blocked) {
            try {
                await tvFleet.revokeAllUserSessions(id, {
                    reason: 'account_blocked',
                    adminId: req.admin?.id || ''
                });
            } catch (tvErr) {
                console.warn('[Admin Block User] Revoke Smart TV sessions warn:', tvErr.message);
            }
        }

        invalidateAdminAuthCache(id);
        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(id);

        const gamif = await Gamification.findOne({ user_id: id }).lean().catch(() => null);
        emitAdminUserRealtimeUpdate(
            id,
            { ...profile, is_blocked: !!blocked },
            gamif,
            null,
            {
                type: blocked ? 'account_blocked' : 'account_unblocked',
                is_blocked: !!blocked,
                message: blocked ? 'Tài khoản của bạn đã bị tạm khóa bởi Quản Trị Viên.' : 'Tài khoản của bạn đã được mở khóa.'
            }
        );

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: blocked ? 'block_user' : 'unblock_user', target_type: 'user',
            target_id: id, target_name: profile.name,
            before: { is_blocked: profile.is_blocked }, after: { is_blocked: !!blocked },
            note: reason, ip: req.ip
        });

        return res.json({
            success: true,
            message: blocked ? `Đã khóa tài khoản: ${profile.name}` : `Đã mở khóa tài khoản: ${profile.name}`
        });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/admin/security/delete-pin/status — Trạng thái cấu hình & khóa brute-force mã PIN xóa TK ──
router.get('/security/delete-pin/status', requireAdmin, async (req, res) => {
    try {
        const actor = getAdminRequestActor(req);
        const status = await adminDeletePin.getPinStatus(actor.adminId, actor.ip);
        return res.json({ success: true, data: status });
    } catch (err) {
        console.error('[Admin Delete PIN Status] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi kiểm tra trạng thái mã PIN.' });
    }
});

// ── PUT /api/admin/security/delete-pin — Đổi mã PIN 6 số (yêu cầu mã PIN hiện tại, lưu hash scrypt) ──
router.put('/security/delete-pin', requireAdmin, async (req, res) => {
    try {
        const actor = getAdminRequestActor(req);
        const { current_pin, new_pin } = req.body || {};

        const result = await adminDeletePin.rotateAdminDeletePin({
            currentPin: current_pin,
            newPin: new_pin,
            adminId: actor.adminId,
            adminEmail: actor.adminEmail,
            ip: actor.ip
        });

        if (!result.ok) {
            if (result.code === 'PIN_MISMATCH' || result.code === 'PIN_LOCKED') {
                logAuditNonBlocking(AdminLog, {
                    admin_id: actor.adminId,
                    admin_name: actor.adminName,
                    action: 'delete_user_pin_failed',
                    target_type: 'security',
                    target_id: 'admin_delete_pin',
                    target_name: 'Đổi mã PIN xóa tài khoản',
                    before: null,
                    after: { code: result.code, remainingAttempts: result.remainingAttempts },
                    note: result.message,
                    ip: actor.ip
                });
            }
            const statusCode = result.code === 'PIN_LOCKED' ? 429 : (result.code === 'PIN_MISMATCH' ? 403 : 400);
            return res.status(statusCode).json({
                success: false,
                code: result.code,
                message: result.message,
                remainingAttempts: result.remainingAttempts,
                retryAfterSeconds: result.retryAfterSeconds
            });
        }

        invalidateAdminCache('admin_logs');
        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: 'update_settings',
            target_type: 'security',
            target_id: 'admin_delete_pin',
            target_name: 'Mã PIN 6 số Xóa Tài Khoản',
            before: null,
            after: { source: 'db', updatedAt: result.updatedAt },
            note: 'Đã cập nhật mã PIN xác thực xóa tài khoản (hash scrypt)',
            ip: actor.ip
        });

        return res.json({
            success: true,
            message: 'Đã cập nhật mã PIN 6 số xác thực xóa tài khoản thành công!',
            updatedAt: result.updatedAt
        });
    } catch (err) {
        console.error('[Admin Delete PIN Rotate] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi đổi mã PIN.' });
    }
});

// ── DELETE /api/admin/users/:id — Xóa vĩnh viễn tài khoản (Bắt buộc xác thực Mã PIN 6 số phía Server) ──
router.delete('/users/:id', requireAdmin, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const {
            pin,
            deleteComments = false,
            confirmFinancialLoss = false,
            reason = ''
        } = req.body || {};

        if (!UUID_V4_REGEX.test(id)) {
            return res.status(400).json({ success: false, message: 'ID tài khoản không hợp lệ.' });
        }

        const actor = getAdminRequestActor(req);

        // Chốt bảo vệ 1: Không thể tự xóa chính mình
        if (actor.adminId && id === actor.adminId) {
            return res.status(400).json({
                success: false,
                code: 'SELF_DELETE_FORBIDDEN',
                message: 'Từ chối thao tác: không thể tự xóa tài khoản quản trị đang đăng nhập.'
            });
        }

        // Kiểm tra tồn tại trên Supabase (hỗ trợ cả trường hợp orphan profile chỉ còn trên profiles)
        const [profileRes, authRes] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).maybeSingle(),
            supabaseAdmin.auth.admin.getUserById(id).catch((e) => ({ data: { user: null }, error: e }))
        ]);

        const profile = profileRes?.data || null;
        const authUser = authRes?.data?.user || null;

        if (!profile && !authUser) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản trong hệ thống.' });
        }

        const targetRole = String(profile?.role || authUser?.user_metadata?.role || 'user').trim().toLowerCase();
        const targetEmail = String(profile?.email || authUser?.email || '').trim();
        const targetName = String(profile?.name || authUser?.user_metadata?.name || targetEmail || id).trim();

        // Chốt bảo vệ 2: Tuyệt đối không cho xóa tài khoản quản trị (admin / superadmin)
        if (PROTECTED_ADMIN_ROLES.has(targetRole)) {
            return res.status(403).json({
                success: false,
                code: 'PROTECTED_ADMIN_FORBIDDEN',
                message: 'Từ chối thao tác: không thể xóa tài khoản quản trị (Admin/SuperAdmin). Hãy hạ quyền trước nếu cần.'
            });
        }

        // Chốt bảo vệ 3: Xác thực Mã PIN 6 số phía Server + khóa brute-force 5 lần / 15 phút
        const pinCheck = await adminDeletePin.verifyAdminDeletePin({
            pin,
            adminId: actor.adminId,
            ip: actor.ip
        });

        if (!pinCheck.ok) {
            if (pinCheck.code === 'PIN_MISMATCH' || pinCheck.code === 'PIN_LOCKED') {
                logAuditNonBlocking(AdminLog, {
                    admin_id: actor.adminId,
                    admin_name: actor.adminName,
                    action: 'delete_user_pin_failed',
                    target_type: 'user',
                    target_id: id,
                    target_name: targetName,
                    before: { email: targetEmail, role: targetRole },
                    after: { code: pinCheck.code, failedCount: pinCheck.failedCount, remainingAttempts: pinCheck.remainingAttempts },
                    note: `Nhập sai mã PIN khi xóa tài khoản ${targetEmail || id}`,
                    ip: actor.ip
                });
                invalidateAdminCache('admin_logs');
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

        // Chốt bảo vệ 4: Kiểm tra lịch sử nạp tiền thật (Supabase transactions có ON DELETE CASCADE)
        const txQuery = await supabaseAdmin
            .from('transactions')
            .select('id, type, amount_vnd, xu_amount, status, created_at')
            .eq('user_id', id);
        const userTxs = Array.isArray(txQuery?.data) ? txQuery.data : [];
        const confirmedTxs = userTxs.filter((t) => t.status === 'confirmed' && Number(t.amount_vnd) > 0);
        const confirmedDepositVnd = confirmedTxs.reduce((sum, t) => sum + (Number(t.amount_vnd) || 0), 0);

        if (confirmedDepositVnd > 0 && !confirmFinancialLoss) {
            return res.status(409).json({
                success: false,
                code: 'FINANCIAL_CONFIRM_REQUIRED',
                confirmedDepositVnd,
                totalTxCount: userTxs.length,
                message: `Tài khoản này đã nạp ${confirmedDepositVnd.toLocaleString('vi-VN')} đ. Cần xác nhận rõ trước khi xóa vĩnh viễn.`
            });
        }

        // Chụp snapshot dữ liệu MongoDB trước khi xóa để lưu trọn vẹn vào Audit Log
        const Comment = require('../models/Comment');
        const WatchHistory = require('../models/WatchHistory');
        const Playlist = require('../models/Playlist');
        const UserNotification = require('../models/UserNotification');

        const [gamifSnapshot, commentCountBefore] = await Promise.all([
            Gamification.findOne({ user_id: id }).lean().catch(() => null),
            Comment.countDocuments({ 'user.id': id }).catch(() => 0)
        ]);

        // Đá văng phiên đăng nhập realtime nếu user đang online
        emitAdminUserRealtimeUpdate(
            id,
            { ...(profile || {}), is_blocked: true },
            gamifSnapshot,
            authUser?.user_metadata || null,
            {
                type: 'account_blocked',
                is_blocked: true,
                account_deleted: true,
                message: 'Tài khoản của bạn đã bị xóa vĩnh viễn bởi Quản Trị Viên.'
            }
        );

        // Bước 1: Xóa trên Supabase Auth (tự cascade profiles, vip_subscriptions, transactions)
        let authDeleted = false;
        if (authUser) {
            const { error: delAuthErr } = await supabaseAdmin.auth.admin.deleteUser(id);
            if (delAuthErr) {
                const errMsg = String(delAuthErr.message || '').toLowerCase();
                if (!errMsg.includes('not found') && !errMsg.includes('user not found')) {
                    console.error('[Admin Delete User] Supabase auth deleteUser error:', delAuthErr);
                    return res.status(500).json({
                        success: false,
                        message: `Không thể xóa tài khoản trên Supabase Auth: ${delAuthErr.message || 'Lỗi không xác định'}`
                    });
                }
            } else {
                authDeleted = true;
            }
        }

        // Xóa dự phòng trường hợp orphan profile / vip_subscriptions còn sót lại
        let profileDeleted = false;
        try {
            await supabaseAdmin.from('vip_subscriptions').delete().eq('user_id', id);
            const { error: profDelErr } = await supabaseAdmin.from('profiles').delete().eq('id', id);
            if (!profDelErr) profileDeleted = true;
        } catch (cleanupSbErr) {
            console.warn('[Admin Delete User] Supabase defensive cleanup warn:', cleanupSbErr.message);
        }

        // Bước 2: Dọn sạch dữ liệu người dùng trên MongoDB (giữ nguyên RegistrationEvent / RegistrationAlert để truy vết chống spam)
        const shouldDeleteComments = Boolean(deleteComments);
        const commentTask = shouldDeleteComments
            ? Comment.deleteMany({ 'user.id': id })
            : Comment.updateMany(
                { 'user.id': id },
                {
                    $set: {
                        'user.displayName': 'Tài khoản đã xóa',
                        'user.name': 'Tài khoản đã xóa',
                        'user.email': '',
                        'user.avatarUrl': '',
                        'user.avatar': '',
                        'user.equippedFrame': '',
                        'user.equippedFrameUrl': '',
                        'user.equippedFrameClass': ''
                    }
                }
            );

        const mongoResults = await Promise.allSettled([
            Gamification.deleteMany({ user_id: id }),
            WatchHistory.deleteMany({ user_id: id }),
            Playlist.deleteMany({ user_id: id }),
            UserNotification.deleteMany({ user_id: id }),
            commentTask
        ]);

        const commentOutcome = mongoResults[4]?.status === 'fulfilled' ? mongoResults[4].value : null;
        const commentsAffected = shouldDeleteComments
            ? Number(commentOutcome?.deletedCount || 0)
            : Number(commentOutcome?.modifiedCount || 0);

        // Thu hồi toàn bộ phiên Smart TV của user khi xóa tài khoản (non-fatal)
        let tvSessionsRevoked = 0;
        try {
            const tvRevokeRes = await tvFleet.revokeAllUserSessions(id, {
                reason: 'account_deleted',
                adminId: actor.adminId || ''
            });
            tvSessionsRevoked = typeof tvRevokeRes === 'number'
                ? tvRevokeRes
                : Number(tvRevokeRes?.revokedCount ?? tvRevokeRes?.modifiedCount ?? 0);
        } catch (tvErr) {
            console.warn('[Admin Delete User] Revoke Smart TV sessions warn:', tvErr.message);
        }

        // Bước 3: Xóa toàn bộ cache liên quan
        invalidateAdminAuthCache(id);
        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateAdminCache('notifications');
        invalidateUserSyncCaches(id);

        // Bước 4: Ghi Audit Log chi tiết (bao gồm snapshot tài chính để đối soát kế toán vĩnh viễn)
        const cleanReason = String(reason || '').trim().slice(0, 300);

        // Ghi bản ghi tombstone DeletedAccount để phát hiện chính xác khi tài khoản đã xóa cố đăng nhập lại
        const normalizedDeletedEmail = targetEmail ? targetEmail.toLowerCase() : '';
        if (normalizedDeletedEmail) {
            await DeletedAccount.create({
                email: normalizedDeletedEmail,
                user_id: id,
                name: targetName,
                deleted_by_id: actor.adminId || '',
                deleted_by_name: actor.adminName || 'Admin',
                reason: cleanReason,
                deleted_at: new Date(),
                re_registered_at: null,
                re_registered_user_id: ''
            }).catch((tombErr) => {
                console.warn('[Admin Delete User] DeletedAccount tombstone write warn:', tombErr.message);
            });
        }

        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: 'delete_user',
            target_type: 'user',
            target_id: id,
            target_name: targetName,
            before: {
                email: targetEmail,
                name: targetName,
                role: targetRole,
                xu: typeof gamifSnapshot?.xu === 'number' ? gamifSnapshot.xu : (profile?.xu || 0),
                confirmed_deposit_vnd: confirmedDepositVnd,
                total_transactions: userTxs.length,
                comment_count: commentCountBefore,
                financial_snapshot: confirmedTxs.slice(0, 20)
            },
            after: {
                deleted: true,
                auth_deleted: authDeleted,
                profile_deleted: profileDeleted,
                comments_mode: shouldDeleteComments ? 'deleted' : 'anonymized',
                comments_affected: commentsAffected,
                tv_sessions_revoked: tvSessionsRevoked
            },
            note: cleanReason || `Xóa vĩnh viễn tài khoản ${targetEmail || targetName} (xác thực PIN 6 số)`,
            ip: actor.ip
        });

        return res.json({
            success: true,
            message: `Đã xóa vĩnh viễn tài khoản ${targetName}${targetEmail ? ` (${targetEmail})` : ''}.`,
            deleted: {
                id,
                name: targetName,
                email: targetEmail,
                authDeleted,
                profileDeleted,
                deleteComments: shouldDeleteComments,
                commentsAffected,
                tvSessionsRevoked,
                confirmedDepositVnd
            }
        });
    } catch (err) {
        console.error('[Admin Delete User] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi xóa tài khoản.' });
    }
});

// ── POST /api/admin/users/:id/adjust-xu — Điều chỉnh Xu ──────────────────────
router.post('/users/:id/adjust-xu', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { amount, reason = '' } = req.body || {}; // amount có thể âm
        const parsedAmount = parseStrictInteger(amount);
        if (parsedAmount === null || parsedAmount === 0 || parsedAmount < -1000000 || parsedAmount > 1000000) {
            return res.status(400).json({
                success: false,
                message: 'Số lượng Xu không hợp lệ (phải là số nguyên khác 0, trong khoảng -1.000.000 đến 1.000.000).'
            });
        }
        const cleanReason = String(reason || '').trim().slice(0, 200);

        const [{ data: profile }, existingGamif] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).single(),
            Gamification.findOne({ user_id: id }).lean().catch(() => null)
        ]);
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });

        const baseXu = (existingGamif && typeof existingGamif.xu === 'number')
            ? existingGamif.xu
            : (Number(profile.xu) || 0);
        const newXu = Math.max(0, baseXu + parsedAmount);
        const actualDelta = newXu - baseXu;
        const nowIso = new Date().toISOString();

        const gamifUpdateOp = {
            $set: { xu: newXu, updated_at: new Date(nowIso) }
        };
        if (actualDelta > 0) {
            gamifUpdateOp.$inc = { xu_lifetime: actualDelta };
        }

        const [profUpdateRes, updatedGamif] = await Promise.all([
            supabaseAdmin.from('profiles').update({ xu: newXu, updated_at: nowIso }).eq('id', id),
            Gamification.findOneAndUpdate(
                { user_id: id },
                gamifUpdateOp,
                { upsert: true, returnDocument: 'after', runValidators: true }
            ).lean()
        ]);

        if (profUpdateRes && profUpdateRes.error) {
            console.error('[Admin Adjust Xu] Profile update error:', profUpdateRes.error.message);
            await Gamification.updateOne(
                { user_id: id },
                {
                    $set: { xu: baseXu },
                    ...(actualDelta > 0 ? { $inc: { xu_lifetime: -actualDelta } } : {})
                }
            ).catch(() => {});
            return res.status(500).json({ success: false, message: 'Không thể cập nhật số dư hồ sơ.' });
        }

        const { error: txErr } = await supabaseAdmin.from('transactions').insert({
            user_id: id, type: 'admin_adjust',
            amount_vnd: 0, xu_amount: actualDelta,
            plan_code: '', transfer_content: `Admin điều chỉnh: ${cleanReason}`,
            status: 'confirmed',
            confirmed_by: req.admin.id, confirmed_at: nowIso, note: cleanReason
        });
        if (txErr) {
            console.warn('[Admin Adjust Xu] Transaction insert warning:', txErr.message);
        }

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'adjust_xu', target_type: 'user', target_id: id, target_name: profile.name,
            before: { xu: baseXu }, after: { xu: newXu, delta_xu: actualDelta, requested_amount: parsedAmount },
            note: `Điều chỉnh ${actualDelta >= 0 ? '+' : ''}${actualDelta} Xu (yêu cầu: ${parsedAmount >= 0 ? '+' : ''}${parsedAmount}). Lý do: ${cleanReason}`, ip: req.ip
        });

        await recordCoinLedgerEntry({
            user_id: id,
            user_name: profile.name || '',
            user_email: profile.email || '',
            source: 'admin_adjust',
            delta_xu: actualDelta,
            delta_xp: 0,
            balance_before: baseXu,
            balance_after: newXu,
            reason: cleanReason || `Admin điều chỉnh ${actualDelta >= 0 ? '+' : ''}${actualDelta} Xu`,
            actor_type: 'admin',
            actor_id: req.admin.id,
            actor_name: req.admin.profile?.name || 'Admin',
            metadata: { requested_amount: parsedAmount }
        });

        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('transactions');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(id);

        emitAdminUserRealtimeUpdate(
            id,
            { ...profile, xu: newXu },
            updatedGamif || existingGamif,
            null,
            {
                type: 'admin_adjust_xu',
                xu: newXu,
                coins: newXu,
                coinDiff: actualDelta,
                message: `Quản trị viên đã ${actualDelta >= 0 ? 'cộng +' : 'trừ -'}${Math.abs(actualDelta).toLocaleString()} Xu${cleanReason ? ` (${cleanReason})` : ''}.`
            }
        );

        return res.json({ success: true, message: `Đã điều chỉnh Xu cho ${profile.name}. Xu mới: ${newXu}`, new_xu: newXu, actual_delta: actualDelta });

    } catch (err) {
        console.error('[Admin Adjust Xu] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── PUT /api/admin/users/:id/grant-vip — Cấp VIP ─────────────────────────────
router.put('/users/:id/grant-vip', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { plan = 'PREMIUM', days = 30, reason = '' } = req.body || {};

        const vipDays = parseStrictInteger(days);
        if (vipDays === null || vipDays < 1 || vipDays > 3650) {
            return res.status(400).json({
                success: false,
                message: 'Số ngày VIP phải là số nguyên từ 1 đến 3650.'
            });
        }
        const cleanPlan = String(plan || 'PREMIUM').trim().slice(0, 40) || 'PREMIUM';
        const cleanReason = String(reason || '').trim().slice(0, 300);

        const [{ data: profile }, gamif] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).single(),
            Gamification.findOne({ user_id: id }).lean().catch(() => null)
        ]);
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });

        const nowIso = new Date().toISOString();
        const vipResult = await grantOrExtendVip(supabaseAdmin, {
            userId: id,
            plan: cleanPlan,
            days: vipDays,
            paymentRef: `ADMIN_GRANT_${Date.now()}`,
            preserveRoles: ['admin', 'mod'],
            currentRole: profile.role
        });
        if (!vipResult || !vipResult.ok) {
            console.error('[Admin Grant VIP] Error:', vipResult?.error);
            return res.status(500).json({
                success: false,
                message: vipResult?.error || 'Không thể kích hoạt hoặc gia hạn gói VIP.'
            });
        }

        const expiresIso = vipResult.expiresAtIso || new Date(vipResult.expiresAt).toISOString();
        const resolvedRole = vipResult.roleUpdated ? 'vip' : (profile.role || 'user');
        const { error: profTouchErr } = await supabaseAdmin
            .from('profiles')
            .update({ updated_at: nowIso })
            .eq('id', id);
        if (profTouchErr) {
            console.warn('[Admin Grant VIP] Profile updated_at warning:', profTouchErr.message);
        }

        const currentXu = (gamif && typeof gamif.xu === 'number') ? gamif.xu : (Number(profile.xu) || 0);
        await recordCoinLedgerEntry({
            user_id: id,
            user_name: profile.name || '',
            user_email: profile.email || '',
            source: 'grant_vip',
            delta_xu: 0,
            delta_xp: 0,
            vip_days: vipDays,
            balance_before: currentXu,
            balance_after: currentXu,
            reason: cleanReason || `Admin cấp ${cleanPlan} ${vipDays} ngày`,
            actor_type: 'admin',
            actor_id: req.admin.id,
            actor_name: req.admin.profile?.name || 'Admin',
            metadata: {
                plan: cleanPlan,
                previous_expires_at: vipResult.previousExpiresAtIso || null,
                expires_at: expiresIso
            }
        });

        invalidateAdminAuthCache(id);
        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(id);
        safeInvalidatePaymentCache();

        emitAdminUserRealtimeUpdate(
            id,
            { ...profile, role: resolvedRole },
            gamif,
            null,
            {
                type: 'vip_granted',
                role: resolvedRole,
                subscription: {
                    plan: cleanPlan,
                    status: 'active',
                    expiresAt: expiresIso,
                    endDate: expiresIso
                },
                message: `Bạn vừa được Ban Quản Trị kích hoạt gói VIP ${cleanPlan} (${vipDays} ngày)!`
            }
        );

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'grant_vip', target_type: 'user', target_id: id, target_name: profile.name,
            before: { role: profile.role, expires: vipResult.previousExpiresAtIso || null },
            after: { plan: cleanPlan, days: vipDays, role: resolvedRole, expires: expiresIso },
            note: cleanReason || `Admin cấp ${cleanPlan} ${vipDays} ngày`, ip: req.ip
        });

        // 🔔 Tạo thông báo Cloud lưu vĩnh viễn cho User (non-blocking)
        try {
            const UserNotification = require('../models/UserNotification');
            const newNotif = {
                id: 'admin_vip_' + Date.now(),
                title: `Kích Hoạt Gói VIP ${cleanPlan}`,
                message: `Ban Quản Trị đã kích hoạt gói VIP ${cleanPlan} (${vipDays} ngày) cho tài khoản của bạn.`,
                detail: `Gói VIP: ${cleanPlan} • Thời hạn: ${vipDays} ngày • Hạn mới: ${new Date(expiresIso).toLocaleString('vi-VN')}. Chúc bạn xem phim 4K UltraHD mượt mà!`,
                type: 'vip',
                cta_label: 'Xem quyền lợi VIP',
                link: '/mua-vip',
                createdAt: nowIso,
                read: false,
                isRead: false
            };
            const io = req.app.get('io');
            UserNotification.findOneAndUpdate(
                { user_id: id },
                { $push: { notifications: { $each: [newNotif], $position: 0, $slice: 100 } } },
                { upsert: true }
            ).then(() => {
                if (io) io.to(`user:${id}`).emit('NEW_NOTIFICATION', newNotif);
            }).catch((nErr) => {
                console.warn('[Admin] UserNotification grant_vip save error:', nErr.message);
            });
        } catch (nErr) {}

        return res.json({
            success: true,
            message: `Đã cấp ${cleanPlan} ${vipDays} ngày cho ${profile.name}.`,
            expires_at: expiresIso,
            role: resolvedRole
        });

    } catch (err) {
        console.error('[Admin Grant VIP] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── PUT /api/admin/users/:id/full-profile — Cập nhật toàn bộ thông tin tài khoản ──────
router.put('/users/:id/full-profile', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const {
            name, phone, role, avatar_url, profile_cover,
            equipped_frame, equipped_frame_url, equipped_frame_class,
            equipped_banner, equipped_color, equipped_badge, name_icon, gender,
            xu, xp, level, streak_current, is_blocked
        } = req.body || {};

        let cleanRole;
        if (role !== undefined) {
            cleanRole = String(role).trim().toLowerCase();
            if (!ADMIN_ROLE_ALLOWLIST.has(cleanRole)) {
                return res.status(400).json({ success: false, message: 'Phân quyền (role) không hợp lệ.' });
            }
        }
        let parsedXu;
        if (xu !== undefined && xu !== '' && xu !== null) {
            parsedXu = parseStrictInteger(xu);
            if (parsedXu === null || parsedXu < 0) {
                return res.status(400).json({ success: false, message: 'Số Xu phải là số nguyên không âm.' });
            }
        }
        let parsedXp;
        if (xp !== undefined && xp !== '' && xp !== null) {
            parsedXp = parseStrictInteger(xp);
            if (parsedXp === null || parsedXp < 0) {
                return res.status(400).json({ success: false, message: 'Điểm XP phải là số nguyên không âm.' });
            }
        }
        let parsedLevel;
        if (level !== undefined && level !== '' && level !== null) {
            parsedLevel = parseStrictInteger(level);
            if (parsedLevel === null || parsedLevel < 1) {
                return res.status(400).json({ success: false, message: 'Level phải là số nguyên >= 1.' });
            }
        }
        let parsedStreak;
        if (streak_current !== undefined && streak_current !== '' && streak_current !== null) {
            parsedStreak = parseStrictInteger(streak_current);
            if (parsedStreak === null || parsedStreak < 0 || parsedStreak > 7) {
                return res.status(400).json({ success: false, message: 'Streak phải là số nguyên từ 0 đến 7.' });
            }
        }

        const [{ data: profile }, authUserRes, existingGamif] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).single(),
            supabaseAdmin.auth.admin.getUserById(id).catch(() => ({ data: null })),
            Gamification.findOne({ user_id: id }).lean().catch(() => null)
        ]);
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });
        const baseXuFull = (existingGamif && typeof existingGamif.xu === 'number')
            ? existingGamif.xu
            : (Number(profile.xu) || 0);

        let resolvedAvatarUrl = avatar_url;
        if (resolvedAvatarUrl && isBase64ImageDataUrl(resolvedAvatarUrl)) {
            try {
                const uploaded = await uploadAvatarIfBase64(id, resolvedAvatarUrl);
                if (uploaded && uploaded.uploaded && uploaded.url) {
                    resolvedAvatarUrl = uploaded.url;
                }
            } catch (upErr) {
                console.warn('[Admin] Avatar cloud upload warning:', upErr.message);
            }
        }

        let resolvedProfileCover = profile_cover;
        if (resolvedProfileCover && isBase64ImageDataUrl(resolvedProfileCover)) {
            try {
                const uploadedCover = await uploadAvatarIfBase64(`cover_${id}`, resolvedProfileCover);
                if (uploadedCover && uploadedCover.uploaded && uploadedCover.url) {
                    resolvedProfileCover = uploadedCover.url;
                }
            } catch (covErr) {
                console.warn('[Admin] Profile cover cloud upload warning:', covErr.message);
            }
        }

        const nowIso = new Date().toISOString();
        const updateData = {};
        if (name !== undefined) updateData.name = name;
        if (phone !== undefined) updateData.phone = phone;
        if (cleanRole !== undefined) updateData.role = cleanRole;
        if (resolvedAvatarUrl !== undefined) updateData.avatar_url = resolvedAvatarUrl;
        if (resolvedProfileCover !== undefined) updateData.profile_cover = resolvedProfileCover;
        if (equipped_frame !== undefined) updateData.equipped_frame = equipped_frame;
        if (equipped_banner !== undefined) updateData.equipped_banner = equipped_banner;
        if (parsedXu !== undefined) updateData.xu = parsedXu;
        if (parsedXp !== undefined) updateData.xp = parsedXp;
        if (parsedLevel !== undefined) updateData.level = parsedLevel;
        if (is_blocked !== undefined) updateData.is_blocked = !!is_blocked;
        if (Object.keys(updateData).length > 0) updateData.updated_at = nowIso;

        const existingMeta = authUserRes?.data?.user?.user_metadata || {};
        const mergedProfile = { ...profile, ...updateData };

        const gamifUpdate = { updated_at: new Date(nowIso) };
        if (parsedXu !== undefined) gamifUpdate.xu = parsedXu;
        if (parsedXp !== undefined) gamifUpdate.xp = parsedXp;
        if (parsedLevel !== undefined) gamifUpdate.level = parsedLevel;
        if (parsedStreak !== undefined) gamifUpdate.streak_current = parsedStreak;
        if (equipped_banner !== undefined) gamifUpdate.equipped_banner = equipped_banner;
        if (resolvedProfileCover !== undefined) gamifUpdate.profile_cover = resolvedProfileCover;
        if (equipped_color !== undefined) gamifUpdate.equipped_color = equipped_color;
        if (equipped_badge !== undefined) gamifUpdate.equipped_badge = equipped_badge;
        if (name_icon !== undefined) gamifUpdate.name_icon = name_icon;
        if (gender !== undefined) gamifUpdate.gender = gender;

        // Keep frame ID/URL/Class mutually consistent across profiles, Gamification, and auth user_metadata
        let resolvedFrameMeta = null;
        if (equipped_frame !== undefined || equipped_frame_url !== undefined || equipped_frame_class !== undefined) {
            const tempGamif = {
                equipped_frame: equipped_frame !== undefined ? equipped_frame : undefined,
                equipped_frame_url: equipped_frame_url !== undefined ? equipped_frame_url : undefined,
                equipped_frame_class: equipped_frame_class !== undefined ? equipped_frame_class : undefined
            };
            resolvedFrameMeta = resolveAdminFramePayload(mergedProfile, tempGamif, existingMeta);
            gamifUpdate.equipped_frame = resolvedFrameMeta.equippedFrame;
            gamifUpdate.equipped_frame_url = resolvedFrameMeta.equippedFrameUrl;
            gamifUpdate.equipped_frame_class = resolvedFrameMeta.equippedFrameClass;
        }

        const rawMeta = { ...existingMeta, updated_at: nowIso };
        let shouldUpdateAuthMeta = false;
        if (name !== undefined) { rawMeta.name = name; shouldUpdateAuthMeta = true; }
        if (cleanRole !== undefined) { rawMeta.role = cleanRole; shouldUpdateAuthMeta = true; }
        if (resolvedAvatarUrl !== undefined && !isBase64ImageDataUrl(resolvedAvatarUrl)) {
            rawMeta.avatar_url = resolvedAvatarUrl;
            shouldUpdateAuthMeta = true;
        }
        if (equipped_banner !== undefined) {
            rawMeta.equipped_banner = equipped_banner;
            rawMeta.equippedBanner = equipped_banner;
            shouldUpdateAuthMeta = true;
        }
        if (resolvedProfileCover !== undefined && !isBase64ImageDataUrl(resolvedProfileCover)) {
            rawMeta.profile_cover = resolvedProfileCover;
            shouldUpdateAuthMeta = true;
        }
        if (resolvedFrameMeta) {
            rawMeta.equipped_frame = resolvedFrameMeta.equippedFrame;
            rawMeta.equippedFrame = resolvedFrameMeta.equippedFrame;
            rawMeta.equipped_frame_url = resolvedFrameMeta.equippedFrameUrl;
            rawMeta.equippedFrameUrl = resolvedFrameMeta.equippedFrameUrl;
            rawMeta.equipped_frame_class = resolvedFrameMeta.equippedFrameClass;
            rawMeta.equippedFrameClass = resolvedFrameMeta.equippedFrameClass;
            shouldUpdateAuthMeta = true;
        }
        if (equipped_color !== undefined) {
            rawMeta.equipped_color = equipped_color;
            rawMeta.equippedColor = equipped_color;
            shouldUpdateAuthMeta = true;
        }
        if (equipped_badge !== undefined) {
            rawMeta.equipped_badge = equipped_badge;
            rawMeta.equippedBadge = equipped_badge;
            shouldUpdateAuthMeta = true;
        }
        if (name_icon !== undefined) {
            rawMeta.name_icon = name_icon;
            rawMeta.nameIcon = name_icon;
            shouldUpdateAuthMeta = true;
        }
        if (gender !== undefined) {
            rawMeta.gender = gender;
            shouldUpdateAuthMeta = true;
        }

        const updatedMeta = stripBase64FromMetadata(rawMeta);
        // Xóa hẳn các key trùng lặp / legacy gây phình JWT trong Supabase Auth user_metadata
        updatedMeta.avatar = null;
        updatedMeta.profileCover = null;
        updatedMeta.watchHistory = null;
        updatedMeta.watch_history = null;
        updatedMeta.watchProgress = null;
        updatedMeta.watch_progress = null;
        updatedMeta.notifications = null;

        const [updatedGamif, profUpdateRes] = await Promise.all([
            Gamification.findOneAndUpdate(
                { user_id: id },
                { $set: gamifUpdate },
                { upsert: true, returnDocument: 'after', runValidators: true }
            ).lean(),
            Object.keys(updateData).length > 0
                ? supabaseAdmin.from('profiles').update(updateData).eq('id', id)
                : Promise.resolve({ error: null }),
            shouldUpdateAuthMeta
                ? Promise.resolve(
                    supabaseAdmin.auth.admin.updateUserById(id, { user_metadata: updatedMeta })
                ).catch((metaErr) => {
                    console.warn('[Admin] Full Profile auth metadata sync warning:', metaErr.message);
                    return null;
                })
                : Promise.resolve(null)
        ]);
        if (profUpdateRes && profUpdateRes.error) {
            console.error('[Admin Full Profile] Profile update error:', profUpdateRes.error.message);
            return res.status(500).json({ success: false, message: 'Không thể cập nhật hồ sơ Supabase.' });
        }

        invalidateAdminAuthCache(id);
        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(id);

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'update_full_profile', target_type: 'user', target_id: id, target_name: name || profile.name,
            after: updateData,
            note: 'Admin cập nhật toàn bộ hồ sơ người dùng', ip: req.ip
        });

        if (parsedXu !== undefined && parsedXu !== baseXuFull) {
            await recordCoinLedgerEntry({
                user_id: id,
                user_name: name || profile.name || '',
                user_email: profile.email || '',
                source: 'admin_gamification',
                delta_xu: parsedXu - baseXuFull,
                delta_xp: 0,
                balance_before: baseXuFull,
                balance_after: parsedXu,
                reason: 'Admin cập nhật toàn bộ hồ sơ',
                actor_type: 'admin',
                actor_id: req.admin.id,
                actor_name: req.admin.profile?.name || 'Admin'
            });
        }

        const numXu = parsedXu !== undefined ? parsedXu : (typeof updatedGamif?.xu === 'number' ? updatedGamif.xu : baseXuFull);
        const coinDiff = parsedXu !== undefined ? (parsedXu - baseXuFull) : undefined;
        emitAdminUserRealtimeUpdate(
            id,
            mergedProfile,
            updatedGamif,
            shouldUpdateAuthMeta ? updatedMeta : existingMeta,
            {
                type: 'admin_profile_update',
                xu: numXu,
                coins: numXu,
                ...(coinDiff !== undefined && coinDiff !== 0 ? { coinDiff } : {}),
                message: 'Quản trị viên đã cập nhật hồ sơ tài khoản của bạn.'
            }
        );

        // 🔔 Tạo thông báo Cloud khi thay đổi Xu từ Admin (non-blocking)
        const io = req.app.get('io');
        if (parsedXu !== undefined && parsedXu !== baseXuFull) {
            const diff = parsedXu - baseXuFull;
            try {
                const UserNotification = require('../models/UserNotification');
                const notifTitle = diff > 0 ? `Cộng +${Math.abs(diff).toLocaleString('vi-VN')} Xu` : `Điều Chỉnh Số Dư Xu`;
                const notifMsg = `Ban Quản Trị đã ${diff > 0 ? 'cộng +' : 'trừ -'}${Math.abs(diff).toLocaleString('vi-VN')} Xu. Số dư hiện tại: ${parsedXu.toLocaleString('vi-VN')} Xu.`;
                const newNotif = {
                    id: 'admin_xu_' + Date.now(),
                    title: notifTitle,
                    message: notifMsg,
                    detail: notifMsg,
                    type: 'coin',
                    amount: diff,
                    cta_label: 'Mở cửa hàng',
                    link: '/profile?tab=shop',
                    createdAt: nowIso,
                    read: false,
                    isRead: false
                };
                UserNotification.findOneAndUpdate(
                    { user_id: id },
                    { $push: { notifications: { $each: [newNotif], $position: 0, $slice: 100 } } },
                    { upsert: true }
                ).then(() => {
                    if (io) io.to(`user:${id}`).emit('NEW_NOTIFICATION', newNotif);
                }).catch((nErr) => {
                    console.warn('[Admin] UserNotification xu update error:', nErr.message);
                });
            } catch (nErr) {}
        }

        return res.json({ success: true, message: `Đã cập nhật toàn bộ hồ sơ cho ${name || profile.name}.` });

    } catch (err) {
        console.error('[Admin] Full Profile Update Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi cập nhật hồ sơ.' });
    }
});

// ── PUT /api/admin/users/:id/gamification — Cập nhật xu, level, streak ─────────────────────────────
router.put('/users/:id/gamification', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { xu, xp, level, streak_current } = req.body || {};

        let parsedXu;
        if (xu !== undefined && xu !== '' && xu !== null) {
            parsedXu = parseStrictInteger(xu);
            if (parsedXu === null || parsedXu < 0) {
                return res.status(400).json({ success: false, message: 'Số Xu phải là số nguyên không âm.' });
            }
        }
        let parsedXp;
        if (xp !== undefined && xp !== '' && xp !== null) {
            parsedXp = parseStrictInteger(xp);
            if (parsedXp === null || parsedXp < 0) {
                return res.status(400).json({ success: false, message: 'Điểm XP phải là số nguyên không âm.' });
            }
        }
        let parsedLevel;
        if (level !== undefined && level !== '' && level !== null) {
            parsedLevel = parseStrictInteger(level);
            if (parsedLevel === null || parsedLevel < 1) {
                return res.status(400).json({ success: false, message: 'Level phải là số nguyên >= 1.' });
            }
        }
        let parsedStreak;
        if (streak_current !== undefined && streak_current !== '' && streak_current !== null) {
            parsedStreak = parseStrictInteger(streak_current);
            if (parsedStreak === null || parsedStreak < 0 || parsedStreak > 7) {
                return res.status(400).json({ success: false, message: 'Streak phải là số nguyên từ 0 đến 7.' });
            }
        }

        const [{ data: profile }, authUserRes, existingGamifG] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).single(),
            supabaseAdmin.auth.admin.getUserById(id).catch(() => ({ data: null })),
            Gamification.findOne({ user_id: id }).lean().catch(() => null)
        ]);
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });
        const baseXuGamif = (existingGamifG && typeof existingGamifG.xu === 'number')
            ? existingGamifG.xu
            : (Number(profile.xu) || 0);

        const nowIso = new Date().toISOString();
        const updateData = {};
        if (parsedXu !== undefined) updateData.xu = parsedXu;
        if (parsedXp !== undefined) updateData.xp = parsedXp;
        if (parsedLevel !== undefined) updateData.level = parsedLevel;
        if (Object.keys(updateData).length > 0) updateData.updated_at = nowIso;

        const gamifUpdate = { updated_at: new Date(nowIso) };
        if (parsedXu !== undefined) gamifUpdate.xu = parsedXu;
        if (parsedXp !== undefined) gamifUpdate.xp = parsedXp;
        if (parsedLevel !== undefined) gamifUpdate.level = parsedLevel;
        if (parsedStreak !== undefined) gamifUpdate.streak_current = parsedStreak;

        const [updatedGamif, profUpdateRes] = await Promise.all([
            Gamification.findOneAndUpdate(
                { user_id: id },
                { $set: gamifUpdate },
                { upsert: true, returnDocument: 'after', runValidators: true }
            ).lean(),
            Object.keys(updateData).length > 0
                ? supabaseAdmin.from('profiles').update(updateData).eq('id', id)
                : Promise.resolve({ error: null })
        ]);
        if (profUpdateRes && profUpdateRes.error) {
            console.error('[Admin Gamification] Profile update error:', profUpdateRes.error.message);
            return res.status(500).json({ success: false, message: 'Không thể cập nhật dữ liệu hồ sơ Supabase.' });
        }

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'update_gamification', target_type: 'user', target_id: id, target_name: profile.name,
            after: { xu: parsedXu, xp: parsedXp, level: parsedLevel, streak_current: parsedStreak },
            note: 'Admin cập nhật gamification', ip: req.ip
        });

        if (parsedXu !== undefined && parsedXu !== baseXuGamif) {
            await recordCoinLedgerEntry({
                user_id: id,
                user_name: profile.name || '',
                user_email: profile.email || '',
                source: 'admin_gamification',
                delta_xu: parsedXu - baseXuGamif,
                delta_xp: 0,
                balance_before: baseXuGamif,
                balance_after: parsedXu,
                reason: 'Admin cập nhật gamification',
                actor_type: 'admin',
                actor_id: req.admin.id,
                actor_name: req.admin.profile?.name || 'Admin'
            });
        }

        invalidateAdminAuthCache(id);
        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(id);

        const numXu = parsedXu !== undefined ? parsedXu : baseXuGamif;
        const coinDiff = parsedXu !== undefined ? (parsedXu - baseXuGamif) : undefined;
        emitAdminUserRealtimeUpdate(
            id,
            { ...profile, ...updateData },
            updatedGamif,
            authUserRes?.data?.user?.user_metadata || null,
            {
                type: 'admin_gamification_update',
                xu: numXu,
                coins: numXu,
                ...(parsedLevel !== undefined ? { level: parsedLevel } : {}),
                ...(parsedStreak !== undefined ? { streak_current: parsedStreak } : {}),
                ...(coinDiff !== undefined && coinDiff !== 0 ? { coinDiff } : {}),
                message: 'Quản trị viên đã cập nhật điểm thưởng tài khoản của bạn.'
            }
        );

        // 🔔 Tạo thông báo Cloud khi thay đổi Xu từ Admin Gamification (non-blocking)
        const io = req.app.get('io');
        if (parsedXu !== undefined && parsedXu !== baseXuGamif) {
            const diff = parsedXu - baseXuGamif;
            try {
                const UserNotification = require('../models/UserNotification');
                const notifTitle = diff > 0 ? `Cộng +${Math.abs(diff).toLocaleString('vi-VN')} Xu` : `Điều Chỉnh Số Dư Xu`;
                const notifMsg = `Ban Quản Trị đã ${diff > 0 ? 'cộng +' : 'trừ -'}${Math.abs(diff).toLocaleString('vi-VN')} Xu. Số dư hiện tại: ${parsedXu.toLocaleString('vi-VN')} Xu.`;
                const newNotif = {
                    id: 'admin_xu_' + Date.now(),
                    title: notifTitle,
                    message: notifMsg,
                    detail: notifMsg,
                    type: 'coin',
                    amount: diff,
                    cta_label: 'Mở cửa hàng',
                    link: '/profile?tab=shop',
                    createdAt: nowIso,
                    read: false,
                    isRead: false
                };
                UserNotification.findOneAndUpdate(
                    { user_id: id },
                    { $push: { notifications: { $each: [newNotif], $position: 0, $slice: 100 } } },
                    { upsert: true }
                ).then(() => {
                    if (io) io.to(`user:${id}`).emit('NEW_NOTIFICATION', newNotif);
                }).catch((nErr) => {
                    console.warn('[Admin] UserNotification gamif xu error:', nErr.message);
                });
            } catch (nErr) {}
        }

        return res.json({ success: true, message: `Đã cập nhật Gamification cho ${profile.name}.` });

    } catch (err) {
        console.error('[Admin Gamification] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── PUT /api/admin/users/:id/revoke-vip — Hủy VIP ─────────────────────────────
router.put('/users/:id/revoke-vip', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;

        const [{ data: profile }, gamif] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).single(),
            Gamification.findOne({ user_id: id }).lean().catch(() => null)
        ]);
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });

        const currentRole = String(profile.role || 'user').trim().toLowerCase();
        const shouldDowngradeRole = currentRole === 'vip';
        const nextRole = shouldDowngradeRole ? 'user' : currentRole;
        const nowIso = new Date().toISOString();
        const profPatch = shouldDowngradeRole ? { role: 'user', updated_at: nowIso } : { updated_at: nowIso };

        const [profRes, subRes] = await Promise.all([
            supabaseAdmin.from('profiles').update(profPatch).eq('id', id),
            supabaseAdmin.from('vip_subscriptions')
                .update({ status: 'cancelled' })
                .eq('user_id', id)
                .eq('status', 'active')
        ]);
        if (profRes && profRes.error) {
            console.error('[Admin Revoke VIP] Profile update error:', profRes.error.message);
            return res.status(500).json({ success: false, message: 'Không thể cập nhật phân quyền hồ sơ.' });
        }
        if (subRes && subRes.error) {
            console.error('[Admin Revoke VIP] Subscription cancel error:', subRes.error.message);
            return res.status(500).json({ success: false, message: 'Không thể hủy gói VIP hiện tại.' });
        }

        invalidateAdminAuthCache(id);
        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(id);
        safeInvalidatePaymentCache();

        emitAdminUserRealtimeUpdate(
            id,
            { ...profile, role: nextRole },
            gamif,
            null,
            {
                type: 'vip_revoked',
                role: nextRole,
                subscription: { plan: 'FREE', status: 'cancelled' },
                message: 'Quyền VIP của bạn đã được cập nhật bởi Quản Trị Viên.'
            }
        );

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'revoke_vip', target_type: 'user', target_id: id, target_name: profile.name,
            before: { role: profile.role },
            after: { role: nextRole },
            note: 'Admin hủy quyền VIP', ip: req.ip
        });

        return res.json({ success: true, message: `Đã hủy quyền VIP của ${profile.name}.`, role: nextRole });

    } catch (err) {
        console.error('[Admin Revoke VIP] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── POST /api/admin/users — Tạo tài khoản mới ──────────────────────────────
router.post('/users', requireAdmin, async (req, res) => {
    try {
        const { name, email, password, vipDays, coins } = req.body || {};
        const cleanEmail = String(email || '').trim().toLowerCase();
        const cleanPassword = String(password || '');
        const cleanName = String(name || '').trim().slice(0, 120);

        if (!cleanEmail || !cleanEmail.includes('@') || cleanPassword.length < 6) {
            return res.status(400).json({
                success: false,
                message: 'Email không hợp lệ hoặc mật khẩu ngắn hơn 6 ký tự.'
            });
        }

        let initialXu = 0;
        if (coins !== undefined && coins !== '' && coins !== null) {
            const parsedCoins = parseStrictInteger(coins);
            if (parsedCoins === null || parsedCoins < 0 || parsedCoins > 1000000) {
                return res.status(400).json({
                    success: false,
                    message: 'Số Xu ban đầu phải là số nguyên từ 0 đến 1.000.000.'
                });
            }
            initialXu = parsedCoins;
        }

        let parsedVipDays = 0;
        if (vipDays !== undefined && vipDays !== null && vipDays !== '' && vipDays !== 'none') {
            const v = parseStrictInteger(vipDays);
            if (v === null || v < 0 || v > 3650) {
                return res.status(400).json({
                    success: false,
                    message: 'Số ngày VIP ban đầu phải là số nguyên từ 0 đến 3650.'
                });
            }
            parsedVipDays = v;
        }

        // 1. Tạo user qua Supabase Admin API
        const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.createUser({
            email: cleanEmail,
            password: cleanPassword,
            email_confirm: true,
            user_metadata: { name: cleanName }
        });

        if (authErr) {
            return res.status(400).json({ success: false, message: authErr.message });
        }

        const newUserId = authData.user.id;
        const role = parsedVipDays > 0 ? 'vip' : 'user';
        const nowIso = new Date().toISOString();

        // 2, 3, 4. Chạy song song cập nhật profile + khởi tạo Gamification + cấp VIP
        const createTasks = [
            supabaseAdmin.from('profiles').update({ role, xu: initialXu, updated_at: nowIso }).eq('id', newUserId),
            Gamification.create({
                user_id: newUserId,
                xu: initialXu,
                xu_lifetime: initialXu,
                level: 1,
                xp: 0,
                streak_current: 0
            })
        ];
        if (parsedVipDays > 0) {
            const expires = new Date();
            expires.setDate(expires.getDate() + parsedVipDays);
            createTasks.push(
                supabaseAdmin.from('vip_subscriptions').insert({
                    user_id: newUserId,
                    plan: 'PREMIUM',
                    status: 'active',
                    started_at: nowIso,
                    expires_at: expires.toISOString(),
                    payment_ref: `ADMIN_CREATE_${Date.now()}`
                })
            );
        }
        await Promise.all(createTasks);

        if (initialXu > 0 || parsedVipDays > 0) {
            await recordCoinLedgerEntry({
                user_id: newUserId,
                user_name: cleanName,
                user_email: cleanEmail,
                source: initialXu > 0 ? 'admin_adjust' : 'grant_vip',
                delta_xu: initialXu,
                delta_xp: 0,
                vip_days: parsedVipDays,
                balance_before: 0,
                balance_after: initialXu,
                reason: `Khởi tạo tài khoản từ Admin${initialXu > 0 ? ` (+${initialXu} Xu)` : ''}${parsedVipDays > 0 ? ` (+${parsedVipDays} ngày VIP)` : ''}`,
                actor_type: 'admin',
                actor_id: req.admin.id,
                actor_name: req.admin.profile?.name || 'Admin'
            });
        }

        // 5. Ghi log (non-blocking)
        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'create_user', target_type: 'user', target_id: newUserId, target_name: cleanName,
            after: { email: cleanEmail, role, xu: initialXu, vipDays: parsedVipDays },
            note: `Admin tạo tài khoản mới: ${cleanEmail}`, ip: req.ip
        });

        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateAdminCache('notifications');

        return res.json({ success: true, message: 'Tạo tài khoản thành công.', user_id: newUserId });

    } catch (err) {
        console.error('[Admin] Create User Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/admin/logs ───────────────────────────────────────────────────────
router.get('/logs', requireAdmin, async (req, res) => {
    try {
        const pageNum = Math.max(1, parseInt(req.query.page) || 1);
        const limitNum = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
        const skip = (pageNum - 1) * limitNum;
        const isForce = req.query.force === 'true' || req.query.force === '1';
        const targetType = String(req.query.target_type || '').trim();
        const action = String(req.query.action || '').trim();
        const q = String(req.query.q || '').trim();
        const cacheKey = `admin_logs:${pageNum}:${limitNum}:${targetType}:${action}:${q.toLowerCase()}`;

        const swr = await getAdminSwr(cacheKey, 20000, 120000, async () => {
            const filter = {};
            if (targetType && targetType !== 'all') {
                filter.target_type = targetType;
            }
            if (action && action !== 'all') {
                filter.action = action;
            }
            if (q) {
                const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
                filter.$or = [
                    { admin_name: rx },
                    { admin_id: rx },
                    { action: rx },
                    { target_type: rx },
                    { target_id: rx },
                    { target_name: rx },
                    { note: rx },
                    { ip: rx }
                ];
            }

            const [logs, total] = await Promise.all([
                AdminLog.find(filter).sort({ created_at: -1 }).skip(skip).limit(limitNum).maxTimeMS(3000).lean(),
                AdminLog.countDocuments(filter).maxTimeMS(3000)
            ]);
            return { success: true, data: logs, total, page: pageNum };
        }, isForce);

        return res.json(swr.data);
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/admin/comments — Lấy danh sách bình luận thật ──────────────────────
router.get('/comments', requireAdmin, async (req, res) => {
    try {
        const Comment = require('../models/Comment');
        const { search = '', status = '', page = 1, limit = 25, force = '' } = req.query;
        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 25));
        const skip = (pageNum - 1) * limitNum;
        const isForce = force === 'true' || force === '1';
        const cacheKey = `comments:${pageNum}:${limitNum}:${status}:${String(search).trim().toLowerCase()}`;

        const swr = await getAdminSwr(cacheKey, 20000, 120000, async () => {
            const filter = {};
            if (status) {
                filter.status = status;
            }
            if (search) {
                const safeSearch = escapeRegexSafe(String(search).trim().slice(0, 120));
                if (safeSearch) {
                    filter.$or = [
                        { content: { $regex: safeSearch, $options: 'i' } },
                        { 'user.name': { $regex: safeSearch, $options: 'i' } },
                        { 'user.displayName': { $regex: safeSearch, $options: 'i' } },
                        { 'user.email': { $regex: safeSearch, $options: 'i' } },
                        { movieSlug: { $regex: safeSearch, $options: 'i' } }
                    ];
                }
            }

            const [comments, total, statusAgg] = await Promise.all([
                Comment.find(filter)
                    .select('_id movieSlug movieId user content isSpoiler parentId episodeInfo status createdAt')
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limitNum)
                    .lean(),
                Comment.countDocuments(filter),
                Comment.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
            ]);

            let approvedCount = 0;
            let pendingCount = 0;
            let hiddenCount = 0;
            let totalAll = 0;
            for (const s of (statusAgg || [])) {
                const cnt = s.count || 0;
                totalAll += cnt;
                if (s._id === 'approved') approvedCount = cnt;
                else if (s._id === 'pending') pendingCount = cnt;
                else if (s._id === 'hidden') hiddenCount = cnt;
            }

            return {
                success: true,
                data: comments || [],
                total,
                stats: {
                    total: totalAll,
                    approved: approvedCount,
                    pending: pendingCount,
                    hidden: hiddenCount
                },
                pagination: {
                    page: pageNum,
                    limit: limitNum,
                    totalPages: Math.ceil(total / limitNum)
                }
            };
        }, isForce);

        return res.json(swr.data);
    } catch (err) {
        console.error('[Admin] Get Comments Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải bình luận.' });
    }
});

// ── PUT /api/admin/comments/:id/status — Đổi trạng thái bình luận ──────────────
router.put('/comments/:id/status', requireAdmin, async (req, res) => {
    try {
        const Comment = require('../models/Comment');
        const { id } = req.params;
        const { status } = req.body;

        if (!['approved', 'pending', 'hidden'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Trạng thái không hợp lệ.' });
        }

        const updated = await Comment.findByIdAndUpdate(id, { status }, { returnDocument: 'after' }).lean();
        if (!updated) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy bình luận.' });
        }

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'update_comment_status', target_type: 'comment', target_id: String(id),
            after: { status, movieSlug: updated.movieSlug },
            note: `Admin đổi trạng thái bình luận sang ${status}`, ip: req.ip
        });

        invalidateAdminCache('dashboard');
        invalidateAdminCache('comments');
        invalidateAdminCache('notifications');
        if (typeof global.invalidateCommunityHubCache === 'function') global.invalidateCommunityHubCache();
        if (typeof global.invalidateHomeShowcaseCommentsCache === 'function') global.invalidateHomeShowcaseCommentsCache();
        if (status === 'hidden' && typeof global.removeLocalComment === 'function') {
            global.removeLocalComment(updated.movieSlug, id);
        }
        if (updated.movieSlug && typeof global.broadcastCommentSSE === 'function') {
            global.broadcastCommentSSE(
                updated.movieSlug,
                status === 'hidden' ? 'comment_deleted' : 'new_comment',
                { commentId: String(id), status }
            );
        }

        return res.json({ success: true, message: 'Đã cập nhật trạng thái bình luận.', data: updated });
    } catch (err) {
        console.error('[Admin] Update Comment Status Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── DELETE /api/admin/comments/:id — Xóa bình luận ────────────────────────────
router.delete('/comments/:id', requireAdmin, async (req, res) => {
    try {
        const Comment = require('../models/Comment');
        const { id } = req.params;

        const deleted = await Comment.findByIdAndDelete(id).lean();
        if (!deleted) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy bình luận.' });
        }

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'delete_comment', target_type: 'comment', target_id: String(id),
            after: { content: deleted.content, movieSlug: deleted.movieSlug },
            note: 'Admin xóa bình luận', ip: req.ip
        });

        invalidateAdminCache('dashboard');
        invalidateAdminCache('comments');
        invalidateAdminCache('notifications');
        if (typeof global.invalidateCommunityHubCache === 'function') global.invalidateCommunityHubCache();
        if (typeof global.invalidateHomeShowcaseCommentsCache === 'function') global.invalidateHomeShowcaseCommentsCache();
        if (typeof global.removeLocalComment === 'function') {
            global.removeLocalComment(deleted.movieSlug, id);
        }
        if (deleted.movieSlug && typeof global.broadcastCommentSSE === 'function') {
            global.broadcastCommentSSE(deleted.movieSlug, 'comment_deleted', { commentId: String(id) });
        }

        return res.json({ success: true, message: 'Đã xóa bình luận thành công.' });
    } catch (err) {
        console.error('[Admin] Delete Comment Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── POST /api/admin/comments/approve-all — Duyệt toàn bộ bình luận chờ ────────
router.post('/comments/approve-all', requireAdmin, async (req, res) => {
    try {
        const Comment = require('../models/Comment');
        const result = await Comment.updateMany({ status: 'pending' }, { status: 'approved' });

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'approve_all_comments', target_type: 'comment', target_id: 'all',
            note: `Admin duyệt hàng loạt ${result.modifiedCount || 0} bình luận`, ip: req.ip
        });

        invalidateAdminCache('dashboard');
        invalidateAdminCache('comments');
        invalidateAdminCache('notifications');
        if (typeof global.invalidateCommunityHubCache === 'function') global.invalidateCommunityHubCache();
        if (typeof global.invalidateHomeShowcaseCommentsCache === 'function') global.invalidateHomeShowcaseCommentsCache();

        return res.json({ success: true, message: `Đã duyệt thành công ${result.modifiedCount || 0} bình luận!` });
    } catch (err) {
        console.error('[Admin] Approve All Comments Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── GET /api/admin/notifications — Tổng hợp thông báo thời gian thực ──────────
router.get('/notifications', requireAdmin, async (req, res) => {
    try {
        const Comment = require('../models/Comment');
        const isForce = req.query.force === 'true' || req.query.force === '1';

        const swr = await getAdminSwr('notifications:latest', 20000, 120000, async () => {
            const [recentUsersRes, recentTxRes, recentCommentsRes, regAbuseAlerts] = await Promise.all([
                supabaseAdmin.from('profiles').select('id, name, email, avatar_url, role, created_at').order('created_at', { ascending: false }).limit(10).then(r => r, () => ({ data: [] })),
                supabaseAdmin.from('transactions').select('id, user_id, amount_vnd, type, status, created_at').order('created_at', { ascending: false }).limit(10).then(r => r, () => ({ data: [] })),
                Comment ? Comment.find().select('_id content status createdAt user.name user.displayName user.avatarUrl user.avatar').sort({ createdAt: -1 }).limit(10).lean().catch(() => []) : [],
                (async () => {
                    try {
                        if (regAntiSpam && typeof regAntiSpam.getOpenAlertNotifications === 'function') {
                            return await regAntiSpam.getOpenAlertNotifications(12);
                        }
                    } catch (e) {
                        console.warn('[Admin] RegAntiSpam notifications warn:', e.message);
                    }
                    return [];
                })()
            ]);

            const securityItems = [];
            const items = [];

            // 0. Cảnh báo an ninh chống spam đăng ký (ưu tiên đầu danh sách)
            (Array.isArray(regAbuseAlerts) ? regAbuseAlerts : []).forEach((alert) => {
                if (!alert) return;
                const rawAlertId = String(alert.alertId || alert._id || String(alert.id || '').replace(/^reg_abuse_/, '')).trim();
                if (!rawAlertId) return;

                const clusterType = alert.cluster_type === 'device' ? 'device' : 'ip';
                const riskScore = Number(alert.risk_score || 0);
                const severity = alert.severity || alert.risk_level || (riskScore >= 75 ? 'critical' : riskScore >= 55 ? 'high' : riskScore >= 30 ? 'medium' : 'low');
                const accountCount = Number(alert.account_count || 0);
                const accounts24h = Number(alert.accounts_24h || 0);
                const primaryPurpose = String(alert.primary_purpose || 'Tạo nhiều tài khoản bất thường');
                const fallbackShortKey = clusterType === 'device'
                    ? String(alert.device_label || alert.device_id || alert.device_fp || 'Thiết bị').slice(0, 28)
                    : String(alert.ip || 'IP ẩn');
                const fallbackLabel = clusterType === 'device' ? `Thiết bị ${fallbackShortKey}` : `IP ${fallbackShortKey}`;

                const title = String(alert.title || `Cảnh báo Spam ĐK: ${fallbackLabel} (${accountCount} TK)`);
                const message = String(alert.message || alert.desc || `${primaryPurpose} • ${accounts24h} TK trong 24h (Rủi ro ${riskScore}/100)`);
                const link = String(alert.link || `/security?tab=reg-abuse&alert=${encodeURIComponent(rawAlertId)}`);

                securityItems.push({
                    id: alert.id || `reg_abuse_${rawAlertId}`,
                    alertId: rawAlertId,
                    type: 'security',
                    category: 'security',
                    severity,
                    risk_score: riskScore,
                    cluster_type: clusterType,
                    account_count: accountCount,
                    accounts_24h: accounts24h,
                    primary_purpose: primaryPurpose,
                    title,
                    message,
                    desc: message,
                    icon: alert.icon || 'shield-alert',
                    badgeColor: alert.badgeColor || ((severity === 'critical' || severity === 'high') ? 'rose' : 'amber'),
                    link,
                    read: false,
                    time: alert.time || alert.last_triggered_at || alert.created_at || new Date().toISOString()
                });
            });

            // 1. Thành viên mới đăng ký
            (recentUsersRes?.data || []).forEach(u => {
                const displayName = u.name || (u.email ? u.email.split('@')[0] : 'Thành viên mới');
                items.push({
                    id: `user_${u.id}`,
                    category: 'users',
                    title: 'Thành viên mới đăng ký',
                    desc: `${displayName} vừa đăng ký tài khoản thành công.`,
                    avatar: u.avatar_url || null,
                    icon: 'user-plus',
                    badgeColor: 'purple',
                    time: u.created_at,
                    link: '/admin/users'
                });
            });

            // 2. Giao dịch nạp tiền / nâng cấp VIP
            (recentTxRes?.data || []).forEach(tx => {
                const amount = new Intl.NumberFormat('vi-VN').format(tx.amount_vnd || 0);
                const isConfirmed = tx.status === 'confirmed';
                items.push({
                    id: `tx_${tx.id}`,
                    category: 'orders',
                    title: isConfirmed ? 'Giao dịch thành công' : 'Giao dịch chờ duyệt',
                    desc: `Giao dịch ${amount}đ (${tx.type === 'vip' ? 'Gói VIP' : 'Nạp Xu'}).`,
                    icon: isConfirmed ? 'coins' : 'clock',
                    badgeColor: isConfirmed ? 'emerald' : 'gold',
                    time: tx.created_at,
                    link: '/admin/subscriptions'
                });
            });

            // 3. Bình luận mới
            (recentCommentsRes || []).forEach(c => {
                const author = c.userName || (c.user?.name) || (c.user?.displayName) || 'Người xem';
                const snippet = (c.content || '').slice(0, 45) + ((c.content || '').length > 45 ? '...' : '');
                items.push({
                    id: `cmt_${c._id}`,
                    category: 'comments',
                    title: c.status === 'pending' ? 'Bình luận chờ kiểm duyệt' : 'Bình luận mới',
                    desc: `${author}: "${snippet}"`,
                    avatar: c.userAvatar || c.user?.avatarUrl || c.user?.avatar || null,
                    icon: 'message-square',
                    badgeColor: 'blue',
                    time: c.createdAt,
                    link: '/admin/comments'
                });
            });

            // Sắp xếp thông báo thường theo thời gian mới nhất lên đầu, giữ cảnh báo an ninh ở đầu danh sách
            items.sort((a, b) => new Date(b.time) - new Date(a.time));

            return {
                success: true,
                openSecurityAlerts: securityItems.length,
                data: [...securityItems, ...items.slice(0, 20)]
            };
        }, isForce);

        return res.json(swr.data);
    } catch (err) {
        console.error('[Admin] Get Notifications Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi tải thông báo.' });
    }
});

// ── MOVIE CONTROLS: CHẶN DMCA, ẨN KHỎI WEB, GHIM TRANG CHỦ ───────────────────
const moviesControl = require('../lib/moviesControl');

function invalidateMovieVisibilityCaches(slug = '') {
    try {
        if (slug && typeof global.clearMovieCache === 'function') {
            global.clearMovieCache(slug);
        }
    } catch (_) {}
    try { global.invalidateTvCatalogCaches?.(slug || undefined); } catch (_) {}
    try { global.invalidateStreamHiddenCache?.(); } catch (_) {}
    try {
        const tvFleet = require('../lib/tvFleet.service');
        if (typeof tvFleet.publishCatalogCacheInvalidation === 'function') {
            tvFleet.publishCatalogCacheInvalidation({ scope: 'movies_visibility', slug: String(slug || '').trim().toLowerCase() });
        }
    } catch (_) {}
}

// GET /api/admin/movies/control — Lấy toàn bộ danh sách DMCA, Ẩn, và Ghim
router.get('/movies/control', requireAdmin, (req, res) => {
    try {
        const data = moviesControl.getAll();
        return res.json({ success: true, ...data });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/admin/movies/toggle-dmca — Bật/tắt chặn DMCA
router.post('/movies/toggle-dmca', requireAdmin, (req, res) => {
    try {
        const { slug, forceState } = req.body;
        const result = moviesControl.toggleDMCA(slug, typeof forceState === 'boolean' ? forceState : null);
        invalidateAdminCache('movies_by_status');
        invalidateMovieVisibilityCaches(slug);
        return res.json(result);
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// Backward compat: POST /api/admin/dmca/block & /api/admin/dmca/unblock
router.post('/dmca/block', requireAdmin, (req, res) => {
    const { slug } = req.body;
    const result = moviesControl.toggleDMCA(slug, true);
    invalidateAdminCache('movies_by_status');
    invalidateMovieVisibilityCaches(slug);
    return res.json(result);
});

router.post('/dmca/unblock', requireAdmin, (req, res) => {
    const { slug } = req.body;
    const result = moviesControl.toggleDMCA(slug, false);
    invalidateAdminCache('movies_by_status');
    invalidateMovieVisibilityCaches(slug);
    return res.json(result);
});

// POST /api/admin/movies/toggle-hidden — Bật/tắt ẩn khỏi web
router.post('/movies/toggle-hidden', requireAdmin, (req, res) => {
    try {
        const { slug, forceState } = req.body;
        const result = moviesControl.toggleHidden(slug, typeof forceState === 'boolean' ? forceState : null);
        invalidateAdminCache('movies_by_status');
        invalidateMovieVisibilityCaches(slug);
        return res.json(result);
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/admin/movies/toggle-featured — Bật/tắt ghim trang chủ
router.post('/movies/toggle-featured', requireAdmin, (req, res) => {
    try {
        const { slug, forceState } = req.body;
        const result = moviesControl.toggleFeatured(slug, typeof forceState === 'boolean' ? forceState : null);
        invalidateAdminCache('movies_by_status');
        try { global.invalidateTvCatalogCaches?.(slug || undefined); } catch (_) {}
        return res.json(result);
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/admin/movies/batch-action — Thao tác hàng loạt
router.post('/movies/batch-action', requireAdmin, (req, res) => {
    try {
        const { slugs, action } = req.body;
        const result = moviesControl.batchAction(slugs, action);
        invalidateAdminCache('movies_by_status');
        invalidateMovieVisibilityCaches();
        return res.json(result);
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// Helper: chạy bất đồng bộ với giới hạn concurrency
async function mapWithConcurrency(items, concurrency, mapper) {
    const results = new Array(items.length);
    let cursor = 0;
    const workerCount = Math.min(concurrency, items.length);
    const workers = [];
    for (let i = 0; i < workerCount; i++) {
        workers.push((async () => {
            while (cursor < items.length) {
                const idx = cursor++;
                results[idx] = await mapper(items[idx], idx);
            }
        })());
    }
    await Promise.all(workers);
    return results;
}

// GET /api/admin/movies/by-status — Lấy danh sách phim theo trạng thái (dmca, hidden, featured)
router.get('/movies/by-status', requireAdmin, async (req, res) => {
    try {
        const status = (req.query.status || '').toLowerCase().trim();
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 24));
        const isForce = req.query.force === 'true' || req.query.force === '1';
        const cacheKey = `movies_by_status:${status}:${page}:${limit}`;

        const swr = await getAdminSwr(cacheKey, 60000, 300000, async () => {
            const allControls = moviesControl.getAll();

            let targetSlugs = [];
            if (status === 'dmca') {
                targetSlugs = allControls.dmca || [];
            } else if (status === 'hidden') {
                targetSlugs = allControls.hidden || [];
            } else if (status === 'featured') {
                targetSlugs = allControls.featured || [];
            } else {
                targetSlugs = Array.from(new Set([
                    ...(allControls.dmca || []),
                    ...(allControls.hidden || []),
                    ...(allControls.featured || [])
                ]));
            }

            const totalItems = targetSlugs.length;
            const totalPages = Math.ceil(totalItems / limit) || 1;
            const pagedSlugs = targetSlugs.slice((page - 1) * limit, page * limit);
            const movieRoutes = require('./movie.routes');

            // Tái sử dụng metadata RAM cache (customStreams / MoMo / apiProxyCache) với giới hạn concurrency = 4
            const items = await mapWithConcurrency(pagedSlugs, 4, async (slug) => {
                const currentStatus = moviesControl.getMovieStatus(slug);
                let m = null;

                try {
                    const custom = customStreams.getBySlug(slug, false);
                    if (custom) m = custom;
                } catch (_) {}

                if (!m && typeof global.getCinemaHotMovieBySlug === 'function') {
                    try { m = global.getCinemaHotMovieBySlug(slug); } catch (_) {}
                }

                if (!m && typeof movieRoutes.fetchPhimApiCached === 'function') {
                    try {
                        const cachedRes = await movieRoutes.fetchPhimApiCached(`/phim/${encodeURIComponent(slug)}`);
                        if (cachedRes?.status && cachedRes?.movie) {
                            m = cachedRes.movie;
                        }
                    } catch (_) {}
                }

                if (!m) {
                    try {
                        const response = await axios.get(`https://phimapi.com/phim/${encodeURIComponent(slug)}`, {
                            timeout: 2500,
                            headers: { 'User-Agent': 'Mozilla/5.0 APhim-Admin-Client' }
                        });
                        if (response.data?.status && response.data?.movie) {
                            m = response.data.movie;
                        }
                    } catch (err) {}
                }

                if (m) {
                    return {
                        slug: m.slug || slug,
                        name: m.name || slug,
                        origin_name: m.origin_name || '',
                        poster_url: m.poster_url || m.thumb_url || '',
                        thumb_url: m.thumb_url || '',
                        year: m.year || 2024,
                        quality: m.quality || 'Full HD',
                        lang: m.lang || 'Vietsub',
                        episode_current: m.episode_current || 'Full',
                        type: m.type || 'single',
                        is_custom: Boolean(m.is_custom || customStreams.has(slug)),
                        canonical_slug: m.canonical_slug || '',
                        alias_priority: m.alias_priority === 'backup' ? 'backup' : 'first',
                        merge_with_api: Boolean(m.merge_with_api),
                        default_source: m.default_source || 'auto',
                        controlStatus: currentStatus,
                        isBlockedDMCA: currentStatus === 'dmca',
                        isHidden: currentStatus === 'hidden',
                        isFeatured: currentStatus === 'featured'
                    };
                }

                return {
                    slug,
                    name: slug.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                    origin_name: slug,
                    poster_url: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=300&auto=format&fit=crop&q=80',
                    thumb_url: '',
                    year: 2024,
                    quality: 'Full HD',
                    lang: 'Vietsub',
                    episode_current: 'N/A',
                    type: 'single',
                    controlStatus: currentStatus,
                    isBlockedDMCA: currentStatus === 'dmca',
                    isHidden: currentStatus === 'hidden',
                    isFeatured: currentStatus === 'featured'
                };
            });

            return {
                success: true,
                status,
                data: {
                    items,
                    params: {
                        pagination: {
                            totalItems,
                            totalItemsPerPage: limit,
                            currentPage: page,
                            totalPages
                        }
                    }
                }
            };
        }, isForce);

        return res.json(swr.data);
    } catch (e) {
        console.error('[Admin] Get movies by status error:', e);
        return res.status(500).json({ success: false, message: e.message });
    }
});

// ── GET /api/admin/trends — Lấy danh sách từ khóa Google Trends 24h đang cấu hình ─────
router.get('/trends', requireAdmin, (req, res) => {
    try {
        const items = trendsControl.getStoredTrends();
        const tvTop10Meta = typeof trendsControl.getSyncedTop10ForTvMeta === 'function'
            ? trendsControl.getSyncedTop10ForTvMeta()
            : null;
        return res.json({ success: true, items, tvTop10Meta });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

function invalidateWebAndTvTrendsCaches({ top10Count = 0, label = '', actor = 'Admin' } = {}) {
    try {
        const movieRoutes = require('./movie.routes');
        if (typeof movieRoutes.invalidateTrendingCache === 'function') {
            movieRoutes.invalidateTrendingCache();
        }
        if (typeof movieRoutes.refreshTrending24hInBackground === 'function') {
            setImmediate(() => {
                Promise.resolve(movieRoutes.refreshTrending24hInBackground(true))
                    .catch(err => console.warn('Refresh trending error:', err.message));
            });
        }
    } catch (e) {
        console.warn('[Admin Trends Sync] movieRoutes refresh warning:', e.message);
    }

    if (typeof global.invalidateCommunityHubCache === 'function') {
        global.invalidateCommunityHubCache();
    }
    if (typeof global.invalidateHomepageCache === 'function') {
        global.invalidateHomepageCache();
    }
    if (typeof global.invalidateTvCatalogCaches === 'function') {
        global.invalidateTvCatalogCaches();
    }

    let deliveredTvCount = 0;
    try {
        if (tvFleet && typeof tvFleet.broadcastCatalogUpdated === 'function') {
            const tvRes = tvFleet.broadcastCatalogUpdated({
                scope: 'top10',
                count: Number(top10Count) || 0,
                label: label || `Đồng bộ Top 10 APhim (${Number(top10Count) || 0} phim) → Smart TV`,
                actor
            });
            deliveredTvCount = Number(tvRes?.deliveredTvCount) || 0;
        } else if (tvFleet && typeof tvFleet.publishCatalogCacheInvalidation === 'function') {
            tvFleet.publishCatalogCacheInvalidation({ scope: 'top10' });
        }
    } catch (tvErr) {
        console.warn('[Admin Trends Sync] broadcastCatalogUpdated warning:', tvErr.message);
    }

    return { deliveredTvCount };
}

// ── POST /api/admin/trends — Lưu và đồng bộ tức thì Google Trends + Top 10 APhim → Web, Mobile & Smart TV ──
router.post('/trends', requireAdmin, async (req, res) => {
    try {
        const { items } = req.body || {};
        if (!Array.isArray(items)) {
            return res.status(400).json({ success: false, message: 'Dữ liệu items phải là danh sách mảng' });
        }
        const saveRes = trendsControl.saveStoredTrends(items, { skipAsyncDbSync: true });
        if (!saveRes.success) {
            return res.status(500).json(saveRes);
        }

        const actor = String(req.admin?.profile?.name || req.admin?.email || 'Admin').trim();

        // Await đồng bộ xong MongoDB SiteSetting (google_trends_24h + tv_top10_aphim) TRƯỚC khi phát Redis Pub/Sub cho VPS #2!
        let top10SyncRes = {
            items: [],
            count: 0,
            syncedAt: new Date().toISOString()
        };
        if (typeof trendsControl.syncTop10ToTvDatabase === 'function') {
            top10SyncRes = await trendsControl.syncTop10ToTvDatabase(saveRes.items);
        }

        const top10Count = Number(top10SyncRes?.count) || 0;
        const syncedAt = top10SyncRes?.syncedAt || new Date().toISOString();
        const { deliveredTvCount } = invalidateWebAndTvTrendsCaches({
            top10Count,
            label: `Đồng bộ Top 10 APhim (${top10Count} phim) → Smart TV`,
            actor
        });

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin?.id,
            admin_name: actor,
            action: 'update_google_trends',
            target_type: 'trends',
            after: {
                savedCount: saveRes.count,
                top10Count,
                deliveredTvCount,
                syncedAt
            },
            ip: req.ip
        });

        const tvTop10Meta = typeof trendsControl.getSyncedTop10ForTvMeta === 'function'
            ? trendsControl.getSyncedTop10ForTvMeta()
            : null;

        return res.json({
            success: true,
            message: `Đã lưu ${saveRes.count} từ khóa Google Trends & đồng bộ Top 10 APhim (${top10Count} phim) lên Web, Mobile và Smart TV!`,
            items: saveRes.items,
            top10Count,
            tvSynced: true,
            deliveredTvCount,
            syncedAt,
            tvTop10Meta,
            refreshing_in_background: true
        });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// ── POST /api/admin/trends/sync-tv — Đồng bộ 1 chạm Top 10 APhim lên Smart TV (2-VPS MongoDB + Redis Pub/Sub) ──
router.post('/trends/sync-tv', requireAdmin, async (req, res) => {
    try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        let sourceItems = null;

        if (Array.isArray(body.items) && body.items.length > 0) {
            const saveRes = trendsControl.saveStoredTrends(body.items, { skipAsyncDbSync: true });
            if (!saveRes.success) {
                return res.status(500).json(saveRes);
            }
            sourceItems = saveRes.items;
        } else {
            sourceItems = trendsControl.getStoredTrends();
        }

        const actor = String(req.admin?.profile?.name || req.admin?.email || 'Admin').trim();

        // Await ghi bản chụp Top 10 APhim lên MongoDB SiteSetting TRƯỚC khi phát Redis Pub/Sub
        const top10SyncRes = typeof trendsControl.syncTop10ToTvDatabase === 'function'
            ? await trendsControl.syncTop10ToTvDatabase(sourceItems)
            : { items: [], count: 0, syncedAt: new Date().toISOString() };

        const top10Count = Number(top10SyncRes?.count) || 0;
        const syncedAt = top10SyncRes?.syncedAt || new Date().toISOString();
        const top10Items = Array.isArray(top10SyncRes?.items) ? top10SyncRes.items : [];

        const { deliveredTvCount } = invalidateWebAndTvTrendsCaches({
            top10Count,
            label: `Đồng bộ Top 10 APhim (${top10Count} phim) → Smart TV`,
            actor
        });

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin?.id,
            admin_name: actor,
            action: 'sync_trends_top10_tv',
            target_type: 'trends',
            after: {
                top10Count,
                deliveredTvCount,
                syncedAt,
                topSlugs: top10Items.map(it => it.slug)
            },
            ip: req.ip
        });

        const tvTop10Meta = typeof trendsControl.getSyncedTop10ForTvMeta === 'function'
            ? trendsControl.getSyncedTop10ForTvMeta()
            : null;

        return res.json({
            success: true,
            top10Count,
            deliveredTvCount,
            syncedAt,
            items: top10Items,
            tvTop10Meta,
            message: `Đã đồng bộ Top 10 APhim (${top10Count} phim) lên Web, Mobile & Smart TV!`
        });
    } catch (e) {
        console.error('[Admin Trends Sync-TV Error]', e);
        return res.status(500).json({ success: false, message: e.message || 'Lỗi đồng bộ Top 10 lên Smart TV.' });
    }
});

// ══════════════════════════════════════════════════════════════════════════
// 🎬 CUSTOM STREAMS ADMIN API (Gán link phát tùy biến R2 / m3u8 / Embed)
// ══════════════════════════════════════════════════════════════════════════

// GET /api/admin/custom-streams — Lấy tất cả phim đã gán link tùy biến
router.get('/custom-streams', requireAdmin, (req, res) => {
    try {
        const items = customStreams.getAll(false);
        return res.json({ success: true, count: items.length, items });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/admin/custom-streams/detect-api-matches — CHỈ kiểm tra các phim Admin đã gán (chưa gộp) xem PhimAPI đã có chưa
router.get('/custom-streams/detect-api-matches', requireAdmin, async (req, res) => {
    try {
        const normTitle = (str) => String(str || '')
            .replace(/[đĐ]/g, 'd')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        const parseYear = (y) => {
            const m = String(y || '').match(/(19|20)\d{2}/);
            return m ? parseInt(m[0], 10) : 0;
        };

        const candidates = (customStreams.getAll(false) || []).filter(it =>
            it &&
            it.slug &&
            !it.canonical_slug &&
            !it.merge_with_api &&
            Array.isArray(it.episodes) &&
            it.episodes.length > 0
        );

        const matches = {};
        await mapWithConcurrency(candidates, 3, async (it) => {
            const expectedYear = parseYear(it.year);
            const expectedTitles = [normTitle(it.name), normTitle(it.origin_name)].filter(Boolean);
            if (expectedTitles.length === 0) return;

            const queries = [it.name, it.origin_name].map(q => String(q || '').trim()).filter(Boolean);
            const uniqueQueries = Array.from(new Set(queries)).slice(0, 2);

            for (const kw of uniqueQueries) {
                try {
                    const resp = await axios.get(`https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(kw)}&limit=6`, {
                        timeout: 2500,
                        headers: { 'User-Agent': 'Mozilla/5.0 APhim-Admin-Client' }
                    });
                    const list = resp.data?.data?.items || resp.data?.items || [];
                    const hit = list.find(m => {
                        if (!m || !m.slug || String(m.slug).toLowerCase() === String(it.slug).toLowerCase()) return false;
                        const hYear = parseYear(m.year);
                        if (expectedYear >= 1900 && hYear >= 1900 && Math.abs(expectedYear - hYear) > 1) return false;
                        const hTitles = [normTitle(m.name), normTitle(m.origin_name)].filter(Boolean);
                        return hTitles.some(ht => expectedTitles.includes(ht));
                    });
                    if (hit) {
                        matches[it.slug] = {
                            slug: hit.slug,
                            name: hit.name || '',
                            origin_name: hit.origin_name || '',
                            year: hit.year || '',
                            quality: hit.quality || '',
                            lang: hit.lang || ''
                        };
                        return;
                    }
                } catch (_) {}
            }
        });

        return res.json({ success: true, checked: candidates.length, matches });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/admin/custom-streams/:slug — Lấy chi tiết link đã gán của phim (kèm các bản alias đang gộp về slug này)
router.get('/custom-streams/:slug', requireAdmin, (req, res) => {
    try {
        const item = customStreams.getBySlug(req.params.slug, false);
        const aliasItems = customStreams.getAliasEntriesFor(req.params.slug, false);
        return res.json({ success: true, item: item || null, aliasItems, hasCustom: !!item });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

function isPrivateOrReservedStreamIp(ip) {
    if (!ip || typeof ip !== 'string') return true;
    const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
    if (!clean) return true;
    if (typeof securityShield.isPrivateOrReservedIp === 'function' && securityShield.isPrivateOrReservedIp(clean)) {
        return true;
    }
    if (clean.startsWith('::ffff:')) {
        const suffix = clean.slice(7);
        if (net.isIPv4(suffix)) return isPrivateOrReservedStreamIp(suffix);
        const hexPair = suffix.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
        if (hexPair) {
            const hi = parseInt(hexPair[1], 16);
            const lo = parseInt(hexPair[2], 16);
            return isPrivateOrReservedStreamIp(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
        }
        return true;
    }
    if (net.isIPv6(clean)) {
        if (clean === '::' || clean === '::1' || clean.startsWith('::')) return true;
        const firstHextet = parseInt(clean.split(':')[0], 16);
        if (Number.isNaN(firstHextet)) return true;
        if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
        if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-local
        if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 Multicast
    }
    return false;
}

/**
 * Xác thực URL luồng phát Admin gửi lên để ngăn chặn SSRF injection (P0-6)
 * Ưu tiên securityShield.validateSafeUpstreamUrl; với tên miền CDN/embed tùy biến ngoài whitelist
 * bắt buộc https://, cấm IP trần / localhost / internal / trap domain / userinfo / cổng lạ + DNS non-private.
 */
async function validateAdminCustomStreamUrl(rawUrl, fieldLabel = 'url') {
    if (rawUrl === undefined || rawUrl === null) return { ok: true };
    if (typeof rawUrl !== 'string') {
        return { ok: false, field: fieldLabel, error: `Trường ${fieldLabel} phải là chuỗi URL hợp lệ.` };
    }
    const trimmed = rawUrl.trim();
    if (!trimmed) return { ok: true };
    if (trimmed.length > 2048 || /[\s\x00-\x1F\x7F<>]/.test(trimmed)) {
        return { ok: false, field: fieldLabel, error: `URL tại ${fieldLabel} chứa ký tự không hợp lệ hoặc quá dài.` };
    }

    if (typeof securityShield.validateSafeUpstreamUrl === 'function') {
        const shieldRes = await securityShield.validateSafeUpstreamUrl(trimmed);
        if (shieldRes && shieldRes.safe) {
            return { ok: true, url: shieldRes.url || trimmed };
        }
        const reason = String(shieldRes?.reason || '');
        // Mọi lỗi an ninh thực sự (protocol, private IP, trap domain, DNS nội bộ, port lạ...) bị chặn ngay
        if (!reason.startsWith('Untrusted upstream domain:')) {
            return {
                ok: false,
                field: fieldLabel,
                error: `URL không an toàn tại ${fieldLabel}: ${reason || 'bị chặn bởi chính sách chống SSRF'}.`
            };
        }
    }

    // Fallback kiểm tra chặt cho tên miền CDN/Embed HTTPS công khai ngoài whitelist tĩnh
    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch (_) {
        return { ok: false, field: fieldLabel, error: `Định dạng URL không hợp lệ tại ${fieldLabel}.` };
    }
    if (parsed.protocol !== 'https:') {
        return { ok: false, field: fieldLabel, error: `URL tại ${fieldLabel} bắt buộc sử dụng giao thức https://.` };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, field: fieldLabel, error: `URL tại ${fieldLabel} không được chứa thông tin đăng nhập.` };
    }
    if (parsed.port && parsed.port !== '443') {
        return { ok: false, field: fieldLabel, error: `URL tại ${fieldLabel} không được dùng cổng không chuẩn.` };
    }

    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (
        !hostname ||
        hostname === 'localhost' ||
        hostname.endsWith('.local') ||
        hostname.endsWith('.localhost') ||
        hostname.endsWith('.internal') ||
        hostname.endsWith('.lan') ||
        hostname.endsWith('.home') ||
        hostname.endsWith('.corp') ||
        net.isIP(hostname) !== 0 ||
        /^[0-9.]+$/.test(hostname) ||
        /^0x[0-9a-f]+$/i.test(hostname)
    ) {
        return { ok: false, field: fieldLabel, error: `Tên miền/IP nội bộ không được phép tại ${fieldLabel}.` };
    }

    if (typeof securityShield.isTrapDomain === 'function' && securityShield.isTrapDomain(hostname)) {
        return { ok: false, field: fieldLabel, error: `Tên miền bị chặn bởi chính sách bảo mật tại ${fieldLabel}.` };
    }

    try {
        const records = await dns.promises.lookup(hostname, { all: true });
        if (!records || records.length === 0) {
            return { ok: false, field: fieldLabel, error: `Không thể phân giải DNS cho tên miền tại ${fieldLabel}.` };
        }
        for (const rec of records) {
            if (isPrivateOrReservedStreamIp(rec.address)) {
                return { ok: false, field: fieldLabel, error: `Tên miền tại ${fieldLabel} phân giải về địa chỉ IP nội bộ/cấm.` };
            }
        }
    } catch (_) {
        return { ok: false, field: fieldLabel, error: `Phân giải DNS thất bại cho URL tại ${fieldLabel}.` };
    }

    return { ok: true, url: parsed.href };
}

function collectCustomStreamUrlsToValidate(body = {}) {
    const list = [];
    const pushIfPresent = (field, value) => {
        if (value !== undefined && value !== null && String(value).trim() !== '') {
            list.push({ field, value });
        }
    };

    pushIfPresent('url', body.url);
    pushIfPresent('link_m3u8', body.link_m3u8);
    pushIfPresent('link_embed', body.link_embed);
    pushIfPresent('trailer_url', body.trailer_url);
    pushIfPresent('poster_url', body.poster_url);
    pushIfPresent('thumb_url', body.thumb_url);

    if (Array.isArray(body.episodes)) {
        body.episodes.forEach((server, sIdx) => {
            if (!server || !Array.isArray(server.server_data)) return;
            server.server_data.forEach((ep, eIdx) => {
                if (!ep || typeof ep !== 'object') return;
                pushIfPresent(`episodes[${sIdx}].server_data[${eIdx}].url`, ep.url);
                pushIfPresent(`episodes[${sIdx}].server_data[${eIdx}].link_m3u8`, ep.link_m3u8);
                pushIfPresent(`episodes[${sIdx}].server_data[${eIdx}].link_embed`, ep.link_embed);
                if (Array.isArray(ep.subtitles)) {
                    ep.subtitles.forEach((sub, subIdx) => {
                        if (!sub || typeof sub !== 'object') return;
                        pushIfPresent(`episodes[${sIdx}].server_data[${eIdx}].subtitles[${subIdx}].url`, sub.url);
                        pushIfPresent(`episodes[${sIdx}].server_data[${eIdx}].subtitles[${subIdx}].direct_url`, sub.direct_url);
                    });
                }
            });
        });
    }

    return list;
}

// POST /api/admin/custom-streams — Lưu hoặc cập nhật link phát cho phim
router.post('/custom-streams', requireAdmin, async (req, res) => {
    try {
        const { slug, canonical_slug, alias_priority, merge_with_api, default_source, name, origin_name, poster_url, thumb_url, year, quality, lang, content, time, trailer_url, category, country, type, url, link_m3u8, link_embed, server_name, episode_name, episode_slug, episodes } = req.body || {};
        if (!slug || !String(slug).trim()) {
            return res.status(400).json({ success: false, message: 'Vui lòng cung cấp slug phim hợp lệ' });
        }

        // Xác thực chống SSRF toàn bộ URL luồng phát / phụ đề / ảnh gửi lên
        const urlsToCheck = collectCustomStreamUrlsToValidate(req.body || {});
        const checkedCache = new Map();
        for (const item of urlsToCheck) {
            const key = typeof item.value === 'string' ? item.value.trim() : '';
            let verdict = key && checkedCache.has(key)
                ? checkedCache.get(key)
                : await validateAdminCustomStreamUrl(item.value, item.field);
            if (key) checkedCache.set(key, verdict);
            if (!verdict.ok) {
                return res.status(400).json({
                    success: false,
                    code: 'UNSAFE_STREAM_URL',
                    field: item.field,
                    message: verdict.error
                });
            }
        }

        const effectiveM3u8 = link_m3u8 || (url && !link_embed ? url : link_m3u8);

        const prevCanonical = customStreams.getCanonicalSlug(slug);
        const cleanCanonicalInput = canonical_slug !== undefined
            ? String(canonical_slug || '').trim().toLowerCase().replace(/^\/?(?:phim|xem-phim)\//i, '').replace(/\/.*$/, '')
            : undefined;

        let saved = customStreams.saveStream(slug, {
            slug,
            canonical_slug: cleanCanonicalInput,
            alias_priority: alias_priority === 'backup' ? 'backup' : 'first',
            merge_with_api: merge_with_api !== undefined ? Boolean(merge_with_api) : undefined,
            default_source: default_source !== undefined ? String(default_source || 'auto').trim().toLowerCase() : undefined,
            name,
            origin_name,
            poster_url,
            thumb_url,
            year,
            quality,
            lang,
            content,
            time,
            trailer_url,
            category,
            country,
            type,
            link_m3u8: effectiveM3u8,
            link_embed,
            server_name,
            episode_name,
            episode_slug,
            episodes
        });

        // 🔀 Nếu Admin điền Slug API gốc trên bản có sẵn luồng phát -> TỰ ĐỘNG DỜI toàn bộ luồng sang slug API gốc (merge_with_api=true) và giữ bản cũ làm 301 redirect stub
        let migratedTo = '';
        let movedCount = 0;
        if (saved.canonical_slug && Array.isArray(saved.episodes) && saved.episodes.length > 0) {
            const mig = customStreams.migrateAliasStreamsToCanonical(slug, saved.canonical_slug);
            if (mig.migrated) {
                migratedTo = saved.canonical_slug;
                movedCount = mig.movedCount;
                saved = mig.targetItem;
            }
        }

        // Xóa cache trang chính, slug API đích (nếu gộp/đổi alias), Smart TV catalog & Stream Gateway
        invalidateMovieVisibilityCaches(slug);
        if (prevCanonical) invalidateMovieVisibilityCaches(prevCanonical);
        if (saved.canonical_slug) invalidateMovieVisibilityCaches(saved.canonical_slug);
        if (migratedTo) invalidateMovieVisibilityCaches(migratedTo);

        return res.json({
            success: true,
            migratedTo,
            movedCount,
            message: migratedTo
                ? `Đã dời ${movedCount} luồng phát sang "${migratedTo}" (tự 301 từ "${slug}" + gộp chung API)!`
                : `Đã gán link chiếu thành công cho phim "${saved.name}"!`,
            item: saved
        });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// DELETE /api/admin/custom-streams/:slug — Xóa link tùy biến, trả về nguồn mặc định
router.delete('/custom-streams/:slug', requireAdmin, (req, res) => {
    try {
        const slug = req.params.slug;
        const prevCanonical = customStreams.getCanonicalSlug(slug);
        const deleted = customStreams.deleteStream(slug);

        invalidateMovieVisibilityCaches(slug);
        if (prevCanonical) invalidateMovieVisibilityCaches(prevCanonical);

        return res.json({
            success: true,
            message: deleted ? `Đã xóa link tùy biến của phim ${slug}!` : 'Phim này chưa có link tùy biến'
        });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// ── GET /api/admin/security/logs — Danh sách nhật ký truy cập & giám sát an ninh ──
router.get('/security/logs', requireAdmin, async (req, res) => {
    try {
        const SecurityLog = require('../models/SecurityLog');
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
        const skip = (page - 1) * limit;
        const filterType = String(req.query.filter || 'all').toLowerCase(); // 'all', 'failed', 'blocked', 'success'
        const search = (req.query.search || '').trim();
        const isForce = req.query.force === 'true' || req.query.force === '1';

        const cacheKey = `security_logs:${filterType}:${search.toLowerCase()}:${page}:${limit}`;

        const swr = await getAdminSwr(cacheKey, 20000, 120000, async () => {
            const query = {};
            if (filterType === 'failed') {
                query.action = { $in: ['admin_login_failed', 'login_failed'] };
            } else if (filterType === 'blocked') {
                query.$or = [
                    { status: 'blocked' },
                    { action: { $in: ['admin_brute_force_blocked', 'admin_unauthorized_access', 'login_deleted_account', 'login_blocked'] } }
                ];
            } else if (filterType === 'success') {
                query.status = 'success';
                query.action = { $in: ['admin_login_success', 'login_success'] };
            }

            if (search) {
                const safeSearch = escapeRegexSafe(String(search).trim().slice(0, 120));
                if (safeSearch) {
                    query.$and = query.$and || [];
                    query.$and.push({
                        $or: [
                            { email: { $regex: safeSearch, $options: 'i' } },
                            { ip_address: { $regex: safeSearch, $options: 'i' } },
                            { note: { $regex: safeSearch, $options: 'i' } }
                        ]
                    });
                }
            }

            const todayStart = new Date();
            todayStart.setHours(0, 0, 0, 0);

            // Chạy song song find + total + thống kê hôm nay trong 1 RTT
            const [logs, total, todayAgg] = await Promise.all([
                SecurityLog.find(query)
                    .select('_id user_id email action ip_address user_agent status note created_at')
                    .sort({ created_at: -1 })
                    .skip(skip)
                    .limit(limit)
                    .lean(),
                SecurityLog.countDocuments(query),
                SecurityLog.aggregate([
                    { $match: { created_at: { $gte: todayStart } } },
                    {
                        $group: {
                            _id: null,
                            total_today: { $sum: 1 },
                            failed_today: {
                                $sum: {
                                    $cond: [{ $in: ['$action', ['admin_login_failed', 'login_failed']] }, 1, 0]
                                }
                            },
                            blocked_today: {
                                $sum: {
                                    $cond: [{
                                        $or: [
                                            { $eq: ['$status', 'blocked'] },
                                            { $in: ['$action', ['admin_brute_force_blocked', 'admin_unauthorized_access', 'login_deleted_account', 'login_blocked']] }
                                        ]
                                    }, 1, 0]
                                }
                            },
                            success_today: {
                                $sum: {
                                    $cond: [{
                                        $and: [
                                            { $eq: ['$status', 'success'] },
                                            { $in: ['$action', ['admin_login_success', 'login_success']] }
                                        ]
                                    }, 1, 0]
                                }
                            }
                        }
                    }
                ])
            ]);

            const aggRow = (Array.isArray(todayAgg) && todayAgg[0]) || {};
            return {
                logs: logs || [],
                total: total || 0,
                stats: {
                    total_today: aggRow.total_today || 0,
                    failed_today: aggRow.failed_today || 0,
                    blocked_today: aggRow.blocked_today || 0,
                    success_today: aggRow.success_today || 0
                }
            };
        }, isForce);

        // Luôn lấy danh sách active_locks trực tiếp từ RAM (0ms) để phản ánh unlock ngay lập tức
        const activeLocks = [];
        const now = Date.now();
        for (const [key, val] of adminLoginAttempts.entries()) {
            if (val.lockedUntil && val.lockedUntil > now) {
                const remainingMin = Math.ceil((val.lockedUntil - now) / 60000);
                activeLocks.push({
                    target: key,
                    attempts: val.attempts,
                    lockedUntil: new Date(val.lockedUntil).toISOString(),
                    remainingMinutes: remainingMin
                });
            }
        }

        const totalMatched = swr.data.total || 0;
        return res.json({
            success: true,
            logs: swr.data.logs,
            stats: swr.data.stats,
            pagination: {
                page,
                limit,
                total: totalMatched,
                totalPages: Math.ceil(totalMatched / limit) || 1
            },
            active_locks: activeLocks,
            server_time: new Date().toISOString()
        });
    } catch (err) {
        console.error('[Admin Security Logs API] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi lấy nhật ký an ninh.' });
    }
});

// ── GET /api/admin/security/rbac — Phân quyền (RBAC), Danh sách Admin & Nhật ký Thao tác Quản trị ──
router.get('/security/rbac', requireAdmin, async (req, res) => {
    try {
        const isForce = req.query.force === 'true' || req.query.force === '1';
        const auditLimit = Math.min(100, Math.max(10, parseInt(req.query.audit_limit, 10) || 60));
        // Cache key includes 'admin_logs' and 'users' so any role/block/xu/vip/settings change auto-invalidates it
        const cacheKey = `security_rbac:admin_logs:users:${auditLimit}`;

        const swr = await getAdminSwr(cacheKey, 20000, 120000, async () => {
            const [
                totalRes,
                adminCountRes,
                vipCountRes,
                userCountRes,
                blockedCountRes,
                adminAccountsRes,
                blockedAccountsRes,
                auditLogs
            ] = await Promise.all([
                supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true }),
                supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'admin'),
                supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'vip'),
                supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'user'),
                supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true }).eq('is_blocked', true),
                supabaseAdmin
                    .from('profiles')
                    .select('id, name, email, avatar_url, role, is_blocked, created_at, updated_at')
                    .eq('role', 'admin')
                    .order('created_at', { ascending: true })
                    .limit(50),
                supabaseAdmin
                    .from('profiles')
                    .select('id, name, email, avatar_url, role, is_blocked, created_at, updated_at')
                    .eq('is_blocked', true)
                    .order('updated_at', { ascending: false })
                    .limit(20),
                AdminLog.find({})
                    .select('_id admin_id admin_name action target_type target_id target_name before after note ip created_at')
                    .sort({ created_at: -1 })
                    .limit(auditLimit)
                    .lean()
                    .catch(() => [])
            ]);

            const roleCounts = {
                total: totalRes?.count || 0,
                admin: adminCountRes?.count || 0,
                vip: vipCountRes?.count || 0,
                user: userCountRes?.count || 0,
                blocked: blockedCountRes?.count || 0
            };

            return {
                role_counts: roleCounts,
                admin_accounts: Array.isArray(adminAccountsRes?.data) ? adminAccountsRes.data : [],
                blocked_accounts: Array.isArray(blockedAccountsRes?.data) ? blockedAccountsRes.data : [],
                admin_audit_logs: Array.isArray(auditLogs) ? auditLogs : []
            };
        }, isForce);

        const rbacMatrix = [
            {
                scope: 'Cổng Quản Trị Hệ Thống',
                detail: 'Truy cập khu vực /aphim-quan-tri-2026 & toàn bộ API quản trị',
                admin: 'full',
                vip: 'none',
                user: 'none',
                guest: 'none'
            },
            {
                scope: 'Quản Lý Tài Khoản & Phân Quyền',
                detail: 'Thay đổi vai trò (Admin/VIP/User), khóa/mở khóa và sửa hồ sơ',
                admin: 'full',
                vip: 'none',
                user: 'none',
                guest: 'none'
            },
            {
                scope: 'Kinh Tế Xu & Giao Dịch VIP',
                detail: 'Duyệt đơn nạp tiền, cấp/hủy VIP, điều chỉnh số dư Xu & Level',
                admin: 'full',
                vip: 'none',
                user: 'none',
                guest: 'none'
            },
            {
                scope: 'Kho Phim, Banner, Trends & Social AI',
                detail: 'Đồng bộ phim, ghim nổi bật, chặn DMCA, thiết kế banner & bài đăng',
                admin: 'full',
                vip: 'none',
                user: 'none',
                guest: 'none'
            },
            {
                scope: 'Kiểm Duyệt Bình Luận Cộng Đồng',
                detail: 'Duyệt, ẩn, xóa bình luận hàng loạt và xử lý nội dung vi phạm',
                admin: 'full',
                vip: 'partial',
                user: 'partial',
                guest: 'none'
            },
            {
                scope: 'Giám Sát An Ninh & Mở Khóa IP',
                detail: 'Xem tường lửa brute-force, mở khóa IP/tài khoản, dọn nhật ký',
                admin: 'full',
                vip: 'none',
                user: 'none',
                guest: 'none'
            },
            {
                scope: 'Đặc Quyền 4K, Không QC & Khung VIP',
                detail: 'Phát chất lượng cao, tắt quảng cáo và trang bị khung/banner VIP',
                admin: 'full',
                vip: 'full',
                user: 'partial',
                guest: 'none'
            },
            {
                scope: 'Xem Phim, Tủ Phim & Tương Tác',
                detail: 'Xem danh mục phim công khai, lưu lịch sử, bình luận & tích XP',
                admin: 'full',
                vip: 'full',
                user: 'full',
                guest: 'partial'
            }
        ];

        const currentAdminProfile = req.admin?.profile || {};
        return res.json({
            success: true,
            current_admin: {
                id: req.admin?.id || currentAdminProfile.id || '',
                name: currentAdminProfile.name || req.admin?.user_metadata?.name || 'Super Admin',
                email: currentAdminProfile.email || req.admin?.email || '',
                role: currentAdminProfile.role || 'admin',
                avatar_url: currentAdminProfile.avatar_url || ''
            },
            role_counts: swr.data.role_counts,
            admin_accounts: swr.data.admin_accounts,
            blocked_accounts: swr.data.blocked_accounts,
            admin_audit_logs: swr.data.admin_audit_logs,
            rbac_matrix: rbacMatrix,
            guardrails: {
                session_ttl_days: 7,
                session_algo: 'HS256',
                auth_cache_seconds: 60,
                max_login_attempts: MAX_LOGIN_ATTEMPTS,
                lockout_minutes: Math.round(LOGIN_LOCKOUT_MS / 60000),
                auto_lock_minutes: 30,
                turnstile_enabled: true
            },
            server_time: new Date().toISOString()
        });
    } catch (err) {
        console.error('[Admin Security RBAC API] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải dữ liệu phân quyền & nhật ký quản trị.' });
    }
});

// ── POST /api/admin/security/unlock — Mở khóa ngay IP hoặc Email bị chặn ──
router.post('/security/unlock', requireAdmin, async (req, res) => {
    try {
        const { target } = req.body || {};
        if (!target) {
            return res.status(400).json({ success: false, message: 'Thiếu thông tin đối tượng cần mở khóa.' });
        }

        resetLoginRateLimit(target);
        invalidateAdminCache('security_logs');
        invalidateAdminCache('security_rbac');

        // Ghi log hành động admin mở khóa (non-blocking)
        const SecurityLog = require('../models/SecurityLog');
        logAuditNonBlocking(SecurityLog, {
            email: req.admin?.email || 'admin@aphim.io.vn',
            action: 'admin_manual_unlock',
            ip_address: req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '',
            user_agent: req.headers['user-agent'] || '',
            status: 'success',
            note: `Super Admin đã chủ động giải phóng khóa cho đối tượng: ${target}`
        });

        return res.json({
            success: true,
            message: `Đã mở khóa thành công cho "${target}"!`
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
});

// ── POST /api/admin/security/clear-logs — Dọn dẹp logs theo tùy chọn bảo mật ──
router.post('/security/clear-logs', requireAdmin, async (req, res) => {
    try {
        const SecurityLog = require('../models/SecurityLog');
        const { mode = '30days' } = req.body || {};
        let filter = {};
        let noteMsg = '';

        if (mode === '24hours') {
            const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
            filter = { created_at: { $lt: oneDayAgo } };
            noteMsg = 'cũ hơn 24 giờ';
        } else if (mode === '7days') {
            const sevenDaysAgo = new Date();
            sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
            filter = { created_at: { $lt: sevenDaysAgo } };
            noteMsg = 'cũ hơn 7 ngày';
        } else if (mode === '30days') {
            const thirtyDaysAgo = new Date();
            thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
            filter = { created_at: { $lt: thirtyDaysAgo } };
            noteMsg = 'cũ hơn 30 ngày';
        } else if (mode === 'success_only') {
            filter = { status: 'success', action: { $in: ['admin_login_success', 'login_success'] } };
            noteMsg = 'các lượt đăng nhập thành công (vẫn giữ lại cảnh báo & xâm nhập)';
        } else if (mode === 'all') {
            filter = {};
            noteMsg = 'toàn bộ lịch sử an ninh';
        } else {
            const defaultDays = new Date();
            defaultDays.setDate(defaultDays.getDate() - 30);
            filter = { created_at: { $lt: defaultDays } };
            noteMsg = 'cũ hơn 30 ngày';
        }

        const result = await SecurityLog.deleteMany(filter);
        invalidateAdminCache('security_logs');

        // Ghi log bảo mật hành động dọn dẹp (non-blocking)
        logAuditNonBlocking(SecurityLog, {
            email: req.admin?.email || 'admin@aphim.io.vn',
            action: 'admin_security_cleanup',
            ip_address: req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '',
            user_agent: req.headers['user-agent'] || '',
            status: 'success',
            note: `Admin thực hiện dọn dẹp ${noteMsg}: đã giải phóng ${result.deletedCount || 0} bản ghi`
        });

        return res.json({
            success: true,
            deletedCount: result.deletedCount || 0,
            message: `Đã dọn dẹp thành công ${result.deletedCount || 0} bản ghi (${noteMsg})!`
        });
    } catch (err) {
        console.error('[Admin Security Clear Logs API] Error:', err);
        return res.status(500).json({ success: false, message: err.message });
    }
});

// ═════════════════════════════════════════════════════════════════════════════
// CHỐNG SPAM ĐĂNG KÝ THEO IP & THIẾT BỊ (REGISTRATION ANTI-SPAM & ABUSE APIs)
// ═════════════════════════════════════════════════════════════════════════════
const PROTECTED_ADMIN_ROLES = new Set(['admin', 'superadmin', 'super_admin']);
const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_REG_ACTION_MODES = new Set(['alert_only', 'soft_limit', 'strict_block']);
const VALID_REG_ALERT_STATUS = new Set(['open', 'resolved', 'dismissed']);
const REG_POLICY_NUMERIC_FIELDS = [
    'max_accounts_per_ip_24h',
    'max_accounts_per_device_24h',
    'alert_threshold_ip',
    'alert_threshold_device',
    'burst_window_minutes',
    'burst_threshold'
];

function getAdminRequestActor(req) {
    const adminId = String(req.admin?.id || req.admin?.profile?.id || '').trim();
    const adminName = String(
        req.admin?.profile?.name || req.admin?.user_metadata?.name || req.admin?.email || 'Admin'
    ).trim();
    const adminEmail = String(req.admin?.profile?.email || req.admin?.email || adminName).trim();
    const ip = String(
        req.headers['cf-connecting-ip']
        || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
        || req.ip
        || ''
    ).trim();
    return { adminId, adminName, adminEmail, ip };
}

function invalidateRegAbuseCaches() {
    invalidateAdminCache('notifications');
    invalidateAdminCache('security_logs');
    invalidateAdminCache('security_rbac');
    invalidateAdminCache('admin_logs');
}

// ── GET /api/admin/security/reg-abuse — Tổng quan KPI, Policy, Blacklist/Whitelist & Danh sách cụm cảnh báo ──
router.get('/security/reg-abuse', requireAdmin, async (req, res) => {
    try {
        const data = await regAntiSpam.getOverviewAndClusters({
            status: req.query.status,
            type: req.query.type,
            risk: req.query.risk,
            search: req.query.search,
            page: req.query.page,
            limit: req.query.limit
        });
        return res.json({ success: true, data });
    } catch (err) {
        console.error('[Admin RegAntiSpam Overview API] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải dữ liệu chống spam đăng ký.' });
    }
});

// ── GET /api/admin/security/reg-abuse/cluster — Kiểm tra chi tiết cụm & hành vi + đồng bộ trạng thái profiles ──
router.get('/security/reg-abuse/cluster', requireAdmin, async (req, res) => {
    try {
        const alertId = String(req.query.alertId || req.query.alert_id || '').trim();
        const type = String(req.query.type || '').trim().toLowerCase();
        const key = String(req.query.key || '').trim();

        if (!alertId && !((type === 'ip' || type === 'device') && key)) {
            return res.status(400).json({
                success: false,
                message: 'Thiếu tham số alertId hoặc cặp type (ip|device) & key hợp lệ.'
            });
        }

        const cluster = await regAntiSpam.inspectCluster({
            alertId: alertId || undefined,
            type: type || undefined,
            key: key || undefined
        });

        if (!cluster) {
            return res.status(404).json({
                success: false,
                message: 'Không tìm thấy cụm tài khoản hoặc cảnh báo yêu cầu.'
            });
        }

        const actor = getAdminRequestActor(req);
        const rawAccounts = Array.isArray(cluster.accounts) ? cluster.accounts : [];

        // Enrich trạng thái tài khoản trực tiếp từ Supabase `profiles` (is_blocked, role, avatar_url, name, email)
        const profileById = new Map();
        const profileByEmail = new Map();
        try {
            const validUuids = Array.from(new Set(
                rawAccounts
                    .map(a => String(a?.user_id || '').trim())
                    .filter(id => UUID_V4_REGEX.test(id))
            ));

            if (validUuids.length > 0) {
                const { data: profsById } = await supabaseAdmin
                    .from('profiles')
                    .select('id, name, email, avatar_url, role, is_blocked, xu, level, created_at')
                    .in('id', validUuids);
                (profsById || []).forEach((p) => {
                    if (p?.id) profileById.set(String(p.id), p);
                    if (p?.email) profileByEmail.set(String(p.email).trim().toLowerCase(), p);
                });
            }

            const missingEmails = Array.from(new Set(
                rawAccounts
                    .filter(a => !profileById.has(String(a?.user_id || '').trim()))
                    .map(a => String(a?.email || '').trim().toLowerCase())
                    .filter(Boolean)
            ));

            if (missingEmails.length > 0) {
                const { data: profsByEmail } = await supabaseAdmin
                    .from('profiles')
                    .select('id, name, email, avatar_url, role, is_blocked, xu, level, created_at')
                    .in('email', missingEmails);
                (profsByEmail || []).forEach((p) => {
                    if (p?.id) profileById.set(String(p.id), p);
                    if (p?.email) profileByEmail.set(String(p.email).trim().toLowerCase(), p);
                });
            }
        } catch (profileErr) {
            console.warn('[Admin RegAntiSpam Cluster] Supabase profile enrichment warn:', profileErr.message);
        }

        let blockedAccountsCount = 0;
        let activeAccountsCount = 0;

        const enrichedAccounts = rawAccounts.map((acc) => {
            const uid = String(acc?.user_id || '').trim();
            const emailKey = String(acc?.email || '').trim().toLowerCase();
            const profile = (uid && profileById.get(uid)) || (emailKey && profileByEmail.get(emailKey)) || null;
            const resolvedId = String(profile?.id || uid || '');
            const resolvedRole = String(profile?.role || 'user').trim();
            const isBlocked = Boolean(profile?.is_blocked);
            const isProtectedAdmin = PROTECTED_ADMIN_ROLES.has(resolvedRole.toLowerCase())
                || (Boolean(actor.adminId) && resolvedId === actor.adminId);

            if (isBlocked) blockedAccountsCount++;
            else activeAccountsCount++;

            return {
                ...acc,
                user_id: resolvedId,
                name: profile?.name || acc?.name || (emailKey ? emailKey.split('@')[0] : 'Thành viên'),
                email: profile?.email || acc?.email || '',
                avatar_url: profile?.avatar_url || '',
                role: resolvedRole,
                is_blocked: isBlocked,
                profile_found: Boolean(profile),
                is_protected_admin: isProtectedAdmin
            };
        });

        return res.json({
            success: true,
            data: {
                ...cluster,
                accounts: enrichedAccounts,
                blocked_accounts_count: blockedAccountsCount,
                active_accounts_count: activeAccountsCount
            }
        });
    } catch (err) {
        console.error('[Admin RegAntiSpam Inspect Cluster API] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi kiểm tra chi tiết cụm tài khoản.' });
    }
});

// ── POST /api/admin/security/reg-abuse/block-ip — Chặn hoặc gỡ chặn IP đăng ký ──
router.post('/security/reg-abuse/block-ip', requireAdmin, async (req, res) => {
    try {
        const { ip, reason = '', unblock = false } = req.body || {};
        const cleanIp = regAntiSpam.normalizeIp(ip);
        if (!cleanIp) {
            return res.status(400).json({ success: false, message: 'Địa chỉ IP không hợp lệ.' });
        }

        const actor = getAdminRequestActor(req);
        const isUnblock = Boolean(unblock);
        const result = await regAntiSpam.setBlockedIp({
            ip: cleanIp,
            reason: String(reason || '').trim(),
            adminEmail: actor.adminEmail,
            unblock: isUnblock
        });

        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: isUnblock ? 'unblock_reg_ip' : 'block_reg_ip',
            target_type: 'security',
            target_id: result.ip,
            target_name: result.ip,
            before: { blocked: isUnblock },
            after: { blocked: !isUnblock, ip: result.ip },
            note: String(reason || '').trim() || (isUnblock ? `Gỡ chặn IP đăng ký ${result.ip}` : `Chặn IP spam đăng ký ${result.ip}`),
            ip: actor.ip
        });

        invalidateRegAbuseCaches();

        return res.json({
            success: true,
            message: isUnblock
                ? `Đã gỡ chặn IP ${result.ip} thành công!`
                : `Đã chặn IP ${result.ip} khỏi đăng ký tài khoản mới!`,
            data: result
        });
    } catch (err) {
        console.error('[Admin RegAntiSpam Block IP API] Error:', err);
        return res.status(500).json({ success: false, message: err.message || 'Lỗi máy chủ khi cập nhật chặn IP.' });
    }
});

// ── POST /api/admin/security/reg-abuse/block-device — Chặn hoặc gỡ chặn Thiết bị ──
router.post('/security/reg-abuse/block-device', requireAdmin, async (req, res) => {
    try {
        const { device_hash, device_id, device_fp, label = '', reason = '', unblock = false } = req.body || {};
        const cleanHash = regAntiSpam.sanitizeDeviceToken(device_hash || device_id || device_fp || '');
        if (!cleanHash) {
            return res.status(400).json({ success: false, message: 'Thiếu mã thiết bị (device_hash) hợp lệ.' });
        }

        const actor = getAdminRequestActor(req);
        const isUnblock = Boolean(unblock);
        const cleanLabel = String(label || '').trim();
        const result = await regAntiSpam.setBlockedDevice({
            device_hash: cleanHash,
            label: cleanLabel,
            reason: String(reason || '').trim(),
            adminEmail: actor.adminEmail,
            unblock: isUnblock
        });

        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: isUnblock ? 'unblock_reg_device' : 'block_reg_device',
            target_type: 'security',
            target_id: result.device_hash,
            target_name: cleanLabel || result.device_hash,
            before: { blocked: isUnblock },
            after: { blocked: !isUnblock, device_hash: result.device_hash, label: cleanLabel },
            note: String(reason || '').trim() || (isUnblock ? `Gỡ chặn thiết bị ${cleanLabel || result.device_hash}` : `Chặn thiết bị spam ${cleanLabel || result.device_hash}`),
            ip: actor.ip
        });

        invalidateRegAbuseCaches();

        return res.json({
            success: true,
            message: isUnblock
                ? 'Đã gỡ chặn thiết bị thành công!'
                : 'Đã chặn thiết bị khỏi đăng ký tài khoản mới!',
            data: result
        });
    } catch (err) {
        console.error('[Admin RegAntiSpam Block Device API] Error:', err);
        return res.status(500).json({ success: false, message: err.message || 'Lỗi máy chủ khi cập nhật chặn thiết bị.' });
    }
});

// ── POST /api/admin/security/reg-abuse/whitelist-ip — Thêm hoặc gỡ IP khỏi Whitelist (WiFi chung) ──
router.post('/security/reg-abuse/whitelist-ip', requireAdmin, async (req, res) => {
    try {
        const { ip, note = '', remove = false } = req.body || {};
        const cleanIp = regAntiSpam.normalizeIp(ip);
        if (!cleanIp) {
            return res.status(400).json({ success: false, message: 'Địa chỉ IP không hợp lệ.' });
        }

        const actor = getAdminRequestActor(req);
        const isRemove = Boolean(remove);
        const cleanNote = String(note || '').trim();
        const result = await regAntiSpam.setWhitelistIp({
            ip: cleanIp,
            note: cleanNote,
            adminEmail: actor.adminEmail,
            remove: isRemove
        });

        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: isRemove ? 'remove_whitelist_reg_ip' : 'whitelist_reg_ip',
            target_type: 'security',
            target_id: result.ip,
            target_name: result.ip,
            before: { whitelisted: isRemove },
            after: { whitelisted: !isRemove, ip: result.ip, note: cleanNote },
            note: cleanNote || (isRemove ? `Gỡ IP ${result.ip} khỏi Whitelist` : `Thêm IP ${result.ip} vào Whitelist`),
            ip: actor.ip
        });

        invalidateRegAbuseCaches();

        return res.json({
            success: true,
            message: isRemove
                ? `Đã gỡ IP ${result.ip} khỏi danh sách tin cậy!`
                : `Đã thêm IP ${result.ip} vào danh sách tin cậy (Whitelist)!`,
            data: result
        });
    } catch (err) {
        console.error('[Admin RegAntiSpam Whitelist IP API] Error:', err);
        return res.status(500).json({ success: false, message: err.message || 'Lỗi máy chủ khi cập nhật Whitelist IP.' });
    }
});

// ── POST /api/admin/security/reg-abuse/bulk-lock-accounts — Khóa/Mở khóa hàng loạt tài khoản clone (bảo vệ tuyệt đối Admin & Self) ──
router.post('/security/reg-abuse/bulk-lock-accounts', requireAdmin, async (req, res) => {
    try {
        const { user_ids, block = true, reason = '', alert_id = null, resolve_alert = true } = req.body || {};
        if (!Array.isArray(user_ids) || user_ids.length === 0) {
            return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất 1 tài khoản để thực hiện.' });
        }

        const actor = getAdminRequestActor(req);
        const shouldBlock = Boolean(block);
        const cleanReason = String(reason || '').trim();

        const requestedIds = Array.from(new Set(
            user_ids.map(x => String(x || '').trim()).filter(Boolean)
        )).slice(0, 200);

        const skippedAdmins = [];
        const skippedSet = new Set();
        const candidateUuids = [];

        for (const uid of requestedIds) {
            if (actor.adminId && uid === actor.adminId) {
                skippedSet.add(uid);
                skippedAdmins.push({
                    id: uid,
                    email: actor.adminEmail,
                    name: actor.adminName,
                    role: String(req.admin?.profile?.role || 'admin'),
                    reason: 'Không thể tự khóa/thay đổi chính tài khoản quản trị đang đăng nhập'
                });
                continue;
            }
            if (UUID_V4_REGEX.test(uid)) {
                candidateUuids.push(uid);
            }
        }

        let fetchedProfiles = [];
        if (candidateUuids.length > 0) {
            const { data: profiles, error: fetchErr } = await supabaseAdmin
                .from('profiles')
                .select('id, name, email, role, is_blocked, avatar_url, xu, level')
                .in('id', candidateUuids);
            if (fetchErr) throw fetchErr;
            fetchedProfiles = Array.isArray(profiles) ? profiles : [];
        }

        const eligibleProfiles = [];
        for (const p of fetchedProfiles) {
            const pid = String(p?.id || '');
            if (!pid) continue;
            const roleLower = String(p?.role || '').trim().toLowerCase();
            if (PROTECTED_ADMIN_ROLES.has(roleLower) || (actor.adminId && pid === actor.adminId)) {
                if (!skippedSet.has(pid)) {
                    skippedSet.add(pid);
                    skippedAdmins.push({
                        id: pid,
                        email: p.email || '',
                        name: p.name || '',
                        role: p.role || 'admin',
                        reason: 'Tài khoản quản trị (admin/superadmin) được bảo vệ nghiêm ngặt'
                    });
                }
                continue;
            }
            eligibleProfiles.push(p);
        }

        if (eligibleProfiles.length === 0) {
            if (skippedAdmins.length > 0) {
                return res.status(403).json({
                    success: false,
                    affectedCount: 0,
                    skippedAdmins,
                    message: 'Từ chối thao tác: không thể khóa tài khoản quản trị (Admin/SuperAdmin) hoặc chính tài khoản của bạn.'
                });
            }
            return res.status(404).json({
                success: false,
                affectedCount: 0,
                skippedAdmins: [],
                message: 'Không tìm thấy tài khoản hợp lệ nào trong hệ thống để cập nhật.'
            });
        }

        const targetIds = eligibleProfiles.map(p => String(p.id));
        const { error: updateErr } = await supabaseAdmin
            .from('profiles')
            .update({ is_blocked: shouldBlock })
            .in('id', targetIds);
        if (updateErr) throw updateErr;

        for (const p of eligibleProfiles) {
            const pid = String(p.id);
            invalidateAdminAuthCache(pid);
            invalidateUserSyncCaches(pid);
            emitAdminUserRealtimeUpdate(
                pid,
                { ...p, is_blocked: shouldBlock },
                null,
                null,
                {
                    type: shouldBlock ? 'account_blocked' : 'account_unblocked',
                    is_blocked: shouldBlock,
                    message: shouldBlock
                        ? 'Tài khoản của bạn đã bị tạm khóa do vi phạm chính sách đăng ký.'
                        : 'Tài khoản của bạn đã được mở khóa.'
                }
            );
        }

        let resolvedAlert = null;
        if (alert_id && resolve_alert !== false) {
            try {
                resolvedAlert = await regAntiSpam.updateAlertStatus(String(alert_id), {
                    status: 'resolved',
                    admin_note: cleanReason || `Đã ${shouldBlock ? 'khóa' : 'mở khóa'} hàng loạt ${targetIds.length} tài khoản`,
                    adminEmail: actor.adminEmail
                });
            } catch (alertErr) {
                console.warn('[Admin RegAntiSpam BulkLock] Optional resolve alert warn:', alertErr.message);
            }
        }

        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: shouldBlock ? 'bulk_block_reg_accounts' : 'bulk_unblock_reg_accounts',
            target_type: 'user',
            target_id: alert_id ? String(alert_id) : targetIds.slice(0, 5).join(','),
            target_name: `${targetIds.length} tài khoản`,
            before: { requested_count: requestedIds.length },
            after: {
                is_blocked: shouldBlock,
                affected_count: targetIds.length,
                affected_ids: targetIds,
                skipped_admin_ids: skippedAdmins.map(s => s.id),
                alert_id: alert_id ? String(alert_id) : null
            },
            note: cleanReason || (shouldBlock
                ? `Khóa hàng loạt ${targetIds.length} tài khoản từ cảnh báo chống spam đăng ký`
                : `Mở khóa hàng loạt ${targetIds.length} tài khoản`),
            ip: actor.ip
        });

        invalidateAdminCache('users');
        invalidateAdminCache('dashboard');
        invalidateRegAbuseCaches();

        return res.json({
            success: true,
            affectedCount: targetIds.length,
            affectedIds: targetIds,
            skippedAdmins,
            alert: resolvedAlert,
            message: shouldBlock
                ? `Đã khóa thành công ${targetIds.length} tài khoản${skippedAdmins.length > 0 ? ` (đã bảo vệ và bỏ qua ${skippedAdmins.length} tài khoản Admin)` : ''}!`
                : `Đã mở khóa thành công ${targetIds.length} tài khoản!`
        });
    } catch (err) {
        console.error('[Admin RegAntiSpam Bulk Lock API] Error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi xử lý hàng loạt tài khoản.' });
    }
});

// ── PUT /api/admin/security/reg-abuse/policy — Cập nhật chính sách chống spam đăng ký ──
router.put('/security/reg-abuse/policy', requireAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const patch = {};

        for (const field of REG_POLICY_NUMERIC_FIELDS) {
            if (body[field] !== undefined && body[field] !== null && body[field] !== '') {
                const rawVal = body[field];
                const parsed = typeof rawVal === 'boolean' ? NaN : Number(rawVal);
                if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
                    return res.status(400).json({
                        success: false,
                        message: `Tham số "${field}" phải là số nguyên trong khoảng 1 đến 100.`
                    });
                }
                patch[field] = parsed;
            }
        }

        if (body.action_mode !== undefined) {
            const mode = String(body.action_mode || '').trim();
            if (!VALID_REG_ACTION_MODES.has(mode)) {
                return res.status(400).json({
                    success: false,
                    message: 'Chế độ action_mode không hợp lệ (chỉ chấp nhận: alert_only, soft_limit, strict_block).'
                });
            }
            patch.action_mode = mode;
        }

        if (Object.keys(patch).length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Không có tham số chính sách nào được cung cấp để cập nhật.'
            });
        }

        const actor = getAdminRequestActor(req);
        const beforeState = await regAntiSpam.getPolicyDoc().catch(() => null);
        const updated = await regAntiSpam.updatePolicy(patch, actor.adminEmail);

        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: 'update_reg_antispam_policy',
            target_type: 'setting',
            target_id: 'reg_antispam_policy',
            target_name: 'Chính sách chống spam đăng ký',
            before: beforeState?.policy || {},
            after: updated?.policy || {},
            note: `Cập nhật chính sách chống spam ĐK (chế độ: ${updated?.policy?.action_mode || patch.action_mode || ''})`,
            ip: actor.ip
        });

        invalidateRegAbuseCaches();

        return res.json({
            success: true,
            message: 'Đã lưu chính sách chống spam đăng ký thành công!',
            data: updated
        });
    } catch (err) {
        console.error('[Admin RegAntiSpam Update Policy API] Error:', err);
        return res.status(500).json({ success: false, message: err.message || 'Lỗi máy chủ khi cập nhật chính sách.' });
    }
});

// ── PUT /api/admin/security/reg-abuse/alerts/:id — Cập nhật trạng thái & ghi chú cảnh báo ──
router.put('/security/reg-abuse/alerts/:id', requireAdmin, async (req, res) => {
    try {
        const alertId = String(req.params.id || '').trim();
        const { status, admin_note } = req.body || {};

        if (!alertId) {
            return res.status(400).json({ success: false, message: 'Thiếu ID cảnh báo.' });
        }
        if (status === undefined && admin_note === undefined) {
            return res.status(400).json({ success: false, message: 'Vui lòng cung cấp trạng thái (status) hoặc ghi chú (admin_note).' });
        }
        if (status !== undefined && !VALID_REG_ALERT_STATUS.has(String(status).trim())) {
            return res.status(400).json({
                success: false,
                message: 'Trạng thái cảnh báo không hợp lệ (chỉ chấp nhận: open, resolved, dismissed).'
            });
        }

        const actor = getAdminRequestActor(req);
        const updated = await regAntiSpam.updateAlertStatus(alertId, {
            status: status !== undefined ? String(status).trim() : undefined,
            admin_note: admin_note !== undefined ? String(admin_note) : undefined,
            adminEmail: actor.adminEmail
        });

        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: 'update_reg_abuse_alert',
            target_type: 'security',
            target_id: alertId,
            target_name: updated?.ip || updated?.device_label || updated?.cluster_key || alertId,
            after: { status: updated?.status, admin_note: updated?.admin_note || '' },
            note: String(admin_note || '').trim() || `Cập nhật trạng thái cảnh báo sang "${updated?.status || status}"`,
            ip: actor.ip
        });

        invalidateRegAbuseCaches();

        return res.json({
            success: true,
            message: updated?.status === 'resolved'
                ? 'Đã đánh dấu cảnh báo là Đã xử lý!'
                : (updated?.status === 'dismissed' ? 'Đã bỏ qua cảnh báo!' : 'Đã cập nhật cảnh báo thành công!'),
            data: updated
        });
    } catch (err) {
        const msg = err?.message || 'Lỗi máy chủ khi cập nhật cảnh báo.';
        if (msg.includes('Không tìm thấy')) {
            return res.status(404).json({ success: false, message: msg });
        }
        if (msg.includes('không hợp lệ')) {
            return res.status(400).json({ success: false, message: msg });
        }
        console.error('[Admin RegAntiSpam Update Alert API] Error:', err);
        return res.status(500).json({ success: false, message: msg });
    }
});

// ── GET /api/admin/coin-ledger — Sổ cái Xu / XP / VIP bất biến ────────────────
router.get('/coin-ledger', requireAdmin, async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
        const q = String(req.query.q || '').trim().slice(0, 120);
        const source = String(req.query.source || '').trim();
        const direction = String(req.query.direction || '').trim().toLowerCase();
        const userId = String(req.query.user_id || '').trim();
        const from = String(req.query.from || '').trim();
        const to = String(req.query.to || '').trim();

        const filter = {};
        if (userId) filter.user_id = userId;
        if (source) {
            if (!COIN_LEDGER_SOURCE_SET.has(source)) {
                return res.status(400).json({
                    success: false,
                    message: 'Nguồn biến động (source) không hợp lệ.'
                });
            }
            filter.source = source;
        }
        if (direction === 'in') {
            filter.delta_xu = { $gt: 0 };
        } else if (direction === 'out') {
            filter.delta_xu = { $lt: 0 };
        }

        if (from || to) {
            const dateRange = {};
            if (from) {
                const fromIso = /^\d{4}-\d{2}-\d{2}$/.test(from)
                    ? `${from}T00:00:00.000+07:00`
                    : from;
                const fromDate = new Date(fromIso);
                if (!Number.isNaN(fromDate.getTime())) dateRange.$gte = fromDate;
            }
            if (to) {
                const toIso = /^\d{4}-\d{2}-\d{2}$/.test(to)
                    ? `${to}T23:59:59.999+07:00`
                    : to;
                const toDate = new Date(toIso);
                if (!Number.isNaN(toDate.getTime())) {
                    dateRange.$lte = toDate;
                }
            }
            if (Object.keys(dateRange).length > 0) filter.created_at = dateRange;
        }

        if (q) {
            const safeRegex = new RegExp(escapeRegexSafe(q), 'i');
            filter.$or = [
                { user_name: safeRegex },
                { user_email: safeRegex },
                { user_id: safeRegex },
                { reason: safeRegex },
                { actor_name: safeRegex },
                { season_key: safeRegex }
            ];
        }

        const skip = (page - 1) * limit;
        const kpiCacheKey = JSON.stringify({ source, direction, user_id: userId, from, to, q });
        const nowTs = Date.now();
        const cachedKpiEntry = _coinLedgerKpiCache.get(kpiCacheKey);
        const hasFreshKpi = Boolean(cachedKpiEntry && nowTs < cachedKpiEntry.expiresAt);

        let aggregateOk = false;
        const kpiPromise = hasFreshKpi
            ? Promise.resolve(null)
            : CoinLedger.aggregate([
                { $match: filter },
                {
                    $group: {
                        _id: null,
                        totalGrantedXu: { $sum: { $cond: [{ $gt: ['$delta_xu', 0] }, '$delta_xu', 0] } },
                        totalDeductedXu: { $sum: { $cond: [{ $lt: ['$delta_xu', 0] }, { $abs: '$delta_xu' }, 0] } },
                        totalEntries: { $sum: 1 },
                        totalChampionsPaid: {
                            $sum: {
                                $cond: [{ $in: ['$source', ['leaderboard_weekly', 'leaderboard_monthly']] }, 1, 0]
                            }
                        }
                    }
                }
            ]).then((rows) => {
                aggregateOk = true;
                return rows;
            }).catch(() => []);

        const [items, total, kpiRows] = await Promise.all([
            CoinLedger.find(filter)
                .sort({ created_at: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            CoinLedger.countDocuments(filter),
            kpiPromise
        ]);

        let kpiPayload;
        if (hasFreshKpi) {
            kpiPayload = cachedKpiEntry.kpi;
        } else {
            const kpiDoc = (Array.isArray(kpiRows) && kpiRows[0]) ? kpiRows[0] : {};
            kpiPayload = {
                totalGrantedXu: Number(kpiDoc.totalGrantedXu) || 0,
                totalDeductedXu: Number(kpiDoc.totalDeductedXu) || 0,
                totalEntries: Number(kpiDoc.totalEntries) || 0,
                totalChampionsPaid: Number(kpiDoc.totalChampionsPaid) || 0
            };
            if (aggregateOk) {
                if (_coinLedgerKpiCache.size >= MAX_COIN_LEDGER_KPI_CACHE_ENTRIES && !_coinLedgerKpiCache.has(kpiCacheKey)) {
                    const oldestKey = _coinLedgerKpiCache.keys().next().value;
                    if (oldestKey !== undefined) _coinLedgerKpiCache.delete(oldestKey);
                }
                _coinLedgerKpiCache.set(kpiCacheKey, {
                    kpi: kpiPayload,
                    expiresAt: Date.now() + COIN_LEDGER_KPI_CACHE_TTL_MS
                });
            }
        }

        return res.json({
            success: true,
            data: items,
            kpi: kpiPayload,
            pagination: {
                page,
                limit,
                total,
                pages: Math.max(1, Math.ceil(total / limit))
            }
        });
    } catch (err) {
        console.error('[Admin CoinLedger] GET error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải sổ cái Xu.' });
    }
});

// ── GET /api/admin/leaderboard — Bảng xếp hạng thật & lịch sử trao thưởng ─────
router.get('/leaderboard', requireAdmin, async (req, res) => {
    try {
        const rawTimeframe = String(req.query.timeframe || 'weekly').trim().toLowerCase();
        const timeframe = ['weekly', 'monthly', 'all'].includes(rawTimeframe) ? rawTimeframe : 'weekly';
        const rawSeasonKey = String(req.query.season_key || '').trim();
        const defaultSeasonKey = timeframe === 'weekly'
            ? getVietnamWeekKey()
            : timeframe === 'monthly'
                ? getVietnamMonthKey()
                : 'all';
        const seasonKey = (timeframe !== 'all' && SEASON_KEY_REGEX.test(rawSeasonKey))
            ? rawSeasonKey
            : defaultSeasonKey;
        const rewardConfig = timeframe === 'weekly'
            ? LEADERBOARD_REWARDS.weekly
            : timeframe === 'monthly'
                ? LEADERBOARD_REWARDS.monthly
                : null;

        const { data: baseProfiles, error: profErr } = await supabaseAdmin
            .from('profiles')
            .select('id, name, email, avatar_url, role, xu, xp, level, equipped_frame')
            .neq('role', 'admin')
            .order('xp', { ascending: false })
            .limit(100);

        if (profErr) throw profErr;

        const users = (baseProfiles || []).filter(p => String(p.role || '').toLowerCase() !== 'admin');
        const userIdSet = new Set(users.map(u => u.id));

        if (timeframe === 'weekly') {
            const topWeekly = await Gamification.find({ week_key: seasonKey, xp_weekly: { $gt: 0 } })
                .select('user_id')
                .sort({ xp_weekly: -1 })
                .limit(50)
                .lean()
                .catch(() => []);
            const missingIds = topWeekly.map(g => g.user_id).filter(uid => uid && !userIdSet.has(uid));
            if (missingIds.length > 0) {
                const { data: extraProfs } = await supabaseAdmin
                    .from('profiles')
                    .select('id, name, email, avatar_url, role, xu, xp, level, equipped_frame')
                    .in('id', missingIds);
                for (const ep of (extraProfs || [])) {
                    if (ep && String(ep.role || '').toLowerCase() !== 'admin' && !userIdSet.has(ep.id)) {
                        users.push(ep);
                        userIdSet.add(ep.id);
                    }
                }
            }
        } else if (timeframe === 'monthly') {
            const topMonthly = await Gamification.find({ month_key: seasonKey, xp_monthly: { $gt: 0 } })
                .select('user_id')
                .sort({ xp_monthly: -1 })
                .limit(50)
                .lean()
                .catch(() => []);
            const missingIds = topMonthly.map(g => g.user_id).filter(uid => uid && !userIdSet.has(uid));
            if (missingIds.length > 0) {
                const { data: extraProfs } = await supabaseAdmin
                    .from('profiles')
                    .select('id, name, email, avatar_url, role, xu, xp, level, equipped_frame')
                    .in('id', missingIds);
                for (const ep of (extraProfs || [])) {
                    if (ep && String(ep.role || '').toLowerCase() !== 'admin' && !userIdSet.has(ep.id)) {
                        users.push(ep);
                        userIdSet.add(ep.id);
                    }
                }
            }
        }

        const candidateIds = users.map(u => u.id);
        const WatchHistory = require('../models/WatchHistory');

        const [gamifs, histories, seasonAwards, awardedHistory] = await Promise.all([
            candidateIds.length > 0
                ? Gamification.find({ user_id: { $in: candidateIds } })
                    .select('user_id xu xp xp_weekly week_key xp_monthly month_key level streak_current gender')
                    .lean()
                    .catch(() => [])
                : Promise.resolve([]),
            candidateIds.length > 0
                ? WatchHistory.find({ user_id: { $in: candidateIds } })
                    .select('user_id history.progress_seconds')
                    .lean()
                    .catch(() => [])
                : Promise.resolve([]),
            rewardConfig
                ? CoinLedger.find({ season_key: seasonKey, source: rewardConfig.source }).lean().catch(() => [])
                : Promise.resolve([]),
            CoinLedger.find({ source: { $in: ['leaderboard_weekly', 'leaderboard_monthly'] } })
                .sort({ created_at: -1 })
                .limit(30)
                .lean()
                .catch(() => [])
        ]);

        const gamifMap = new Map();
        (gamifs || []).forEach(g => gamifMap.set(g.user_id, g));

        const historyMap = new Map();
        (histories || []).forEach(h => {
            let totalSeconds = 0;
            (h.history || []).forEach(item => {
                totalSeconds += (Number(item?.progress_seconds) || 0);
            });
            historyMap.set(h.user_id, Math.round(totalSeconds / 3600));
        });

        const awardByUserMap = new Map();
        const awardByRankMap = new Map();
        (seasonAwards || []).forEach(aw => {
            if (aw?.user_id) awardByUserMap.set(aw.user_id, aw);
            if (aw?.rank !== undefined && aw?.rank !== null) {
                awardByRankMap.set(Number(aw.rank), aw);
            }
        });

        const list = users.map(p => {
            const g = gamifMap.get(p.id) || {};
            const xpTotal = (g.xp !== undefined && g.xp !== null) ? Math.max(g.xp, p.xp || 0) : (p.xp || 0);
            const weeklyXp = g.week_key === seasonKey ? (Number(g.xp_weekly) || 0) : 0;
            const monthlyXp = g.month_key === seasonKey ? (Number(g.xp_monthly) || 0) : 0;
            const xp = timeframe === 'weekly'
                ? weeklyXp
                : timeframe === 'monthly'
                    ? monthlyXp
                    : xpTotal;
            const hours = historyMap.get(p.id) ?? 0;
            const computedLevel = calcAdminLevel(xpTotal);
            const level = Math.max(Number(p.level) || 1, Number(g.level) || 1, computedLevel);
            const rankTitle = calcAdminRank(level);
            const streak = Number(g.streak_current) || 0;
            const xu = (typeof g.xu === 'number') ? g.xu : (Number(p.xu) || 0);
            const name = p.name || 'Thành viên APhim';
            const rawAva = p.avatar_url || '';
            const avatar = (rawAva && !isLegacyDicebearUrl(rawAva))
                ? rawAva
                : pickDefaultAnimeAvatar(p.id || name, g.gender || '');
            const awardDoc = awardByUserMap.get(p.id) || null;

            return {
                id: p.id,
                name,
                email: p.email || '',
                avatar,
                xp,
                xpTotal,
                hours,
                level,
                rankTitle,
                streak,
                xu,
                awarded: Boolean(awardDoc),
                awardedInfo: awardDoc
                    ? {
                        _id: awardDoc._id,
                        rank: awardDoc.rank,
                        delta_xu: awardDoc.delta_xu,
                        vip_days: awardDoc.vip_days,
                        season_key: awardDoc.season_key,
                        actor_name: awardDoc.actor_name,
                        reason: awardDoc.reason,
                        created_at: awardDoc.created_at
                    }
                    : null
            };
        });

        list.sort((a, b) => (b.xp - a.xp) || (b.xpTotal - a.xpTotal));
        const items = list.slice(0, 20).map((item, idx) => {
            const position = idx + 1;
            const rankAwardDoc = awardByRankMap.get(position) || null;
            return {
                position,
                ...item,
                rankAwarded: Boolean(rankAwardDoc)
            };
        });
        const awardedRanks = Array.from(awardByRankMap.keys()).filter(r => Number.isFinite(r)).sort((a, b) => a - b);

        const hasSeasonalData = timeframe === 'all'
            ? items.length > 0
            : list.some(item => item.xp > 0);

        return res.json({
            success: true,
            data: {
                timeframe,
                seasonKey,
                rewardConfig,
                hasSeasonalData,
                awardedRanks,
                items,
                awardedHistory
            }
        });
    } catch (err) {
        console.error('[Admin Leaderboard] GET error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải bảng xếp hạng.' });
    }
});

// ── POST /api/admin/leaderboard/award — Trao thưởng BXH chống trùng tuyệt đối ──
router.post('/leaderboard/award', requireAdmin, async (req, res) => {
    try {
        const {
            timeframe,
            season_key,
            user_id,
            rank = 1,
            xu_amount,
            vip_days,
            note = ''
        } = req.body || {};

        const cleanTimeframe = String(timeframe || '').trim().toLowerCase();
        if (cleanTimeframe !== 'weekly' && cleanTimeframe !== 'monthly') {
            return res.status(400).json({
                success: false,
                message: 'Timeframe không hợp lệ (chỉ chấp nhận weekly hoặc monthly).'
            });
        }

        const rewardConfig = LEADERBOARD_REWARDS[cleanTimeframe];
        const cleanSeasonKey = String(season_key || '').trim() || (
            cleanTimeframe === 'weekly' ? getVietnamWeekKey() : getVietnamMonthKey()
        );
        if (!SEASON_KEY_REGEX.test(cleanSeasonKey)) {
            return res.status(400).json({
                success: false,
                message: 'season_key không hợp lệ (định dạng chuẩn: YYYY-Www hoặc YYYY-MM).'
            });
        }

        const targetUserId = String(user_id || '').trim();
        if (!targetUserId) {
            return res.status(400).json({ success: false, message: 'Thiếu user_id người nhận thưởng.' });
        }

        const parsedRank = Number(rank);
        if (!Number.isInteger(parsedRank) || ![1, 2, 3].includes(parsedRank)) {
            return res.status(400).json({ success: false, message: 'Hạng trao thưởng chỉ chấp nhận 1, 2 hoặc 3.' });
        }

        const parsedXu = (xu_amount === undefined || xu_amount === null || xu_amount === '')
            ? rewardConfig.xu
            : Number(xu_amount);
        if (!Number.isInteger(parsedXu) || parsedXu < 0 || parsedXu > 50000) {
            return res.status(400).json({ success: false, message: 'xu_amount phải là số nguyên từ 0 đến 50000.' });
        }

        const parsedVipDays = (vip_days === undefined || vip_days === null || vip_days === '')
            ? rewardConfig.vipDays
            : Number(vip_days);
        if (!Number.isInteger(parsedVipDays) || parsedVipDays < 0 || parsedVipDays > 365) {
            return res.status(400).json({ success: false, message: 'vip_days phải là số nguyên từ 0 đến 365.' });
        }

        const cleanNote = String(note || '').trim().slice(0, 300);
        const actor = getAdminRequestActor(req);

        // Chốt chống trùng bước 1: kiểm tra CẢ (season_key, source, rank) VÀ (season_key, source, user_id)
        const existingAward = await CoinLedger.findOne({
            season_key: cleanSeasonKey,
            source: rewardConfig.source,
            $or: [{ rank: parsedRank }, { user_id: targetUserId }]
        }).lean();
        if (existingAward) {
            return res.status(409).json({
                success: false,
                message: 'Hạng hoặc thành viên này đã được trao thưởng trong mùa này.'
            });
        }

        const [{ data: profile }, existingGamif] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', targetUserId).maybeSingle(),
            Gamification.findOne({ user_id: targetUserId }).lean().catch(() => null)
        ]);
        if (!profile) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ thành viên nhận thưởng.' });
        }

        const balanceBefore = (existingGamif && typeof existingGamif.xu === 'number')
            ? existingGamif.xu
            : (Number(profile.xu) || 0);
        const expectedBalanceAfter = balanceBefore + parsedXu;
        const awardReason = cleanNote || `Trao thưởng ${rewardConfig.label} Hạng #${parsedRank} (${cleanSeasonKey})`;

        // Khóa nguyên tử bằng unique index: ghi sổ cái TRƯỚC khi cộng Xu / cấp VIP
        const ledgerResult = await recordCoinLedgerEntry({
            user_id: targetUserId,
            user_name: profile.name || '',
            user_email: profile.email || '',
            source: rewardConfig.source,
            delta_xu: parsedXu,
            delta_xp: 0,
            vip_days: parsedVipDays,
            balance_before: balanceBefore,
            balance_after: expectedBalanceAfter,
            season_key: cleanSeasonKey,
            rank: parsedRank,
            reason: awardReason,
            actor_type: 'admin',
            actor_id: actor.adminId,
            actor_name: actor.adminName,
            metadata: {
                timeframe: cleanTimeframe,
                label: rewardConfig.label,
                note: cleanNote
            }
        });

        if (!ledgerResult.ok) {
            if (ledgerResult.duplicate) {
                return res.status(409).json({
                    success: false,
                    message: 'Hạng hoặc thành viên này đã được trao thưởng trong mùa này.'
                });
            }
            return res.status(500).json({
                success: false,
                message: 'Không thể khởi tạo bút toán sổ cái trao thưởng.'
            });
        }

        const ledgerDoc = ledgerResult.doc;
        const nowIso = new Date().toISOString();
        const previousProfileXu = Number(profile.xu) || 0;
        const previousProfileRole = profile.role || 'user';
        let updatedGamif = existingGamif;
        let actualBalanceBefore = balanceBefore;
        let newXu = balanceBefore;
        let vipExpiresIso = null;
        let resolvedRole = previousProfileRole;
        let gamifIncremented = false;
        let profileUpdated = false;

        try {
            if (parsedXu > 0) {
                updatedGamif = await Gamification.findOneAndUpdate(
                    { user_id: targetUserId },
                    {
                        $inc: { xu: parsedXu, xu_lifetime: parsedXu },
                        $set: { updated_at: new Date(nowIso) }
                    },
                    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true }
                ).lean();
                gamifIncremented = true;
                if (updatedGamif && typeof updatedGamif.xu === 'number') {
                    newXu = updatedGamif.xu;
                    actualBalanceBefore = newXu - parsedXu;
                } else {
                    newXu = expectedBalanceAfter;
                }

                // Đồng bộ lại balance_before / balance_after thực tế từ doc $inc trả về
                await CoinLedger.updateOne(
                    { _id: ledgerDoc._id },
                    { $set: { balance_before: actualBalanceBefore, balance_after: newXu } }
                ).catch(() => {});
                if (ledgerDoc && typeof ledgerDoc === 'object') {
                    ledgerDoc.balance_before = actualBalanceBefore;
                    ledgerDoc.balance_after = newXu;
                }
            }

            const { error: profUpdateErr } = await supabaseAdmin
                .from('profiles')
                .update({ xu: newXu, updated_at: nowIso })
                .eq('id', targetUserId);
            if (profUpdateErr) throw profUpdateErr;
            profileUpdated = true;

            if (parsedVipDays > 0) {
                const vipResult = await grantOrExtendVip(supabaseAdmin, {
                    userId: targetUserId,
                    plan: 'PREMIUM',
                    days: parsedVipDays,
                    paymentRef: `LEADERBOARD_${cleanTimeframe.toUpperCase()}_${cleanSeasonKey}_R${parsedRank}_${Date.now()}`,
                    preserveRoles: ['admin', 'mod'],
                    currentRole: previousProfileRole
                });
                if (!vipResult || !vipResult.ok) {
                    throw new Error(vipResult?.error || 'Không thể cấp hoặc gia hạn VIP cho quán quân.');
                }
                vipExpiresIso = vipResult.expiresAtIso || new Date(vipResult.expiresAt).toISOString();
                if (vipResult.roleUpdated) resolvedRole = 'vip';
            }
        } catch (mutationErr) {
            if (gamifIncremented && parsedXu > 0) {
                await Gamification.updateOne(
                    { user_id: targetUserId },
                    { $inc: { xu: -parsedXu, xu_lifetime: -parsedXu } }
                ).catch(() => {});
            }
            if (profileUpdated) {
                await supabaseAdmin
                    .from('profiles')
                    .update({
                        xu: previousProfileXu,
                        role: previousProfileRole,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', targetUserId)
                    .catch(() => {});
            }
            await CoinLedger.deleteOne({ _id: ledgerDoc._id }).catch(() => {});
            throw mutationErr;
        }

        invalidateAdminAuthCache(targetUserId);
        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('transactions');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(targetUserId);
        safeInvalidatePaymentCache();

        logAuditNonBlocking(AdminLog, {
            admin_id: actor.adminId,
            admin_name: actor.adminName,
            action: 'leaderboard_award',
            target_type: 'user',
            target_id: targetUserId,
            target_name: profile.name || '',
            before: { xu: actualBalanceBefore, role: previousProfileRole },
            after: {
                xu: newXu,
                role: resolvedRole,
                delta_xu: parsedXu,
                vip_days: parsedVipDays,
                vip_expires: vipExpiresIso,
                timeframe: cleanTimeframe,
                season_key: cleanSeasonKey,
                rank: parsedRank
            },
            note: awardReason,
            ip: actor.ip
        });

        emitAdminUserRealtimeUpdate(
            targetUserId,
            { ...profile, xu: newXu, role: resolvedRole },
            updatedGamif,
            null,
            {
                type: 'leaderboard_award',
                xu: newXu,
                coins: newXu,
                coinDiff: parsedXu,
                role: resolvedRole,
                ...(vipExpiresIso ? { vip_expires: vipExpiresIso } : {}),
                message: `Chúc mừng! Bạn đã nhận thưởng ${rewardConfig.label} Hạng #${parsedRank} (${cleanSeasonKey}): +${parsedXu} Xu${parsedVipDays > 0 ? ` và +${parsedVipDays} ngày VIP` : ''}!`
            }
        );

        try {
            const UserNotification = require('../models/UserNotification');
            const rewardParts = [];
            if (parsedXu > 0) rewardParts.push(`+${parsedXu.toLocaleString('vi-VN')} Xu`);
            if (parsedVipDays > 0) rewardParts.push(`+${parsedVipDays} ngày VIP`);
            const rewardText = rewardParts.join(' & ') || 'vinh danh bảng xếp hạng';
            const newNotif = {
                id: `lb_award_${cleanSeasonKey}_${parsedRank}_${Date.now()}`,
                title: `Vinh Danh ${rewardConfig.label} • Hạng #${parsedRank}`,
                message: `Ban Quản Trị đã trao thưởng ${rewardText} cho thành tích Hạng #${parsedRank} mùa ${cleanSeasonKey}.`,
                detail: `${awardReason}${vipExpiresIso ? ` • Hạn VIP mới: ${new Date(vipExpiresIso).toLocaleDateString('vi-VN')}` : ''}`,
                type: 'reward',
                badge_label: `Hạng #${parsedRank}`,
                amount: parsedXu,
                cta_label: 'Xem bảng xếp hạng',
                link: '/profile?tab=leaderboard',
                createdAt: nowIso,
                read: false,
                isRead: false
            };
            const io = req.app.get('io');
            UserNotification.findOneAndUpdate(
                { user_id: targetUserId },
                { $push: { notifications: { $each: [newNotif], $position: 0, $slice: 100 } } },
                { upsert: true }
            ).then(() => {
                if (io) io.to(`user:${targetUserId}`).emit('NEW_NOTIFICATION', newNotif);
            }).catch((nErr) => {
                console.warn('[Admin Leaderboard Award] UserNotification error:', nErr.message);
            });
        } catch (_) {}

        return res.json({
            success: true,
            message: `Đã trao thưởng Hạng #${parsedRank} (${rewardConfig.label} • ${cleanSeasonKey}) cho ${profile.name || 'thành viên'}!`,
            data: {
                ledgerEntry: ledgerDoc,
                new_xu: newXu,
                vip_expires: vipExpiresIso
            }
        });
    } catch (err) {
        console.error('[Admin Leaderboard Award] POST error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi trao thưởng bảng xếp hạng.' });
    }
});

router.invalidateAdminCache = invalidateAdminCache;
module.exports = router;
module.exports.invalidateAdminCache = invalidateAdminCache;

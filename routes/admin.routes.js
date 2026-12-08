/**
 * routes/admin.routes.js
 * Admin: Dashboard KPI thật, Quản lý Users, Logs
 */
const express = require('express');
const router  = express.Router();
const crypto  = require('crypto');
const axios   = require('axios');
const {
    requireAdmin,
    signAdminSessionToken,
    verifyAdminSessionToken,
    invalidateAdminAuthCache,
    extractCookieValue
} = require('../middleware/adminAuth.middleware');
const { supabase, supabaseAdmin, createStatelessSupabaseClient } = require('../lib/supabase');
const { isBase64ImageDataUrl, uploadAvatarIfBase64 } = require('../lib/avatarStorage');
const Gamification = require('../models/Gamification');
const AdminLog     = require('../models/AdminLog');
const framesMap    = require('../public/js/admin/frames-map.json');
const trendsControl = require('../lib/trendsControl');
const customStreams = require('../lib/customStreams');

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
const ALLOWED_DASHBOARD_RANGES = new Set(['7d', '30d', 'month', 'year']);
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
    if (!pattern) {
        adminServerCache.clear();
        adminSwrInFlight.clear();
        backgroundRefreshInProgress.clear();
    } else {
        for (const k of adminServerCache.keys()) {
            if (k.includes(pattern)) adminServerCache.delete(k);
        }
        for (const k of adminSwrInFlight.keys()) {
            if (k.includes(pattern)) adminSwrInFlight.delete(k);
        }
        for (const k of backgroundRefreshInProgress.keys()) {
            if (k.includes(pattern)) backgroundRefreshInProgress.delete(k);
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
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    let startDate = new Date();
    if (timeRange === '30d') {
        startDate.setDate(startDate.getDate() - 30);
    } else if (timeRange === 'month') {
        startDate = new Date(startDate.getFullYear(), startDate.getMonth() - 11, 1);
    } else if (timeRange === 'year') {
        startDate = new Date(startDate.getFullYear() - 3, 0, 1);
    } else {
        startDate.setDate(startDate.getDate() - 7);
    }
    startDate.setHours(0, 0, 0, 0);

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

    // Parallel optimized queries with timeout safety
    const [
        totalUsersRes,
        vipActiveRes,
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
        safeSupabase(supabaseAdmin.from('profiles').select('*', { count: 'exact', head: true }), { count: 0 }),
        safeSupabase(supabaseAdmin.from('vip_subscriptions').select('*', { count: 'exact', head: true }).eq('status', 'active').gt('expires_at', new Date().toISOString()), { count: 0 }),
        safeSupabase(supabaseAdmin.from('transactions').select('amount_vnd, created_at').eq('status', 'confirmed').gt('amount_vnd', 0), { data: [] }),
        safeSupabase(supabaseAdmin.from('profiles').select('xu').limit(2000), { data: [] }),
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
    const vipActive = vipActiveRes?.count || 0;
    const revenue = revenueRes?.data || [];
    const totalRevenue = revenue.reduce((sum, t) => sum + (t.amount_vnd || 0), 0);
    const totalXu = (xuDataRes?.data || []).reduce((sum, p) => sum + (p.xu || 0), 0);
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

    if (timeRange === 'year') {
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
    const systemMetrics = {
        uptime_seconds: Math.floor(process.uptime()),
        heap_used_mb: Math.round(mem.heapUsed / 1024 / 1024),
        heap_total_mb: Math.round(mem.heapTotal / 1024 / 1024),
        rss_mb: Math.round(mem.rss / 1024 / 1024),
        node_version: process.version,
        supabase_status: 'Connected',
        mongodb_status: 'Connected',
        api_status: 'Hoạt động ổn định'
    };

    return {
        kpi: {
            total_users:       totalUsers,
            vip_active:        vipActive,
            total_revenue:     totalRevenue,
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

        const token = data.session.access_token;
        const adminPayload = {
            id: data.user.id,
            email: data.user.email,
            name: profile.name || 'Super Admin',
            role: profile.role,
            avatar_url: profile.avatar_url || ''
        };

        // Ghi cookie phiên đăng nhập an toàn (SameSite=Lax, hỗ trợ cả client guard và server auth)
        const isSecureReq = process.env.NODE_ENV === 'production' || req.secure || req.headers['x-forwarded-proto'] === 'https';
        if (token && token.length < 3800) {
            res.cookie('aphim_admin_token', token, {
                path: '/',
                maxAge: 7 * 24 * 60 * 60 * 1000,
                httpOnly: false,
                sameSite: 'Lax',
                secure: isSecureReq
            });
        }
        try {
            const signedSession = signAdminSessionToken({ id: data.user.id, email: data.user.email });
            res.cookie('aphim_admin_session', signedSession, {
                path: '/',
                maxAge: 7 * 24 * 60 * 60 * 1000,
                httpOnly: true,
                sameSite: 'Lax',
                secure: isSecureReq
            });
        } catch (_) {}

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

    res.clearCookie('aphim_admin_token', { path: '/' });
    res.clearCookie('aphim_admin_session', { path: '/' });
    res.clearCookie('cinestream_admin_token', { path: '/' });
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

            // Streak in-memory filter if specified
            let finalUsers = users || [];
            if (streak === '7') {
                finalUsers = finalUsers.filter(u => (u.streak_current || 0) >= 7);
            } else if (streak === '3') {
                finalUsers = finalUsers.filter(u => (u.streak_current || 0) >= 3 && (u.streak_current || 0) < 7);
            } else if (streak === '0') {
                finalUsers = finalUsers.filter(u => (u.streak_current || 0) === 0);
            }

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

router.get('/users/:id/details', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;

        // ⚡ Parallelize all 5 independent reads into 1 RTT via Promise.all
        const [
            profileRes,
            authUserRes,
            gamif,
            vipSubsRes,
            txsRes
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
                .then(r => r, () => ({ data: [] }))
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

        // Chạy đồng bộ owned_items ngoài luồng đồng bộ GET để không gây N+1 write waterfall
        if (profile.owned_items.length > 0) {
            syncOwnedItemsTransactionsAsync(id, profile.owned_items, txs);
        }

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
            stats: {
                total_spent_vnd: totalVndSpent,
                total_xu_spent: totalXuSpent,
                total_xu_earned: totalXuEarned,
                transactions_count: txs.length,
                confirmed_count: countConfirmed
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

        await supabaseAdmin.from('profiles').update({ is_blocked: !!blocked }).eq('id', id);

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

// ── POST /api/admin/users/:id/adjust-xu — Điều chỉnh Xu ──────────────────────
router.post('/users/:id/adjust-xu', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { amount, reason = '' } = req.body; // amount có thể âm
        const parsedAmount = parseInt(amount, 10);
        if (Number.isNaN(parsedAmount)) {
            return res.status(400).json({ success: false, message: 'Số lượng Xu không hợp lệ.' });
        }

        const [{ data: profile }, existingGamif] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).single(),
            Gamification.findOne({ user_id: id }).lean().catch(() => null)
        ]);
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });

        const baseXu = (existingGamif && typeof existingGamif.xu === 'number')
            ? existingGamif.xu
            : (profile.xu || 0);
        const newXu = Math.max(0, baseXu + parsedAmount);

        const [, updatedGamif] = await Promise.all([
            supabaseAdmin.from('profiles').update({ xu: newXu }).eq('id', id),
            Gamification.findOneAndUpdate(
                { user_id: id },
                { $set: { xu: newXu, updated_at: new Date() } },
                { upsert: true, new: true }
            ).lean(),
            supabaseAdmin.from('transactions').insert({
                user_id: id, type: 'admin_adjust',
                amount_vnd: 0, xu_amount: parsedAmount,
                plan_code: '', transfer_content: `Admin điều chỉnh: ${reason}`,
                status: 'confirmed',
                confirmed_by: req.admin.id, confirmed_at: new Date().toISOString(), note: reason
            })
        ]);

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'adjust_xu', target_type: 'user', target_id: id, target_name: profile.name,
            before: { xu: baseXu }, after: { xu: newXu },
            note: `Điều chỉnh ${parsedAmount > 0 ? '+' : ''}${parsedAmount} Xu. Lý do: ${reason}`, ip: req.ip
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
                coinDiff: parsedAmount,
                message: `Quản trị viên đã ${parsedAmount >= 0 ? 'cộng +' : 'trừ -'}${Math.abs(parsedAmount).toLocaleString()} Xu${reason ? ` (${reason})` : ''}.`
            }
        );

        return res.json({ success: true, message: `Đã điều chỉnh Xu cho ${profile.name}. Xu mới: ${newXu}`, new_xu: newXu });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── PUT /api/admin/users/:id/grant-vip — Cấp VIP ─────────────────────────────
router.put('/users/:id/grant-vip', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { plan = 'PREMIUM', days = 30, reason = '' } = req.body;

        const [{ data: profile }, gamif] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).single(),
            Gamification.findOne({ user_id: id }).lean().catch(() => null)
        ]);
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });

        const expires = new Date();
        expires.setDate(expires.getDate() + parseInt(days));

        await Promise.all([
            supabaseAdmin.from('profiles').update({ role: 'vip' }).eq('id', id),
            supabaseAdmin.from('vip_subscriptions').insert({
                user_id: id, plan, status: 'active',
                started_at: new Date().toISOString(),
                expires_at: expires.toISOString(),
                payment_ref: `ADMIN_GRANT_${Date.now()}`
            })
        ]);

        invalidateAdminAuthCache(id);
        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(id);
        if (typeof global.invalidatePaymentCache === 'function') global.invalidatePaymentCache(id);

        emitAdminUserRealtimeUpdate(
            id,
            { ...profile, role: 'vip' },
            gamif,
            null,
            {
                type: 'vip_granted',
                role: 'vip',
                subscription: {
                    plan,
                    status: 'active',
                    expiresAt: expires.toISOString(),
                    endDate: expires.toISOString()
                },
                message: `Bạn vừa được Ban Quản Trị kích hoạt gói VIP ${plan} (${days} ngày)!`
            }
        );

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'grant_vip', target_type: 'user', target_id: id, target_name: profile.name,
            after: { plan, days, expires: expires.toISOString() },
            note: reason || `Admin cấp ${plan} ${days} ngày`, ip: req.ip
        });

        // 🔔 Tạo thông báo Cloud lưu vĩnh viễn cho User (non-blocking)
        try {
            const UserNotification = require('../models/UserNotification');
            const newNotif = {
                id: 'admin_vip_' + Date.now(),
                title: 'Nâng Cấp VIP Thành Công',
                message: `Bạn vừa được Ban Quản Trị kích hoạt gói VIP ${plan} (${days} ngày). Tận hưởng thế giới phim 4K UltraHD đỉnh cao!`,
                detail: `Gói VIP: ${plan} - Thời hạn: ${days} ngày. Kích hoạt lúc: ${new Date().toLocaleString('vi-VN')}`,
                type: 'vip',
                link: '/profile?tab=notifications',
                createdAt: new Date().toISOString(),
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

        return res.json({ success: true, message: `Đã cấp ${plan} ${days} ngày cho ${profile.name}.` });

    } catch (err) {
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
        } = req.body;

        const [{ data: profile }, authUserRes] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).single(),
            supabaseAdmin.auth.admin.getUserById(id).catch(() => ({ data: null }))
        ]);
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });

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

        const updateData = {};
        if (name !== undefined) updateData.name = name;
        if (phone !== undefined) updateData.phone = phone;
        if (role !== undefined) updateData.role = role;
        if (resolvedAvatarUrl !== undefined) updateData.avatar_url = resolvedAvatarUrl;
        if (profile_cover !== undefined) updateData.profile_cover = profile_cover;
        if (equipped_frame !== undefined) updateData.equipped_frame = equipped_frame;
        if (equipped_banner !== undefined) updateData.equipped_banner = equipped_banner;
        if (xu !== undefined && xu !== '') updateData.xu = parseInt(xu, 10);
        if (xp !== undefined && xp !== '') updateData.xp = parseInt(xp, 10);
        if (level !== undefined && level !== '') updateData.level = parseInt(level, 10);
        if (is_blocked !== undefined) updateData.is_blocked = !!is_blocked;

        const existingMeta = authUserRes?.data?.user?.user_metadata || {};
        const mergedProfile = { ...profile, ...updateData };

        const gamifUpdate = { updated_at: new Date() };
        if (xu !== undefined && xu !== '') gamifUpdate.xu = parseInt(xu, 10);
        if (xp !== undefined && xp !== '') gamifUpdate.xp = parseInt(xp, 10);
        if (level !== undefined && level !== '') gamifUpdate.level = parseInt(level, 10);
        if (streak_current !== undefined && streak_current !== '') gamifUpdate.streak_current = parseInt(streak_current, 10);
        if (equipped_banner !== undefined) gamifUpdate.equipped_banner = equipped_banner;
        if (profile_cover !== undefined) gamifUpdate.profile_cover = profile_cover;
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

        const updatedMeta = { ...existingMeta, updated_at: new Date().toISOString() };
        let shouldUpdateAuthMeta = false;
        if (name !== undefined) { updatedMeta.name = name; shouldUpdateAuthMeta = true; }
        if (role !== undefined) { updatedMeta.role = role; shouldUpdateAuthMeta = true; }
        if (resolvedAvatarUrl !== undefined && !isBase64ImageDataUrl(resolvedAvatarUrl)) {
            updatedMeta.avatar_url = resolvedAvatarUrl;
            updatedMeta.avatar = resolvedAvatarUrl;
            shouldUpdateAuthMeta = true;
        }
        if (equipped_banner !== undefined) {
            updatedMeta.equipped_banner = equipped_banner;
            updatedMeta.equippedBanner = equipped_banner;
            shouldUpdateAuthMeta = true;
        }
        if (profile_cover !== undefined && !isBase64ImageDataUrl(profile_cover)) {
            updatedMeta.profile_cover = profile_cover;
            updatedMeta.profileCover = profile_cover;
            shouldUpdateAuthMeta = true;
        }
        if (resolvedFrameMeta) {
            updatedMeta.equipped_frame = resolvedFrameMeta.equippedFrame;
            updatedMeta.equippedFrame = resolvedFrameMeta.equippedFrame;
            updatedMeta.equipped_frame_url = resolvedFrameMeta.equippedFrameUrl;
            updatedMeta.equippedFrameUrl = resolvedFrameMeta.equippedFrameUrl;
            updatedMeta.equipped_frame_class = resolvedFrameMeta.equippedFrameClass;
            updatedMeta.equippedFrameClass = resolvedFrameMeta.equippedFrameClass;
            shouldUpdateAuthMeta = true;
        }
        if (equipped_color !== undefined) {
            updatedMeta.equipped_color = equipped_color;
            updatedMeta.equippedColor = equipped_color;
            shouldUpdateAuthMeta = true;
        }
        if (equipped_badge !== undefined) {
            updatedMeta.equipped_badge = equipped_badge;
            updatedMeta.equippedBadge = equipped_badge;
            shouldUpdateAuthMeta = true;
        }
        if (name_icon !== undefined) {
            updatedMeta.name_icon = name_icon;
            updatedMeta.nameIcon = name_icon;
            shouldUpdateAuthMeta = true;
        }
        if (gender !== undefined) {
            updatedMeta.gender = gender;
            shouldUpdateAuthMeta = true;
        }

        const writeTasks = [
            Gamification.findOneAndUpdate(
                { user_id: id },
                { $set: gamifUpdate },
                { upsert: true, new: true }
            ).lean()
        ];
        if (Object.keys(updateData).length > 0) {
            writeTasks.push(supabaseAdmin.from('profiles').update(updateData).eq('id', id));
        }
        if (shouldUpdateAuthMeta) {
            writeTasks.push(
                Promise.resolve(
                    supabaseAdmin.auth.admin.updateUserById(id, { user_metadata: updatedMeta })
                ).catch((metaErr) => {
                    console.warn('[Admin] Full Profile auth metadata sync warning:', metaErr.message);
                    return null;
                })
            );
        }
        const [updatedGamif] = await Promise.all(writeTasks);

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

        const numXu = (xu !== undefined && xu !== '') ? parseInt(xu, 10) : (typeof updatedGamif?.xu === 'number' ? updatedGamif.xu : profile.xu);
        const coinDiff = (xu !== undefined && xu !== '') ? (parseInt(xu, 10) - (profile.xu || 0)) : undefined;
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
        if (xu !== undefined && xu !== '' && parseInt(xu, 10) !== profile.xu) {
            const diff = parseInt(xu, 10) - profile.xu;
            try {
                const UserNotification = require('../models/UserNotification');
                const notifTitle = diff > 0 ? 'Cộng Xu Từ Quản Trị Viên' : 'Điều Chỉnh Số Dư Xu';
                const notifMsg = `Tài khoản của bạn vừa được ${diff > 0 ? 'cộng +' : 'trừ -'}${Math.abs(diff).toLocaleString()} Xu bởi Ban Quản Trị. Số dư mới: ${parseInt(xu, 10).toLocaleString()} Xu.`;
                const newNotif = {
                    id: 'admin_xu_' + Date.now(),
                    title: notifTitle,
                    message: notifMsg,
                    detail: notifMsg,
                    type: 'coin',
                    amount: diff,
                    link: '/profile?tab=notifications',
                    createdAt: new Date().toISOString(),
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
        const { xu, level, streak_current } = req.body;

        const [{ data: profile }, authUserRes] = await Promise.all([
            supabaseAdmin.from('profiles').select('*').eq('id', id).single(),
            supabaseAdmin.auth.admin.getUserById(id).catch(() => ({ data: null }))
        ]);
        if (!profile) return res.status(404).json({ success: false, message: 'Không tìm thấy user.' });

        const updateData = {};
        if (xu !== undefined) updateData.xu = parseInt(xu, 10);
        if (level !== undefined) updateData.level = parseInt(level, 10);

        const gamifUpdate = { updated_at: new Date() };
        if (xu !== undefined) gamifUpdate.xu = parseInt(xu, 10);
        if (level !== undefined) gamifUpdate.level = parseInt(level, 10);
        if (streak_current !== undefined) gamifUpdate.streak_current = parseInt(streak_current, 10);

        const writeTasks = [
            Gamification.findOneAndUpdate(
                { user_id: id },
                { $set: gamifUpdate },
                { upsert: true, new: true }
            ).lean()
        ];
        if (Object.keys(updateData).length > 0) {
            writeTasks.push(supabaseAdmin.from('profiles').update(updateData).eq('id', id));
        }
        const [updatedGamif] = await Promise.all(writeTasks);

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'update_gamification', target_type: 'user', target_id: id, target_name: profile.name,
            after: { xu, level, streak_current },
            note: 'Admin cập nhật gamification', ip: req.ip
        });

        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(id);

        const numXu = xu !== undefined ? parseInt(xu, 10) : profile.xu;
        const coinDiff = xu !== undefined ? (parseInt(xu, 10) - (profile.xu || 0)) : undefined;
        emitAdminUserRealtimeUpdate(
            id,
            { ...profile, ...updateData },
            updatedGamif,
            authUserRes?.data?.user?.user_metadata || null,
            {
                type: 'admin_gamification_update',
                xu: numXu,
                coins: numXu,
                ...(level !== undefined ? { level: parseInt(level, 10) } : {}),
                ...(streak_current !== undefined ? { streak_current: parseInt(streak_current, 10) } : {}),
                ...(coinDiff !== undefined && coinDiff !== 0 ? { coinDiff } : {}),
                message: 'Quản trị viên đã cập nhật điểm thưởng tài khoản của bạn.'
            }
        );

        // 🔔 Tạo thông báo Cloud khi thay đổi Xu từ Admin Gamification (non-blocking)
        const io = req.app.get('io');
        if (xu !== undefined && parseInt(xu, 10) !== profile.xu) {
            const diff = parseInt(xu, 10) - profile.xu;
            try {
                const UserNotification = require('../models/UserNotification');
                const notifTitle = diff > 0 ? 'Cộng Xu Từ Quản Trị Viên' : 'Điều Chỉnh Số Dư Xu';
                const notifMsg = `Tài khoản của bạn vừa được ${diff > 0 ? 'cộng +' : 'trừ -'}${Math.abs(diff).toLocaleString()} Xu bởi Ban Quản Trị. Số dư mới: ${parseInt(xu, 10).toLocaleString()} Xu.`;
                const newNotif = {
                    id: 'admin_xu_' + Date.now(),
                    title: notifTitle,
                    message: notifMsg,
                    detail: notifMsg,
                    type: 'coin',
                    amount: diff,
                    link: '/profile?tab=notifications',
                    createdAt: new Date().toISOString(),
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

        await Promise.all([
            supabaseAdmin.from('profiles').update({ role: 'user' }).eq('id', id),
            supabaseAdmin.from('vip_subscriptions')
                .update({ status: 'cancelled' })
                .eq('user_id', id)
                .eq('status', 'active')
        ]);

        invalidateAdminAuthCache(id);
        invalidateAdminCache('dashboard');
        invalidateAdminCache('users');
        invalidateAdminCache('admin_logs');
        invalidateUserSyncCaches(id);
        if (typeof global.invalidatePaymentCache === 'function') global.invalidatePaymentCache(id);

        emitAdminUserRealtimeUpdate(
            id,
            { ...profile, role: 'user' },
            gamif,
            null,
            {
                type: 'vip_revoked',
                role: 'user',
                subscription: { plan: 'FREE', status: 'cancelled' },
                message: 'Quyền VIP của bạn đã được cập nhật bởi Quản Trị Viên.'
            }
        );

        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'revoke_vip', target_type: 'user', target_id: id, target_name: profile.name,
            note: 'Admin hủy quyền VIP', ip: req.ip
        });

        return res.json({ success: true, message: `Đã hủy quyền VIP của ${profile.name}.` });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── POST /api/admin/users — Tạo tài khoản mới ──────────────────────────────
router.post('/users', requireAdmin, async (req, res) => {
    try {
        const { name, email, password, vipDays, coins } = req.body;

        // 1. Tạo user qua Supabase Admin API
        const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { name }
        });

        if (authErr) {
            return res.status(400).json({ success: false, message: authErr.message });
        }

        const newUserId = authData.user.id;
        const role = (vipDays && vipDays !== 'none') ? 'vip' : 'user';
        const initialXu = parseInt(coins) || 0;

        // 2, 3, 4. Chạy song song cập nhật profile + khởi tạo Gamification + cấp VIP
        const createTasks = [
            supabaseAdmin.from('profiles').update({ role, xu: initialXu }).eq('id', newUserId),
            Gamification.create({
                user_id: newUserId,
                xu: initialXu,
                level: 1,
                xp: 0,
                streak_current: 0
            })
        ];
        if (vipDays && vipDays !== 'none') {
            const expires = new Date();
            expires.setDate(expires.getDate() + parseInt(vipDays));
            createTasks.push(
                supabaseAdmin.from('vip_subscriptions').insert({
                    user_id: newUserId,
                    plan: 'PREMIUM',
                    status: 'active',
                    started_at: new Date().toISOString(),
                    expires_at: expires.toISOString(),
                    payment_ref: `ADMIN_CREATE_${Date.now()}`
                })
            );
        }
        await Promise.all(createTasks);

        // 5. Ghi log (non-blocking)
        logAuditNonBlocking(AdminLog, {
            admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
            action: 'create_user', target_type: 'user', target_id: newUserId, target_name: name,
            after: { email, role, xu: initialXu, vipDays },
            note: `Admin tạo tài khoản mới: ${email}`, ip: req.ip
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
        const cacheKey = `admin_logs:${pageNum}:${limitNum}`;

        const swr = await getAdminSwr(cacheKey, 20000, 120000, async () => {
            const [logs, total] = await Promise.all([
                AdminLog.find().sort({ created_at: -1 }).skip(skip).limit(limitNum).lean(),
                AdminLog.countDocuments()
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
                filter.$or = [
                    { content: { $regex: search, $options: 'i' } },
                    { 'user.name': { $regex: search, $options: 'i' } },
                    { 'user.displayName': { $regex: search, $options: 'i' } },
                    { 'user.email': { $regex: search, $options: 'i' } },
                    { movieSlug: { $regex: search, $options: 'i' } }
                ];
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

        const updated = await Comment.findByIdAndUpdate(id, { status }, { new: true }).lean();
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
        const result = await Comment.updateMany({ status: { $ne: 'approved' } }, { status: 'approved' });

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
            const [recentUsersRes, recentTxRes, recentCommentsRes] = await Promise.all([
                supabaseAdmin.from('profiles').select('id, name, email, avatar_url, role, created_at').order('created_at', { ascending: false }).limit(10).then(r => r, () => ({ data: [] })),
                supabaseAdmin.from('transactions').select('id, user_id, amount_vnd, type, status, created_at').order('created_at', { ascending: false }).limit(10).then(r => r, () => ({ data: [] })),
                Comment ? Comment.find().select('_id content status createdAt user.name user.displayName user.avatarUrl user.avatar').sort({ createdAt: -1 }).limit(10).lean().catch(() => []) : []
            ]);

            const items = [];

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

            // Sắp xếp theo thời gian mới nhất lên đầu
            items.sort((a, b) => new Date(b.time) - new Date(a.time));

            return {
                success: true,
                data: items.slice(0, 20)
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
    return res.json(result);
});

router.post('/dmca/unblock', requireAdmin, (req, res) => {
    const { slug } = req.body;
    const result = moviesControl.toggleDMCA(slug, false);
    invalidateAdminCache('movies_by_status');
    return res.json(result);
});

// POST /api/admin/movies/toggle-hidden — Bật/tắt ẩn khỏi web
router.post('/movies/toggle-hidden', requireAdmin, (req, res) => {
    try {
        const { slug, forceState } = req.body;
        const result = moviesControl.toggleHidden(slug, typeof forceState === 'boolean' ? forceState : null);
        invalidateAdminCache('movies_by_status');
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
        return res.json({ success: true, items });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// ── POST /api/admin/trends — Lưu và đồng bộ danh sách Google Trends 24h ─────────────
router.post('/trends', requireAdmin, async (req, res) => {
    try {
        const { items } = req.body;
        if (!Array.isArray(items)) {
            return res.status(400).json({ success: false, message: 'Dữ liệu items phải là danh sách mảng' });
        }
        const saveRes = trendsControl.saveStoredTrends(items);
        if (!saveRes.success) {
            return res.status(500).json(saveRes);
        }

        // Trả JSON ngay sau khi lưu trends, làm mới trending 24h bất đồng bộ ở nền (không chặn nút Lưu 2–8s!)
        const movieRoutes = require('./movie.routes');
        if (typeof movieRoutes.invalidateTrendingCache === 'function') {
            movieRoutes.invalidateTrendingCache();
        }
        if (typeof global.invalidateCommunityHubCache === 'function') {
            global.invalidateCommunityHubCache();
        }
        if (typeof movieRoutes.refreshTrending24hInBackground === 'function') {
            setImmediate(() => {
                Promise.resolve(movieRoutes.refreshTrending24hInBackground(true))
                    .catch(err => console.warn('Refresh trending error:', err.message));
            });
        }

        return res.json({
            success: true,
            message: `Đã lưu thành công ${saveRes.count} từ khóa Google Trends và đang đồng bộ ngầm ra trang chủ!`,
            items: saveRes.items,
            refreshing_in_background: true
        });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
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

// GET /api/admin/custom-streams/:slug — Lấy chi tiết link đã gán của phim
router.get('/custom-streams/:slug', requireAdmin, (req, res) => {
    try {
        const item = customStreams.getBySlug(req.params.slug, false);
        return res.json({ success: true, item: item || null, hasCustom: !!item });
    } catch (e) {
        return res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/admin/custom-streams — Lưu hoặc cập nhật link phát cho phim
router.post('/custom-streams', requireAdmin, (req, res) => {
    try {
        const { slug, name, origin_name, poster_url, thumb_url, year, quality, lang, content, time, trailer_url, category, country, type, link_m3u8, link_embed, server_name, episode_name, episode_slug, episodes } = req.body;
        if (!slug || !slug.trim()) {
            return res.status(400).json({ success: false, message: 'Vui lòng cung cấp slug phim hợp lệ' });
        }

        const saved = customStreams.saveStream(slug, {
            slug,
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
            link_m3u8,
            link_embed,
            server_name,
            episode_name,
            episode_slug,
            episodes
        });

        // Xóa cache để có hiệu lực tức thì 0ms trên trang chính
        if (typeof global.clearMovieCache === 'function') {
            global.clearMovieCache(slug);
        }

        return res.json({
            success: true,
            message: `Đã gán link chiếu thành công cho phim "${saved.name}"!`,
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
        const deleted = customStreams.deleteStream(slug);

        if (typeof global.clearMovieCache === 'function') {
            global.clearMovieCache(slug);
        }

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
                    { action: { $in: ['admin_brute_force_blocked', 'admin_unauthorized_access'] } }
                ];
            } else if (filterType === 'success') {
                query.status = 'success';
                query.action = { $in: ['admin_login_success', 'login_success'] };
            }

            if (search) {
                query.$and = query.$and || [];
                query.$and.push({
                    $or: [
                        { email: { $regex: search, $options: 'i' } },
                        { ip_address: { $regex: search, $options: 'i' } },
                        { note: { $regex: search, $options: 'i' } }
                    ]
                });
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
                                            { $in: ['$action', ['admin_brute_force_blocked', 'admin_unauthorized_access']] }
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

router.invalidateAdminCache = invalidateAdminCache;
module.exports = router;
module.exports.invalidateAdminCache = invalidateAdminCache;

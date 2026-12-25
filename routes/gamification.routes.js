/**
 * routes/gamification.routes.js
 * Xu, XP, Daily Streak, Missions, Achievements — MongoDB
 */
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth.middleware');
const { supabaseAdmin } = require('../lib/supabase');
const Gamification = require('../models/Gamification');
const CoinLedger = require('../models/CoinLedger');
const {
    LEADERBOARD_REWARDS,
    getVietnamWeekKey,
    getVietnamMonthKey,
    buildSeasonalXpUpdate,
    recordCoinLedgerEntry
} = require('../lib/coinLedger.service');
const { grantOrExtendVip } = require('../lib/vip.service');

// Config chuẩn
const STREAK_REWARDS = [
    { day: 1, xp: 20, xu: 2 },
    { day: 2, xp: 25, xu: 3 },
    { day: 3, xp: 30, xu: 4 },
    { day: 4, xp: 35, xu: 5 },
    { day: 5, xp: 40, xu: 6 },
    { day: 6, xp: 45, xu: 7 },
    { day: 7, xp: 100, xu: 15, luckyTicket: 1 }
];

const MISSIONS_DEF = [
    { id: 'watch15', title: 'Khởi Động Phim', xp: 30, xu: 2, target: 15, unit: 'phút' },
    { id: 'watch45', title: 'Cày Phim Chăm Chỉ', xp: 50, xu: 3, target: 45, unit: 'phút' },
    { id: 'comment', title: 'Bình Luận Đóng Góp', xp: 20, xu: 2, target: 2, unit: 'lần' },
    { id: 'favorite', title: 'Yêu Thích Phim', xp: 10, xu: 1, target: 1, unit: 'lần' },
    { id: 'share', title: 'Lan Tỏa Phim', xp: 20, xu: 1, target: 1, unit: 'lần' }
];

const RANKS_DEF = [
    { minLvl: 1, maxLvl: 5, rank: 'Tân Thủ APhim' },
    { minLvl: 6, maxLvl: 15, rank: 'Người Khám Phá' },
    { minLvl: 16, maxLvl: 30, rank: 'Tín Đồ Điện Ảnh' },
    { minLvl: 31, maxLvl: 50, rank: 'Bậc Thầy Phim Ảnh' },
    { minLvl: 51, maxLvl: 999, rank: 'Huyền Thoại VIP' }
];

function getTodayString() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
}

function getYesterdayString() {
    const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d);
}

function calcLevel(xp) {
    // Mỗi level cần xp*level*50 điểm
    let level = 1;
    let needed = 0;
    while (xp >= needed + level * 50) {
        needed += level * 50;
        level++;
    }
    return level;
}

function calcRank(level) {
    return RANKS_DEF.find(r => level >= r.minLvl && level <= r.maxLvl)?.rank || 'Tân Thủ APhim';
}

// Helper: sync xu+xp lên bảng profiles Supabase
async function syncToProfile(userId, xu, xp) {
    const level = calcLevel(xp);
    const rank = calcRank(level);
    await supabaseAdmin.from('profiles').update({ xu, xp, level, updated_at: new Date().toISOString() }).eq('id', userId);
    return { level, rank };
}

// Helper: xóa cache user/leaderboard + phát realtime (KHÔNG xóa CommunityHubCache để tránh cache storm trên bình luận trang chủ)
function syncUserCachesAndRealtime(userId, realtimePayload) {
    try { if (typeof global.clearUserProfileCache === 'function') global.clearUserProfileCache(userId); } catch (_) {}
    try { if (typeof global.clearCommentProfileCache === 'function') global.clearCommentProfileCache(userId); } catch (_) {}
    try { if (typeof global.invalidateHomeShowcaseCommentsCache === 'function') global.invalidateHomeShowcaseCommentsCache(); } catch (_) {}
    try { if (typeof global.clearLeaderboardMetaCache === 'function') global.clearLeaderboardMetaCache(userId); } catch (_) {}
    if (realtimePayload) {
        try {
            if (typeof global.emitUserRealtimeUpdate === 'function') {
                global.emitUserRealtimeUpdate(userId, realtimePayload);
            }
        } catch (_) {}
    }
}

// Helper: reset missions nếu ngày mới
function ensureMissionsReset(gamif) {
    const today = getTodayString();
    if (gamif.missions_date !== today) {
        gamif.missions_date = today;
        gamif.missions = MISSIONS_DEF.map(m => ({ id: m.id, progress: 0, completed: false, claimed: false }));
    }
}

// ── GET /api/gamification/me ─────────────────────────────────────────────────
router.get('/me', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        let gamif = await Gamification.findOne({ user_id: userId });

        if (!gamif) {
            gamif = await Gamification.create({ user_id: userId });
        }

        // Reset missions nếu ngày mới
        ensureMissionsReset(gamif);
        await gamif.save();

        return res.json({
            success: true,
            data: {
                xu: gamif.xu, xp: gamif.xp, level: gamif.level, rank: gamif.rank,
                xu_lifetime: gamif.xu_lifetime,
                streak_current: gamif.streak_current,
                streak_last_claimed: gamif.streak_last_claimed,
                streak_longest: gamif.streak_longest,
                missions_date: gamif.missions_date,
                missions: gamif.missions.map(m => {
                    const def = MISSIONS_DEF.find(d => d.id === m.id) || {};
                    return { ...m.toObject(), ...def };
                }),
                achievements: gamif.achievements,
                streak_rewards: STREAK_REWARDS
            }
        });
    } catch (err) {
        console.error('[Gamification] me error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// In-flight mutex lock chống spam request đồng thời
const checkinLocks = new Set();

// ── POST /api/gamification/claim-streak ─────────────────────────────────────
router.post('/claim-streak', requireAuth, async (req, res) => {
    const userId = req.user.id;
    if (checkinLocks.has(userId)) {
        return res.status(429).json({ success: false, message: 'Đang xử lý điểm danh, vui lòng không gửi liên tục!' });
    }
    checkinLocks.add(userId);

    try {
        const today = getTodayString();

        let gamif = await Gamification.findOne({ user_id: userId });
        if (!gamif) gamif = await Gamification.create({ user_id: userId });

        if (gamif.streak_last_claimed === today) {
            return res.status(400).json({ success: false, message: 'Bạn đã điểm danh hôm nay rồi!' });
        }

        // Tính streak
        const yesterdayStr = getYesterdayString();
        const isConsecutive = gamif.streak_last_claimed === yesterdayStr;
        const newStreak = isConsecutive ? Math.min(gamif.streak_current + 1, 7) : 1;
        const reward = STREAK_REWARDS[newStreak - 1];

        const newLevel = calcLevel(gamif.xp + reward.xp);
        const newRank = calcRank(newLevel);
        const seasonal = buildSeasonalXpUpdate(gamif, reward.xp);

        // Atomic update: chỉ update khi streak_last_claimed CHƯA phải là today
        const updatedGamif = await Gamification.findOneAndUpdate(
            { user_id: userId, streak_last_claimed: { $ne: today } },
            {
                $set: {
                    streak_current: newStreak,
                    streak_last_claimed: today,
                    streak_longest: Math.max(gamif.streak_longest || 0, newStreak),
                    level: newLevel,
                    rank: newRank,
                    ...seasonal.$set
                },
                $inc: {
                    xu: reward.xu,
                    xp: reward.xp,
                    xu_lifetime: reward.xu,
                    ...seasonal.$inc
                }
            },
            { returnDocument: 'after' }
        );

        if (!updatedGamif) {
            return res.status(400).json({ success: false, message: 'Bạn đã điểm danh hôm nay rồi!' });
        }

        // Unlock achievements nếu đạt mốc
        let achNeedSave = false;
        if (newStreak === 7) {
            const ach = updatedGamif.achievements.find(a => a.id === 'streak_7');
            if (ach && !ach.unlocked_at) { ach.unlocked_at = new Date(); achNeedSave = true; }
        }
        if (newStreak >= 3) {
            const ach3 = updatedGamif.achievements.find(a => a.id === 'streak_3');
            if (ach3 && !ach3.unlocked_at) { ach3.unlocked_at = new Date(); achNeedSave = true; }
        }
        if (achNeedSave) {
            await updatedGamif.save();
        }

        await recordCoinLedgerEntry({
            user_id: userId,
            user_name: req.user?.profile?.name || '',
            user_email: req.user?.email || '',
            source: 'claim_streak',
            delta_xu: reward.xu,
            delta_xp: reward.xp,
            balance_before: updatedGamif.xu - reward.xu,
            balance_after: updatedGamif.xu,
            reason: `Điểm danh Ngày ${newStreak}/7`,
            actor_type: 'user',
            actor_id: userId,
            actor_name: req.user?.profile?.name || '',
            metadata: { streak: newStreak, luckyTicket: reward.luckyTicket || 0 }
        });

        await syncToProfile(userId, updatedGamif.xu, updatedGamif.xp);
        syncUserCachesAndRealtime(userId, {
            type: 'gamification_updated',
            source: 'claim_streak',
            xu: updatedGamif.xu,
            coins: updatedGamif.xu,
            xp: updatedGamif.xp,
            level: updatedGamif.level,
            streak_current: updatedGamif.streak_current,
            streak_last_claimed: updatedGamif.streak_last_claimed
        });

        return res.json({
            success: true,
            message: `Điểm danh Ngày ${newStreak}/7 thành công! +${reward.xu} Xu, +${reward.xp} XP`,
            streak: newStreak, reward, xu: updatedGamif.xu, xp: updatedGamif.xp, level: updatedGamif.level
        });

    } catch (err) {
        console.error('[Gamification] claim-streak error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    } finally {
        checkinLocks.delete(userId);
    }
});

// ── POST /api/gamification/mission/complete ──────────────────────────────────
router.post('/mission/complete', requireAuth, async (req, res) => {
    try {
        const { mission_id, progress_delta = 1 } = req.body || {};
        const userId = req.user.id;

        if (typeof mission_id !== 'string' || !mission_id.trim()) {
            return res.status(400).json({ success: false, message: 'Nhiệm vụ không tồn tại.' });
        }

        const parsedDelta = Number(progress_delta);
        if (!Number.isFinite(parsedDelta) || !Number.isInteger(parsedDelta) || parsedDelta < 1) {
            return res.status(400).json({ success: false, message: 'progress_delta phải là số nguyên dương.' });
        }
        const safeDelta = Math.min(Math.max(parsedDelta, 1), 60);

        let gamif = await Gamification.findOne({ user_id: userId });
        if (!gamif) gamif = await Gamification.create({ user_id: userId });
        ensureMissionsReset(gamif);

        const mission = gamif.missions.find(m => m.id === mission_id);
        const def = MISSIONS_DEF.find(d => d.id === mission_id);
        if (!mission || !def) {
            return res.status(400).json({ success: false, message: 'Nhiệm vụ không tồn tại.' });
        }

        if (!mission.completed) {
            mission.progress = Math.min(mission.progress + safeDelta, def.target);
            if (mission.progress >= def.target) mission.completed = true;
        }

        await gamif.save();
        return res.json({ success: true, mission: { ...mission.toObject(), ...def } });

    } catch (err) {
        console.error('[Gamification] mission/complete error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── POST /api/gamification/mission/claim ────────────────────────────────────
router.post('/mission/claim', requireAuth, async (req, res) => {
    try {
        const { mission_id } = req.body || {};
        const userId = req.user.id;
        const today = getTodayString();

        const def = typeof mission_id === 'string'
            ? MISSIONS_DEF.find(d => d.id === mission_id)
            : null;
        if (!def) return res.status(400).json({ success: false, message: 'Không tìm thấy nhiệm vụ.' });

        const gamif = await Gamification.findOne({ user_id: userId }).lean();
        if (!gamif) return res.status(404).json({ success: false, message: 'Không tìm thấy dữ liệu.' });

        if (gamif.missions_date !== today) {
            return res.status(400).json({ success: false, message: 'Nhiệm vụ chưa hoàn thành.' });
        }

        const existingMission = Array.isArray(gamif.missions)
            ? gamif.missions.find(m => m && m.id === mission_id)
            : null;
        if (!existingMission) return res.status(400).json({ success: false, message: 'Không tìm thấy nhiệm vụ.' });
        if (!existingMission.completed) return res.status(400).json({ success: false, message: 'Nhiệm vụ chưa hoàn thành.' });
        if (existingMission.claimed) return res.status(400).json({ success: false, message: 'Đã nhận thưởng rồi!' });

        const seasonal = buildSeasonalXpUpdate(gamif, def.xp);
        const newLevel = calcLevel((Number(gamif.xp) || 0) + def.xp);
        const newRank = calcRank(newLevel);

        // Cập nhật nguyên tử (atomic) chống spam claim trùng nhiệm vụ
        const updatedGamif = await Gamification.findOneAndUpdate(
            {
                user_id: userId,
                missions_date: today,
                missions: {
                    $elemMatch: { id: mission_id, completed: true, claimed: false }
                }
            },
            {
                $set: {
                    'missions.$.claimed': true,
                    level: newLevel,
                    rank: newRank,
                    updated_at: new Date(),
                    ...seasonal.$set
                },
                $inc: {
                    xu: def.xu,
                    xp: def.xp,
                    xu_lifetime: def.xu,
                    ...seasonal.$inc
                }
            },
            { returnDocument: 'after' }
        );

        if (!updatedGamif) {
            return res.status(400).json({ success: false, message: 'Đã nhận thưởng rồi!' });
        }

        const balanceAfter = Number(updatedGamif.xu) || 0;
        const balanceBefore = balanceAfter - def.xu;

        await recordCoinLedgerEntry({
            user_id: userId,
            user_name: req.user?.profile?.name || '',
            user_email: req.user?.email || '',
            source: 'mission_claim',
            delta_xu: def.xu,
            delta_xp: def.xp,
            balance_before: balanceBefore,
            balance_after: balanceAfter,
            reason: `Nhận thưởng nhiệm vụ: ${def.title}`,
            actor_type: 'user',
            actor_id: userId,
            actor_name: req.user?.profile?.name || '',
            metadata: { mission_id: def.id }
        });
        await syncToProfile(userId, updatedGamif.xu, updatedGamif.xp);
        syncUserCachesAndRealtime(userId, {
            type: 'gamification_updated',
            source: 'mission_claim',
            xu: updatedGamif.xu,
            coins: updatedGamif.xu,
            xp: updatedGamif.xp,
            level: updatedGamif.level
        });

        return res.json({
            success: true,
            message: `Nhận thưởng "${def.title}" thành công! +${def.xu} Xu, +${def.xp} XP`,
            xu: updatedGamif.xu, xp: updatedGamif.xp, level: updatedGamif.level
        });

    } catch (err) {
        console.error('[Gamification] mission/claim error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── POST /api/gamification/redeem-vip ───────────────────────────────────────
router.post('/redeem-vip', requireAuth, async (req, res) => {
    try {
        const { days } = req.body || {};
        const userId = req.user.id;

        const VIP_PACKAGES = {
            1: { days: 1, xuCost: 100, title: 'VIP 1 Ngày' },
            3: { days: 3, xuCost: 250, title: 'VIP 3 Ngày' },
            7: { days: 7, xuCost: 500, title: 'VIP 7 Ngày' },
            30: { days: 30, xuCost: 1800, title: 'VIP 30 Ngày' }
        };

        const dayKey = String(days ?? '');
        const pack = Object.prototype.hasOwnProperty.call(VIP_PACKAGES, dayKey)
            ? VIP_PACKAGES[dayKey]
            : null;
        if (!pack) return res.status(400).json({ success: false, message: 'Gói VIP không hợp lệ.' });

        // Trừ xu nguyên tử (atomic) chống double-spend race condition
        const updatedGamif = await Gamification.findOneAndUpdate(
            { user_id: userId, xu: { $gte: pack.xuCost } },
            { $inc: { xu: -pack.xuCost }, $set: { updated_at: new Date() } },
            { returnDocument: 'after' }
        );

        if (!updatedGamif) {
            const existingGamif = await Gamification.findOne({ user_id: userId }).lean();
            if (!existingGamif) {
                return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản.' });
            }
            return res.status(400).json({
                success: false,
                message: `Bạn cần ${pack.xuCost} Xu. Số dư hiện tại: ${existingGamif.xu || 0} Xu.`
            });
        }

        const nowIso = new Date().toISOString();
        const paymentRef = `XU_REDEEM_${pack.title.replace(/\s+/g, '_').toUpperCase()}_${Date.now()}`;

        // Cộng dồn hạn VIP & bảo toàn role admin/mod qua helper dùng chung
        const vipRes = await grantOrExtendVip(supabaseAdmin, {
            userId,
            plan: 'PREMIUM',
            days: pack.days,
            paymentRef,
            preserveRoles: ['admin', 'mod'],
            currentRole: req.user?.profile?.role || null,
            startedAtIso: nowIso
        });

        if (!vipRes || !vipRes.ok) {
            // Hoàn xu nguyên tử nếu kích hoạt/gia hạn VIP trên Supabase thất bại
            await Gamification.findOneAndUpdate(
                { user_id: userId },
                { $inc: { xu: pack.xuCost }, $set: { updated_at: new Date() } }
            ).catch((refErr) => console.error('[Gamification] redeem-vip refund error:', refErr.message));
            console.error('[Gamification] redeem-vip grantOrExtendVip failed:', vipRes?.error?.message || vipRes?.error);
            return res.status(500).json({
                success: false,
                message: 'Không thể kích hoạt VIP lúc này. Xu đã được hoàn lại.'
            });
        }

        const { error: xuSyncErr } = await supabaseAdmin
            .from('profiles')
            .update({ xu: updatedGamif.xu, updated_at: nowIso })
            .eq('id', userId);
        if (xuSyncErr) {
            console.warn('[Gamification] redeem-vip sync xu warning:', xuSyncErr.message);
        }

        // Log transaction
        const { error: txErr } = await supabaseAdmin.from('transactions').insert({
            user_id: userId, type: 'xu_redeem_vip',
            amount_vnd: 0, xu_amount: -pack.xuCost,
            plan_code: `VIP_${pack.days}D`, status: 'confirmed',
            transfer_content: `Dùng ${pack.xuCost} Xu đổi ${pack.title}`
        });
        if (txErr) {
            console.warn('[Gamification] redeem-vip insert transaction warning:', txErr.message);
        }

        await recordCoinLedgerEntry({
            user_id: userId,
            user_name: req.user?.profile?.name || '',
            user_email: req.user?.email || '',
            source: 'redeem_vip',
            delta_xu: -pack.xuCost,
            delta_xp: 0,
            vip_days: pack.days,
            balance_before: updatedGamif.xu + pack.xuCost,
            balance_after: updatedGamif.xu,
            reason: `Dùng ${pack.xuCost} Xu đổi ${pack.title}`,
            actor_type: 'user',
            actor_id: userId,
            actor_name: req.user?.profile?.name || '',
            metadata: {
                days: pack.days,
                title: pack.title,
                vip_expires: vipRes.expiresAtIso,
                previous_vip_expires: vipRes.previousExpiresAtIso
            }
        });

        try {
            if (typeof global.invalidatePaymentCache === 'function') {
                global.invalidatePaymentCache();
            } else {
                const paymentRoutes = require('./payment.routes');
                if (paymentRoutes && typeof paymentRoutes.invalidatePaymentCache === 'function') {
                    paymentRoutes.invalidatePaymentCache();
                }
            }
        } catch (_) {}
        try {
            const adminRoutes = require('./admin.routes');
            if (adminRoutes && typeof adminRoutes.invalidateAdminCache === 'function') {
                adminRoutes.invalidateAdminCache('dashboard');
                adminRoutes.invalidateAdminCache('users');
                adminRoutes.invalidateAdminCache('transactions');
            }
        } catch (_) {}

        syncUserCachesAndRealtime(userId, {
            type: 'vip_updated',
            source: 'redeem_vip',
            xu: updatedGamif.xu,
            coins: updatedGamif.xu,
            role: vipRes.role || 'vip',
            vip_expires: vipRes.expiresAtIso
        });

        return res.json({
            success: true,
            message: `Đổi ${pack.title} thành công! Hạn dùng đến ${vipRes.expiresAt.toLocaleDateString('vi-VN')}.`,
            xu: updatedGamif.xu,
            vip_expires: vipRes.expiresAtIso,
            previous_vip_expires: vipRes.previousExpiresAtIso,
            subscription: vipRes.subscription ? {
                plan: vipRes.subscription.plan,
                status: vipRes.subscription.status,
                expires_at: vipRes.expiresAtIso,
                endDate: vipRes.expiresAtIso
            } : {
                plan: 'PREMIUM',
                status: 'active',
                expires_at: vipRes.expiresAtIso,
                endDate: vipRes.expiresAtIso
            }
        });

    } catch (err) {
        console.error('[Gamification] redeem-vip error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

const { pickDefaultAnimeAvatar, isLegacyDicebearUrl } = require('../lib/defaultAvatars');

// ── GET /api/gamification/leaderboard ──────────────────────────────────────
const _lbAuthMetaCache = new Map(); // userId -> { ts, meta }
const LB_META_TTL_MS = 5 * 60 * 1000;

function clearLeaderboardMetaCache(userId) {
    if (userId) {
        _lbAuthMetaCache.delete(String(userId));
    } else {
        _lbAuthMetaCache.clear();
    }
}
global.clearLeaderboardMetaCache = clearLeaderboardMetaCache;

async function _resolveLbAuthMeta(userId) {
    if (!userId || !supabaseAdmin || !supabaseAdmin.auth || !supabaseAdmin.auth.admin) return {};
    const hit = _lbAuthMetaCache.get(userId);
    if (hit && (Date.now() - hit.ts) < LB_META_TTL_MS) return hit.meta;
    try {
        const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
        const meta = (data && data.user && data.user.user_metadata) ? data.user.user_metadata : {};
        _lbAuthMetaCache.set(userId, { ts: Date.now(), meta });
        return meta;
    } catch (_) {
        return {};
    }
}

router.get('/leaderboard', async (req, res) => {
    try {
        const rawTimeframe = String(req.query.timeframe || 'weekly').trim().toLowerCase();
        const timeframe = ['weekly', 'monthly', 'all'].includes(rawTimeframe) ? rawTimeframe : 'weekly';
        const currentUserId = req.query.userId || (req.user ? req.user.id : null);
        const curWeekKey = getVietnamWeekKey();
        const curMonthKey = getVietnamMonthKey();
        const seasonKey = timeframe === 'weekly' ? curWeekKey : timeframe === 'monthly' ? curMonthKey : 'all';
        const rewardConfig = timeframe === 'weekly'
            ? LEADERBOARD_REWARDS.weekly
            : timeframe === 'monthly'
                ? LEADERBOARD_REWARDS.monthly
                : null;

        // Lấy danh sách thành viên thực tế từ Supabase profiles (loại admin trước khi limit)
        const { data: profiles, error } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .neq('role', 'admin')
            .order('xp', { ascending: false })
            .limit(50);

        if (error) {
            console.error('[Leaderboard] Supabase error:', error);
            return res.status(500).json({ success: false, message: 'Lỗi truy vấn cơ sở dữ liệu.' });
        }

        // Lọc bỏ tài khoản role admin để bảng xếp hạng thuần người dùng thực
        const regularUsers = (profiles || []).filter(p => p.role !== 'admin');
        const profileIdSet = new Set(regularUsers.map(p => p.id));

        // Bổ sung user có điểm XP tuần/tháng cao nhưng chưa nằm trong Top 50 tổng
        let seasonalGamifs = [];
        if (timeframe === 'weekly') {
            seasonalGamifs = await Gamification.find({ week_key: curWeekKey, xp_weekly: { $gt: 0 } })
                .sort({ xp_weekly: -1 })
                .limit(50)
                .lean()
                .catch(() => []);
        } else if (timeframe === 'monthly') {
            seasonalGamifs = await Gamification.find({ month_key: curMonthKey, xp_monthly: { $gt: 0 } })
                .sort({ xp_monthly: -1 })
                .limit(50)
                .lean()
                .catch(() => []);
        }
        const extraIds = seasonalGamifs
            .map(g => g.user_id)
            .filter(uid => uid && !profileIdSet.has(uid));
        if (extraIds.length > 0) {
            try {
                const { data: extraProfiles } = await supabaseAdmin
                    .from('profiles')
                    .select('*')
                    .in('id', extraIds);
                for (const ep of (extraProfiles || [])) {
                    if (ep && ep.role !== 'admin' && !profileIdSet.has(ep.id)) {
                        regularUsers.push(ep);
                        profileIdSet.add(ep.id);
                    }
                }
            } catch (e) {
                console.warn('[Leaderboard] extra seasonal profiles warn:', e.message);
            }
        }

        const userIds = regularUsers.map(p => p.id);

        let gamifs = [];
        let histories = [];
        let awardedRankDocs = [];
        try {
            const [gRes, hRes, rewardedRes] = await Promise.all([
                Gamification.find({ user_id: { $in: userIds } }).catch((e) => {
                    console.warn('[Leaderboard] Gamification find warn:', e.message);
                    return [];
                }),
                (async () => {
                    try {
                        const WatchHistory = require('../models/WatchHistory');
                        return await WatchHistory.find({ user_id: { $in: userIds } });
                    } catch (e) {
                        console.warn('[Leaderboard] WatchHistory find warn:', e.message);
                        return [];
                    }
                })(),
                rewardConfig
                    ? CoinLedger.find({
                        season_key: seasonKey,
                        source: rewardConfig.source,
                        rank: { $in: [1, 2, 3] }
                    }).select('rank -_id').lean().catch(() => [])
                    : Promise.resolve([])
            ]);
            gamifs = gRes || [];
            histories = hRes || [];
            awardedRankDocs = rewardedRes || [];
        } catch (e) {
            console.warn('[Leaderboard] Parallel enrichment warn:', e.message);
        }
        const awardedRanks = Array.from(
            new Set((awardedRankDocs || []).map(d => Number(d?.rank)).filter(r => [1, 2, 3].includes(r)))
        ).sort((a, b) => a - b);

        const gamifMap = new Map();
        (gamifs || []).forEach(g => gamifMap.set(g.user_id, g));

        const historyMap = new Map();
        (histories || []).forEach(h => {
            let totalSeconds = 0;
            (h.history || []).forEach(item => {
                totalSeconds += (item.progress_seconds || 0);
            });
            historyMap.set(h.user_id, Math.round(totalSeconds / 3600));
        });

        let fullList = regularUsers.map(p => {
            const g = gamifMap.get(p.id) || {};
            const realXP = (g.xp !== undefined && g.xp !== null) ? Math.max(g.xp, p.xp || 0) : (p.xp || 0);
            const weeklyXP = g.week_key === curWeekKey ? (Number(g.xp_weekly) || 0) : 0;
            const monthlyXP = g.month_key === curMonthKey ? (Number(g.xp_monthly) || 0) : 0;
            const displayXP = timeframe === 'weekly'
                ? weeklyXP
                : timeframe === 'monthly'
                    ? monthlyXP
                    : realXP;
            const watchHours = historyMap.get(p.id) ?? Math.max(0, Math.round(realXP / 35));
            const streak = g.streak_current || 0;
            const computedLevel = calcLevel(realXP);
            const level = Math.max(Number(p.level) || 1, Number(g.level) || 1, computedLevel);
            const rank = calcRank(level);
            const name = p.name || 'Thành viên APhim';
            const resolvedGender = g.gender || p.gender || '';
            const rawAva = p.avatar_url || '';
            const avatar = (rawAva && !isLegacyDicebearUrl(rawAva))
                ? rawAva
                : pickDefaultAnimeAvatar(p.id || name, resolvedGender);
            const isMe = currentUserId && (p.id === currentUserId);

            const resolvedFrame = (g.equipped_frame !== undefined && g.equipped_frame !== null)
                ? (g.equipped_frame || 'frame_none')
                : (p.equipped_frame || 'frame_none');
            const resolvedFrameUrl = resolvedFrame === 'frame_none'
                ? ''
                : (g.equipped_frame_url !== undefined && g.equipped_frame_url !== null
                    ? g.equipped_frame_url
                    : (p.equipped_frame_url || ''));
            const resolvedFrameClass = resolvedFrame === 'frame_none'
                ? ''
                : (g.equipped_frame_class !== undefined && g.equipped_frame_class !== null
                    ? g.equipped_frame_class
                    : (p.equipped_frame_class || ''));
            const resolvedColor = (g.equipped_color !== undefined && g.equipped_color !== null)
                ? g.equipped_color
                : (p.equipped_color || p.equippedColor || '');
            const resolvedBadge = (g.equipped_badge !== undefined && g.equipped_badge !== null)
                ? g.equipped_badge
                : (p.equipped_badge || p.equippedBadge || '');
            const resolvedNameIcon = (g.name_icon !== undefined && g.name_icon !== null)
                ? g.name_icon
                : (p.name_icon || p.nameIcon || '');

            return {
                id: p.id,
                name,
                avatar,
                xp: displayXP,
                xpTotal: realXP,
                hours: watchHours,
                rank,
                level,
                streak,
                equipped_frame: resolvedFrame,
                equippedFrame: resolvedFrame,
                equippedFrameUrl: resolvedFrameUrl,
                equippedFrameClass: resolvedFrameClass,
                equippedColor: resolvedColor,
                equippedBadge: resolvedBadge,
                gender: resolvedGender,
                nameIcon: resolvedNameIcon,
                isMe: !!isMe
            };
        });

        // Sắp xếp giảm dần theo XP mùa (tie-break bằng tổng XP trọn đời)
        fullList.sort((a, b) => (b.xp - a.xp) || (b.xpTotal - a.xpTotal));
        fullList.forEach((item, index) => {
            item.position = index + 1;
        });

        const hasSeasonalData = timeframe === 'all'
            ? fullList.length > 0
            : fullList.some(item => item.xp > 0);

        // Enrich Top 10 với màu tên, danh hiệu, icon & giới tính từ auth metadata CHỈ khi MongoDB Gamification chưa có dữ liệu live
        const top10 = fullList.slice(0, 10);
        await Promise.all(top10.map(async (item) => {
            const g = gamifMap.get(item.id) || {};
            const needColor = g.equipped_color === undefined && !item.equippedColor;
            const needBadge = g.equipped_badge === undefined && !item.equippedBadge;
            const needIcon = g.name_icon === undefined && !item.nameIcon;
            const needGender = !g.gender && !item.gender;
            const needFrameUrl = item.equipped_frame !== 'frame_none' && g.equipped_frame_url === undefined && !item.equippedFrameUrl;
            const needFrameClass = item.equipped_frame !== 'frame_none' && g.equipped_frame_class === undefined && !item.equippedFrameClass;

            if (needColor || needBadge || needIcon || needGender || needFrameUrl || needFrameClass) {
                const meta = await _resolveLbAuthMeta(item.id);
                if (needColor && (meta.equipped_color || meta.equippedColor)) {
                    item.equippedColor = meta.equipped_color || meta.equippedColor;
                }
                if (needBadge && (meta.equipped_badge || meta.equippedBadge)) {
                    item.equippedBadge = meta.equipped_badge || meta.equippedBadge;
                }
                if (needGender && meta.gender) item.gender = meta.gender;
                if (needIcon && (meta.name_icon || meta.nameIcon)) {
                    item.nameIcon = meta.name_icon || meta.nameIcon;
                }
                if (needFrameUrl && (meta.equipped_frame_url || meta.equippedFrameUrl)) {
                    item.equippedFrameUrl = meta.equipped_frame_url || meta.equippedFrameUrl;
                }
                if (needFrameClass && (meta.equipped_frame_class || meta.equippedFrameClass)) {
                    item.equippedFrameClass = meta.equipped_frame_class || meta.equippedFrameClass;
                }
            }
        }));

        let myRankItem = null;
        if (currentUserId) {
            myRankItem = fullList.find(x => x.id === currentUserId);
        }

        const top3 = fullList.slice(0, 3);
        const rest = fullList.slice(3, 10);

        return res.json({
            success: true,
            data: {
                timeframe,
                seasonKey,
                hasSeasonalData,
                rewardConfig,
                seasonRewarded: awardedRanks.length > 0,
                awardedRanks,
                top3,
                rest,
                myRank: myRankItem ? myRankItem.position : (fullList.length ? fullList.length + 1 : 1),
                myEntry: myRankItem || null,
                all: fullList
            }
        });

    } catch (err) {
        console.error('[Leaderboard] error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

module.exports = router;

/**
 * lib/coinLedger.service.js
 * Dịch vụ sổ cái Xu/XP/VIP bất biến & tính toán mùa bảng xếp hạng theo múi giờ Việt Nam
 */
const CoinLedger = require('../models/CoinLedger');
const { supabaseAdmin } = require('./supabase');

const LEADERBOARD_REWARDS = {
    weekly: { xu: 100, vipDays: 3, source: 'leaderboard_weekly', label: 'Quán Quân Tuần' },
    monthly: { xu: 300, vipDays: 7, source: 'leaderboard_monthly', label: 'Quán Quân Tháng' }
};

function getVietnamDateParts(date = new Date()) {
    const safeDate = (date instanceof Date && !Number.isNaN(date.getTime())) ? date : new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(safeDate);
    const map = {};
    for (const part of parts) {
        if (part.type !== 'literal') map[part.type] = part.value;
    }
    return {
        year: parseInt(map.year, 10),
        month: parseInt(map.month, 10),
        day: parseInt(map.day, 10)
    };
}

function getVietnamWeekKey(date = new Date()) {
    const { year, month, day } = getVietnamDateParts(date);
    const d = new Date(Date.UTC(year, month - 1, day));
    const dayNum = d.getUTCDay() || 7; // Mon=1 .. Sun=7
    d.setUTCDate(d.getUTCDate() + 4 - dayNum); // Thursday of ISO week
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getVietnamMonthKey(date = new Date()) {
    const { year, month } = getVietnamDateParts(date);
    return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Tạo toán tử $set / $inc cập nhật XP tuần/tháng an toàn (không bao giờ đụng cùng 1 field ở cả $set và $inc)
 */
function buildSeasonalXpUpdate(existingGamif, xpDelta, now = new Date()) {
    const delta = Math.max(0, Number(xpDelta) || 0);
    const curWeekKey = getVietnamWeekKey(now);
    const curMonthKey = getVietnamMonthKey(now);
    const g = existingGamif || {};
    const $set = {};
    const $inc = {};

    if (g.week_key === curWeekKey) {
        if (delta > 0) $inc.xp_weekly = delta;
    } else {
        $set.week_key = curWeekKey;
        $set.xp_weekly = delta;
    }

    if (g.month_key === curMonthKey) {
        if (delta > 0) $inc.xp_monthly = delta;
    } else {
        $set.month_key = curMonthKey;
        $set.xp_monthly = delta;
    }

    return { $set, $inc, weekKey: curWeekKey, monthKey: curMonthKey };
}

async function getUserIdentitySnapshot(userId) {
    if (!userId) return { user_name: '', user_email: '' };
    try {
        const { data } = await supabaseAdmin
            .from('profiles')
            .select('name, email')
            .eq('id', String(userId))
            .maybeSingle();
        return {
            user_name: String(data?.name || ''),
            user_email: String(data?.email || '')
        };
    } catch (_) {
        return { user_name: '', user_email: '' };
    }
}

function toFiniteNumberOr(val, fallback) {
    if (val === null || val === undefined || val === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
}

async function recordCoinLedgerEntry(entry = {}) {
    try {
        const payload = {
            user_id: String(entry.user_id || '').trim(),
            user_name: String(entry.user_name || '').trim().slice(0, 160),
            user_email: String(entry.user_email || '').trim().slice(0, 200),
            source: String(entry.source || 'system').trim(),
            delta_xu: toFiniteNumberOr(entry.delta_xu, 0),
            delta_xp: toFiniteNumberOr(entry.delta_xp, 0),
            vip_days: toFiniteNumberOr(entry.vip_days, 0),
            balance_before: toFiniteNumberOr(entry.balance_before, null),
            balance_after: toFiniteNumberOr(entry.balance_after, null),
            season_key: String(entry.season_key || '').trim().slice(0, 32),
            rank: toFiniteNumberOr(entry.rank, null),
            reason: String(entry.reason || '').trim().slice(0, 500),
            actor_type: ['system', 'admin', 'user'].includes(entry.actor_type) ? entry.actor_type : 'system',
            actor_id: String(entry.actor_id || '').trim().slice(0, 128),
            actor_name: String(entry.actor_name || '').trim().slice(0, 160),
            metadata: (entry.metadata && typeof entry.metadata === 'object' && !Array.isArray(entry.metadata))
                ? entry.metadata
                : {},
            created_at: (entry.created_at instanceof Date && !Number.isNaN(entry.created_at.getTime()))
                ? entry.created_at
                : new Date()
        };

        const doc = await CoinLedger.create(payload);
        return { ok: true, doc };
    } catch (err) {
        const isDuplicate = Boolean(
            err && (err.code === 11000 || err.code === 11001 || (err.cause && err.cause.code === 11000))
        );
        if (!isDuplicate) {
            console.warn('[CoinLedger] record error:', err?.message || err);
        }
        return { ok: false, duplicate: isDuplicate, error: err };
    }
}

module.exports = {
    LEADERBOARD_REWARDS,
    getVietnamWeekKey,
    getVietnamMonthKey,
    buildSeasonalXpUpdate,
    getUserIdentitySnapshot,
    recordCoinLedgerEntry
};

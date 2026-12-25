/**
 * routes/payment.routes.js
 * Mounted at /api/payments, /api/subscriptions, and /api/transactions
 * Dispatches /me and /all cleanly based on req.baseUrl with 20s SWR RAM cache
 */
const express = require('express');
const router  = express.Router();
const { requireAuth } = require('../middleware/auth.middleware');
const { requireAdmin } = require('../middleware/adminAuth.middleware');
const { supabaseAdmin } = require('../lib/supabase');
const Gamification = require('../models/Gamification');
const AdminLog     = require('../models/AdminLog');
const { recordCoinLedgerEntry } = require('../lib/coinLedger.service');
const { grantOrExtendVip } = require('../lib/vip.service');

const ALLOWED_TX_TYPES = new Set(['vip_purchase', 'xu_topup']);
const MIN_AMOUNT_VND = 1000;
const MAX_AMOUNT_VND = 50000000;
const XU_PER_1000_VND_DEFAULT = 10; // Tỷ giá chuẩn: 1.000đ = 10 Xu

const XU_TOPUP_PACKS = {
    XU20K:  { amount_vnd: 20000,  xu_amount: 1000 },
    XU100K: { amount_vnd: 100000, xu_amount: 7000 },
    XU500K: { amount_vnd: 500000, xu_amount: 40000 }
};

const VIP_PLAN_MAP = {
    PREMIUM:       { days: 30,  subscriptionPlan: 'PREMIUM' },
    VIP_1M:        { days: 30,  subscriptionPlan: 'PREMIUM' },
    VIP_30D:       { days: 30,  subscriptionPlan: 'PREMIUM' },
    'VIP-1-MONTH': { days: 30,  subscriptionPlan: 'PREMIUM' },
    VIP_1_MONTH:   { days: 30,  subscriptionPlan: 'PREMIUM' },
    VIP_3M:        { days: 90,  subscriptionPlan: 'PREMIUM' },
    VIP_90D:       { days: 90,  subscriptionPlan: 'PREMIUM' },
    'VIP-3-MONTH': { days: 90,  subscriptionPlan: 'PREMIUM' },
    VIP_3_MONTH:   { days: 90,  subscriptionPlan: 'PREMIUM' },
    GOLD:          { days: 90,  subscriptionPlan: 'PREMIUM' },
    QUARTERLY:     { days: 90,  subscriptionPlan: 'PREMIUM' },
    FAMILY:        { days: 365, subscriptionPlan: 'FAMILY' },
    VIP_12M:       { days: 365, subscriptionPlan: 'FAMILY' },
    VIP_365D:      { days: 365, subscriptionPlan: 'FAMILY' },
    VIP_1Y:        { days: 365, subscriptionPlan: 'FAMILY' },
    'VIP-12-MONTH':{ days: 365, subscriptionPlan: 'FAMILY' },
    VIP_12_MONTH:  { days: 365, subscriptionPlan: 'FAMILY' },
    DIAMOND:       { days: 365, subscriptionPlan: 'FAMILY' },
    YEARLY:        { days: 365, subscriptionPlan: 'FAMILY' },
    VIP_1D:        { days: 1,   subscriptionPlan: 'PREMIUM' },
    VIP_3D:        { days: 3,   subscriptionPlan: 'PREMIUM' },
    VIP_7D:        { days: 7,   subscriptionPlan: 'PREMIUM' }
};

function resolveVipPlan(rawCode) {
    const code = String(rawCode || 'PREMIUM').trim().toUpperCase();
    if (!code) return { code: 'PREMIUM', days: 30, subscriptionPlan: 'PREMIUM' };
    if (Object.prototype.hasOwnProperty.call(VIP_PLAN_MAP, code)) {
        return { code, ...VIP_PLAN_MAP[code] };
    }
    const dayMatch = code.match(/^VIP_(\d{1,4})D$/);
    if (dayMatch) {
        const d = parseInt(dayMatch[1], 10);
        if (d >= 1 && d <= 3650) {
            return { code, days: d, subscriptionPlan: d >= 365 ? 'FAMILY' : 'PREMIUM' };
        }
    }
    return null;
}

const PAYMENT_CACHE_TTL_MS = 20 * 1000;
const PAYMENT_CACHE_STALE_MS = 120 * 1000;
const PAYMENT_CACHE_MAX = 50;
const paymentSwrCache = new Map();
const paymentInFlight = new Map();
let paymentCacheEpoch = 0;

function isTransactionsMount(req) {
    return String(req.baseUrl || '').toLowerCase().includes('/transactions');
}

function setPaymentCache(key, data) {
    if (paymentSwrCache.has(key)) {
        paymentSwrCache.delete(key);
    } else if (paymentSwrCache.size >= PAYMENT_CACHE_MAX) {
        const oldest = paymentSwrCache.keys().next().value;
        if (oldest !== undefined) paymentSwrCache.delete(oldest);
    }
    paymentSwrCache.set(key, { data, cachedAt: Date.now() });
}

function invalidatePaymentCache() {
    paymentCacheEpoch++;
    paymentSwrCache.clear();
    paymentInFlight.clear();
}

async function getPaymentSwr(cacheKey, loaderFn, force = false) {
    const now = Date.now();
    const cached = !force ? paymentSwrCache.get(cacheKey) : null;
    if (cached) {
        const age = now - cached.cachedAt;
        if (age < PAYMENT_CACHE_TTL_MS) {
            return cached.data;
        }
        if (age < PAYMENT_CACHE_STALE_MS) {
            const reqEpoch = paymentCacheEpoch;
            const existing = paymentInFlight.get(cacheKey);
            if (!existing || existing.epoch !== reqEpoch) {
                const bg = Promise.resolve()
                    .then(loaderFn)
                    .then((fresh) => {
                        if (reqEpoch === paymentCacheEpoch) {
                            setPaymentCache(cacheKey, fresh);
                        }
                        return fresh;
                    })
                    .catch(() => null)
                    .finally(() => {
                        const cur = paymentInFlight.get(cacheKey);
                        if (cur && cur.promise === bg) paymentInFlight.delete(cacheKey);
                    });
                paymentInFlight.set(cacheKey, { epoch: reqEpoch, promise: bg });
            }
            return cached.data;
        }
    }

    const reqEpoch = paymentCacheEpoch;
    const existing = paymentInFlight.get(cacheKey);
    if (existing && existing.epoch === reqEpoch) {
        return existing.promise;
    }
    const p = Promise.resolve()
        .then(loaderFn)
        .then((fresh) => {
            if (reqEpoch === paymentCacheEpoch) {
                setPaymentCache(cacheKey, fresh);
            }
            return fresh;
        })
        .finally(() => {
            const cur = paymentInFlight.get(cacheKey);
            if (cur && cur.promise === p) paymentInFlight.delete(cacheKey);
        });
    paymentInFlight.set(cacheKey, { epoch: reqEpoch, promise: p });
    return p;
}

// ══════════════════════════════════════════════════════════════
// UNIFIED /me & /all DISPATCH (tránh trùng lặp route giữa /api/transactions vs /api/subscriptions & /api/payments)
// ══════════════════════════════════════════════════════════════

// ── GET /api/subscriptions/me | /api/payments/me | /api/transactions/me ──────
router.get('/me', requireAuth, async (req, res) => {
    if (isTransactionsMount(req)) {
        try {
            const { data: txs } = await supabaseAdmin
                .from('transactions')
                .select('*')
                .eq('user_id', req.user.id)
                .order('created_at', { ascending: false })
                .limit(50);

            return res.json({ success: true, data: txs || [] });
        } catch (err) {
            return res.status(500).json({ success: false, message: 'Lỗi server.' });
        }
    }

    try {
        const { data: sub } = await supabaseAdmin
            .from('vip_subscriptions')
            .select('*')
            .eq('user_id', req.user.id)
            .eq('status', 'active')
            .gt('expires_at', new Date().toISOString())
            .order('expires_at', { ascending: false })
            .limit(1)
            .single();

        return res.json({
            success: true,
            data: sub || { plan: 'FREE', status: 'none' }
        });
    } catch (err) {
        return res.json({ success: true, data: { plan: 'FREE', status: 'none' } });
    }
});

// ── GET /api/subscriptions/all | /api/payments/all | /api/transactions/all — Admin (20s SWR RAM Cache) ──
router.get('/all', requireAdmin, async (req, res) => {
    const isForce = req.query.force === 'true' || req.query.force === '1';

    if (isTransactionsMount(req)) {
        try {
            const status = String(req.query.status || '').trim();
            const cacheKey = `tx:all:${status || 'all'}`;
            const txs = await getPaymentSwr(cacheKey, async () => {
                let query = supabaseAdmin
                    .from('transactions')
                    .select('*, profiles(name, email)')
                    .order('created_at', { ascending: false })
                    .limit(200);

                if (status) query = query.eq('status', status);

                const { data } = await query;
                return data || [];
            }, isForce);

            return res.json({ success: true, data: txs });
        } catch (err) {
            return res.status(500).json({ success: false, message: 'Lỗi server.' });
        }
    }

    try {
        const subs = await getPaymentSwr('sub:all', async () => {
            const { data } = await supabaseAdmin
                .from('vip_subscriptions')
                .select('*, profiles(name, email)')
                .order('created_at', { ascending: false })
                .limit(100);
            return data || [];
        }, isForce);

        return res.json({ success: true, data: subs });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ══════════════════════════════════════════════════════════════
// TRANSACTION WRITE ROUTES
// ══════════════════════════════════════════════════════════════

// ── POST /api/transactions ── Tạo giao dịch pending ─────────────────────────
router.post('/', requireAuth, async (req, res) => {
    try {
        const { type, amount_vnd, plan_code = '', transfer_content = '' } = req.body || {};
        const cleanType = String(type || '').trim();

        if (!ALLOWED_TX_TYPES.has(cleanType)) {
            return res.status(400).json({ success: false, message: 'Loại giao dịch không hợp lệ.' });
        }

        const parsedAmount = Number(amount_vnd);
        if (!Number.isFinite(parsedAmount) || !Number.isInteger(parsedAmount) || parsedAmount < MIN_AMOUNT_VND || parsedAmount > MAX_AMOUNT_VND) {
            return res.status(400).json({
                success: false,
                message: `Số tiền giao dịch phải là số nguyên từ ${MIN_AMOUNT_VND.toLocaleString('vi-VN')}đ đến ${MAX_AMOUNT_VND.toLocaleString('vi-VN')}đ.`
            });
        }

        const cleanPlanCode = String(plan_code || '').trim().toUpperCase().slice(0, 40);
        const cleanTransferContent = String(transfer_content || '').trim().slice(0, 200);
        let finalPlanCode = cleanPlanCode;
        let finalXuAmount = 0;

        if (cleanType === 'vip_purchase') {
            const vipSpec = resolveVipPlan(cleanPlanCode || 'PREMIUM');
            if (!vipSpec) {
                return res.status(400).json({ success: false, message: 'Mã gói VIP không hợp lệ.' });
            }
            finalPlanCode = vipSpec.code;
            finalXuAmount = 0;
        } else {
            // xu_topup: luôn suy ra xu_amount từ gói chuẩn/tỷ giá server (không tin xu_amount client gửi)
            if (Object.prototype.hasOwnProperty.call(XU_TOPUP_PACKS, cleanPlanCode)) {
                const pack = XU_TOPUP_PACKS[cleanPlanCode];
                if (parsedAmount !== pack.amount_vnd) {
                    return res.status(400).json({
                        success: false,
                        message: `Số tiền không khớp gói ${cleanPlanCode} (${pack.amount_vnd.toLocaleString('vi-VN')}đ).`
                    });
                }
                finalPlanCode = cleanPlanCode;
                finalXuAmount = pack.xu_amount;
            } else {
                finalXuAmount = Math.floor((parsedAmount / 1000) * XU_PER_1000_VND_DEFAULT);
                if (finalXuAmount <= 0) {
                    return res.status(400).json({ success: false, message: 'Số tiền nạp Xu không hợp lệ.' });
                }
                finalPlanCode = cleanPlanCode || 'XU_CUSTOM';
            }
        }

        const { data: tx, error } = await supabaseAdmin
            .from('transactions')
            .insert({
                user_id: req.user.id,
                type: cleanType,
                amount_vnd: parsedAmount,
                xu_amount: finalXuAmount,
                plan_code: finalPlanCode,
                transfer_content: cleanTransferContent,
                status: 'pending'
            })
            .select()
            .single();

        if (error) throw error;
        invalidatePaymentCache();

        return res.status(201).json({
            success: true,
            message: 'Đã ghi nhận giao dịch. Vui lòng chờ xác nhận từ Admin.',
            data: tx
        });

    } catch (err) {
        console.error('[Transaction] create error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── PUT /api/transactions/:id/confirm — Admin xác nhận thanh toán ─────────────
router.put('/:id/confirm', requireAdmin, async (req, res) => {
    try {
        const { id }  = req.params;
        const { note = '' } = req.body || {};

        // Lấy transaction
        const { data: tx } = await supabaseAdmin
            .from('transactions')
            .select('*')
            .eq('id', id)
            .single();

        if (!tx) return res.status(404).json({ success: false, message: 'Không tìm thấy giao dịch.' });
        if (tx.status !== 'pending') {
            return res.status(409).json({ success: false, message: 'Giao dịch đã được xử lý trước đó.' });
        }

        const nowIso = new Date().toISOString();

        // Cập nhật trạng thái nguyên tử chống Admin bấm xác nhận/từ chối trùng đồng thời
        const { data: confirmedTx, error: confirmErr } = await supabaseAdmin
            .from('transactions')
            .update({
                status: 'confirmed', note,
                confirmed_by: req.admin.id,
                confirmed_at: nowIso
            })
            .eq('id', id)
            .eq('status', 'pending')
            .select()
            .single();

        if (confirmErr || !confirmedTx) {
            return res.status(409).json({ success: false, message: 'Giao dịch đã được xử lý trước đó.' });
        }

        let updatedXuValue;
        let vipExpiresIso = null;
        let targetRole = null;

        // Nếu là mua VIP → cộng dồn hạn VIP & bảo toàn admin/mod + ghi CoinLedger
        if (tx.type === 'vip_purchase') {
            const vipSpec = resolveVipPlan(tx.plan_code) || { code: 'PREMIUM', days: 30, subscriptionPlan: 'PREMIUM' };
            const vipRes = await grantOrExtendVip(supabaseAdmin, {
                userId: tx.user_id,
                plan: vipSpec.subscriptionPlan,
                days: vipSpec.days,
                paymentRef: tx.transfer_content || `TX_${id}`,
                preserveRoles: ['admin', 'mod'],
                startedAtIso: nowIso
            });

            if (!vipRes || !vipRes.ok) {
                // Rollback trạng thái về pending để Admin có thể xác nhận lại
                await supabaseAdmin
                    .from('transactions')
                    .update({ status: 'pending', confirmed_by: null, confirmed_at: null })
                    .eq('id', id)
                    .eq('status', 'confirmed');
                console.error('[Transaction] confirm grantOrExtendVip error:', vipRes?.error?.message || vipRes?.error);
                return res.status(500).json({ success: false, message: 'Không thể kích hoạt VIP lúc này, vui lòng thử lại.' });
            }

            vipExpiresIso = vipRes.expiresAtIso;
            targetRole = vipRes.role || 'vip';

            const [{ data: profMeta }, existingGamif] = await Promise.all([
                supabaseAdmin.from('profiles').select('name, email, xu').eq('id', tx.user_id).maybeSingle(),
                Gamification.findOne({ user_id: tx.user_id }).select('xu').lean().catch(() => null)
            ]);
            const curXu = (existingGamif && typeof existingGamif.xu === 'number')
                ? existingGamif.xu
                : (Number(profMeta?.xu) || 0);

            await recordCoinLedgerEntry({
                user_id: tx.user_id,
                user_name: profMeta?.name || '',
                user_email: profMeta?.email || '',
                source: 'grant_vip',
                delta_xu: 0,
                delta_xp: 0,
                vip_days: vipSpec.days,
                balance_before: curXu,
                balance_after: curXu,
                reason: note || tx.transfer_content || `Xác nhận mua ${vipSpec.code} (${vipSpec.days} ngày)`,
                actor_type: 'admin',
                actor_id: req.admin?.id || '',
                actor_name: req.admin?.profile?.name || 'Admin',
                metadata: {
                    tx_id: id,
                    plan_code: tx.plan_code || vipSpec.code,
                    subscription_plan: vipSpec.subscriptionPlan,
                    amount_vnd: Number(tx.amount_vnd) || 0,
                    expires_at: vipRes.expiresAtIso,
                    previous_expires_at: vipRes.previousExpiresAtIso
                }
            });
        }

        // Nếu là nạp Xu → seed Gamification từ profiles nếu chưa có để không reset số dư về 20, rồi $inc nguyên tử
        if (tx.type === 'xu_topup' && Number(tx.xu_amount) > 0) {
            const addXu = Number(tx.xu_amount);
            const { data: profMeta } = await supabaseAdmin
                .from('profiles')
                .select('name, email, xu, xp, level')
                .eq('id', tx.user_id)
                .maybeSingle();

            const seedXu = (profMeta?.xu != null && Number.isFinite(Number(profMeta.xu))) ? Number(profMeta.xu) : 20;
            const seedXp = (profMeta?.xp != null && Number.isFinite(Number(profMeta.xp))) ? Number(profMeta.xp) : 100;
            const seedLvl = (profMeta?.level != null && Number.isFinite(Number(profMeta.level))) ? Number(profMeta.level) : 1;

            const existingGamif = await Gamification.findOne({ user_id: tx.user_id }).select('_id').lean();
            if (!existingGamif) {
                try {
                    await Gamification.create({
                        user_id: tx.user_id,
                        xu: seedXu,
                        xu_lifetime: seedXu,
                        xp: seedXp,
                        level: seedLvl
                    });
                } catch (createErr) {
                    const isDup = createErr && (createErr.code === 11000 || createErr.code === 11001);
                    if (!isDup) throw createErr;
                }
            }

            const updatedGamif = await Gamification.findOneAndUpdate(
                { user_id: tx.user_id },
                { $inc: { xu: addXu, xu_lifetime: addXu }, $set: { updated_at: new Date(nowIso) } },
                { returnDocument: 'after' }
            ).lean();

            let balanceBefore = null;
            let balanceAfter = null;
            if (updatedGamif && updatedGamif.xu !== undefined) {
                updatedXuValue = updatedGamif.xu;
                balanceAfter = Number(updatedGamif.xu);
                balanceBefore = balanceAfter - addXu;
                const { error: syncErr } = await supabaseAdmin
                    .from('profiles')
                    .update({ xu: updatedGamif.xu, updated_at: nowIso })
                    .eq('id', tx.user_id);
                if (syncErr) console.warn('[Transaction] sync profiles.xu warn:', syncErr.message);
            } else {
                balanceBefore = seedXu;
                const newXu = balanceBefore + addXu;
                updatedXuValue = newXu;
                balanceAfter = newXu;
                const { error: syncErr } = await supabaseAdmin
                    .from('profiles')
                    .update({ xu: newXu, updated_at: nowIso })
                    .eq('id', tx.user_id);
                if (syncErr) console.warn('[Transaction] fallback sync profiles.xu warn:', syncErr.message);
            }

            await recordCoinLedgerEntry({
                user_id: tx.user_id,
                user_name: profMeta?.name || '',
                user_email: profMeta?.email || '',
                source: 'xu_topup',
                delta_xu: addXu,
                delta_xp: 0,
                balance_before: balanceBefore,
                balance_after: balanceAfter,
                reason: note || tx.transfer_content || `Nạp +${addXu} Xu (${tx.plan_code || 'TOPUP'})`,
                actor_type: 'admin',
                actor_id: req.admin?.id || '',
                actor_name: req.admin?.profile?.name || 'Admin',
                metadata: {
                    tx_id: id,
                    plan_code: tx.plan_code || '',
                    amount_vnd: Number(tx.amount_vnd) || 0,
                    transfer_content: tx.transfer_content || ''
                }
            });
        }

        invalidatePaymentCache();

        // Xóa cache profile/comments/hub/leaderboard & phát realtime cho user ngay lập tức
        try { if (typeof global.clearUserProfileCache === 'function') global.clearUserProfileCache(tx.user_id); } catch (_) {}
        try { if (typeof global.clearCommentProfileCache === 'function') global.clearCommentProfileCache(tx.user_id); } catch (_) {}
        try { if (typeof global.invalidateHomeShowcaseCommentsCache === 'function') global.invalidateHomeShowcaseCommentsCache(); } catch (_) {}
        try { if (typeof global.clearLeaderboardMetaCache === 'function') global.clearLeaderboardMetaCache(tx.user_id); } catch (_) {}
        try {
            if (typeof global.invalidateCommunityHubCache === 'function') {
                global.invalidateCommunityHubCache();
            } else {
                const communityHub = require('../lib/communityHub.service');
                if (communityHub && typeof communityHub.invalidateCommunityHubCache === 'function') {
                    communityHub.invalidateCommunityHubCache();
                }
            }
        } catch (_) {}
        try {
            if (typeof global.emitUserRealtimeUpdate === 'function') {
                global.emitUserRealtimeUpdate(tx.user_id, {
                    type: tx.type === 'vip_purchase' ? 'vip_updated' : 'payment_confirmed',
                    source: 'payment_confirm',
                    txType: tx.type,
                    xu_amount: tx.xu_amount || 0,
                    ...(updatedXuValue !== undefined ? { xu: updatedXuValue, coins: updatedXuValue } : {}),
                    ...(vipExpiresIso ? { vip_expires: vipExpiresIso, role: targetRole || 'vip' } : {})
                });
            }
        } catch (_) {}

        try {
            const adminRoutes = require('./admin.routes');
            if (adminRoutes.invalidateAdminCache) {
                adminRoutes.invalidateAdminCache('dashboard');
                adminRoutes.invalidateAdminCache('transactions');
                adminRoutes.invalidateAdminCache('users');
            }
        } catch (e) {}

        // Ghi log bất đồng bộ (non-blocking)
        if (AdminLog && typeof AdminLog.create === 'function') {
            AdminLog.create({
                admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
                action: 'confirm_payment', target_type: 'transaction', target_id: id,
                before: { status: 'pending' }, after: { status: 'confirmed', note },
                note: `Xác nhận ${tx.type} - ${tx.plan_code} - ${tx.transfer_content}`,
                ip: req.ip
            }).catch(() => {});
        }

        return res.json({ success: true, message: 'Đã xác nhận giao dịch thành công!' });

    } catch (err) {
        console.error('[Transaction] confirm error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

// ── PUT /api/transactions/:id/reject — Admin từ chối ─────────────────────────
router.put('/:id/reject', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { note = '' } = req.body || {};

        const { data: existingTx } = await supabaseAdmin
            .from('transactions')
            .select('id, user_id, type, status')
            .eq('id', id)
            .single();

        if (!existingTx) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy giao dịch.' });
        }
        if (existingTx.status !== 'pending') {
            return res.status(409).json({ success: false, message: 'Giao dịch đã được xử lý trước đó.' });
        }

        const { data: rejectedTx, error: rejectErr } = await supabaseAdmin
            .from('transactions')
            .update({
                status: 'rejected', note,
                confirmed_by: req.admin.id,
                confirmed_at: new Date().toISOString()
            })
            .eq('id', id)
            .eq('status', 'pending')
            .select()
            .single();

        if (rejectErr || !rejectedTx) {
            return res.status(409).json({ success: false, message: 'Giao dịch đã được xử lý trước đó.' });
        }

        invalidatePaymentCache();

        try {
            if (typeof global.clearUserProfileCache === 'function') {
                global.clearUserProfileCache(rejectedTx.user_id);
            }
        } catch (_) {}
        try {
            if (typeof global.emitUserRealtimeUpdate === 'function') {
                global.emitUserRealtimeUpdate(rejectedTx.user_id, {
                    type: 'payment_rejected',
                    source: 'payment_reject',
                    txId: id,
                    txType: rejectedTx.type,
                    note
                });
            }
        } catch (_) {}

        try {
            const adminRoutes = require('./admin.routes');
            if (adminRoutes.invalidateAdminCache) {
                adminRoutes.invalidateAdminCache('dashboard');
                adminRoutes.invalidateAdminCache('transactions');
            }
        } catch (e) {}

        if (AdminLog && typeof AdminLog.create === 'function') {
            AdminLog.create({
                admin_id: req.admin.id, admin_name: req.admin.profile?.name || 'Admin',
                action: 'reject_payment', target_type: 'transaction', target_id: id,
                before: { status: 'pending' },
                after: { status: 'rejected', note }, note, ip: req.ip
            }).catch(() => {});
        }

        return res.json({ success: true, message: 'Đã từ chối giao dịch.' });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

global.invalidatePaymentCache = invalidatePaymentCache;
router.invalidatePaymentCache = invalidatePaymentCache;
module.exports = router;

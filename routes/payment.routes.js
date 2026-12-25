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
        const { type, amount_vnd = 0, xu_amount = 0, plan_code = '', transfer_content = '' } = req.body;

        if (!type) return res.status(400).json({ success: false, message: 'Thiếu loại giao dịch.' });

        const { data: tx, error } = await supabaseAdmin
            .from('transactions')
            .insert({
                user_id: req.user.id,
                type, amount_vnd, xu_amount, plan_code,
                transfer_content, status: 'pending'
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
        const { note = '' } = req.body;

        // Lấy transaction
        const { data: tx } = await supabaseAdmin
            .from('transactions')
            .select('*')
            .eq('id', id)
            .single();

        if (!tx) return res.status(404).json({ success: false, message: 'Không tìm thấy giao dịch.' });
        if (tx.status === 'confirmed') return res.status(400).json({ success: false, message: 'Giao dịch đã được xác nhận trước đó.' });

        const nowIso = new Date().toISOString();

        // Cập nhật trạng thái nguyên tử chống Admin bấm xác nhận trùng đồng thời
        const { data: confirmedTx, error: confirmErr } = await supabaseAdmin
            .from('transactions')
            .update({
                status: 'confirmed', note,
                confirmed_by: req.admin.id,
                confirmed_at: nowIso
            })
            .eq('id', id)
            .neq('status', 'confirmed')
            .select()
            .single();

        if (confirmErr || !confirmedTx) {
            return res.status(400).json({ success: false, message: 'Giao dịch đã được xác nhận trước đó.' });
        }

        const parallelTasks = [];
        let updatedXuValue;
        let vipExpiresIso = null;
        let targetRole = null;

        // Nếu là mua VIP → tạo subscription + nâng role profiles lên 'vip' (giữ nguyên nếu là admin)
        if (tx.type === 'vip_purchase') {
            const planDays = tx.plan_code === 'PREMIUM' ? 30 : tx.plan_code === 'FAMILY' ? 365 : 30;
            const expires  = new Date();
            expires.setDate(expires.getDate() + planDays);
            vipExpiresIso = expires.toISOString();

            parallelTasks.push(
                supabaseAdmin.from('vip_subscriptions').insert({
                    user_id: tx.user_id, plan: tx.plan_code || 'PREMIUM',
                    status: 'active',
                    started_at: nowIso,
                    expires_at: vipExpiresIso,
                    payment_ref: tx.transfer_content
                })
            );
            parallelTasks.push(
                (async () => {
                    const { data: prof } = await supabaseAdmin.from('profiles').select('role').eq('id', tx.user_id).single();
                    targetRole = prof?.role === 'admin' ? 'admin' : 'vip';
                    const patch = { updated_at: nowIso };
                    if (prof?.role !== 'admin') patch.role = 'vip';
                    await supabaseAdmin.from('profiles').update(patch).eq('id', tx.user_id);
                })()
            );
        }

        // Nếu là nạp Xu → cộng nguyên tử MongoDB Gamification rồi đồng bộ số dư chuẩn sang Supabase profiles
        if (tx.type === 'xu_topup' && tx.xu_amount > 0) {
            parallelTasks.push(
                (async () => {
                    const updatedGamif = await Gamification.findOneAndUpdate(
                        { user_id: tx.user_id },
                        { $inc: { xu: tx.xu_amount, xu_lifetime: tx.xu_amount }, $set: { updated_at: new Date(nowIso) } },
                        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
                    ).lean();
                    let balanceBefore = null;
                    let balanceAfter = null;
                    if (updatedGamif && updatedGamif.xu !== undefined) {
                        updatedXuValue = updatedGamif.xu;
                        balanceAfter = Number(updatedGamif.xu);
                        balanceBefore = balanceAfter - Number(tx.xu_amount);
                        await supabaseAdmin.from('profiles').update({ xu: updatedGamif.xu, updated_at: nowIso }).eq('id', tx.user_id);
                    } else {
                        const { data: prof } = await supabaseAdmin.from('profiles').select('xu').eq('id', tx.user_id).single();
                        balanceBefore = Number(prof?.xu || 0);
                        const newXu = balanceBefore + Number(tx.xu_amount);
                        updatedXuValue = newXu;
                        balanceAfter = newXu;
                        await supabaseAdmin.from('profiles').update({ xu: newXu, updated_at: nowIso }).eq('id', tx.user_id);
                    }
                    const { data: profMeta } = await supabaseAdmin
                        .from('profiles')
                        .select('name, email')
                        .eq('id', tx.user_id)
                        .maybeSingle();
                    await recordCoinLedgerEntry({
                        user_id: tx.user_id,
                        user_name: profMeta?.name || '',
                        user_email: profMeta?.email || '',
                        source: 'xu_topup',
                        delta_xu: Number(tx.xu_amount),
                        delta_xp: 0,
                        balance_before: balanceBefore,
                        balance_after: balanceAfter,
                        reason: note || tx.transfer_content || `Nạp +${tx.xu_amount} Xu (${tx.plan_code || 'TOPUP'})`,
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
                })()
            );
        }

        await Promise.all(parallelTasks);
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
        const { note = '' } = req.body;

        await supabaseAdmin.from('transactions').update({
            status: 'rejected', note,
            confirmed_by: req.admin.id,
            confirmed_at: new Date().toISOString()
        }).eq('id', id);

        invalidatePaymentCache();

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
                after: { status: 'rejected', note }, note, ip: req.ip
            }).catch(() => {});
        }

        return res.json({ success: true, message: 'Đã từ chối giao dịch.' });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server.' });
    }
});

router.invalidatePaymentCache = invalidatePaymentCache;
module.exports = router;

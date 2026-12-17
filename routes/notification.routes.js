/**
 * routes/notification.routes.js
 * Persistent user notifications stored exclusively in MongoDB Atlas (UserNotification)
 * + Pull-on-Read global/targeted Admin broadcasts (WebAnnouncement, 10s RAM cache + Redis Pub/Sub invalidation)
 * + read-only transaction feed from Supabase transactions.
 * TUYỆT ĐỐI KHÔNG ghi notifications vào Supabase auth.users.user_metadata để tránh race condition & phình JWT.
 */
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth.middleware');
const { supabaseAdmin } = require('../lib/supabase');
const UserNotification = require('../models/UserNotification');
const WebAnnouncement = require('../models/WebAnnouncement');

const VIP_STATUS_CACHE_TTL_MS = 60 * 1000;
const MAX_VIP_STATUS_CACHE_ENTRIES = 5000;
const _vipStatusFallbackCache = new Map();

function setVipFallbackCache(userId, isVip) {
    if (!userId) return;
    if (_vipStatusFallbackCache.has(userId)) {
        _vipStatusFallbackCache.delete(userId);
    } else if (_vipStatusFallbackCache.size >= MAX_VIP_STATUS_CACHE_ENTRIES) {
        const oldestKey = _vipStatusFallbackCache.keys().next().value;
        if (oldestKey !== undefined) _vipStatusFallbackCache.delete(oldestKey);
    }
    _vipStatusFallbackCache.set(userId, { isVip: Boolean(isVip), ts: Date.now() });
}

function getVipFallbackCache(userId) {
    if (!userId || !_vipStatusFallbackCache.has(userId)) return null;
    const entry = _vipStatusFallbackCache.get(userId);
    if (!entry || (Date.now() - entry.ts > VIP_STATUS_CACHE_TTL_MS)) {
        _vipStatusFallbackCache.delete(userId);
        return null;
    }
    return entry.isVip;
}

function setNoStoreHeaders(res, { isPrivate = false, varyAuth = false } = {}) {
    res.setHeader(
        'Cache-Control',
        isPrivate
            ? 'private, no-store, no-cache, must-revalidate'
            : 'no-store, no-cache, must-revalidate'
    );
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    if (varyAuth) {
        res.setHeader('Vary', 'Authorization, Cookie');
    }
}

// Áp header chống cache tầng router để kể cả phản hồi 401 từ requireAuth cũng có CDN-Cache-Control: no-store + Vary
router.use((req, res, next) => {
    const isPublic = req.path === '/public';
    setNoStoreHeaders(res, { isPrivate: !isPublic, varyAuth: !isPublic });
    next();
});

async function trimArrayFieldIfOversized(userId, fieldName, currentLength, maxLen = 200, triggerLen = 220) {
    if (!userId || !fieldName || Number(currentLength) <= triggerLen) return;
    try {
        await UserNotification.updateOne(
            { user_id: userId },
            { $push: { [fieldName]: { $each: [], $slice: -maxLen } } }
        );
    } catch (_) {}
}

function mapBroadcastToNotifItem(ann, readBroadcastSet = null) {
    const id = String(ann.id || '');
    const isRead = readBroadcastSet ? readBroadcastSet.has(id) : false;
    const createdAt = ann.starts_at
        ? new Date(ann.starts_at).toISOString()
        : (ann.created_at ? new Date(ann.created_at).toISOString() : new Date().toISOString());

    return {
        id,
        title: ann.title || 'Thông báo',
        message: ann.message || '',
        detail: ann.detail || ann.message || '',
        type: ann.type || 'system',
        badge_label: ann.badge_label || '',
        link: ann.link || '/profile?tab=notifications',
        cta_label: ann.cta_label || '',
        is_pinned: Boolean(ann.is_pinned),
        is_broadcast: true,
        target_audience: ann.target_audience || 'all',
        createdAt,
        read: isRead,
        isRead: isRead
    };
}

async function resolveIsVipUser(req) {
    const userId = String(req.user?.id || '').trim();
    const profile = req.user?.profile || {};
    const role = String(profile.role || '').trim().toLowerCase();
    if (['admin', 'superadmin', 'moderator'].includes(role)) {
        setVipFallbackCache(userId, true);
        return true;
    }

    const plan = String(profile.plan || profile.vip_plan || '').trim().toUpperCase();
    if (profile.is_vip === true || (plan && plan !== 'FREE')) {
        if (!profile.vip_expires_at || new Date(profile.vip_expires_at).getTime() > Date.now()) {
            setVipFallbackCache(userId, true);
            return true;
        }
    }

    try {
        const { data: sub, error } = await supabaseAdmin
            .from('vip_subscriptions')
            .select('plan, status, expires_at')
            .eq('user_id', userId)
            .eq('status', 'active')
            .gt('expires_at', new Date().toISOString())
            .order('expires_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (!error) {
            const isVip = Boolean(sub && String(sub.plan || 'VIP').toUpperCase() !== 'FREE');
            setVipFallbackCache(userId, isVip);
            return isVip;
        }
        console.warn('[Notifications] resolveIsVipUser query warn:', error.message);
    } catch (err) {
        console.warn('[Notifications] resolveIsVipUser error:', err?.message || err);
    }

    // Fallback 60s RAM khi Supabase chập chờn để tránh hạ hạng user VIP nhầm
    const cachedFallback = getVipFallbackCache(userId);
    if (cachedFallback !== null) return cachedFallback;
    return false;
}

function matchesUserAudience(ann, userId, isVip) {
    if (!ann) return false;
    const audience = String(ann.target_audience || 'all').toLowerCase();
    if (audience === 'public') return true;
    if (audience === 'guest') return false;
    if (audience === 'all') return true;
    if (audience === 'vip') return Boolean(isVip);
    if (audience === 'free') return !isVip;
    if (audience === 'specific_users') {
        return Array.isArray(ann.target_user_ids) && ann.target_user_ids.includes(String(userId));
    }
    return false;
}

// ── GET /api/notifications/public — Thông báo công khai & dành riêng cho Khách (không cần đăng nhập, no-store tuyệt đối) ──
router.get('/public', async (req, res) => {
    try {
        setNoStoreHeaders(res, { isPrivate: false });
        const { items: activeBroadcasts, degraded, source } = await WebAnnouncement.getActiveCachedWithMeta();

        if (degraded && source === 'error_empty') {
            return res.status(503).json({
                success: false,
                degraded: true,
                data: [],
                message: 'Hệ thống thông báo đang tạm đồng bộ, vui lòng thử lại sau ít giây.'
            });
        }

        const publicItems = (activeBroadcasts || [])
            .filter((ann) => ann && (ann.target_audience === 'public' || ann.target_audience === 'guest'))
            .map((ann) => mapBroadcastToNotifItem(ann, null))
            .sort((a, b) => (Number(b.is_pinned) - Number(a.is_pinned)) || (new Date(b.createdAt || 0) - new Date(a.createdAt || 0)))
            .slice(0, 20);

        return res.json({
            success: true,
            data: publicItems,
            ...(degraded ? { degraded: true } : {})
        });
    } catch (err) {
        console.error('[Notifications] GET public error:', err);
        setNoStoreHeaders(res, { isPrivate: false });
        return res.status(503).json({ success: false, degraded: true, data: [] });
    }
});

// ── GET /api/notifications — Lấy danh sách thông báo của user (MongoDB SSOT + Pull-on-Read Broadcasts) ──
router.get('/', requireAuth, async (req, res) => {
    try {
        setNoStoreHeaders(res, { isPrivate: true, varyAuth: true });
        const userId = String(req.user.id);
        let storedNotifs = [];

        // 1. Lấy song song UserNotification + Active WebAnnouncements (10s RAM cache + fallback an toàn)
        let mongoDoc = null;
        let mongoReadFailed = false;
        const [mongoRes, broadcastMeta] = await Promise.all([
            UserNotification.findOne({ user_id: userId }).maxTimeMS(3000).lean().catch((mErr) => {
                mongoReadFailed = true;
                console.warn('[Notifications] Mongo read warn:', mErr.message);
                return null;
            }),
            WebAnnouncement.getActiveCachedWithMeta().catch(() => ({
                items: [],
                degraded: true,
                source: 'error_empty'
            }))
        ]);
        mongoDoc = mongoRes;
        const activeBroadcasts = Array.isArray(broadcastMeta?.items) ? broadcastMeta.items : [];
        const broadcastsDegraded = Boolean(broadcastMeta?.degraded);

        if (mongoDoc && Array.isArray(mongoDoc.notifications) && mongoDoc.notifications.length > 0) {
            storedNotifs = mongoDoc.notifications.map((n) => ({
                ...n,
                id: String(n.id || n._id || ''),
                read: !!(n.read || n.isRead),
                isRead: !!(n.read || n.isRead)
            }));
        }

        // 2. Chỉ đọc một lần từ legacy user_metadata nếu user chưa có document trên MongoDB (read-only migration, bỏ qua nếu Mongo lỗi đọc)
        const legacyMeta = (!mongoReadFailed && !mongoDoc && req.user?.user_metadata) ? req.user.user_metadata : {};
        if (!mongoReadFailed && !mongoDoc && !storedNotifs.length && Array.isArray(legacyMeta.notifications) && legacyMeta.notifications.length > 0) {
            storedNotifs = legacyMeta.notifications.map((n) => ({
                ...n,
                id: String(n.id || n._id || ''),
                read: !!(n.read || n.isRead),
                isRead: !!(n.read || n.isRead)
            }));
        }

        // Danh sách các ID thông báo user đã chủ động xóa (không bao giờ tự sinh lại)
        const deletedIds = new Set([
            ...(Array.isArray(mongoDoc?.deleted_ids) ? mongoDoc.deleted_ids.map(String) : []),
            ...(Array.isArray(legacyMeta?.deleted_notif_ids) ? legacyMeta.deleted_notif_ids.map(String) : [])
        ]);

        const readBroadcastIds = new Set(
            Array.isArray(mongoDoc?.read_broadcast_ids) ? mongoDoc.read_broadcast_ids.map(String) : []
        );

        if (deletedIds.size > 0) {
            storedNotifs = storedNotifs.filter((n) => !deletedIds.has(String(n.id || n._id || '')));
        }

        // 3. Lọc thông báo toàn hệ thống / theo phân khúc (Pull-on-Read — Zero Fan-Out)
        let matchingBroadcasts = [];
        if (Array.isArray(activeBroadcasts) && activeBroadcasts.length > 0) {
            const needsVipLookup = activeBroadcasts.some(
                (ann) => ann && (ann.target_audience === 'vip' || ann.target_audience === 'free')
            );
            const isVip = needsVipLookup ? await resolveIsVipUser(req) : false;
            matchingBroadcasts = activeBroadcasts
                .filter((ann) => ann && !deletedIds.has(String(ann.id)) && matchesUserAudience(ann, userId, isVip))
                .map((ann) => mapBroadcastToNotifItem(ann, readBroadcastIds));
        }

        const hasActiveAdminCommunity = matchingBroadcasts.some(
            (b) => b.type === 'community' || b.type === 'telegram'
        );

        // 4. Tự động lấy các giao dịch nạp xu/tiêu xu từ bảng transactions chuyển thành thông báo
        let hasNewAutoNotifs = false;
        try {
            const { data: txs } = await supabaseAdmin
                .from('transactions')
                .select('*')
                .eq('user_id', userId)
                .order('created_at', { ascending: false })
                .limit(40);

            const existingIds = new Set(storedNotifs.map((n) => String(n.id || n._id || '')));

            if (txs && txs.length > 0) {
                for (const tx of txs) {
                    const notifId = 'tx_' + tx.id;
                    if (!existingIds.has(notifId) && !deletedIds.has(notifId)) {
                        let title = 'Biến Động Tài Khoản';
                        let type = 'system';
                        let link = '/profile?tab=notifications';
                        let ctaLabel = '';
                        const content = String(tx.transfer_content || tx.note || 'Giao dịch thành công').trim();

                        if (tx.xu_amount < 0 || content.toLowerCase().includes('mua')) {
                            title = 'Mua Vật Phẩm Cửa Hàng';
                            type = 'shop';
                            link = '/profile?tab=shop';
                            ctaLabel = 'Xem tủ đồ';
                        } else if (tx.xu_amount > 0 || tx.amount_vnd > 0) {
                            title = 'Cộng Xu Thành Công';
                            type = 'coin';
                            link = '/profile?tab=account';
                        } else if (tx.type === 'vip_purchase' || tx.type === 'xu_redeem_vip') {
                            title = 'Kích Hoạt Gói VIP';
                            type = 'vip';
                            link = '/profile?tab=shop';
                        }

                        const formattedXu = tx.xu_amount
                            ? ` (${tx.xu_amount > 0 ? '+' : ''}${Number(tx.xu_amount).toLocaleString('vi-VN')} Xu)`
                            : '';
                        storedNotifs.push({
                            id: notifId,
                            title,
                            message: `${content}${formattedXu}`,
                            detail: `${content}${formattedXu}`,
                            type,
                            cta_label: ctaLabel,
                            link,
                            amount: tx.xu_amount || 0,
                            createdAt: tx.created_at || new Date().toISOString(),
                            read: true,
                            isRead: true
                        });
                        existingIds.add(notifId);
                        hasNewAutoNotifs = true;
                    }
                }
            }
        } catch (txErr) {
            console.warn('[Notifications] Transactions fetch warn:', txErr.message);
        }

        // 5. Luôn đảm bảo có thông báo chào mừng nếu hộp thư cá nhân rỗng (chỉ khi Mongo đọc sạch & user chưa xóa)
        const existingIds = new Set(storedNotifs.map((n) => String(n.id || n._id || '')));
        const welcomeId = 'welcome_' + userId;
        if (!mongoReadFailed && !existingIds.has(welcomeId) && !deletedIds.has(welcomeId) && storedNotifs.length === 0) {
            storedNotifs.push({
                id: welcomeId,
                title: 'Chào Mừng Đến Với APhim!',
                message: 'Khám phá kho phim 4K không quảng cáo và điểm danh mỗi ngày để nhận Xu đổi quà.',
                detail: 'Chào mừng bạn gia nhập APhim. Hãy điểm danh mỗi ngày để tích lũy Xu, mở khóa khung avatar độc quyền và trải nghiệm kho phim 4K UltraHD mượt mà trên Web, Mobile và Smart TV.',
                type: 'system',
                link: '/profile?tab=quests',
                cta_label: 'Điểm danh ngay',
                createdAt: req.user.created_at || new Date(Date.now() - 60000).toISOString(),
                read: false,
                isRead: false
            });
            existingIds.add(welcomeId);
            hasNewAutoNotifs = true;
        }

        // 5b. Fallback Telegram: chỉ tự chèn nếu Mongo & Broadcasts khỏe và Admin chưa có thông báo Cộng đồng đang hoạt động
        const tgNotifId = 'tg_community_2026_' + userId;
        if (!mongoReadFailed && !broadcastsDegraded && !hasActiveAdminCommunity && !existingIds.has(tgNotifId) && !deletedIds.has(tgNotifId)) {
            storedNotifs.push({
                id: tgNotifId,
                title: 'Tham Gia Nhóm Telegram APhim',
                message: 'Cập nhật phim mới mỗi ngày, nhận link dự phòng tức thì và yêu cầu phim 4K.',
                detail: 'Tham gia cộng đồng Telegram chính thức của APhim để nhận thông báo tập mới sớm nhất mỗi ngày, cập nhật tên miền dự phòng khi bị chặn và gửi yêu cầu phim 4K trực tiếp cho đội ngũ.',
                type: 'telegram',
                link: 'https://t.me/+VsCfrulXuXw1NTE9',
                cta_label: 'Vào nhóm Telegram',
                createdAt: new Date().toISOString(),
                read: false,
                isRead: false
            });
            existingIds.add(tgNotifId);
            hasNewAutoNotifs = true;
        }

        // 6. Lưu phần thông báo cá nhân (TUYỆT ĐỐI KHÔNG $set ghi đè khi mongoReadFailed = true!)
        storedNotifs.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        storedNotifs = storedNotifs.slice(0, 100);

        if (!mongoReadFailed && (hasNewAutoNotifs || !mongoDoc)) {
            try {
                await UserNotification.findOneAndUpdate(
                    { user_id: userId },
                    {
                        $set: {
                            notifications: storedNotifs,
                            deleted_ids: Array.from(deletedIds).slice(-200),
                            updated_at: new Date()
                        }
                    },
                    { upsert: true }
                );
            } catch (saveErr) {
                console.warn('[Notifications] Mongo save warn:', saveErr.message);
            }
        }

        // 7. Gộp Broadcast + Cá nhân (ưu tiên Ghim lên đầu, sau đó mới nhất trước)
        const mergedMap = new Map();
        for (const b of matchingBroadcasts) {
            mergedMap.set(b.id, b);
        }
        for (const p of storedNotifs) {
            const pid = String(p.id || p._id || '');
            if (!pid || mergedMap.has(pid)) continue;
            mergedMap.set(pid, p);
        }

        const mergedList = Array.from(mergedMap.values()).sort((a, b) => {
            const pinDiff = (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0);
            if (pinDiff !== 0) return pinDiff;
            return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        });

        return res.json({
            success: true,
            data: mergedList.slice(0, 120),
            ...(broadcastsDegraded ? { broadcastsDegraded: true } : {}),
            ...(mongoReadFailed ? { personalDegraded: true } : {})
        });

    } catch (err) {
        console.error('[Notifications] GET error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi lấy thông báo' });
    }
});

// ── PUT /api/notifications/read-all — Đánh dấu tất cả là đã đọc (atomic, không ghi đè mất dữ liệu) ──
router.put('/read-all', requireAuth, async (req, res) => {
    try {
        setNoStoreHeaders(res, { isPrivate: true, varyAuth: true });
        const userId = String(req.user.id);

        const [doc, activeBroadcasts] = await Promise.all([
            UserNotification.findOne({ user_id: userId }, { _id: 1, read_broadcast_ids: 1 }).maxTimeMS(3000).lean(),
            WebAnnouncement.getActiveCached().catch(() => [])
        ]);

        const broadcastIds = [];
        const seenIds = new Set();
        for (const ann of activeBroadcasts || []) {
            const aid = ann && ann.id ? String(ann.id) : '';
            if (!aid || ann.target_audience === 'guest' || seenIds.has(aid)) continue;
            seenIds.add(aid);
            broadcastIds.push(aid);
        }

        if (doc) {
            const updateOps = {
                $set: {
                    'notifications.$[].read': true,
                    'notifications.$[].isRead': true,
                    updated_at: new Date()
                }
            };
            if (broadcastIds.length > 0) {
                updateOps.$addToSet = { read_broadcast_ids: { $each: broadcastIds } };
            }
            await UserNotification.updateOne({ user_id: userId }, updateOps);
            const approxLen = (Array.isArray(doc.read_broadcast_ids) ? doc.read_broadcast_ids.length : 0) + broadcastIds.length;
            await trimArrayFieldIfOversized(userId, 'read_broadcast_ids', approxLen);
        } else {
            const meta = req.user.user_metadata || {};
            const legacyNotifs = Array.isArray(meta.notifications)
                ? meta.notifications.map((n) => ({ ...n, read: true, isRead: true })).slice(0, 100)
                : [];
            const updateOps = {
                $setOnInsert: {
                    notifications: legacyNotifs,
                    deleted_ids: Array.isArray(meta.deleted_notif_ids) ? meta.deleted_notif_ids.map(String).slice(-200) : []
                },
                $set: { updated_at: new Date() }
            };
            if (broadcastIds.length > 0) {
                updateOps.$addToSet = { read_broadcast_ids: { $each: broadcastIds.slice(-200) } };
            }
            await UserNotification.findOneAndUpdate({ user_id: userId }, updateOps, { upsert: true });
        }

        return res.json({ success: true });
    } catch (err) {
        console.error('[Notifications] PUT read-all error:', err);
        return res.status(500).json({ success: false });
    }
});

// ── PUT /api/notifications/:id/read — Đánh dấu 1 thông báo là đã đọc (atomic $addToSet / $pull / positional) ──
router.put('/:id/read', requireAuth, async (req, res) => {
    try {
        setNoStoreHeaders(res, { isPrivate: true, varyAuth: true });
        const userId = String(req.user.id);
        const notifId = String(req.params.id || '').trim();
        if (!notifId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã thông báo.' });
        }
        const readState = (req.body && typeof req.body.read === 'boolean') ? req.body.read : true;

        if (notifId.startsWith('ann_')) {
            const updatedDoc = await UserNotification.findOneAndUpdate(
                { user_id: userId },
                {
                    ...(readState
                        ? { $addToSet: { read_broadcast_ids: notifId } }
                        : { $pull: { read_broadcast_ids: notifId } }),
                    $set: { updated_at: new Date() }
                },
                { upsert: true, new: true, projection: { read_broadcast_ids: 1 } }
            );
            await trimArrayFieldIfOversized(userId, 'read_broadcast_ids', updatedDoc?.read_broadcast_ids?.length || 0);
            return res.json({ success: true, read: readState });
        }

        const personalUpdate = await UserNotification.updateOne(
            { user_id: userId, 'notifications.id': notifId },
            {
                $set: {
                    'notifications.$.read': readState,
                    'notifications.$.isRead': readState,
                    updated_at: new Date()
                }
            }
        );

        if (!personalUpdate || personalUpdate.matchedCount === 0) {
            const updatedDoc = await UserNotification.findOneAndUpdate(
                { user_id: userId },
                {
                    ...(readState
                        ? { $addToSet: { read_broadcast_ids: notifId } }
                        : { $pull: { read_broadcast_ids: notifId } }),
                    $set: { updated_at: new Date() }
                },
                { upsert: true, new: true, projection: { read_broadcast_ids: 1 } }
            );
            await trimArrayFieldIfOversized(userId, 'read_broadcast_ids', updatedDoc?.read_broadcast_ids?.length || 0);
        }

        return res.json({ success: true, read: readState });
    } catch (err) {
        console.error('[Notifications] PUT read error:', err);
        return res.status(500).json({ success: false });
    }
});

// ── PUT /api/notifications/:id/unread — Đánh dấu 1 thông báo là chưa đọc (atomic $pull / positional) ──
router.put('/:id/unread', requireAuth, async (req, res) => {
    try {
        setNoStoreHeaders(res, { isPrivate: true, varyAuth: true });
        const userId = String(req.user.id);
        const notifId = String(req.params.id || '').trim();
        if (!notifId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã thông báo.' });
        }

        if (notifId.startsWith('ann_')) {
            await UserNotification.updateOne(
                { user_id: userId },
                {
                    $pull: { read_broadcast_ids: notifId },
                    $set: { updated_at: new Date() }
                }
            );
            return res.json({ success: true, read: false });
        }

        const personalUpdate = await UserNotification.updateOne(
            { user_id: userId, 'notifications.id': notifId },
            {
                $set: {
                    'notifications.$.read': false,
                    'notifications.$.isRead': false,
                    updated_at: new Date()
                },
                $pull: { read_broadcast_ids: notifId }
            }
        );

        if (!personalUpdate || personalUpdate.matchedCount === 0) {
            await UserNotification.updateOne(
                { user_id: userId },
                {
                    $pull: { read_broadcast_ids: notifId },
                    $set: { updated_at: new Date() }
                }
            );
        }

        return res.json({ success: true, read: false });
    } catch (err) {
        console.error('[Notifications] PUT unread error:', err);
        return res.status(500).json({ success: false });
    }
});

// ── DELETE /api/notifications/:id — Xóa / Ẩn 1 thông báo (atomic $pull + $addToSet) ──
router.delete('/:id', requireAuth, async (req, res) => {
    try {
        setNoStoreHeaders(res, { isPrivate: true, varyAuth: true });
        const userId = String(req.user.id);
        const notifId = String(req.params.id || '').trim();
        if (!notifId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã thông báo.' });
        }

        const updatedDoc = await UserNotification.findOneAndUpdate(
            { user_id: userId },
            {
                $pull: {
                    notifications: { id: notifId },
                    read_broadcast_ids: notifId
                },
                $addToSet: { deleted_ids: notifId },
                $set: { updated_at: new Date() }
            },
            { upsert: true, new: true, projection: { deleted_ids: 1 } }
        );

        await trimArrayFieldIfOversized(userId, 'deleted_ids', updatedDoc?.deleted_ids?.length || 0);

        return res.json({ success: true });
    } catch (err) {
        console.error('[Notifications] DELETE error:', err);
        return res.status(500).json({ success: false });
    }
});

// ── POST /api/notifications — Tạo thông báo mới cho user (atomic $push) ───────
router.post('/', requireAuth, async (req, res) => {
    try {
        setNoStoreHeaders(res, { isPrivate: true, varyAuth: true });
        const userId = String(req.user.id);
        const {
            id: clientId,
            title,
            message,
            detail,
            type = 'system',
            badge_label = '',
            cta_label = '',
            amount = 0,
            link = '/profile?tab=notifications',
            createdAt
        } = req.body || {};

        if (!title && !message) {
            return res.status(400).json({ success: false, message: 'Thiếu tiêu đề hoặc nội dung thông báo' });
        }

        const notifId = clientId ? String(clientId) : ('notif_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5));

        const exists = await UserNotification.exists({ user_id: userId, 'notifications.id': notifId });
        if (exists) {
            return res.json({ success: true, duplicate: true });
        }

        const newNotif = {
            id: notifId,
            title: String(title || 'Thông báo').slice(0, 140),
            message: String(message || detail || '').slice(0, 320),
            detail: String(detail || message || '').slice(0, 2500),
            type: String(type || 'system').slice(0, 32),
            badge_label: String(badge_label || '').slice(0, 24),
            cta_label: String(cta_label || '').slice(0, 40),
            amount: Number(amount) || 0,
            link: String(link || '/profile?tab=notifications').slice(0, 500),
            createdAt: createdAt || new Date().toISOString(),
            read: false,
            isRead: false
        };

        await UserNotification.findOneAndUpdate(
            { user_id: userId },
            {
                $push: {
                    notifications: {
                        $each: [newNotif],
                        $position: 0,
                        $slice: 100
                    }
                },
                $set: { updated_at: new Date() }
            },
            { upsert: true }
        );

        try {
            const io = req.app.get('io');
            if (io) {
                io.to(`user:${userId}`).to(`user_${userId}`).emit('NEW_NOTIFICATION', newNotif);
            }
        } catch (e) {}

        return res.json({ success: true, notification: newNotif });
    } catch (err) {
        console.error('[Notifications] POST error:', err);
        return res.status(500).json({ success: false });
    }
});

module.exports = router;

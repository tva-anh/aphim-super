/**
 * routes/notification.routes.js
 * Persistent user notifications stored exclusively in MongoDB Atlas (UserNotification)
 * + Pull-on-Read global/targeted Admin broadcasts (WebAnnouncement, 30s RAM SWR cache)
 * + read-only transaction feed from Supabase transactions.
 * TUYỆT ĐỐI KHÔNG ghi notifications vào Supabase auth.users.user_metadata để tránh race condition & phình JWT.
 */
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth.middleware');
const { supabaseAdmin } = require('../lib/supabase');
const UserNotification = require('../models/UserNotification');
const WebAnnouncement = require('../models/WebAnnouncement');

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
    const profile = req.user?.profile || {};
    const role = String(profile.role || '').trim().toLowerCase();
    if (['admin', 'superadmin', 'moderator'].includes(role)) return true;

    const plan = String(profile.plan || profile.vip_plan || '').trim().toUpperCase();
    if (profile.is_vip === true || (plan && plan !== 'FREE')) {
        if (!profile.vip_expires_at || new Date(profile.vip_expires_at).getTime() > Date.now()) {
            return true;
        }
    }

    try {
        const { data: sub } = await supabaseAdmin
            .from('vip_subscriptions')
            .select('plan, status, expires_at')
            .eq('user_id', req.user.id)
            .eq('status', 'active')
            .gt('expires_at', new Date().toISOString())
            .limit(1)
            .maybeSingle();
        if (sub && String(sub.plan || 'VIP').toUpperCase() !== 'FREE') {
            return true;
        }
    } catch (_) {}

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

// ── GET /api/notifications/public — Thông báo công khai & dành riêng cho Khách (không cần đăng nhập, cache 30s) ──
router.get('/public', async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=120');
        const activeBroadcasts = await WebAnnouncement.getActiveCached();
        const publicItems = (activeBroadcasts || [])
            .filter((ann) => ann && (ann.target_audience === 'public' || ann.target_audience === 'guest'))
            .map((ann) => mapBroadcastToNotifItem(ann, null))
            .sort((a, b) => (Number(b.is_pinned) - Number(a.is_pinned)) || (new Date(b.createdAt || 0) - new Date(a.createdAt || 0)))
            .slice(0, 20);

        return res.json({
            success: true,
            data: publicItems
        });
    } catch (err) {
        console.error('[Notifications] GET public error:', err);
        return res.status(500).json({ success: false, data: [] });
    }
});

// ── GET /api/notifications — Lấy danh sách thông báo của user (MongoDB SSOT + Pull-on-Read Broadcasts) ──
router.get('/', requireAuth, async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const userId = String(req.user.id);
        let storedNotifs = [];

        // 1. Lấy song song UserNotification + Active WebAnnouncements (30s RAM SWR cache)
        let mongoDoc = null;
        const [mongoRes, activeBroadcasts] = await Promise.all([
            UserNotification.findOne({ user_id: userId }).lean().catch((mErr) => {
                console.warn('[Notifications] Mongo read warn:', mErr.message);
                return null;
            }),
            WebAnnouncement.getActiveCached().catch(() => [])
        ]);
        mongoDoc = mongoRes;

        if (mongoDoc && Array.isArray(mongoDoc.notifications) && mongoDoc.notifications.length > 0) {
            storedNotifs = mongoDoc.notifications.map((n) => ({
                ...n,
                id: String(n.id || n._id || ''),
                read: !!(n.read || n.isRead),
                isRead: !!(n.read || n.isRead)
            }));
        }

        // 2. Chỉ đọc một lần từ legacy user_metadata nếu user chưa có document trên MongoDB (read-only migration)
        const legacyMeta = (!mongoDoc && req.user?.user_metadata) ? req.user.user_metadata : {};
        if (!mongoDoc && !storedNotifs.length && Array.isArray(legacyMeta.notifications) && legacyMeta.notifications.length > 0) {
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
                            link = '/mua-vip';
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

        // 5. Luôn đảm bảo có thông báo chào mừng nếu hộp thư cá nhân rỗng (và user chưa từng xóa nó)
        const existingIds = new Set(storedNotifs.map((n) => String(n.id || n._id || '')));
        const welcomeId = 'welcome_' + userId;
        if (!existingIds.has(welcomeId) && !deletedIds.has(welcomeId) && storedNotifs.length === 0) {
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

        // 5b. Fallback Telegram: chỉ tự chèn nếu Admin chưa có thông báo Cộng đồng đang hoạt động
        const tgNotifId = 'tg_community_2026_' + userId;
        if (!hasActiveAdminCommunity && !existingIds.has(tgNotifId) && !deletedIds.has(tgNotifId)) {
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

        // 6. Lưu phần thông báo cá nhân (không lưu broadcast vào UserNotification.notifications để đảm bảo Zero Fan-Out)
        storedNotifs.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        storedNotifs = storedNotifs.slice(0, 100);

        if (hasNewAutoNotifs || !mongoDoc) {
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
            data: mergedList.slice(0, 120)
        });

    } catch (err) {
        console.error('[Notifications] GET error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi lấy thông báo' });
    }
});

// ── PUT /api/notifications/read-all — Đánh dấu tất cả là đã đọc (cá nhân + broadcast) ──
router.put('/read-all', requireAuth, async (req, res) => {
    try {
        const userId = String(req.user.id);

        let notifs = [];
        let readBroadcastIds = [];
        let doc = null;
        const [mongoRes, activeBroadcasts] = await Promise.all([
            UserNotification.findOne({ user_id: userId }).lean().catch(() => null),
            WebAnnouncement.getActiveCached().catch(() => [])
        ]);
        doc = mongoRes;

        if (doc && Array.isArray(doc.notifications)) notifs = doc.notifications;
        if (doc && Array.isArray(doc.read_broadcast_ids)) readBroadcastIds = doc.read_broadcast_ids.map(String);

        if (!doc && !notifs.length) {
            const meta = req.user.user_metadata || {};
            if (Array.isArray(meta.notifications)) notifs = meta.notifications;
        }

        notifs = notifs.map((n) => ({ ...n, read: true, isRead: true }));

        const readSet = new Set(readBroadcastIds);
        for (const ann of activeBroadcasts || []) {
            if (ann && ann.id && ann.target_audience !== 'guest') readSet.add(String(ann.id));
        }

        await UserNotification.findOneAndUpdate(
            { user_id: userId },
            {
                $set: {
                    notifications: notifs,
                    read_broadcast_ids: Array.from(readSet).slice(-200),
                    updated_at: new Date()
                }
            },
            { upsert: true }
        );

        return res.json({ success: true });
    } catch (err) {
        console.error('[Notifications] PUT read-all error:', err);
        return res.status(500).json({ success: false });
    }
});

// ── PUT /api/notifications/:id/read — Đánh dấu 1 thông báo là đã đọc (hỗ trợ cả cá nhân & broadcast) ──
router.put('/:id/read', requireAuth, async (req, res) => {
    try {
        const userId = String(req.user.id);
        const notifId = String(req.params.id || '').trim();
        const readState = (req.body && typeof req.body.read === 'boolean') ? req.body.read : true;

        let notifs = [];
        let readBroadcastIds = [];
        let doc = null;
        try {
            doc = await UserNotification.findOne({ user_id: userId }).lean();
            if (doc && Array.isArray(doc.notifications)) notifs = doc.notifications;
            if (doc && Array.isArray(doc.read_broadcast_ids)) readBroadcastIds = doc.read_broadcast_ids.map(String);
        } catch (e) {}

        if (!doc && !notifs.length) {
            const meta = req.user.user_metadata || {};
            if (Array.isArray(meta.notifications)) notifs = meta.notifications;
        }

        let matchedPersonal = false;
        notifs = notifs.map((n) => {
            if (String(n.id) === notifId || String(n._id) === notifId) {
                matchedPersonal = true;
                return { ...n, read: readState, isRead: readState };
            }
            return n;
        });

        const readSet = new Set(readBroadcastIds);
        if (notifId.startsWith('ann_') || !matchedPersonal) {
            if (readState) readSet.add(notifId);
            else readSet.delete(notifId);
        }

        await UserNotification.findOneAndUpdate(
            { user_id: userId },
            {
                $set: {
                    notifications: notifs,
                    read_broadcast_ids: Array.from(readSet).slice(-200),
                    updated_at: new Date()
                }
            },
            { upsert: true }
        );

        return res.json({ success: true, read: readState });
    } catch (err) {
        console.error('[Notifications] PUT read error:', err);
        return res.status(500).json({ success: false });
    }
});

// ── PUT /api/notifications/:id/unread — Đánh dấu 1 thông báo là chưa đọc (cá nhân + broadcast) ──
router.put('/:id/unread', requireAuth, async (req, res) => {
    try {
        const userId = String(req.user.id);
        const notifId = String(req.params.id || '').trim();

        let notifs = [];
        let readBroadcastIds = [];
        let doc = null;
        try {
            doc = await UserNotification.findOne({ user_id: userId }).lean();
            if (doc && Array.isArray(doc.notifications)) notifs = doc.notifications;
            if (doc && Array.isArray(doc.read_broadcast_ids)) readBroadcastIds = doc.read_broadcast_ids.map(String);
        } catch (e) {}

        notifs = notifs.map((n) => {
            if (String(n.id) === notifId || String(n._id) === notifId) {
                return { ...n, read: false, isRead: false };
            }
            return n;
        });

        const nextReadBroadcasts = readBroadcastIds.filter((id) => id !== notifId);

        await UserNotification.findOneAndUpdate(
            { user_id: userId },
            {
                $set: {
                    notifications: notifs,
                    read_broadcast_ids: nextReadBroadcasts,
                    updated_at: new Date()
                }
            },
            { upsert: true }
        );

        return res.json({ success: true, read: false });
    } catch (err) {
        console.error('[Notifications] PUT unread error:', err);
        return res.status(500).json({ success: false });
    }
});

// ── DELETE /api/notifications/:id — Xóa / Ẩn 1 thông báo (cá nhân + broadcast) ──
router.delete('/:id', requireAuth, async (req, res) => {
    try {
        const userId = String(req.user.id);
        const notifId = String(req.params.id || '').trim();

        let notifs = [];
        let deletedIds = [];
        let readBroadcastIds = [];
        let doc = null;
        try {
            doc = await UserNotification.findOne({ user_id: userId }).lean();
            if (doc && Array.isArray(doc.notifications)) notifs = doc.notifications;
            if (doc && Array.isArray(doc.deleted_ids)) deletedIds = doc.deleted_ids.map(String);
            if (doc && Array.isArray(doc.read_broadcast_ids)) readBroadcastIds = doc.read_broadcast_ids.map(String);
        } catch (e) {}

        if (!doc) {
            const meta = req.user.user_metadata || {};
            if (!notifs.length && Array.isArray(meta.notifications)) {
                notifs = meta.notifications;
            }
            if (Array.isArray(meta.deleted_notif_ids)) {
                deletedIds = Array.from(new Set([...deletedIds, ...meta.deleted_notif_ids.map(String)]));
            }
        }
        if (notifId && !deletedIds.includes(notifId)) {
            deletedIds.push(notifId);
        }
        deletedIds = deletedIds.slice(-200);

        notifs = notifs.filter((n) => String(n.id) !== notifId && String(n._id) !== notifId);
        readBroadcastIds = readBroadcastIds.filter((id) => id !== notifId);

        await UserNotification.findOneAndUpdate(
            { user_id: userId },
            {
                $set: {
                    notifications: notifs,
                    deleted_ids: deletedIds,
                    read_broadcast_ids: readBroadcastIds,
                    updated_at: new Date()
                }
            },
            { upsert: true }
        );

        return res.json({ success: true });
    } catch (err) {
        console.error('[Notifications] DELETE error:', err);
        return res.status(500).json({ success: false });
    }
});

// ── POST /api/notifications — Tạo thông báo mới cho user ────────────────────
router.post('/', requireAuth, async (req, res) => {
    try {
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

        let notifs = [];
        let doc = null;
        try {
            doc = await UserNotification.findOne({ user_id: userId }).lean();
            if (doc && Array.isArray(doc.notifications)) notifs = doc.notifications;
        } catch (e) {}

        if (!doc && !notifs.length) {
            const meta = req.user.user_metadata || {};
            if (Array.isArray(meta.notifications)) notifs = meta.notifications;
        }

        const notifId = clientId ? String(clientId) : ('notif_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5));

        if (notifs.some((n) => String(n.id || n._id) === notifId)) {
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

        notifs.unshift(newNotif);
        notifs = notifs.slice(0, 100);

        await UserNotification.findOneAndUpdate(
            { user_id: userId },
            { $set: { notifications: notifs, updated_at: new Date() } },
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

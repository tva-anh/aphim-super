/**
 * routes/adminNotification.routes.js
 * Admin Web Notification Studio API (/api/admin/web-notifications)
 * Quản lý thông báo web (CRUD, mẫu 1-click, ghim, bật/tắt, phát lại realtime Socket.IO, đồng bộ Smart TV Bell).
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { requireAdmin } = require('../middleware/adminAuth.middleware');
const WebAnnouncement = require('../models/WebAnnouncement');
const AdminLog = require('../models/AdminLog');
const tvFleet = require('../lib/tvFleet.service');

const ALLOWED_TYPES = new Set(WebAnnouncement.ALLOWED_NOTIFICATION_TYPES);
const ALLOWED_AUDIENCES = new Set(WebAnnouncement.ALLOWED_AUDIENCES);

const WEB_NOTIFICATION_TEMPLATES = Object.freeze([
    {
        template_key: 'smart_tv_launch',
        name: 'Ra mắt / Cập nhật App Smart TV',
        type: 'tv_app',
        badge_label: 'APP SMART TV',
        title: 'APhim TV đã có mặt trên Smart TV & Android TV!',
        message: 'Xem phim 4K mượt mà trên màn hình lớn, đăng nhập 1 chạm bằng mã QR và ưu tiên Vietsub siêu nhanh.',
        detail: 'Trải nghiệm ứng dụng APhim TV chính thức dành cho Android TV, Google TV, TV Box và trình duyệt Smart TV. Hỗ trợ điều khiển Remote 10-foot, tự động ưu tiên máy chủ Vietsub tốc độ cao và đồng bộ lịch sử xem tức thì qua mã QR.',
        link: '/tai-app',
        cta_label: 'Tải App TV Ngay',
        target_audience: 'public',
        is_pinned: true,
        show_toast: true,
        sync_to_tv: true
    },
    {
        template_key: 'app_version_update',
        name: 'Cập nhật phiên bản Web/App mới',
        type: 'app_update',
        badge_label: 'BẢN CẬP NHẬT',
        title: 'Nâng cấp phiên bản mới — Tải phim nhanh gấp đôi!',
        message: 'Tối ưu trình phát HLS, giao diện mới sắc nét trên Mobile & Smart TV cùng hàng loạt cải tiến mượt mà.',
        detail: 'Bản cập nhật mới đã chính thức triển khai trên toàn hệ thống APhim: tăng tốc khởi phát video HLS, tối ưu hóa phụ đề Vietsub rõ nét, làm mới giao diện di động & Smart TV và vá nhiều lỗi ổn định.',
        link: '/tai-app',
        cta_label: 'Khám Phá Ngay',
        target_audience: 'public',
        is_pinned: false,
        show_toast: false,
        sync_to_tv: true
    },
    {
        template_key: 'new_movie_4k',
        name: 'Phim Bom Tấn / Tập Mới 4K',
        type: 'movie',
        badge_label: 'PHIM MỚI',
        title: 'Đã cập nhật tập mới bản 4K Vietsub siêu nét!',
        message: 'Siêu phẩm hot nhất tuần đã lên sóng đầy đủ Vietsub + Thuyết minh tốc độ cao, xem ngay không quảng cáo.',
        detail: 'Tập mới nhất bản đẹp 4K/FHD đã sẵn sàng trên hệ thống máy chủ tốc độ cao của APhim. Nhấn nút bên dưới để thưởng thức ngay cùng phụ đề Vietsub chuẩn xác.',
        link: '/phim/',
        cta_label: 'Xem Phim Ngay',
        target_audience: 'public',
        is_pinned: false,
        show_toast: false,
        sync_to_tv: false
    },
    {
        template_key: 'vip_promo',
        name: 'Ưu Đãi / Khuyến Mãi Gói VIP',
        type: 'vip',
        badge_label: 'ƯU ĐÃI VIP',
        title: 'Ưu đãi nâng cấp gói VIP 4K — Tặng thêm ngày xem!',
        message: 'Mở khóa kho phim 4K UltraHD, máy chủ VIP riêng không giật lag và khung avatar độc quyền với giá siêu tốt.',
        detail: 'Chương trình ưu đãi đặc biệt dành cho thành viên APhim: nâng cấp gói VIP hôm nay để nhận ngay quyền lợi xem phim 4K không giới hạn, tốc độ đường truyền ưu tiên trên cả Web, Mobile và Smart TV.',
        link: '/profile?tab=shop',
        cta_label: 'Nâng Cấp VIP',
        target_audience: 'public',
        is_pinned: true,
        show_toast: false,
        sync_to_tv: false
    },
    {
        template_key: 'shop_new_items',
        name: 'Vật Phẩm Cửa Hàng / Khung Avatar Mới',
        type: 'shop',
        badge_label: 'CỬA HÀNG',
        title: 'Bộ sưu tập Khung Avatar giới hạn vừa mở bán!',
        message: 'Dùng Xu điểm danh để đổi ngay khung avatar hiệu ứng đặc biệt và nổi bật trong phòng chat cộng đồng.',
        detail: 'Cửa hàng vật phẩm APhim vừa cập nhật loạt khung avatar phiên bản mới cực chất. Bạn có thể dùng Xu tích lũy từ điểm danh hằng ngày hoặc nhiệm vụ xem phim để sở hữu miễn phí.',
        link: '/profile?tab=shop',
        cta_label: 'Xem Cửa Hàng',
        target_audience: 'all',
        is_pinned: false,
        show_toast: false,
        sync_to_tv: false
    },
    {
        template_key: 'telegram_community',
        name: 'Nhóm Cộng Đồng Telegram APhim',
        type: 'community',
        badge_label: 'CỘNG ĐỒNG',
        title: 'Tham Gia Nhóm Telegram Chính Thức APhim!',
        message: 'Cập nhật phim mới mỗi ngày, nhận tên miền dự phòng tức thì khi bị chặn và gửi yêu cầu phim 4K trực tiếp.',
        detail: 'Tham gia cộng đồng Telegram chính thức của APhim để cập nhật lịch chiếu phim mới sớm nhất, nhận link truy cập dự phòng 24/7 khi nhà mạng chặn và yêu cầu phim 4K / Vietsub trực tiếp với đội ngũ quản trị.',
        link: 'https://t.me/+VsCfrulXuXw1NTE9',
        cta_label: 'Vào Nhóm Telegram',
        target_audience: 'public',
        is_pinned: false,
        show_toast: false,
        sync_to_tv: false
    },
    {
        template_key: 'coin_checkin_event',
        name: 'Sự Kiện Điểm Danh / Tặng Xu',
        type: 'coin',
        badge_label: 'XU & QUÀ',
        title: 'Sự kiện Điểm Danh 7 Ngày — Nhân đôi thưởng Xu!',
        message: 'Hoàn thành nhiệm vụ xem phim và điểm danh mỗi ngày để nhận thêm Xu đổi gói VIP và khung avatar.',
        detail: 'Đừng quên điểm danh hằng ngày trong trang cá nhân để tích lũy chuỗi thưởng Xu & XP cực lớn. Hoàn thành nhiệm vụ xem phim mỗi ngày để mở khóa thêm nhiều phần quà hấp dẫn.',
        link: '/profile?tab=quests',
        cta_label: 'Nhận Quà Ngay',
        target_audience: 'all',
        is_pinned: false,
        show_toast: false,
        sync_to_tv: false
    },
    {
        template_key: 'system_maintenance',
        name: 'Bảo Trì / Nâng Cấp Hệ Thống',
        type: 'system',
        badge_label: 'HỆ THỐNG',
        title: 'Thông báo nâng cấp hạ tầng máy chủ APhim',
        message: 'Hệ thống sẽ bảo trì nhanh trong ít phút để tăng tốc độ truyền tải video. Rất mong bạn thông cảm!',
        detail: 'Đội ngũ kỹ thuật APhim tiến hành nâng cấp máy chủ phát phim nhằm mang lại trải nghiệm xem mượt mà và ổn định hơn vào khung giờ cao điểm. Quá trình nâng cấp sẽ hoàn tất nhanh chóng.',
        link: '/',
        cta_label: 'Xem Chi Tiết',
        target_audience: 'public',
        is_pinned: false,
        show_toast: true,
        sync_to_tv: false
    },
    {
        template_key: 'backup_domain',
        name: 'Thông Báo Link Dự Phòng',
        type: 'system',
        badge_label: 'HỆ THỐNG',
        title: 'Lưu ngay tên miền dự phòng khi nhà mạng chặn!',
        message: 'Theo dõi kênh Telegram APhim để luôn có link truy cập mới nhất và không bỏ lỡ tập phim yêu thích.',
        detail: 'Để tránh gián đoạn khi một số nhà mạng hạn chế truy cập, bạn hãy lưu lại kênh Telegram chính thức của APhim để nhận link dự phòng hoạt động ổn định 24/7 trên mọi thiết bị.',
        link: 'https://t.me/+VsCfrulXuXw1NTE9',
        cta_label: 'Lưu Link Dự Phòng',
        target_audience: 'public',
        is_pinned: true,
        show_toast: false,
        sync_to_tv: false
    },
    {
        template_key: 'guest_welcome_signup',
        name: 'Mời Khách Đăng Ký Tài Khoản',
        type: 'coin',
        badge_label: 'QUÀ TÂN THỦ',
        title: 'Đăng ký tài khoản miễn phí — Nhận quà tân thủ & lưu lịch sử phim!',
        message: 'Tạo tài khoản APhim trong 10 giây để đồng bộ lịch sử xem trên Web & Smart TV, điểm danh nhận Xu đổi VIP miễn phí.',
        detail: 'Đăng ký thành viên APhim hoàn toàn miễn phí để lưu tự động tiến trình xem phim trên mọi thiết bị, nhận thông báo tập mới, điểm danh nhận Xu hằng ngày và đổi khung avatar cùng gói VIP không tốn phí.',
        link: '',
        cta_label: 'Đăng Ký Miễn Phí',
        target_audience: 'guest',
        is_pinned: true,
        show_toast: false,
        sync_to_tv: false
    }
]);

function stripHtmlAndControl(raw, maxLen = 200) {
    if (raw === null || raw === undefined) return '';
    return String(raw)
        .replace(/<[^>]*>/g, '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .replace(/\r\n/g, '\n')
        .trim()
        .slice(0, maxLen);
}

function validateAnnouncementLink(rawLink) {
    const clean = String(rawLink || '').trim();
    if (!clean) return { valid: true, value: '' };
    if (clean.length > 500) {
        return { valid: false, message: 'Đường dẫn liên kết vượt quá 500 ký tự.' };
    }
    if (/[\u0000-\u001F\u007F<>\\]/.test(clean)) {
        return { valid: false, message: 'Đường dẫn liên kết chứa ký tự không hợp lệ.' };
    }
    const lower = clean.toLowerCase();
    if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:') || lower.startsWith('file:')) {
        return { valid: false, message: 'Đường dẫn không an toàn (chỉ chấp nhận đường dẫn nội bộ /... hoặc https://...).' };
    }
    // Internal relative path (must start with single '/')
    if (clean.startsWith('/')) {
        if (clean.startsWith('//')) {
            return { valid: false, message: 'Đường dẫn nội bộ không hợp lệ (không được bắt đầu bằng //).' };
        }
        return { valid: true, value: clean };
    }
    // External URL: strictly https://
    try {
        const parsed = new URL(clean);
        if (parsed.protocol !== 'https:') {
            return { valid: false, message: 'Liên kết ngoài bắt buộc sử dụng giao thức https://.' };
        }
        return { valid: true, value: parsed.href };
    } catch (_) {
        return { valid: false, message: 'Đường dẫn liên kết không hợp lệ (dùng /duong-dan hoặc https://...).' };
    }
}

function parseOptionalDate(rawVal, fieldLabel) {
    if (rawVal === undefined || rawVal === null || rawVal === '') {
        return { valid: true, value: null };
    }
    let candidate = rawVal;
    if (typeof rawVal === 'string') {
        const trimmed = rawVal.trim();
        if (!trimmed) return { valid: true, value: null };
        // Chuỗi datetime-local không có múi giờ (VD: "2026-12-17T20:15") mặc định hiểu theo giờ Việt Nam (+07:00) để không lệch +7h trên VPS UTC
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(trimmed)) {
            candidate = `${trimmed}+07:00`;
        } else {
            candidate = trimmed;
        }
    }
    const d = new Date(candidate);
    if (Number.isNaN(d.getTime())) {
        return { valid: false, message: `${fieldLabel} không đúng định dạng ngày giờ.` };
    }
    return { valid: true, value: d };
}

function parseTargetUserIds(raw) {
    if (!raw) return [];
    const list = Array.isArray(raw)
        ? raw
        : String(raw).split(/[\s,;]+/);
    const seen = new Set();
    const out = [];
    for (const entry of list) {
        const clean = String(entry || '').trim().slice(0, 80);
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        out.push(clean);
        if (out.length >= 200) break;
    }
    return out;
}

function computeAnnouncementStatus(doc, nowMs = Date.now()) {
    if (!doc) return 'disabled';
    if (!doc.is_active) return 'disabled';
    if (doc.starts_at) {
        const sMs = new Date(doc.starts_at).getTime();
        if (!Number.isNaN(sMs) && sMs > nowMs) return 'scheduled';
    }
    if (doc.expires_at) {
        const eMs = new Date(doc.expires_at).getTime();
        if (!Number.isNaN(eMs) && eMs <= nowMs) return 'expired';
    }
    return 'active';
}

function formatAdminAnnouncement(doc, nowMs = Date.now()) {
    if (!doc) return null;
    const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
    return {
        id: obj.id,
        title: obj.title || '',
        message: obj.message || '',
        detail: obj.detail || '',
        type: obj.type || 'system',
        badge_label: obj.badge_label || '',
        link: obj.link || '',
        cta_label: obj.cta_label || '',
        target_audience: obj.target_audience || 'all',
        target_user_ids: Array.isArray(obj.target_user_ids) ? obj.target_user_ids : [],
        is_active: Boolean(obj.is_active),
        is_pinned: Boolean(obj.is_pinned),
        show_toast: Boolean(obj.show_toast),
        sync_to_tv: Boolean(obj.sync_to_tv),
        starts_at: obj.starts_at ? new Date(obj.starts_at).toISOString() : null,
        expires_at: obj.expires_at ? new Date(obj.expires_at).toISOString() : null,
        template_key: obj.template_key || '',
        created_by: obj.created_by || { id: '', name: 'Admin' },
        created_at: obj.created_at ? new Date(obj.created_at).toISOString() : null,
        updated_at: obj.updated_at ? new Date(obj.updated_at).toISOString() : null,
        status: computeAnnouncementStatus(obj, nowMs)
    };
}

function getAdminActor(req) {
    return {
        id: String(req.admin?.id || req.admin?.profile?.id || ''),
        name: String(req.admin?.profile?.name || req.admin?.email || 'Admin').trim().slice(0, 80) || 'Admin',
        email: String(req.admin?.email || req.admin?.profile?.email || '')
    };
}

function logWebNotifAudit(req, payload) {
    try {
        if (!AdminLog || !req.admin) return;
        const actor = getAdminActor(req);
        AdminLog.create({
            admin_id: actor.id || 'admin',
            admin_name: actor.name,
            action: payload.action,
            target_type: 'web_notification',
            target_id: String(payload.target_id || ''),
            target_name: String(payload.target_name || '').slice(0, 140),
            before: payload.before || {},
            after: payload.after || {},
            note: String(payload.note || '').slice(0, 300),
            ip: req.ip || ''
        }).catch((err) => console.warn('[Admin WebNotif] AdminLog warn:', err.message));
    } catch (_) {}
}

function emitAnnouncementRealtime(req, ann, { showToastOverride = null, silentSyncOnly = false, action = '', resentAt = null } = {}) {
    try {
        const io = req.app.get('io');
        const relayToRedis = (eventName, payload, targetUserIds = []) => {
            try {
                if (tvFleet && typeof tvFleet.publishWebSystemNotification === 'function') {
                    tvFleet.publishWebSystemNotification({ eventName, payload, targetUserIds });
                }
            } catch (_) {}
        };

        const audience = String(ann?.target_audience || 'all').toLowerCase();
        const isPublicVisible = audience === 'public' || audience === 'guest';
        const extraMeta = {};
        if (action) extraMeta.action = String(action);
        if (resentAt) extraMeta.resent_at = String(resentAt);

        if (silentSyncOnly || !ann) {
            const syncPayload = {
                action: action || 'sync',
                id: ann?.id || '',
                target_audience: audience,
                show_toast: false,
                public_visible: !ann ? true : isPublicVisible,
                ts: Date.now()
            };
            if (io) io.emit('SYSTEM_NOTIFICATION', syncPayload);
            relayToRedis('SYSTEM_NOTIFICATION', syncPayload);
            return;
        }

        const shouldToast = showToastOverride !== null ? Boolean(showToastOverride) : Boolean(ann.show_toast);
        const createdAtIso = new Date(ann.starts_at || ann.created_at || Date.now()).toISOString();

        if (audience === 'specific_users' && Array.isArray(ann.target_user_ids) && ann.target_user_ids.length > 0) {
            const privatePayload = {
                id: ann.id,
                title: ann.title,
                message: ann.message,
                detail: ann.detail || ann.message,
                type: ann.type || 'system',
                badge_label: ann.badge_label || '',
                link: ann.link || '/profile?tab=notifications',
                cta_label: ann.cta_label || '',
                is_pinned: Boolean(ann.is_pinned),
                is_broadcast: true,
                target_audience: audience,
                show_toast: shouldToast,
                createdAt: createdAtIso,
                ...extraMeta
            };
            const validTargets = ann.target_user_ids.map((uid) => String(uid || '').trim()).filter(Boolean);
            if (io) {
                for (const uid of validTargets) {
                    io.to(`user:${uid}`).to(`user_${uid}`).emit('NEW_NOTIFICATION', privatePayload);
                }
            }
            relayToRedis('NEW_NOTIFICATION', privatePayload, validTargets);
            return;
        }

        // Public / Guest-visible broadcasts: safe to include display fields on global socket
        if (isPublicVisible) {
            const publicPayload = {
                id: ann.id,
                title: ann.title,
                message: ann.message,
                type: ann.type || 'system',
                badge_label: ann.badge_label || '',
                link: ann.link || '',
                cta_label: ann.cta_label || '',
                target_audience: audience,
                show_toast: shouldToast,
                is_pinned: Boolean(ann.is_pinned),
                public_visible: true,
                createdAt: createdAtIso,
                ts: Date.now(),
                ...extraMeta
            };
            if (io) io.emit('SYSTEM_NOTIFICATION', publicPayload);
            relayToRedis('SYSTEM_NOTIFICATION', publicPayload);
            return;
        }

        // Member-only broadcasts ('all' | 'vip' | 'free'):
        // SECURITY: emit ONLY minimal refresh trigger — NEVER send private title/message/detail/link to anonymous guest sockets!
        const memberSyncPayload = {
            id: ann.id,
            target_audience: audience,
            show_toast: shouldToast,
            public_visible: false,
            ts: Date.now(),
            ...extraMeta
        };
        if (io) io.emit('SYSTEM_NOTIFICATION', memberSyncPayload);
        relayToRedis('SYSTEM_NOTIFICATION', memberSyncPayload);
    } catch (err) {
        console.warn('[Admin WebNotif] Socket emit warn:', err.message);
    }
}

async function syncAnnouncementToTvBell(ann, actor) {
    if (!ann || !ann.sync_to_tv) return false;
    if (!tvFleet || typeof tvFleet.getTvRemoteConfig !== 'function' || typeof tvFleet.updateTvRemoteConfig !== 'function') {
        return false;
    }
    try {
        const currentRemote = await tvFleet.getTvRemoteConfig();
        const existingNotifs = Array.isArray(currentRemote?.notifications) ? currentRemote.notifications : [];
        const tvNotifId = `web_${String(ann.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36)}`;
        const tvLevel = (ann.type === 'vip' || ann.type === 'coin')
            ? 'gold'
            : (ann.type === 'system' ? 'warning' : 'info');

        let actionRoute = '';
        const linkLower = String(ann.link || '').toLowerCase();
        if (linkLower.includes('search') || linkLower.includes('tim-kiem')) actionRoute = 'search';
        else if (linkLower.includes('profile') || linkLower.includes('thu-vien')) actionRoute = 'library';
        else if (linkLower.includes('tai-app') || linkLower.includes('tv')) actionRoute = 'home';

        const candidate = {
            id: tvNotifId,
            title: stripHtmlAndControl(ann.title, 120) || 'Thông báo từ APhim',
            body: stripHtmlAndControl(ann.message, 400),
            level: tvLevel,
            createdAt: new Date(ann.created_at || Date.now()).toISOString(),
            expiresAt: ann.expires_at ? new Date(ann.expires_at).toISOString() : null,
            actionRoute
        };

        const filteredExisting = existingNotifs.filter((item) => item && item.id !== tvNotifId);
        const nextNotifs = typeof tvFleet.sanitizeTvNotifications === 'function'
            ? tvFleet.sanitizeTvNotifications([candidate, ...filteredExisting])
            : [candidate, ...filteredExisting].slice(0, 10);

        await tvFleet.updateTvRemoteConfig(
            { notifications: nextNotifs },
            {
                adminId: actor.id,
                adminEmail: actor.email,
                adminName: actor.name
            }
        );
        return true;
    } catch (err) {
        console.warn('[Admin WebNotif] syncAnnouncementToTvBell non-fatal warn:', err.message);
        return false;
    }
}

function validateAndExtractBody(body = {}, existing = null) {
    const title = body.title !== undefined
        ? stripHtmlAndControl(body.title, 140)
        : (existing ? existing.title : '');
    const message = body.message !== undefined
        ? stripHtmlAndControl(body.message, 320)
        : (existing ? existing.message : '');

    if (!title) {
        return { error: 'Vui lòng nhập tiêu đề thông báo.' };
    }
    if (!message) {
        return { error: 'Vui lòng nhập nội dung ngắn gọn cho thông báo.' };
    }

    const detail = body.detail !== undefined
        ? stripHtmlAndControl(body.detail, 2500)
        : (existing ? existing.detail : message);

    const rawType = body.type !== undefined
        ? String(body.type || 'system').trim().toLowerCase()
        : (existing ? existing.type : 'system');
    const type = ALLOWED_TYPES.has(rawType) ? rawType : 'system';

    const badge_label = body.badge_label !== undefined
        ? stripHtmlAndControl(body.badge_label, 24).toUpperCase()
        : (existing ? existing.badge_label : '');

    const cta_label = body.cta_label !== undefined
        ? stripHtmlAndControl(body.cta_label, 40)
        : (existing ? existing.cta_label : '');

    const rawLink = body.link !== undefined ? body.link : (existing ? existing.link : '');
    const linkCheck = validateAnnouncementLink(rawLink);
    if (!linkCheck.valid) {
        return { error: linkCheck.message };
    }

    const rawAudience = body.target_audience !== undefined
        ? String(body.target_audience || 'all').trim().toLowerCase()
        : (existing ? existing.target_audience : 'all');
    const target_audience = ALLOWED_AUDIENCES.has(rawAudience) ? rawAudience : 'all';

    const target_user_ids = body.target_user_ids !== undefined
        ? parseTargetUserIds(body.target_user_ids)
        : (existing ? (existing.target_user_ids || []) : []);

    if (target_audience === 'specific_users' && target_user_ids.length === 0) {
        return { error: 'Vui lòng nhập ít nhất 1 User ID khi chọn gửi riêng người dùng.' };
    }

    const startsCheck = body.starts_at !== undefined
        ? parseOptionalDate(body.starts_at, 'Thời gian bắt đầu')
        : { valid: true, value: existing ? existing.starts_at : null };
    if (!startsCheck.valid) return { error: startsCheck.message };

    const expiresCheck = body.expires_at !== undefined
        ? parseOptionalDate(body.expires_at, 'Thời gian hết hạn')
        : { valid: true, value: existing ? existing.expires_at : null };
    if (!expiresCheck.valid) return { error: expiresCheck.message };

    if (startsCheck.value && expiresCheck.value && expiresCheck.value.getTime() <= startsCheck.value.getTime()) {
        return { error: 'Thời gian hết hạn phải lớn hơn thời gian bắt đầu.' };
    }

    const is_active = body.is_active !== undefined
        ? Boolean(body.is_active)
        : (existing ? Boolean(existing.is_active) : true);
    const is_pinned = body.is_pinned !== undefined
        ? Boolean(body.is_pinned)
        : (existing ? Boolean(existing.is_pinned) : false);
    const show_toast = body.show_toast !== undefined
        ? Boolean(body.show_toast)
        : (existing ? Boolean(existing.show_toast) : false);
    const sync_to_tv = body.sync_to_tv !== undefined
        ? Boolean(body.sync_to_tv)
        : (existing ? Boolean(existing.sync_to_tv) : false);
    const template_key = body.template_key !== undefined
        ? stripHtmlAndControl(body.template_key, 64)
        : (existing ? existing.template_key : '');

    return {
        data: {
            title,
            message,
            detail: detail || message,
            type,
            badge_label,
            link: linkCheck.value,
            cta_label,
            target_audience,
            target_user_ids: target_audience === 'specific_users' ? target_user_ids : [],
            is_active,
            is_pinned,
            show_toast,
            sync_to_tv,
            starts_at: startsCheck.value,
            expires_at: expiresCheck.value,
            template_key
        }
    };
}

// Protect all routes under /api/admin/web-notifications
router.use(requireAdmin);

// ── GET /api/admin/web-notifications ─────────────────────────────────────────
router.get('/', async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const allDocs = await WebAnnouncement.find()
            .sort({ is_pinned: -1, created_at: -1 })
            .limit(200)
            .lean();

        const nowMs = Date.now();
        const stats = { total: 0, active: 0, pinned: 0, scheduled: 0, expired: 0, disabled: 0 };
        const formattedAll = (allDocs || []).map((doc) => {
            const item = formatAdminAnnouncement(doc, nowMs);
            stats.total += 1;
            if (item.status === 'active') stats.active += 1;
            else if (item.status === 'scheduled') stats.scheduled += 1;
            else if (item.status === 'expired') stats.expired += 1;
            else stats.disabled += 1;
            if (item.is_pinned && item.status === 'active') stats.pinned += 1;
            return item;
        });

        const statusFilter = String(req.query.status || '').trim().toLowerCase();
        const typeFilter = String(req.query.type || '').trim().toLowerCase();
        const searchQ = String(req.query.q || '').trim().toLowerCase();

        const items = formattedAll.filter((it) => {
            if (statusFilter && statusFilter !== 'all') {
                if (statusFilter === 'pinned') {
                    if (!it.is_pinned) return false;
                } else if (statusFilter === 'inactive') {
                    if (it.status !== 'disabled' && it.status !== 'expired') return false;
                } else if (it.status !== statusFilter) {
                    return false;
                }
            }
            if (typeFilter && typeFilter !== 'all' && it.type !== typeFilter) {
                return false;
            }
            if (searchQ) {
                const hay = `${it.title} ${it.message} ${it.detail} ${it.badge_label} ${it.link}`.toLowerCase();
                if (!hay.includes(searchQ)) return false;
            }
            return true;
        });

        return res.json({
            success: true,
            items,
            stats,
            templates: WEB_NOTIFICATION_TEMPLATES
        });
    } catch (err) {
        console.error('[Admin WebNotif] GET list error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tải danh sách thông báo web.' });
    }
});

// ── POST /api/admin/web-notifications ────────────────────────────────────────
router.post('/', async (req, res) => {
    try {
        const parsed = validateAndExtractBody(req.body || {});
        if (parsed.error) {
            return res.status(400).json({ success: false, message: parsed.error });
        }

        const actor = getAdminActor(req);
        const annId = `ann_${crypto.randomBytes(6).toString('hex')}`;
        const created = await WebAnnouncement.create({
            id: annId,
            ...parsed.data,
            created_by: { id: actor.id, name: actor.name }
        });

        WebAnnouncement.invalidateActiveCache({ reason: 'admin_create', announcementId: created.id });

        let tvSynced = false;
        if (created.sync_to_tv && created.is_active) {
            tvSynced = await syncAnnouncementToTvBell(created, actor);
        }

        const liveNow = WebAnnouncement.isAnnouncementCurrentlyLive(created);
        if (liveNow) {
            emitAnnouncementRealtime(req, created);
        }

        const item = formatAdminAnnouncement(created);
        logWebNotifAudit(req, {
            action: 'create_web_notification',
            target_id: item.id,
            target_name: item.title,
            after: { type: item.type, target_audience: item.target_audience, is_pinned: item.is_pinned, sync_to_tv: item.sync_to_tv, tvSynced },
            note: `Tạo thông báo web (${item.type}/${item.target_audience}): "${item.title}"`
        });

        return res.status(201).json({
            success: true,
            item,
            tvSynced,
            message: liveNow
                ? (tvSynced ? 'Đã phát hành thông báo lên Web & đồng bộ Chuông Smart TV!' : 'Đã phát hành thông báo lên Website thành công!')
                : 'Đã lưu thông báo (chế độ hẹn giờ / tạm ẩn).'
        });
    } catch (err) {
        console.error('[Admin WebNotif] POST create error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tạo thông báo web.' });
    }
});

// ── PUT /api/admin/web-notifications/:id ─────────────────────────────────────
router.put('/:id', async (req, res) => {
    try {
        const cleanId = String(req.params.id || '').trim();
        if (!cleanId) {
            return res.status(400).json({ success: false, message: 'Thiếu mã thông báo.' });
        }

        const existing = await WebAnnouncement.findOne({ id: cleanId });
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy thông báo cần cập nhật.' });
        }

        const parsed = validateAndExtractBody(req.body || {}, existing);
        if (parsed.error) {
            return res.status(400).json({ success: false, message: parsed.error });
        }

        const beforeSnapshot = {
            title: existing.title,
            type: existing.type,
            is_active: existing.is_active,
            is_pinned: existing.is_pinned,
            target_audience: existing.target_audience
        };

        Object.assign(existing, parsed.data);
        await existing.save();

        WebAnnouncement.invalidateActiveCache({ reason: 'admin_update', announcementId: existing.id });

        const actor = getAdminActor(req);
        let tvSynced = false;
        if (existing.sync_to_tv && existing.is_active) {
            tvSynced = await syncAnnouncementToTvBell(existing, actor);
        }

        emitAnnouncementRealtime(req, existing, { silentSyncOnly: true });

        const item = formatAdminAnnouncement(existing);
        logWebNotifAudit(req, {
            action: 'update_web_notification',
            target_id: item.id,
            target_name: item.title,
            before: beforeSnapshot,
            after: { title: item.title, type: item.type, is_active: item.is_active, is_pinned: item.is_pinned, target_audience: item.target_audience, tvSynced },
            note: `Cập nhật thông báo web: "${item.title}"`
        });

        return res.json({
            success: true,
            item,
            tvSynced,
            message: 'Đã cập nhật thông báo thành công!'
        });
    } catch (err) {
        console.error('[Admin WebNotif] PUT update error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi cập nhật thông báo.' });
    }
});

// ── PATCH /api/admin/web-notifications/:id/toggle ────────────────────────────
router.patch('/:id/toggle', async (req, res) => {
    try {
        const cleanId = String(req.params.id || '').trim();
        const existing = await WebAnnouncement.findOne({ id: cleanId });
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy thông báo.' });
        }

        const prevActive = Boolean(existing.is_active);
        const nextActive = (req.body && typeof req.body.is_active === 'boolean') ? req.body.is_active : !prevActive;
        existing.is_active = nextActive;
        await existing.save();

        WebAnnouncement.invalidateActiveCache({ reason: 'admin_toggle', announcementId: existing.id });
        emitAnnouncementRealtime(req, existing, { silentSyncOnly: true });

        const item = formatAdminAnnouncement(existing);
        logWebNotifAudit(req, {
            action: 'toggle_web_notification',
            target_id: item.id,
            target_name: item.title,
            before: { is_active: prevActive },
            after: { is_active: nextActive },
            note: `${nextActive ? 'Bật' : 'Tắt'} hiển thị thông báo: "${item.title}"`
        });

        return res.json({
            success: true,
            item,
            message: nextActive ? 'Đã bật hiển thị thông báo.' : 'Đã tạm ẩn thông báo.'
        });
    } catch (err) {
        console.error('[Admin WebNotif] PATCH toggle error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi thay đổi trạng thái thông báo.' });
    }
});

// ── PATCH /api/admin/web-notifications/:id/pin ───────────────────────────────
router.patch('/:id/pin', async (req, res) => {
    try {
        const cleanId = String(req.params.id || '').trim();
        const existing = await WebAnnouncement.findOne({ id: cleanId });
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy thông báo.' });
        }

        const prevPinned = Boolean(existing.is_pinned);
        const nextPinned = (req.body && typeof req.body.is_pinned === 'boolean') ? req.body.is_pinned : !prevPinned;
        existing.is_pinned = nextPinned;
        await existing.save();

        WebAnnouncement.invalidateActiveCache({ reason: 'admin_pin', announcementId: existing.id });
        emitAnnouncementRealtime(req, existing, { silentSyncOnly: true });

        const item = formatAdminAnnouncement(existing);
        logWebNotifAudit(req, {
            action: 'pin_web_notification',
            target_id: item.id,
            target_name: item.title,
            before: { is_pinned: prevPinned },
            after: { is_pinned: nextPinned },
            note: `${nextPinned ? 'Ghim' : 'Bỏ ghim'} thông báo: "${item.title}"`
        });

        return res.json({
            success: true,
            item,
            message: nextPinned ? 'Đã ghim thông báo lên đầu danh sách.' : 'Đã bỏ ghim thông báo.'
        });
    } catch (err) {
        console.error('[Admin WebNotif] PATCH pin error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi ghim thông báo.' });
    }
});

// ── POST /api/admin/web-notifications/:id/resend ─────────────────────────────
router.post('/:id/resend', async (req, res) => {
    try {
        const cleanId = String(req.params.id || '').trim();
        const existing = await WebAnnouncement.findOne({ id: cleanId });
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy thông báo.' });
        }

        if (!existing.is_active) {
            existing.is_active = true;
            await existing.save();
        }

        if (!WebAnnouncement.isAnnouncementCurrentlyLive(existing)) {
            const currentStatus = computeAnnouncementStatus(existing);
            const reasonMsg = currentStatus === 'expired'
                ? 'Thông báo đã hết hạn hiển thị. Vui lòng gia hạn hoặc xóa thời gian hết hạn trước khi phát lại.'
                : 'Thông báo đang hẹn giờ (chưa tới thời điểm bắt đầu). Vui lòng điều chỉnh thời gian bắt đầu trước khi phát lại.';
            return res.status(400).json({
                success: false,
                status: currentStatus,
                message: reasonMsg
            });
        }

        // Luôn xóa cache (cả local lẫn Redis cross-worker) trước khi phát lại realtime
        WebAnnouncement.invalidateActiveCache({ reason: 'admin_resend', announcementId: existing.id });

        const showToast = (req.body && typeof req.body.show_toast === 'boolean')
            ? req.body.show_toast
            : Boolean(existing.show_toast);
        const resentAt = new Date().toISOString();

        emitAnnouncementRealtime(req, existing, {
            showToastOverride: showToast,
            action: 'resend',
            resentAt
        });

        const item = formatAdminAnnouncement(existing);
        logWebNotifAudit(req, {
            action: 'resend_web_notification',
            target_id: item.id,
            target_name: item.title,
            after: { show_toast: showToast, target_audience: item.target_audience },
            note: `Phát lại thông báo realtime: "${item.title}"`
        });

        return res.json({
            success: true,
            item,
            message: 'Đã phát lại thông báo thời gian thực tới người dùng đang trực tuyến!'
        });
    } catch (err) {
        console.error('[Admin WebNotif] POST resend error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi phát lại thông báo.' });
    }
});

// ── DELETE /api/admin/web-notifications/:id ──────────────────────────────────
router.delete('/:id', async (req, res) => {
    try {
        const cleanId = String(req.params.id || '').trim();
        const deleted = await WebAnnouncement.findOneAndDelete({ id: cleanId }).lean();
        if (!deleted) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy thông báo cần xóa.' });
        }

        WebAnnouncement.invalidateActiveCache({ reason: 'admin_delete', announcementId: cleanId });
        emitAnnouncementRealtime(req, { id: cleanId, target_audience: deleted.target_audience || 'all' }, { silentSyncOnly: true });

        logWebNotifAudit(req, {
            action: 'delete_web_notification',
            target_id: cleanId,
            target_name: deleted.title || cleanId,
            before: { title: deleted.title, type: deleted.type, target_audience: deleted.target_audience },
            note: `Xóa thông báo web: "${deleted.title || cleanId}"`
        });

        return res.json({
            success: true,
            deletedId: cleanId,
            message: 'Đã xóa thông báo khỏi hệ thống.'
        });
    } catch (err) {
        console.error('[Admin WebNotif] DELETE error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi xóa thông báo.' });
    }
});

router.WEB_NOTIFICATION_TEMPLATES = WEB_NOTIFICATION_TEMPLATES;
module.exports = router;

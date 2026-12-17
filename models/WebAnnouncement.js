/**
 * models/WebAnnouncement.js
 * Thông báo hệ thống / quảng bá web do Admin phát hành từ /aphim-quan-tri-2026/notifications.
 * Lưu trữ tập trung trên MongoDB Atlas theo cơ chế Pull-on-Read (Zero O(N) Fan-out)
 * kết hợp RAM SWR cache 30s và Socket.IO realtime push.
 */
const { mongoose } = require('../lib/mongodb');

const ALLOWED_NOTIFICATION_TYPES = [
    'system',
    'tv_app',
    'app_update',
    'vip',
    'movie',
    'community',
    'shop',
    'coin'
];

const ALLOWED_AUDIENCES = [
    'public',
    'guest',
    'all',
    'vip',
    'free',
    'specific_users'
];

const WebAnnouncementSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    message: { type: String, required: true, trim: true, maxlength: 320 },
    detail: { type: String, default: '', trim: true, maxlength: 2500 },
    type: {
        type: String,
        enum: ALLOWED_NOTIFICATION_TYPES,
        default: 'system'
    },
    badge_label: { type: String, default: '', trim: true, maxlength: 24 },
    link: { type: String, default: '', trim: true, maxlength: 500 },
    cta_label: { type: String, default: '', trim: true, maxlength: 40 },
    target_audience: {
        type: String,
        enum: ALLOWED_AUDIENCES,
        default: 'all'
    },
    target_user_ids: { type: [String], default: [] },
    is_active: { type: Boolean, default: true },
    is_pinned: { type: Boolean, default: false },
    show_toast: { type: Boolean, default: false },
    sync_to_tv: { type: Boolean, default: false },
    starts_at: { type: Date, default: null },
    expires_at: { type: Date, default: null },
    template_key: { type: String, default: '', trim: true, maxlength: 64 },
    created_by: {
        id: { type: String, default: '' },
        name: { type: String, default: 'Admin' }
    }
}, {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }
});

WebAnnouncementSchema.index({ is_active: 1, starts_at: 1, expires_at: 1, is_pinned: -1, created_at: -1 });
WebAnnouncementSchema.index({ created_at: -1 });

const WebAnnouncement = mongoose.models.WebAnnouncement || mongoose.model('WebAnnouncement', WebAnnouncementSchema);

// ── Bounded 30s RAM SWR Cache cho danh sách thông báo đang hoạt động ──
const ACTIVE_CACHE_TTL_MS = 30 * 1000;
let _activeCache = { items: null, ts: 0, epoch: 0 };
let _activeInFlight = null;

function isAnnouncementCurrentlyLive(doc, nowMs = Date.now()) {
    if (!doc || doc.is_active !== true) return false;
    if (doc.starts_at) {
        const startMs = new Date(doc.starts_at).getTime();
        if (!Number.isNaN(startMs) && startMs > nowMs) return false;
    }
    if (doc.expires_at) {
        const expMs = new Date(doc.expires_at).getTime();
        if (!Number.isNaN(expMs) && expMs <= nowMs) return false;
    }
    return true;
}

function invalidateActiveCache() {
    _activeCache = { items: null, ts: 0, epoch: _activeCache.epoch + 1 };
    _activeInFlight = null;
}

async function getActiveCached(force = false) {
    const now = Date.now();
    if (!force && Array.isArray(_activeCache.items) && (now - _activeCache.ts < ACTIVE_CACHE_TTL_MS)) {
        return _activeCache.items.filter((doc) => isAnnouncementCurrentlyLive(doc, now));
    }

    if (!force && _activeInFlight) {
        return _activeInFlight;
    }

    const reqEpoch = _activeCache.epoch;
    const loader = (async () => {
        try {
            const queryNow = new Date();
            const docs = await WebAnnouncement.find({
                is_active: true,
                $and: [
                    { $or: [{ starts_at: null }, { starts_at: { $lte: queryNow } }] },
                    { $or: [{ expires_at: null }, { expires_at: { $gt: queryNow } }] }
                ]
            })
                .sort({ is_pinned: -1, created_at: -1 })
                .limit(50)
                .maxTimeMS(3000)
                .lean();

            const list = Array.isArray(docs) ? docs : [];
            if (reqEpoch === _activeCache.epoch) {
                _activeCache = { items: list, ts: Date.now(), epoch: reqEpoch };
            }
            return list;
        } catch (err) {
            console.warn('[WebAnnouncement] Active cache read warn:', err.message);
            return Array.isArray(_activeCache.items) ? _activeCache.items : [];
        } finally {
            if (_activeInFlight === loader) _activeInFlight = null;
        }
    })();

    _activeInFlight = loader;
    return loader;
}

WebAnnouncement.ALLOWED_NOTIFICATION_TYPES = ALLOWED_NOTIFICATION_TYPES;
WebAnnouncement.ALLOWED_AUDIENCES = ALLOWED_AUDIENCES;
WebAnnouncement.isAnnouncementCurrentlyLive = isAnnouncementCurrentlyLive;
WebAnnouncement.getActiveCached = getActiveCached;
WebAnnouncement.invalidateActiveCache = invalidateActiveCache;

module.exports = WebAnnouncement;

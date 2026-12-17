/**
 * models/UserNotification.js
 * Lưu trữ thông báo người dùng đồng bộ Cloud (MongoDB Atlas)
 * Đảm bảo thông báo tồn tại vĩnh viễn trên mọi thiết bị và domain
 */
const { mongoose } = require('../lib/mongodb');

const NotificationItemSchema = new mongoose.Schema({
    id:          { type: String, required: true },
    title:       { type: String, default: '' },
    message:     { type: String, default: '' },
    detail:      { type: String, default: '' },
    type:        { type: String, default: 'system' }, // system, tv_app, app_update, coin, vip, shop, movie, community, telegram, reward
    badge_label: { type: String, default: '' },
    cta_label:   { type: String, default: '' },
    amount:      { type: Number, default: 0 },
    link:        { type: String, default: '/profile?tab=notifications' },
    is_pinned:   { type: Boolean, default: false },
    read:        { type: Boolean, default: false },
    isRead:      { type: Boolean, default: false },
    createdAt:   { type: Date, default: Date.now }
}, { _id: false });

const UserNotificationSchema = new mongoose.Schema({
    user_id:            { type: String, required: true, unique: true },
    notifications:      { type: [NotificationItemSchema], default: [] },
    deleted_ids:        { type: [String], default: [] },
    read_broadcast_ids: { type: [String], default: [] },
    updated_at:         { type: Date, default: Date.now }
}, {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }
});

module.exports = mongoose.models.UserNotification || mongoose.model('UserNotification', UserNotificationSchema);

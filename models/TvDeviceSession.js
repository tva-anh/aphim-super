/**
 * models/TvDeviceSession.js
 * Phiên đăng nhập Smart TV đã kết nối (quản lý thiết bị, phần cứng, heartbeat & đăng xuất từ xa, TTL 90 ngày)
 */
const { mongoose } = require('../lib/mongodb');

const TvDeviceSessionSchema = new mongoose.Schema({
    session_id: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    user_id: {
        type: String,
        required: true,
        index: true
    },
    user_email: {
        type: String,
        default: '',
        index: true
    },
    tv_id: {
        type: String,
        required: true,
        index: true
    },
    hardware_id: {
        type: String,
        default: '',
        index: true
    },
    device_name: {
        type: String,
        default: 'Smart TV'
    },
    platform: {
        type: String,
        enum: ['android-tv', 'android-box', 'tizen', 'webos', 'web-tv', 'unknown'],
        default: 'web-tv'
    },
    brand: {
        type: String,
        default: 'Unknown'
    },
    model: {
        type: String,
        default: ''
    },
    os_version: {
        type: String,
        default: ''
    },
    app_version: {
        type: String,
        default: '1.1.0'
    },
    app_build: {
        type: Number,
        default: 1
    },
    screen_res: {
        type: String,
        default: ''
    },
    is_leanback: {
        type: Boolean,
        default: false
    },
    ip_address: {
        type: String,
        default: ''
    },
    masked_ip: {
        type: String,
        default: ''
    },
    user_agent: {
        type: String,
        default: ''
    },
    tv_user_agent: {
        type: String,
        default: ''
    },
    pair_code_hint: {
        type: String,
        default: ''
    },
    paired_by_ip: {
        type: String,
        default: ''
    },
    login_method: {
        type: String,
        enum: ['qr', 'password', 'activation_code'],
        default: 'qr'
    },
    revoked: {
        type: Boolean,
        default: false,
        index: true
    },
    revoked_at: {
        type: Date,
        default: null
    },
    revoked_reason: {
        type: String,
        default: ''
    },
    revoked_by: {
        type: String,
        default: ''
    },
    is_banned: {
        type: Boolean,
        default: false
    },
    ban_reason: {
        type: String,
        default: ''
    },
    created_at: {
        type: Date,
        default: Date.now
    },
    last_heartbeat_at: {
        type: Date,
        default: Date.now,
        index: true
    },
    last_active_at: {
        type: Date,
        default: Date.now,
        expires: 7776000
    }
});

TvDeviceSessionSchema.index({ user_id: 1, revoked: 1, last_active_at: -1 });
TvDeviceSessionSchema.index({ user_id: 1, tv_id: 1, revoked: 1 });
TvDeviceSessionSchema.index({ revoked: 1, last_heartbeat_at: -1 });
TvDeviceSessionSchema.index({ platform: 1, brand: 1, revoked: 1 });
TvDeviceSessionSchema.index({ tv_id: 1, revoked: 1 });
TvDeviceSessionSchema.index({ hardware_id: 1, revoked: 1 });
TvDeviceSessionSchema.index({ is_banned: 1, revoked: 1 });
TvDeviceSessionSchema.index({ user_email: 1, created_at: -1 });

module.exports = mongoose.models.TvDeviceSession || mongoose.model('TvDeviceSession', TvDeviceSessionSchema);

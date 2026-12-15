/**
 * models/TvDeviceSession.js
 * Phiên đăng nhập Smart TV đã kết nối (quản lý thiết bị & đăng xuất từ xa, TTL 90 ngày)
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
    tv_id: {
        type: String,
        required: true,
        index: true
    },
    device_name: {
        type: String,
        default: 'Smart TV'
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
    login_method: {
        type: String,
        enum: ['qr', 'password'],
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
    created_at: {
        type: Date,
        default: Date.now
    },
    last_active_at: {
        type: Date,
        default: Date.now,
        expires: 7776000
    }
});

TvDeviceSessionSchema.index({ user_id: 1, revoked: 1, last_active_at: -1 });
TvDeviceSessionSchema.index({ user_id: 1, tv_id: 1, revoked: 1 });

module.exports = mongoose.models.TvDeviceSession || mongoose.model('TvDeviceSession', TvDeviceSessionSchema);

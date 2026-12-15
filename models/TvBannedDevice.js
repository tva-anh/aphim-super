/**
 * models/TvBannedDevice.js
 * Danh sách thiết bị Smart TV bị khóa cứng vĩnh viễn / có thời hạn (KHÔNG TTL)
 */
const { mongoose } = require('../lib/mongodb');

const TvBannedDeviceSchema = new mongoose.Schema({
    tv_id: {
        type: String,
        default: '',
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
    brand: {
        type: String,
        default: 'Unknown'
    },
    model: {
        type: String,
        default: ''
    },
    ip_last_seen: {
        type: String,
        default: ''
    },
    reason: {
        type: String,
        default: ''
    },
    banned_by: {
        type: String,
        default: ''
    },
    banned_at: {
        type: Date,
        default: Date.now
    },
    expires_at: {
        type: Date,
        default: null
    },
    is_active: {
        type: Boolean,
        default: true,
        index: true
    }
});

TvBannedDeviceSchema.index({ tv_id: 1, is_active: 1 });
TvBannedDeviceSchema.index({ hardware_id: 1, is_active: 1 });
TvBannedDeviceSchema.index({ is_active: 1, banned_at: -1 });

module.exports = mongoose.models.TvBannedDevice || mongoose.model('TvBannedDevice', TvBannedDeviceSchema);

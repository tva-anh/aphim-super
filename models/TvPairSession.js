/**
 * models/TvPairSession.js
 * Phiên ghép nối Smart TV bằng mã QR / 6 ký tự (TTL tự hủy sau 5 phút)
 */
const { mongoose } = require('../lib/mongodb');

const TvPairSessionSchema = new mongoose.Schema({
    pair_id: {
        type: String,
        default: '',
        index: true
    },
    code_hash: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    code_hint: {
        type: String,
        default: ''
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
    tv_user_agent: {
        type: String,
        default: ''
    },
    device_meta: {
        type: mongoose.Schema.Types.Mixed,
        default: null
    },
    status: {
        type: String,
        enum: ['pending', 'scanned', 'confirmed', 'rejected', 'consumed', 'cancelled'],
        default: 'pending'
    },
    scanned_at: {
        type: Date,
        default: null
    },
    scanned_device: {
        type: String,
        default: ''
    },
    scanned_ip: {
        type: String,
        default: ''
    },
    user_id: {
        type: String,
        default: ''
    },
    tv_token: {
        type: String,
        default: ''
    },
    user_snapshot: {
        type: mongoose.Schema.Types.Mixed,
        default: null
    },
    kicked_sessions: {
        type: [mongoose.Schema.Types.Mixed],
        default: []
    },
    created_at: {
        type: Date,
        default: Date.now,
        expires: 300
    }
});

module.exports = mongoose.models.TvPairSession || mongoose.model('TvPairSession', TvPairSessionSchema);

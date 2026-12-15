/**
 * models/TvPairAuditLog.js
 * Nhật ký kiểm toán vòng đời ghép mã QR Smart TV
 * Tiered TTL qua audit_expire_at:
 *  - 7 ngày cho mã chưa có tương tác (pending / expired / cancelled)
 *  - 90 ngày cho mã có tương tác hoặc rủi ro (scanned / confirmed / consumed / rejected / blocked / ip_mismatch)
 */
const { mongoose } = require('../lib/mongodb');

const PAIR_AUDIT_TTL_SHORT_MS = 7 * 24 * 60 * 60 * 1000;
const PAIR_AUDIT_TTL_LONG_MS = 90 * 24 * 60 * 60 * 1000;

const TvPairAuditLogSchema = new mongoose.Schema({
    pair_id: {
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
        default: '',
        index: true
    },
    hardware_id: {
        type: String,
        default: ''
    },
    device_name: {
        type: String,
        default: 'Smart TV'
    },
    platform: {
        type: String,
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
    app_version: {
        type: String,
        default: ''
    },
    tv_ip: {
        type: String,
        default: '',
        index: true
    },
    tv_masked_ip: {
        type: String,
        default: ''
    },
    tv_country: {
        type: String,
        default: ''
    },
    tv_user_agent: {
        type: String,
        default: ''
    },
    phone_ip: {
        type: String,
        default: ''
    },
    phone_masked_ip: {
        type: String,
        default: ''
    },
    phone_country: {
        type: String,
        default: ''
    },
    phone_device_hint: {
        type: String,
        default: ''
    },
    phone_user_agent: {
        type: String,
        default: ''
    },
    ip_mismatch: {
        type: Boolean,
        default: false
    },
    subnet_mismatch: {
        type: Boolean,
        default: false
    },
    country_mismatch: {
        type: Boolean,
        default: false
    },
    risk_flags: {
        type: [String],
        default: []
    },
    risk_score: {
        type: Number,
        default: 0
    },
    final_status: {
        type: String,
        enum: ['pending', 'scanned', 'confirmed', 'consumed', 'rejected', 'expired', 'blocked', 'cancelled'],
        default: 'pending',
        index: true
    },
    user_id: {
        type: String,
        default: '',
        index: true
    },
    user_email: {
        type: String,
        default: ''
    },
    session_id: {
        type: String,
        default: ''
    },
    created_at: {
        type: Date,
        default: Date.now
    },
    audit_expire_at: {
        type: Date,
        default: () => new Date(Date.now() + PAIR_AUDIT_TTL_SHORT_MS)
    },
    expires_at: {
        type: Date,
        default: null
    },
    scanned_at: {
        type: Date,
        default: null
    },
    confirmed_at: {
        type: Date,
        default: null
    },
    consumed_at: {
        type: Date,
        default: null
    },
    rejected_at: {
        type: Date,
        default: null
    }
});

TvPairAuditLogSchema.index({ created_at: -1 });
TvPairAuditLogSchema.index({ audit_expire_at: 1 }, { expireAfterSeconds: 0 });
TvPairAuditLogSchema.index({ final_status: 1, created_at: -1 });
TvPairAuditLogSchema.index({ tv_id: 1, created_at: -1 });
TvPairAuditLogSchema.index({ tv_ip: 1, created_at: -1 });
TvPairAuditLogSchema.index({ ip_mismatch: 1, created_at: -1 });
TvPairAuditLogSchema.index({ country_mismatch: 1, created_at: -1 });
TvPairAuditLogSchema.index({ user_id: 1, created_at: -1 });

const TvPairAuditLog = mongoose.models.TvPairAuditLog || mongoose.model('TvPairAuditLog', TvPairAuditLogSchema);
TvPairAuditLog.TTL_SHORT_MS = PAIR_AUDIT_TTL_SHORT_MS;
TvPairAuditLog.TTL_LONG_MS = PAIR_AUDIT_TTL_LONG_MS;

module.exports = TvPairAuditLog;

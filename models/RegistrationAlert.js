/**
 * models/RegistrationAlert.js
 * Cảnh báo cụm đăng ký nhiều tài khoản từ cùng IP hoặc Thiết bị
 * Kèm kết quả phân tích hành vi & mục đích nghi ngờ (Cày Xu, Bot Clone, Spam Bình Luận, WiFi Chung...)
 */
const { mongoose } = require('../lib/mongodb');

const ClusterAccountSchema = new mongoose.Schema({
    user_id:       { type: String, default: '' },
    email:         { type: String, default: '', lowercase: true, trim: true },
    name:          { type: String, default: '' },
    ip:            { type: String, default: '' },
    device_id:     { type: String, default: '' },
    device_fp:     { type: String, default: '' },
    user_agent:    { type: String, default: '' },
    device_label:  { type: String, default: '' },
    registered_at: { type: Date, default: Date.now }
}, { _id: false });

const RegistrationAlertSchema = new mongoose.Schema({
    cluster_key:        { type: String, required: true, unique: true },
    cluster_type:       { type: String, enum: ['ip', 'device'], required: true, index: true },
    ip:                 { type: String, default: '', index: true },
    device_id:          { type: String, default: '', index: true },
    device_fp:          { type: String, default: '', index: true },
    device_label:       { type: String, default: '' },

    account_count:      { type: Number, default: 0, min: 0 },
    accounts_24h:       { type: Number, default: 0, min: 0 },
    accounts:           { type: [ClusterAccountSchema], default: [] },

    risk_score:         { type: Number, default: 0, min: 0, max: 100 },
    risk_level:         { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'medium', index: true },
    suspected_purposes: { type: [String], default: [] },
    primary_purpose:    { type: String, default: 'Tạo Nhiều Tài Khoản — Đang Theo Dõi Hành Vi' },
    evidence_tags:      { type: [String], default: [] },
    recommended_action: { type: String, default: '' },

    blocked_attempts:   { type: Number, default: 0, min: 0 },

    status:             { type: String, enum: ['open', 'resolved', 'dismissed'], default: 'open', index: true },
    admin_note:         { type: String, default: '' },
    resolved_by:        { type: String, default: '' },
    resolved_at:        { type: Date, default: null },

    last_triggered_at:  { type: Date, default: Date.now, index: true },
    created_at:         { type: Date, default: Date.now }
}, {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }
});

RegistrationAlertSchema.index({ status: 1, last_triggered_at: -1 });
RegistrationAlertSchema.index({ cluster_type: 1, status: 1, risk_score: -1 });
RegistrationAlertSchema.index({ risk_level: 1, status: 1, last_triggered_at: -1 });

module.exports = mongoose.models.RegistrationAlert || mongoose.model('RegistrationAlert', RegistrationAlertSchema);

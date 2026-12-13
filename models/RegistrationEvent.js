/**
 * models/RegistrationEvent.js
 * Ghi nhận từng sự kiện đăng ký tài khoản (IP, Device ID, Device Fingerprint, User-Agent)
 * Thiết kế collection tách riêng có index đầy đủ, tuyệt đối không nhồi mảng vào singleton document.
 */
const { mongoose } = require('../lib/mongodb');

const RegistrationEventSchema = new mongoose.Schema({
    user_id:      { type: String, required: true },
    email:        { type: String, required: true, lowercase: true, trim: true },
    name:         { type: String, default: '', trim: true },
    ip:           { type: String, required: true, trim: true },
    device_id:    { type: String, default: '', trim: true },
    device_fp:    { type: String, default: '', trim: true },
    user_agent:   { type: String, default: '' },
    device_label: { type: String, default: '' },
    created_at:   { type: Date, default: Date.now }
}, {
    timestamps: { createdAt: 'created_at', updatedAt: false }
});

RegistrationEventSchema.index({ ip: 1, created_at: -1 });
RegistrationEventSchema.index({ device_id: 1, created_at: -1 });
RegistrationEventSchema.index({ device_fp: 1, created_at: -1 });
RegistrationEventSchema.index({ user_id: 1 });
RegistrationEventSchema.index({ created_at: -1 });

module.exports = mongoose.models.RegistrationEvent || mongoose.model('RegistrationEvent', RegistrationEventSchema);

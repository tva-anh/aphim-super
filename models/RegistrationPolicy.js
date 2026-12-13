/**
 * models/RegistrationPolicy.js
 * Singleton cấu hình chống spam đăng ký (_id: 'default'):
 * - Chính sách giới hạn theo IP / Thiết bị / Burst
 * - Danh sách IP bị chặn, Thiết bị bị chặn, IP tin cậy (Whitelist)
 */
const { mongoose } = require('../lib/mongodb');

const DEFAULT_POLICY = Object.freeze({
    max_accounts_per_ip_24h: 3,
    max_accounts_per_device_24h: 2,
    alert_threshold_ip: 3,
    alert_threshold_device: 2,
    burst_window_minutes: 10,
    burst_threshold: 3,
    action_mode: 'soft_limit'
});

const BlockedIpSchema = new mongoose.Schema({
    ip:         { type: String, required: true, trim: true },
    reason:     { type: String, default: '' },
    blocked_by: { type: String, default: 'admin' },
    blocked_at: { type: Date, default: Date.now }
}, { _id: false });

const BlockedDeviceSchema = new mongoose.Schema({
    device_hash: { type: String, required: true, trim: true },
    label:       { type: String, default: '' },
    reason:      { type: String, default: '' },
    blocked_by:  { type: String, default: 'admin' },
    blocked_at:  { type: Date, default: Date.now }
}, { _id: false });

const WhitelistedIpSchema = new mongoose.Schema({
    ip:       { type: String, required: true, trim: true },
    note:     { type: String, default: '' },
    added_by: { type: String, default: 'admin' },
    added_at: { type: Date, default: Date.now }
}, { _id: false });

const RegistrationPolicySchema = new mongoose.Schema({
    _id: { type: String, default: 'default' },
    policy: {
        max_accounts_per_ip_24h:     { type: Number, default: DEFAULT_POLICY.max_accounts_per_ip_24h, min: 1, max: 100 },
        max_accounts_per_device_24h: { type: Number, default: DEFAULT_POLICY.max_accounts_per_device_24h, min: 1, max: 100 },
        alert_threshold_ip:          { type: Number, default: DEFAULT_POLICY.alert_threshold_ip, min: 1, max: 100 },
        alert_threshold_device:      { type: Number, default: DEFAULT_POLICY.alert_threshold_device, min: 1, max: 100 },
        burst_window_minutes:        { type: Number, default: DEFAULT_POLICY.burst_window_minutes, min: 1, max: 120 },
        burst_threshold:             { type: Number, default: DEFAULT_POLICY.burst_threshold, min: 2, max: 50 },
        action_mode:                 { type: String, enum: ['alert_only', 'soft_limit', 'strict_block'], default: DEFAULT_POLICY.action_mode }
    },
    blocked_ips:     { type: [BlockedIpSchema], default: [] },
    blocked_devices: { type: [BlockedDeviceSchema], default: [] },
    whitelisted_ips: { type: [WhitelistedIpSchema], default: [] },
    updated_at:      { type: Date, default: Date.now }
}, {
    timestamps: { createdAt: false, updatedAt: 'updated_at' }
});

const RegistrationPolicy = mongoose.models.RegistrationPolicy || mongoose.model('RegistrationPolicy', RegistrationPolicySchema);
RegistrationPolicy.DEFAULT_POLICY = DEFAULT_POLICY;

module.exports = RegistrationPolicy;

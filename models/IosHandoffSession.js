/**
 * models/IosHandoffSession.js
 * Mã tạm một lần (TTL tự hủy 30 phút) để chuyển tiếp phiên đăng nhập
 * từ Safari / Chrome iOS sang biểu tượng Web Clip APhim trên Màn hình chính.
 * Chỉ lưu SHA-256 hash của mã, không bao giờ lưu JWT hay mật khẩu thô.
 */
const { mongoose } = require('../lib/mongodb');

const IosHandoffSessionSchema = new mongoose.Schema({
    ticket_hash: {
        type: String,
        required: true,
        unique: true
    },
    user_id: {
        type: String,
        required: true,
        index: true
    },
    email: {
        type: String,
        required: true
    },
    status: {
        type: String,
        enum: ['pending', 'consumed'],
        default: 'pending'
    },
    created_at: {
        type: Date,
        default: Date.now,
        expires: 1800
    }
});

module.exports = mongoose.models.IosHandoffSession || mongoose.model('IosHandoffSession', IosHandoffSessionSchema);

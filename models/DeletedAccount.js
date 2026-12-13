/**
 * models/DeletedAccount.js
 * Lưu bản ghi tombstone các tài khoản đã bị Quản Trị Viên xóa vĩnh viễn
 * Dùng để phân biệt đăng nhập tài khoản đã bị xóa với sai mật khẩu thông thường
 * và tự động đóng tombstone nếu email đó đăng ký mới trở lại.
 */
const { mongoose } = require('../lib/mongodb');

const DeletedAccountSchema = new mongoose.Schema({
    email:                 { type: String, required: true, lowercase: true, trim: true, index: true },
    user_id:               { type: String, default: '' },
    name:                  { type: String, default: '' },
    deleted_by_id:         { type: String, default: '' },
    deleted_by_name:       { type: String, default: '' },
    reason:                { type: String, default: '' },
    deleted_at:            { type: Date, default: Date.now, index: true },
    re_registered_at:      { type: Date, default: null },
    re_registered_user_id: { type: String, default: '' }
});

DeletedAccountSchema.index({ email: 1, re_registered_at: 1, deleted_at: -1 });

module.exports = mongoose.models.DeletedAccount || mongoose.model('DeletedAccount', DeletedAccountSchema);

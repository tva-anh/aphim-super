/**
 * middleware/auth.middleware.js
 * Xác thực JWT Supabase — bảo vệ các route cần đăng nhập
 */
const { supabaseAdmin } = require('../lib/supabase');

/**
 * Trích xuất JWT an toàn từ Authorization Bearer header hoặc cookie cinestream_token
 */
function extractAuthToken(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
        const bearer = authHeader.slice(7).trim();
        if (bearer && bearer !== 'null' && bearer !== 'undefined') {
            return bearer;
        }
    }

    if (req.headers.cookie) {
        const match = String(req.headers.cookie).match(/(?:^|;\s*)cinestream_token=([^;]+)/);
        if (match && match[1]) {
            try {
                const decoded = decodeURIComponent(match[1].trim());
                if (decoded && decoded !== 'null' && decoded !== 'undefined') {
                    return decoded;
                }
            } catch (_) {
                return null;
            }
        }
    }

    return null;
}

/**
 * Middleware: Yêu cầu user đăng nhập (Supabase JWT)
 */
async function requireAuth(req, res, next) {
    try {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        const token = extractAuthToken(req);

        if (!token) {
            return res.status(401).json({ success: false, message: 'Chưa đăng nhập — thiếu token xác thực.' });
        }

        // Xác thực token với Supabase
        const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);

        if (error || !user) {
            return res.status(401).json({ success: false, message: 'Token không hợp lệ hoặc đã hết hạn.' });
        }

        // Lấy profile từ bảng profiles
        const { data: profile } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .single();

        if (profile?.is_blocked) {
            return res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị khóa.' });
        }

        // Gắn user vào request để các route dùng tiếp
        req.user = { ...user, profile: profile || {} };
        next();

    } catch (err) {
        console.error('[Auth Middleware]', err.message);
        return res.status(500).json({ success: false, message: 'Lỗi xác thực server.' });
    }
}

/**
 * Middleware: Optional auth — không bắt buộc đăng nhập
 */
async function optionalAuth(req, res, next) {
    try {
        const token = extractAuthToken(req);

        if (token) {
            const { data: { user } } = await supabaseAdmin.auth.getUser(token);
            if (user) {
                const { data: profile } = await supabaseAdmin
                    .from('profiles')
                    .select('*')
                    .eq('id', user.id)
                    .single();
                req.user = { ...user, profile: profile || {} };
            }
        }
        next();
    } catch (err) {
        next(); // Bỏ qua lỗi auth khi optional
    }
}

module.exports = { requireAuth, optionalAuth };

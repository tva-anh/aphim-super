/**
 * routes/auth.routes.js
 * Đăng ký, đăng nhập, profile — dùng Supabase Auth
 */
const express = require('express');
const router = express.Router();
const { supabase, supabaseAdmin } = require('../lib/supabase');
const { isBase64ImageDataUrl, uploadAvatarIfBase64, stripBase64FromMetadata } = require('../lib/avatarStorage');
const { pickDefaultAnimeAvatar, isLegacyDicebearUrl, sanitizePresetAvatarUrl } = require('../lib/defaultAvatars');
const { requireAuth } = require('../middleware/auth.middleware');
const rateLimit = require('express-rate-limit');
const logger = require('../lib/logger');
const SecurityLog = require('../models/SecurityLog');

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 phút
    max: 5, // Chỉ cho phép sai 5 lần
    message: { success: false, message: 'Bạn đã thử đăng nhập sai quá nhiều lần. Vui lòng thử lại sau 15 phút.' },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
});

const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 giờ
    max: 10, // 10 lần đăng ký mỗi IP/giờ
    message: { success: false, message: 'Quá nhiều yêu cầu đăng ký, vui lòng thử lại sau 1 giờ.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// Trích xuất IP thật của người dùng kể cả khi đứng sau Cloudflare / Nginx
function getClientIp(req) {
    return req.headers['cf-connecting-ip'] || 
           (req.headers['x-forwarded-for'] ? req.headers['x-forwarded-for'].split(',')[0].trim() : null) || 
           req.ip || 
           req.socket?.remoteAddress || 
           'Unknown';
}

const ALLOWED_NAME_ICONS = new Set([
    '🍑', '🔥', '⚡', '👑', '🎬', '🍿', '💎', '🦋',
    '🌸', '🦊', '🐱', '🐻', '🌙', '⭐', '❄️', '🍓',
    '🍒', '🍀', '🎧', '🎮', '🖤', '✨', '🐉', '🪽'
]);

function normalizeGenderValue(raw) {
    if (typeof raw !== 'string') return '';
    const v = raw.trim().toLowerCase();
    if (!v) return '';
    if (v === 'male' || v === 'nam' || v === 'm' || v === '♂') return 'male';
    if (v === 'female' || v === 'nữ' || v === 'nu' || v === 'f' || v === '♀') return 'female';
    if (v === 'other' || v === 'khác' || v === 'khac' || v === 'secret' || v === 'bí mật' || v === 'không xác định' || v === '∞') return 'other';
    return '';
}

function sanitizeNameIconValue(raw) {
    if (typeof raw !== 'string') return '';
    const clean = raw.trim();
    if (!clean) return '';
    return ALLOWED_NAME_ICONS.has(clean) ? clean : '';
}

/**
 * Kiểm tra xem tên hiển thị có chứa các danh xưng đặc quyền của Admin/BQT hay không
 */
function isReservedAdminName(name) {
    if (!name || typeof name !== 'string') return false;
    
    // Normalize: Bỏ dấu tiếng Việt, chuyển chữ thường, thay ký tự đặc biệt bằng khoảng trắng
    const normalized = name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    // Các từ khóa đặc quyền
    const reservedTerms = [
        'admin',
        'administrator',
        'superadmin',
        'super admin',
        'quan tri',
        'quan tri vien',
        'ban quan tri',
        'bqt',
        'moderator',
        'mod aphim',
        'aphim mod',
        'he thong',
        'system',
        'support aphim',
        'aphim support',
        'aphim official',
        'developer',
        'dev aphim'
    ];

    for (const term of reservedTerms) {
        const regex = new RegExp(`(^|\\s)${term.replace(/\s+/g, '\\s+')}(\\s|$)`, 'i');
        if (regex.test(normalized) || regex.test(name.toLowerCase())) {
            return true;
        }
        if (['admin', 'administrator', 'superadmin', 'quan tri vien', 'ban quan tri'].includes(term)) {
            if (normalized.includes(term.replace(/\s+/g, ' '))) {
                return true;
            }
        }
    }
    return false;
}

// ── POST /api/auth/register ──────────────────────────────────────────────────
router.post('/register', registerLimiter, async (req, res) => {
    try {
        const { email, password, name, phone = '' } = req.body;
        const gender = normalizeGenderValue(req.body.gender) || 'other';
        const nameIcon = sanitizeNameIconValue(req.body.nameIcon ?? req.body.name_icon ?? '');
        const defaultAvatar = sanitizePresetAvatarUrl(req.body.avatar || req.body.avatar_url)
            || pickDefaultAnimeAvatar(String(email || name || Date.now()).trim().toLowerCase(), gender);

        if (!email || !password || !name) {
            return res.status(400).json({ success: false, message: 'Vui lòng điền đầy đủ: email, mật khẩu, tên.' });
        }

        if (isReservedAdminName(name)) {
            return res.status(400).json({
                success: false,
                message: 'Tên hiển thị chứa từ khóa đặc quyền của Admin (Admin, Quản trị viên, BQT...). Chỉ Ban Quản Trị mới có thể sử dụng tên này.'
            });
        }

        const passwordRegex = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d@$!%*#?&]{8,}$/;
        if (!passwordRegex.test(password)) {
            return res.status(400).json({ success: false, message: 'Mật khẩu phải ít nhất 8 ký tự, gồm ít nhất 1 chữ cái và 1 chữ số.' });
        }

        // Đăng ký qua Supabase Admin để tự động xác thực email ngay lập tức (không cần SMTP)
        const { data, error } = await supabaseAdmin.auth.admin.createUser({
            email: email.trim().toLowerCase(),
            password,
            email_confirm: true,
            user_metadata: {
                name: name.trim(),
                displayName: name.trim(),
                phone,
                gender,
                nameIcon,
                name_icon: nameIcon,
                avatar_url: defaultAvatar
            }
        });

        if (error) {
            if (error.message.includes('already') || error.message.includes('exists')) {
                return res.status(400).json({ success: false, message: 'Email này đã được đăng ký.' });
            }
            return res.status(400).json({ success: false, message: error.message });
        }

        // Lưu avatar Anime mặc định trực tiếp vào bảng profiles ngay khi tạo tài khoản
        let { data: profile } = await supabaseAdmin
            .from('profiles')
            .upsert({
                id: data.user.id,
                name: name.trim(),
                email: email.trim().toLowerCase(),
                avatar_url: defaultAvatar,
                updated_at: new Date().toISOString()
            }, { onConflict: 'id' })
            .select('*')
            .single();

        if (!profile) {
            const pRes = await supabaseAdmin
                .from('profiles')
                .select('*')
                .eq('id', data.user.id)
                .single();
            profile = pRes.data || { id: data.user.id, name: name.trim(), avatar_url: defaultAvatar };
        }

        const clientIp = getClientIp(req);
        logger.info(`New user registered: ${email}`, { ip: clientIp });
        await SecurityLog.create({
            user_id: data.user.id,
            email: email.trim().toLowerCase(),
            action: 'register',
            ip_address: clientIp,
            user_agent: req.headers['user-agent'],
            status: 'success'
        }).catch(err => console.error('[SecurityLog] Error:', err.message));

        try {
            const adminRoutes = require('./admin.routes');
            if (adminRoutes.invalidateAdminCache) {
                adminRoutes.invalidateAdminCache('dashboard');
                adminRoutes.invalidateAdminCache('users');
            }
        } catch (e) {}

        // Lưu bền vững gender & name_icon ban đầu sang MongoDB Gamification
        let mongoDoc = null;
        try {
            const Gamification = require('../models/Gamification');
            mongoDoc = await Gamification.findOneAndUpdate(
                { user_id: data.user.id },
                { $set: { gender, name_icon: nameIcon, updated_at: new Date() } },
                { upsert: true, new: true, setDefaultsOnInsert: true }
            ).lean();
        } catch (gerr) {
            console.warn('[Auth] Register MongoDB profile mirror warn:', gerr.message);
        }

        return res.status(201).json({
            success: true,
            message: 'Đăng ký thành công!',
            token: data.session?.access_token || null,
            refresh_token: data.session?.refresh_token || null,
            user: buildUserResponse(data.user, profile, null, mongoDoc)
        });

    } catch (err) {
        console.error('[Auth] Register error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đăng ký.' });
    }
});

// ── POST /api/auth/login ─────────────────────────────────────────────────────
router.post('/login', loginLimiter, async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập email và mật khẩu.' });
        }

        const { data, error } = await supabase.auth.signInWithPassword({
            email: email.trim().toLowerCase(),
            password
        });

        if (error) {
            const clientIp = getClientIp(req);
            logger.warn(`Login failed for ${email}: ${error.message}`, { ip: clientIp });
            await SecurityLog.create({
                email: email.trim().toLowerCase(),
                action: 'login_failed',
                ip_address: clientIp,
                user_agent: req.headers['user-agent'],
                status: 'failed',
                note: error.message
            }).catch(err => console.error('[SecurityLog] Error:', err.message));

            return res.status(401).json({ success: false, message: 'Email hoặc mật khẩu không đúng.' });
        }

        let { data: profile } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .eq('id', data.user.id)
            .single();

        if (!profile) {
            const meta = data.user.user_metadata || {};
            const initialProfile = {
                id: data.user.id,
                name: meta.name || meta.displayName || (data.user.email ? data.user.email.split('@')[0] : 'User'),
                avatar_url: meta.avatar_url || meta.avatar || '',
                xu: meta.xu || 150,
                xp: meta.xp || 0,
                level: meta.level || 1
            };
            const { data: createdProfile } = await supabaseAdmin
                .from('profiles')
                .upsert(initialProfile, { onConflict: 'id' })
                .select()
                .single();
            profile = createdProfile || initialProfile;
        }

        if (profile?.is_blocked) {
            return res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ hỗ trợ.' });
        }

        // Lấy gói VIP hiện tại
        const { data: subscription } = await supabaseAdmin
            .from('vip_subscriptions')
            .select('*')
            .eq('user_id', data.user.id)
            .eq('status', 'active')
            .gt('expires_at', new Date().toISOString())
            .order('expires_at', { ascending: false })
            .limit(1)
            .single();

        const clientIp = getClientIp(req);
        logger.info(`Login successful for ${email}`, { ip: clientIp });
        await SecurityLog.create({
            user_id: data.user.id,
            email: email.trim().toLowerCase(),
            action: 'login_success',
            ip_address: clientIp,
            user_agent: req.headers['user-agent'],
            status: 'success'
        }).catch(err => console.error('[SecurityLog] Error:', err.message));

        // Đọc hồ sơ bền vững từ MongoDB (bio, birthday, gender, name_icon, equipped_color, equipped_badge, xu, xp...)
        let loginMongoDoc = null;
        try {
            const Gamification = require('../models/Gamification');
            loginMongoDoc = await Gamification.findOne({ user_id: data.user.id }).lean();
            if (loginMongoDoc) {
                if (loginMongoDoc.xu != null) profile.xu = loginMongoDoc.xu;
                if (loginMongoDoc.xp != null) profile.xp = loginMongoDoc.xp;
                if (loginMongoDoc.level != null) profile.level = loginMongoDoc.level;
                profile.streak_current = loginMongoDoc.streak_current || 0;
                profile.streak_last_claimed = loginMongoDoc.streak_last_claimed || '';
            }
        } catch (gerr) {
            console.warn('[Auth] Login MongoDB profile read warn:', gerr.message);
        }

        return res.json({
            success: true,
            message: 'Đăng nhập thành công!',
            token: data.session.access_token,
            refresh_token: data.session.refresh_token,
            expiresIn: '30d',
            user: buildUserResponse(data.user, profile, subscription, loginMongoDoc)
        });

    } catch (err) {
        console.error('[Auth] Login error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đăng nhập.' });
    }
});

// ── POST /api/auth/logout ────────────────────────────────────────────────────
router.post('/logout', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const email = req.user.email;

        const clientIp = getClientIp(req);
        await SecurityLog.create({
            user_id: userId,
            email: email,
            action: 'logout',
            ip_address: clientIp,
            user_agent: req.headers['user-agent'],
            status: 'success'
        }).catch(err => console.error('[SecurityLog] Error:', err.message));

        return res.json({ success: true, message: 'Đăng xuất thành công.' });
    } catch (err) {
        console.error('[Auth] Logout error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đăng xuất.' });
    }
});

// ⚡ User Profile Micro-Cache (20s) to eliminate DB roundtrips during rapid page browsing
const userProfileMicroCache = new Map();
const USER_PROFILE_CACHE_TTL = 20 * 1000;

function clearUserProfileCache(userId) {
    if (userId) userProfileMicroCache.delete(userId);
}
global.clearUserProfileCache = clearUserProfileCache;

// ── GET /api/auth/me ─────────────────────────────────────────────────────────
router.get('/me', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const now = Date.now();
        const cached = userProfileMicroCache.get(userId);
        if (cached && (now - cached.time < USER_PROFILE_CACHE_TTL)) {
            res.setHeader('X-Profile-Cache', 'HIT');
            return res.json({ success: true, data: cached.data });
        }

        let { data: profile } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .single();

        if (!profile) {
            const meta = req.user.user_metadata || {};
            const initialProfile = {
                id: userId,
                name: meta.name || meta.displayName || (req.user.email ? req.user.email.split('@')[0] : 'User'),
                avatar_url: meta.avatar_url || meta.avatar || '',
                xu: meta.xu || 150,
                xp: meta.xp || 0,
                level: meta.level || 1
            };
            const { data: createdProfile } = await supabaseAdmin
                .from('profiles')
                .upsert(initialProfile, { onConflict: 'id' })
                .select()
                .single();
            profile = createdProfile || initialProfile;
        }

        const { data: subscription } = await supabaseAdmin
            .from('vip_subscriptions')
            .select('*')
            .eq('user_id', userId)
            .eq('status', 'active')
            .gt('expires_at', new Date().toISOString())
            .order('expires_at', { ascending: false })
            .limit(1)
            .single();

        let meMongoDoc = null;
        try {
            const Gamification = require('../models/Gamification');
            const gamif = await Gamification.findOne({ user_id: userId }).lean();
            if (gamif) {
                meMongoDoc = gamif;
                if (gamif.xu != null) profile.xu = gamif.xu;
                if (gamif.xp != null) profile.xp = gamif.xp;
                if (gamif.level != null) profile.level = gamif.level;
                profile.streak_current = gamif.streak_current || 0;
                profile.streak_last_claimed = gamif.streak_last_claimed || '';
            }
        } catch (gerr) {
            console.warn('[Auth] MongoDB Gamification fetch error:', gerr.message);
        }

        const responseData = buildUserResponse(req.user, profile, subscription, meMongoDoc);
        userProfileMicroCache.set(userId, { data: responseData, time: Date.now() });
        res.setHeader('X-Profile-Cache', 'MISS');
        return res.json({
            success: true,
            data: responseData
        });

    } catch (err) {
        console.error('[Auth] Me error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi lấy thông tin.' });
    }
});

// ── PUT /api/auth/profile & /api/auth/updatedetails ─────────────────────────
const handleUpdateProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const body = req.body || {};

        const name = body.name || body.displayName || body.fullName;

        // Chặn người dùng thường đặt tên có chứa danh xưng đặc quyền của Admin/BQT
        if (name !== undefined && name.trim() !== '') {
            const userRole = req.user?.profile?.role || req.user?.user_metadata?.role;
            const isAdmin = userRole === 'admin' || req.user?.email === 'admin@aphim.io.vn';
            if (!isAdmin && isReservedAdminName(name)) {
                return res.status(400).json({
                    success: false,
                    message: 'Tên hiển thị chứa danh xưng đặc quyền của Admin (Admin, Quản trị viên, BQT...). Chỉ Ban Quản Trị mới có thể sử dụng tên này.'
                });
            }
        }
        const phone = body.phone || body.phoneNumber;
        const bio = typeof body.bio === 'string' ? body.bio.slice(0, 400) : undefined;
        const birthday = typeof body.birthday === 'string' ? body.birthday.slice(0, 32) : undefined;
        const gender = typeof body.gender === 'string' ? (normalizeGenderValue(body.gender) || 'other') : undefined;
        const rawNameIcon = body.nameIcon !== undefined ? body.nameIcon : body.name_icon;
        const name_icon = rawNameIcon !== undefined ? sanitizeNameIconValue(String(rawNameIcon || '')) : undefined;
        const isPublic = typeof body.isPublic === 'boolean' ? body.isPublic : undefined;
        const rawAvatar = body.avatar || body.avatar_url || body.avatarUrl;
        const isSafeAvatar = (val) => {
            if (val === '') return true;
            if (typeof val !== 'string') return false;
            const trimmed = val.trim();
            if (/^data:image\/svg/i.test(trimmed) || /^javascript:/i.test(trimmed)) return false;
            return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/') || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed);
        };
        let avatar = (rawAvatar !== undefined && isSafeAvatar(rawAvatar)) ? rawAvatar : undefined;
        // Đẩy ảnh Base64 lên Cloudflare R2 (WebP 320x320) và chỉ lưu URL CDN ngắn vào Supabase DB
        if (avatar && isBase64ImageDataUrl(avatar)) {
            try {
                const uploaded = await uploadAvatarIfBase64(userId, avatar);
                if (uploaded && uploaded.uploaded && uploaded.url) {
                    avatar = uploaded.url;
                }
            } catch (upErr) {
                console.warn('[Auth] Avatar cloud upload warning:', upErr.message);
            }
        }
        const equipped_frame = body.equipped_frame || body.equippedFrame;
        const equipped_frame_url = body.equipped_frame_url || body.equippedFrameUrl;
        const equipped_frame_class = body.equipped_frame_class || body.equippedFrameClass;
        const equipped_banner = body.equipped_banner || body.equippedBanner;
        const equipped_color = body.equipped_color || body.equippedColor;
        const equipped_badge = body.equipped_badge || body.equippedBadge;
        const profile_cover = body.profile_cover || body.profileCover;
        const xu = body.xu ?? body.coins;
        const xp = body.xp;
        const level = body.level;
        const favorites = Array.isArray(body.favorites) ? body.favorites.slice(0, 200) : undefined;
        const rawWatchHistory = body.watchHistory || body.watch_history;
        const watchHistory = Array.isArray(rawWatchHistory) ? rawWatchHistory.slice(0, 100) : undefined;
        const rawWatchProgress = body.watchProgress || body.watch_progress;
        let watchProgress;
        if (rawWatchProgress && typeof rawWatchProgress === 'object' && !Array.isArray(rawWatchProgress)) {
            const entries = Object.entries(rawWatchProgress).slice(0, 200);
            watchProgress = Object.fromEntries(entries);
        }
        const playlists = Array.isArray(body.playlists) ? body.playlists.slice(0, 50) : undefined;
        const inventory = body.inventory;
        const ownedFrames = body.ownedFrames || body.owned_frames;
        const ownedBanners = body.ownedBanners || body.owned_banners;
        const ownedItems = body.ownedItems || body.owned_items;
        const streakData = body.streakData || body.streak_data;
        const missionsData = body.missionsData || body.missions_data;
        const settings = body.settings;
        const notifications = body.notifications;

        const updates = {};
        if (name !== undefined) updates.name = name;
        if (phone !== undefined) updates.phone = phone;
        if (avatar !== undefined) updates.avatar_url = avatar;
        if (equipped_frame !== undefined) updates.equipped_frame = equipped_frame;
        if (equipped_frame_url !== undefined) updates.equipped_frame_url = equipped_frame_url;
        if (equipped_frame_class !== undefined) updates.equipped_frame_class = equipped_frame_class;
        if (equipped_banner !== undefined) updates.equipped_banner = equipped_banner;
        if (equipped_color !== undefined) updates.equipped_color = equipped_color;
        if (equipped_badge !== undefined) updates.equipped_badge = equipped_badge;
        if (profile_cover !== undefined) updates.profile_cover = profile_cover;
        if (xu !== undefined) updates.xu = xu;
        if (xp !== undefined) updates.xp = xp;
        if (level !== undefined) updates.level = level;
        updates.updated_at = new Date().toISOString();

        // 1. Cập nhật bảng profiles trên Supabase (sử dụng upsert để đảm bảo profile luôn tồn tại)
        let { data: profile, error } = await supabaseAdmin
            .from('profiles')
            .upsert({ id: userId, ...updates }, { onConflict: 'id' })
            .select()
            .single();

        if (error) {
            console.warn('[Auth] Detailed profile upsert failed, falling back to core columns:', error.message);
            const coreUpdates = {};
            if (name !== undefined) coreUpdates.name = name;
            if (phone !== undefined) coreUpdates.phone = phone;
            if (avatar !== undefined) coreUpdates.avatar_url = avatar;
            if (equipped_frame !== undefined) coreUpdates.equipped_frame = equipped_frame;
            if (equipped_banner !== undefined) coreUpdates.equipped_banner = equipped_banner;
            if (profile_cover !== undefined) coreUpdates.profile_cover = profile_cover;
            if (xu !== undefined) coreUpdates.xu = xu;
            if (xp !== undefined) coreUpdates.xp = xp;
            if (level !== undefined) coreUpdates.level = level;
            coreUpdates.updated_at = new Date().toISOString();

            const fallbackRes = await supabaseAdmin
                .from('profiles')
                .upsert({ id: userId, ...coreUpdates }, { onConflict: 'id' })
                .select()
                .single();
            profile = fallbackRes.data || profile;
        }

        // 2. Đồng bộ user_metadata trên Supabase Auth (chặn tuyệt đối Base64 để JWT luôn gọn nhẹ, tránh lỗi 431)
        let authUser = req.user;
        try {
            const safeMetaAvatar = (avatar !== undefined && !isBase64ImageDataUrl(avatar)) ? avatar : undefined;
            const safeMetaCover = (profile_cover !== undefined && !isBase64ImageDataUrl(profile_cover)) ? profile_cover : undefined;
            const metaUpdates = { ...updates };
            if (isBase64ImageDataUrl(metaUpdates.avatar_url)) delete metaUpdates.avatar_url;
            if (isBase64ImageDataUrl(metaUpdates.profile_cover)) delete metaUpdates.profile_cover;

            const metaPayload = stripBase64FromMetadata({
                ...(req.user.user_metadata || {}),
                ...metaUpdates,
                ...(name ? { displayName: name, fullName: name } : {}),
                ...(safeMetaAvatar !== undefined ? { avatar_url: safeMetaAvatar } : {}),
                ...(equipped_frame ? { equippedFrame: equipped_frame, equipped_frame } : {}),
                ...(equipped_frame_url !== undefined ? { equippedFrameUrl: equipped_frame_url, equipped_frame_url } : {}),
                ...(equipped_frame_class !== undefined ? { equippedFrameClass: equipped_frame_class, equipped_frame_class } : {}),
                ...(equipped_banner ? { equippedBanner: equipped_banner, equipped_banner } : {}),
                ...(equipped_color ? { equippedColor: equipped_color, equipped_color } : {}),
                ...(equipped_badge ? { equippedBadge: equipped_badge, equipped_badge } : {}),
                ...(safeMetaCover !== undefined ? { profile_cover: safeMetaCover } : {}),
                ...(favorites !== undefined ? { favorites } : {}),
                ...(watchHistory !== undefined ? { watchHistory, watch_history: watchHistory } : {}),
                ...(watchProgress !== undefined ? { watchProgress, watch_progress: watchProgress } : {}),
                ...(playlists !== undefined ? { playlists } : {}),
                ...(bio !== undefined ? { bio } : {}),
                ...(birthday !== undefined ? { birthday } : {}),
                ...(gender !== undefined ? { gender } : {}),
                ...(name_icon !== undefined ? { nameIcon: name_icon, name_icon } : {}),
                ...(isPublic !== undefined ? { isPublic } : {}),
                ...(inventory !== undefined ? { inventory } : {}),
                ...(ownedFrames !== undefined ? { ownedFrames, owned_frames: ownedFrames } : {}),
                ...(ownedBanners !== undefined ? { ownedBanners, owned_banners: ownedBanners } : {}),
                ...(ownedItems !== undefined ? { ownedItems, owned_items: ownedItems } : {}),
                ...(streakData !== undefined ? { streakData, streak_data: streakData } : {}),
                ...(missionsData !== undefined ? { missionsData, missions_data: missionsData } : {}),
                ...(settings !== undefined ? { settings } : {})
            });
            // Ghi đè null lên key trùng lặp avatar/profileCover để Supabase Auth thực sự xóa Base64 cũ (tránh merge giữ lại)
            if (safeMetaAvatar !== undefined) metaPayload.avatar = null;
            if (safeMetaCover !== undefined) metaPayload.profileCover = null;

            const updateMetaRes = await supabaseAdmin.auth.admin.updateUserById(userId, {
                user_metadata: metaPayload
            });
            if (updateMetaRes.data?.user) {
                authUser = updateMetaRes.data.user;
            }
        } catch (metaErr) {
            console.warn('[Auth] user_metadata sync warning:', metaErr.message);
        }

        // 3. Đồng bộ bền vững Xu, XP, Level + Bio, Birthday, Gender, Flair Icon, Màu tên, Danh hiệu sang MongoDB
        let savedMongoDoc = null;
        const mongoPatch = {};
        if (xu !== undefined) mongoPatch.xu = xu;
        if (xp !== undefined) mongoPatch.xp = xp;
        if (level !== undefined) mongoPatch.level = level;
        if (bio !== undefined) mongoPatch.bio = bio;
        if (birthday !== undefined) mongoPatch.birthday = birthday;
        if (gender !== undefined) mongoPatch.gender = gender;
        if (name_icon !== undefined) mongoPatch.name_icon = name_icon;
        if (isPublic !== undefined) mongoPatch.is_public = isPublic;
        if (equipped_color !== undefined) mongoPatch.equipped_color = equipped_color;
        if (equipped_badge !== undefined) mongoPatch.equipped_badge = equipped_badge;

        try {
            const Gamification = require('../models/Gamification');
            if (Object.keys(mongoPatch).length > 0) {
                mongoPatch.updated_at = new Date();
                savedMongoDoc = await Gamification.findOneAndUpdate(
                    { user_id: userId },
                    { $set: mongoPatch },
                    { upsert: true, new: true, setDefaultsOnInsert: true }
                ).lean();
            } else {
                savedMongoDoc = await Gamification.findOne({ user_id: userId }).lean();
            }
        } catch (gerr) {
            console.error('[Auth] MongoDB profile/gamification sync error:', gerr.message);
        }

        // 4. Chỉ cho phép ghi log trừ xu mua vật phẩm (chặn client tự tạo giao dịch cộng xu giả)
        const txAmount = Number(body.transactionLog && body.transactionLog.amount);
        if (Number.isFinite(txAmount) && txAmount < 0 && txAmount >= -500000) {
            try {
                await supabaseAdmin.from('transactions').insert({
                    user_id: userId,
                    type: 'shop_purchase',
                    amount_vnd: 0,
                    xu_amount: Math.round(txAmount),
                    status: 'confirmed',
                    transfer_content: String(body.transactionLog.title || 'Mua vật phẩm Cửa Hàng').slice(0, 120),
                    created_at: new Date().toISOString()
                });
            } catch (tErr) {
                console.warn('[Auth] Record shop transaction error:', tErr.message);
            }
        }

        // Lấy gói VIP hiện tại
        const { data: subscription } = await supabaseAdmin
            .from('vip_subscriptions')
            .select('*')
            .eq('user_id', userId)
            .eq('status', 'active')
            .gt('expires_at', new Date().toISOString())
            .order('expires_at', { ascending: false })
            .limit(1)
            .single();

        clearUserProfileCache(userId);
        // Immediately invalidate cross-page comment/community caches when user updates aesthetics (name color, title, icon, gender, avatar, frame)
        if (name !== undefined || avatar !== undefined || equipped_frame !== undefined || equipped_color !== undefined || equipped_badge !== undefined || gender !== undefined || name_icon !== undefined) {
            try { if (typeof global.clearCommentProfileCache === 'function') global.clearCommentProfileCache(userId); } catch (_) {}
            try { if (typeof global.invalidateHomeShowcaseCommentsCache === 'function') global.invalidateHomeShowcaseCommentsCache(); } catch (_) {}
            try {
                const communityHub = require('../lib/communityHub.service');
                if (communityHub && typeof communityHub.invalidateCommunityHubCache === 'function') {
                    communityHub.invalidateCommunityHubCache();
                }
            } catch (_) {}
        }
        const userResponse = buildUserResponse(authUser, profile, subscription, savedMongoDoc);
        return res.json({ success: true, data: userResponse, user: userResponse });

    } catch (err) {
        console.error('[Auth] Update profile error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi khi cập nhật thông tin.' });
    }
};

router.put('/profile', requireAuth, handleUpdateProfile);
router.put('/updatedetails', requireAuth, handleUpdateProfile);

// ── POST /api/auth/forgot-password ──────────────────────────────────────────
const forgotLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: { success: false, message: 'Bạn đã yêu cầu đặt lại mật khẩu quá nhiều lần. Vui lòng thử lại sau 15 phút.' },
    standardHeaders: true,
    legacyHeaders: false
});

router.put('/updatepassword', requireAuth, forgotLimiter, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body || {};
        if (!currentPassword || !newPassword) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.' });
        }
        if (String(newPassword).length < 6) {
            return res.status(400).json({ success: false, message: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
        }
        const email = req.user && req.user.email;
        if (!email) {
            return res.status(400).json({ success: false, message: 'Không tìm thấy email tài khoản.' });
        }
        const { error: verifyErr } = await supabase.auth.signInWithPassword({ email, password: String(currentPassword) });
        if (verifyErr) {
            return res.status(400).json({ success: false, message: 'Mật khẩu hiện tại không đúng.' });
        }
        const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, { password: String(newPassword) });
        if (updateErr) {
            return res.status(500).json({ success: false, message: 'Không thể cập nhật mật khẩu: ' + updateErr.message });
        }
        return res.json({ success: true, message: 'Đổi mật khẩu thành công!' });
    } catch (err) {
        console.error('[Auth] Update password error:', err.message);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đổi mật khẩu.' });
    }
});

router.post('/forgot-password', forgotLimiter, async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ success: false, message: 'Vui lòng nhập email.' });

        const TRUSTED_RESET_ORIGINS = ['https://aphim.store', 'https://www.aphim.store', 'https://aphim.io.vn', 'https://www.aphim.io.vn', 'http://localhost:3005'];
        const rawOrigin = String(req.get('origin') || process.env.SITE_URL || 'https://aphim.store').replace(/\/+$/, '');
        const cleanOrigin = TRUSTED_RESET_ORIGINS.includes(rawOrigin) ? rawOrigin : (process.env.SITE_URL || 'https://aphim.store').replace(/\/+$/, '');
        const redirectTo = `${cleanOrigin}/reset-password`;

        const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
            redirectTo: redirectTo
        });

        if (error) {
            console.warn('[Auth] Supabase resetPassword error:', error.message);
        }

        // Luôn trả về thành công để tránh email enumeration bảo mật
        return res.json({ 
            success: true, 
            message: 'Nếu email tồn tại trong hệ thống, liên kết đặt lại mật khẩu đã được gửi đến hộp thư của bạn.' 
        });

    } catch (err) {
        console.error('[Auth] Forgot password error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi xử lý yêu cầu.' });
    }
});

// ── POST /api/auth/reset-password ───────────────────────────────────────────
router.post('/reset-password', async (req, res) => {
    try {
        const { accessToken, token, newPassword } = req.body;
        const validToken = accessToken || token;

        if (!validToken) {
            return res.status(400).json({ 
                success: false, 
                message: 'Thiếu mã xác thực đặt lại mật khẩu hoặc liên kết đã hết hạn.' 
            });
        }

        if (!newPassword) {
            return res.status(400).json({ 
                success: false, 
                message: 'Vui lòng nhập mật khẩu mới.' 
            });
        }

        const passwordRegex = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d@$!%*#?&]{8,}$/;
        if (!passwordRegex.test(newPassword)) {
            return res.status(400).json({ 
                success: false, 
                message: 'Mật khẩu mới phải có ít nhất 8 ký tự, gồm ít nhất 1 chữ cái và 1 chữ số.' 
            });
        }

        // Lấy thông tin user từ Access Token Supabase
        const { data: { user }, error: userErr } = await supabase.auth.getUser(validToken);
        if (userErr || !user) {
            return res.status(401).json({ 
                success: false, 
                message: 'Liên kết xác thực đã hết hạn hoặc không hợp lệ. Vui lòng gửi lại yêu cầu mới.' 
            });
        }

        // Cập nhật mật khẩu mới qua Supabase Admin API
        const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
            password: newPassword
        });

        if (updateErr) {
            console.error('[Auth] Update password error:', updateErr);
            return res.status(400).json({ 
                success: false, 
                message: updateErr.message || 'Không thể đổi mật khẩu, vui lòng thử lại.' 
            });
        }

        // Ghi log bảo mật
        if (SecurityLog) {
            SecurityLog.create({
                user_id: user.id,
                email: user.email,
                action: 'reset_password',
                ip_address: getClientIp(req),
                user_agent: req.headers['user-agent'],
                status: 'success'
            }).catch(err => console.error('[SecurityLog] Error:', err.message));
        }

        return res.json({
            success: true,
            message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới ngay bây giờ.'
        });

    } catch (err) {
        console.error('[Auth] Reset password error:', err);
        return res.status(500).json({ success: false, message: 'Lỗi server khi đặt lại mật khẩu.' });
    }
});

// ── POST /api/auth/refresh ───────────────────────────────────────────────────
router.post('/refresh', async (req, res) => {
    try {
        const { refresh_token } = req.body;
        if (!refresh_token) {
            return res.status(400).json({ success: false, message: 'Thiếu refresh_token.' });
        }

        const { data, error } = await supabase.auth.refreshSession({ refresh_token });
        if (error || !data.session) {
            return res.status(401).json({ success: false, message: 'Refresh token không hợp lệ hoặc đã hết hạn.' });
        }

        return res.json({
            success: true,
            token: data.session.access_token,
            refresh_token: data.session.refresh_token,
            expiresIn: '30d'
        });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Lỗi server khi refresh token.' });
    }
});

// ── Helper: Build user response object ──────────────────────────────────────
function buildUserResponse(authUser, profile, subscription = null, mongoDoc = null) {
    const meta = authUser?.user_metadata || {};
    const resolvedGenderForAvatar = normalizeGenderValue(
        (mongoDoc && mongoDoc.gender) || profile?.gender || meta.gender
    ) || 'other';
    const rawAvatar = profile?.avatar_url || meta.avatar || meta.avatar_url || '';
    const avatar = (rawAvatar && !isLegacyDicebearUrl(rawAvatar))
        ? rawAvatar
        : pickDefaultAnimeAvatar(authUser?.id || authUser?.email || profile?.name, resolvedGenderForAvatar);
    const frame = profile?.equipped_frame || meta.equipped_frame || meta.equippedFrame || 'frame_none';
    const frameUrl = profile?.equipped_frame_url || meta.equipped_frame_url || meta.equippedFrameUrl || '';
    const frameClass = profile?.equipped_frame_class || meta.equipped_frame_class || meta.equippedFrameClass || '';
    const banner = profile?.equipped_banner || meta.equipped_banner || meta.equippedBanner || 'banner_default';
    const color = mongoDoc?.equipped_color || profile?.equipped_color || meta.equipped_color || meta.equippedColor || 'color_default';
    const badge = (mongoDoc && mongoDoc.equipped_badge !== undefined)
        ? mongoDoc.equipped_badge
        : (profile?.equipped_badge || meta.equipped_badge || meta.equippedBadge || '');
    const cover = profile?.profile_cover || meta.profile_cover || meta.profileCover || '';
    const resolvedBio = (mongoDoc && typeof mongoDoc.bio === 'string')
        ? mongoDoc.bio
        : (typeof profile?.bio === 'string' ? profile.bio : (typeof meta.bio === 'string' ? meta.bio : ''));
    const resolvedBirthday = (mongoDoc && typeof mongoDoc.birthday === 'string')
        ? mongoDoc.birthday
        : (meta.birthday || '');
    const resolvedGender = normalizeGenderValue(
        (mongoDoc && mongoDoc.gender) || profile?.gender || meta.gender
    ) || 'other';
    const resolvedNameIcon = sanitizeNameIconValue(
        (mongoDoc && mongoDoc.name_icon !== undefined)
            ? mongoDoc.name_icon
            : (profile?.name_icon || meta.nameIcon || meta.name_icon || '')
    );
    const resolvedIsPublic = (mongoDoc && typeof mongoDoc.is_public === 'boolean')
        ? mongoDoc.is_public
        : (meta.isPublic !== undefined ? meta.isPublic : true);

    const favorites = meta.favorites || [];
    const watchHistory = meta.watchHistory || meta.watch_history || [];
    const watchProgress = meta.watchProgress || meta.watch_progress || {};
    const playlists = meta.playlists || [];
    const inventory = meta.inventory || { frames: [], banners: [] };
    const ownedFrames = meta.ownedFrames || meta.owned_frames || [];
    const ownedBanners = meta.ownedBanners || meta.owned_banners || [];
    const ownedItems = meta.ownedItems || meta.owned_items || [];
    const streakData = meta.streakData || meta.streak_data || null;
    const missionsData = meta.missionsData || meta.missions_data || null;

    return {
        id: authUser.id,
        _id: authUser.id,
        email: authUser.email,
        name: profile?.name || meta.name || (authUser.email ? authUser.email.split('@')[0] : 'User'),
        phone: profile?.phone || meta.phone || '',
        bio: resolvedBio,
        birthday: resolvedBirthday,
        gender: resolvedGender,
        nameIcon: resolvedNameIcon,
        name_icon: resolvedNameIcon,
        isPublic: resolvedIsPublic,
        avatar: avatar,
        avatar_url: avatar,
        role: profile?.role || meta.role || 'user',
        is_blocked: profile?.is_blocked || false,
        xu: profile?.xu ?? meta.xu ?? 150,
        coins: profile?.xu ?? meta.xu ?? 150,
        xp: profile?.xp ?? meta.xp ?? 0,
        level: profile?.level ?? meta.level ?? 1,
        streak_current: profile?.streak_current ?? meta.streak_current ?? 0,
        streak_last_claimed: profile?.streak_last_claimed || '',
        equippedFrame: frame,
        equipped_frame: frame,
        equippedFrameUrl: frameUrl,
        equipped_frame_url: frameUrl,
        equippedFrameClass: frameClass,
        equipped_frame_class: frameClass,
        equippedBanner: banner,
        equipped_banner: banner,
        equippedColor: color,
        equipped_color: color,
        equippedBadge: badge,
        equipped_badge: badge,
        profileCover: cover,
        profile_cover: cover,
        favorites: favorites,
        watchHistory: watchHistory,
        watch_history: watchHistory,
        watchProgress: watchProgress,
        watch_progress: watchProgress,
        playlists: playlists,
        inventory: inventory,
        ownedFrames: ownedFrames,
        owned_frames: ownedFrames,
        ownedBanners: ownedBanners,
        owned_banners: ownedBanners,
        ownedItems: ownedItems,
        owned_items: ownedItems,
        streakData: { 
            streak: profile?.streak_current ?? meta.streakData?.streak ?? 0, 
            current: profile?.streak_current ?? meta.streakData?.current ?? 0, 
            lastDate: profile?.streak_last_claimed || meta.streakData?.lastDate || '' 
        },
        missionsData: missionsData,
        settings: meta.settings || {},
        notifications: meta.notifications || [],
        subscription: subscription ? {
            plan: subscription.plan,
            status: subscription.status,
            expires_at: subscription.expires_at,
            endDate: subscription.expires_at
        } : { plan: 'FREE', status: 'active' },
        created_at: authUser.created_at
    };
}

module.exports = router;

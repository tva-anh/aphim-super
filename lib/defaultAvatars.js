/**
 * lib/defaultAvatars.js
 * Kho ảnh đại diện Anime & Điện ảnh mặc định cục bộ (WebP 320x320)
 * Tự động ưu tiên chọn ảnh Anime theo giới tính khi người dùng mới đăng ký
 */

const ANIME_BOY_AVATARS = [
    '/images/avatars/anime-boy-1.webp',
    '/images/avatars/anime-boy-2.webp',
    '/images/avatars/anime-boy-3.webp',
    '/images/avatars/anime-boy-4.webp'
];

const ANIME_GIRL_AVATARS = [
    '/images/avatars/anime-girl-1.webp',
    '/images/avatars/anime-girl-2.webp',
    '/images/avatars/anime-girl-3.webp',
    '/images/avatars/anime-girl-4.webp'
];

const ANIME_CUTE_AVATARS = [
    '/images/avatars/anime-cute-1.webp',
    '/images/avatars/anime-cute-2.webp',
    '/images/avatars/anime-cute-3.webp',
    '/images/avatars/anime-cute-4.webp'
];

const ALL_LOCAL_PRESET_AVATARS = new Set([
    ...ANIME_BOY_AVATARS,
    ...ANIME_GIRL_AVATARS,
    ...ANIME_CUTE_AVATARS,
    '/images/avatars/cyber-1.webp',
    '/images/avatars/cyber-2.webp',
    '/images/avatars/cyber-3.webp',
    '/images/avatars/cyber-4.webp',
    '/images/avatars/cinema-1.webp',
    '/images/avatars/cinema-2.webp',
    '/images/avatars/cinema-3.webp',
    '/images/avatars/cinema-4.webp',
    '/images/avatars/vip-1.webp',
    '/images/avatars/vip-2.webp',
    '/images/avatars/vip-3.webp',
    '/images/avatars/vip-4.webp',
    '/android-chrome-512x512.png'
]);

const CORE_ANIME_POOL = [
    ...ANIME_BOY_AVATARS,
    ...ANIME_GIRL_AVATARS,
    ...ANIME_CUTE_AVATARS
];

function hashSeed(seed) {
    const str = String(seed || 'aphim_user');
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0);
}

function getPoolByGender(gender) {
    const g = String(gender || '').trim().toLowerCase();
    if (g === 'male' || g === 'nam' || g === 'm') return ANIME_BOY_AVATARS;
    if (g === 'female' || g === 'nữ' || g === 'nu' || g === 'f') return ANIME_GIRL_AVATARS;
    return [...ANIME_CUTE_AVATARS, ...ANIME_BOY_AVATARS, ...ANIME_GIRL_AVATARS];
}

const DEFAULT_SAKURA_AVATAR = '/images/avatars/anime-girl-1.webp';

function pickDefaultAnimeAvatar() {
    return DEFAULT_SAKURA_AVATAR;
}

function isLegacyDicebearUrl(url) {
    return typeof url === 'string' && /api\.dicebear\.com/i.test(url);
}

function sanitizePresetAvatarUrl(raw) {
    if (typeof raw !== 'string') return '';
    const clean = raw.trim();
    return ALL_LOCAL_PRESET_AVATARS.has(clean) ? clean : '';
}

module.exports = {
    DEFAULT_SAKURA_AVATAR,
    ANIME_BOY_AVATARS,
    ANIME_GIRL_AVATARS,
    ANIME_CUTE_AVATARS,
    CORE_ANIME_POOL,
    ALL_LOCAL_PRESET_AVATARS,
    pickDefaultAnimeAvatar,
    isLegacyDicebearUrl,
    sanitizePresetAvatarUrl
};

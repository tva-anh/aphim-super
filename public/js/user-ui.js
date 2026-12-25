/**
 * User UI - Cập nhật nav theo trạng thái đăng nhập
 * - Đã đăng nhập: thay #authContainer bằng avatar + tên
 * - Chưa đăng nhập: KHÔNG thay gì cả, để button gốc với onclick/auth-modal.js xử lý
 */

function sanitizeFrameUrl(inputUrl) {
    if (!inputUrl || typeof inputUrl !== 'string') return inputUrl;
    if (inputUrl.includes('cdn.discordapp.com') || inputUrl.includes('aphim-super@cdn-frames') || inputUrl.includes('/images/frames/')) {
        const m = inputUrl.match(/a_[a-f0-9]{32}/i);
        if (m) {
            return `https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/${m[0]}.png`;
        }
    }
    return inputUrl;
}

function _isCurrentLoggedInUserObj(u) {
    if (!u) return true;
    if (typeof u !== 'object') return false;
    let current = null;
    try {
        if (typeof authService !== 'undefined' && typeof authService.getCurrentUser === 'function') {
            current = authService.getCurrentUser();
        } else {
            const raw = localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user');
            if (raw) current = JSON.parse(raw);
        }
    } catch (e) { }
    if (!current || typeof current !== 'object') return false;
    const curId = String(current.id || current._id || '').trim();
    const uId = String(u.id || u._id || u.userId || '').trim();
    if (curId && uId) return curId === uId;
    const curEmail = String(current.email || '').trim().toLowerCase();
    const uEmail = String(u.email || '').trim().toLowerCase();
    if (curEmail && uEmail) return curEmail === uEmail;
    return false;
}

function getEquippedFrameInfo(u) {
    const hasExplicitFrameProps = Boolean(
        u && typeof u === 'object' && (
            u.equippedFrame !== undefined ||
            u.equipped_frame !== undefined ||
            u.equippedFrameUrl !== undefined ||
            u.equipped_frame_url !== undefined ||
            u.equippedFrameClass !== undefined ||
            u.equipped_frame_class !== undefined
        )
    );
    const canUseLocalFallback = !hasExplicitFrameProps && _isCurrentLoggedInUserObj(u);

    let rawFrameId = '';
    let url = '';
    let cls = '';

    if (u && typeof u === 'object') {
        rawFrameId = (u.equippedFrame !== undefined ? u.equippedFrame : u.equipped_frame) || '';
        url = (u.equippedFrameUrl !== undefined ? u.equippedFrameUrl : u.equipped_frame_url) || '';
        cls = (u.equippedFrameClass !== undefined ? u.equippedFrameClass : u.equipped_frame_class) || '';
    }

    if (canUseLocalFallback) {
        rawFrameId = localStorage.getItem('ap_frame_id') || localStorage.getItem('ap_equipped_frame') || '';
        url = localStorage.getItem('ap_frame_url') || localStorage.getItem('ap_equipped_frame_url') || '';
        cls = localStorage.getItem('ap_frame_class') || '';
    }

    const frameId = typeof rawFrameId === 'string' ? rawFrameId.trim() : '';
    url = typeof url === 'string' ? url.trim() : '';
    cls = typeof cls === 'string' ? cls.trim() : '';

    // Explicit unequip returns none immediately without falling back to localStorage
    if (frameId === 'frame_none' || frameId === 'none') {
        return { type: 'none', value: '' };
    }
    if (!frameId && !url && !cls) {
        return { type: 'none', value: '' };
    }

    if (!url && frameId && (frameId.startsWith('http') || frameId.startsWith('data:'))) {
        url = frameId;
    }

    // Lookup in resolveFrameUrl, DISCORD_FRAMES_MAP or window._shopFramesMap if present
    if (!url && !cls && frameId) {
        if (typeof window.resolveFrameUrl === 'function') {
            url = window.resolveFrameUrl(frameId) || '';
        } else if (window.DISCORD_FRAMES_MAP && window.DISCORD_FRAMES_MAP[frameId]) {
            url = window.DISCORD_FRAMES_MAP[frameId];
        } else if (window._shopFramesMap && window._shopFramesMap[frameId]) {
            const item = window._shopFramesMap[frameId];
            if (item.frameImg) url = item.frameImg;
            if (item.class) cls = item.class;
        }
    }

    if (url && (url.startsWith('http') || url.startsWith('data:') || url.startsWith('/'))) {
        url = sanitizeFrameUrl(url);
        return { type: 'url', value: url };
    }

    if (cls && cls !== 'none' && cls.startsWith('av-frame-')) {
        return { type: 'class', value: cls };
    }

    if (frameId) {
        const frameMap = {
            'vien_don': 'av-frame-simple', 'dut_doan': 'av-frame-dash', 'vien_kep': 'av-frame-double',
            'hao_quang': 'av-frame-glow', 'neon': 'av-frame-neon', 'film': 'av-frame-film',
            'vhs': 'av-frame-vhs', 'gradient': 'av-frame-gradient', 'trai_tim': 'av-frame-heart',
            'tai_tho': 'av-frame-bunny', 'canh_than': 'av-frame-angel-wings', 'sung_quy': 'av-frame-devil',
            'ech_xanh': 'av-frame-frog', 'meo_hong': 'av-frame-cat_pink', 'cao_cam': 'av-frame-fox_orange',
            'meo_lam': 'av-frame-cat_blue', 'rotate': 'av-frame-rotate', 'sam_chop': 'av-frame-lightning',
            'lap_lanh': 'av-frame-sparkle', 'hologram': 'av-frame-hologram-v2', 'hoang_gia': 'av-frame-royal-v2',
            'vang_oscar': 'av-frame-oscar-v2', 'cau_vong': 'av-frame-rainbow-v2', 'rong_bay': 'av-frame-dragon',
            'meo_den': 'av-frame-purple_glow', 'meo_canh': 'av-frame-rose', 'phu_thuy': 'av-frame-witch-v2',
            'thien_than': 'av-frame-angel-v2', 'fire': 'av-frame-fire-mythic', 'ice': 'av-frame-ice-v2',
            'lightning2': 'av-frame-lightning-mythic', 'gold_oscar': 'av-frame-oscar-v2', 'sakura': 'av-frame-sakura',
            'matrix': 'av-frame-matrix', 'cyber': 'av-frame-cyber', 'galaxy': 'av-frame-galaxy-v2',
            'phoenix': 'av-frame-phoenix', 'diamond': 'av-frame-diamond-v2', 'winter': 'av-frame-snow',
            'dragon_v2': 'av-frame-dragon-v2', 'king_crown': 'av-frame-king', 'storm_v2': 'av-frame-storm'
        };
        if (frameMap[frameId]) return { type: 'class', value: frameMap[frameId] };
        if (frameId.startsWith('av-frame-')) return { type: 'class', value: frameId };
    }

    return { type: 'none', value: '' };
}

function renderAvatarWithFrame(innerHtml, sizePx, frameInfo) {
    sizePx = sizePx || 38;
    const fontSize = Math.round(sizePx * 0.42);
    if (!frameInfo || frameInfo.type === 'none') {
        return `<div class="ap-user-avatar-badge ap-avatar-no-frame" style="width:${sizePx}px; height:${sizePx}px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:${fontSize}px; font-weight:900; overflow:hidden; flex-shrink:0; position:relative; z-index:2; background:transparent !important; border:none !important; box-shadow:none !important;">${innerHtml}</div>`;
    }
    if (frameInfo.type === 'url') {
        return `
            <div class="user-avatar-frame-wrap" style="position:relative; display:inline-flex; align-items:center; justify-content:center; width:${sizePx}px; height:${sizePx}px; flex-shrink:0;">
                <div class="user-avatar-inner" style="width:100%; height:100%; border-radius:50%; overflow:hidden; display:flex; align-items:center; justify-content:center; background:transparent !important; position:relative; z-index:1; font-size:${fontSize}px; font-weight:900; box-shadow:none;">
                    ${innerHtml}
                </div>
                <img src="${frameInfo.value}" style="position:absolute; top:50%; left:50%; transform:translate(-50%, -50%); width:120%; height:120%; max-width:none; max-height:none; object-fit:contain; pointer-events:none; z-index:5;" alt="frame">
            </div>
        `;
    }
    if (frameInfo.type === 'class') {
        const sizeClass = sizePx <= 40 ? 'size-xs' : (sizePx <= 64 ? 'size-sm' : (sizePx <= 95 ? 'size-md' : 'size-lg'));
        return `
            <div class="shop-frame-wrap ${sizeClass} ${frameInfo.value}" style="width:${sizePx}px; height:${sizePx}px; flex-shrink:0; position:relative; z-index:2;">
                ${innerHtml}
            </div>
        `;
    }
    return innerHtml;
}
window.renderAvatarWithFrame = renderAvatarWithFrame;

/* ═══════════════════════════════════════════════════════════════════════════
   2026 UNIFIED IDENTITY ENGINE: NAME COLORS (28), TITLES (12), 3D SVG FLAIRS & GENDER
   Single Source of Truth synced across Shop, Profile, Header, Homepage, Watch & BXH
   ═══════════════════════════════════════════════════════════════════════════ */

var USER_NAME_ICONS_META = [
    { key: '🍑', label: 'Đào tiên', accent: '#fb7185' },
    { key: '🔥', label: 'Rực lửa', accent: '#f97316' },
    { key: '⚡', label: 'Tia sét', accent: '#f59e0b' },
    { key: '👑', label: 'Vương miện', accent: '#eab308' },
    { key: '💎', label: 'Kim cương', accent: '#38bdf8' },
    { key: '🦋', label: 'Bướm ánh dương', accent: '#a855f7' },
    { key: '🌸', label: 'Hoa anh đào', accent: '#f472b6' },
    { key: '✨', label: 'Lấp lánh', accent: '#fbbf24' },
    { key: '🌙', label: 'Trăng khuyết', accent: '#facc15' },
    { key: '⭐', label: 'Ngôi sao', accent: '#f59e0b' },
    { key: '❄️', label: 'Bông tuyết', accent: '#22d3ee' },
    { key: '🍓', label: 'Dâu tây', accent: '#ef4444' },
    { key: '🍒', label: 'Cherry', accent: '#e11d48' },
    { key: '🍀', label: 'Cỏ 4 lá', accent: '#10b981' },
    { key: '🖤', label: 'Tim pha lê', accent: '#818cf8' },
    { key: '🎬', label: 'Điện ảnh', accent: '#6366f1' },
    { key: '🍿', label: 'Bắp rang', accent: '#ef4444' },
    { key: '🎧', label: 'Âm nhạc', accent: '#06b6d4' },
    { key: '🎮', label: 'Game thủ', accent: '#8b5cf6' },
    { key: '🦊', label: 'Cáo tinh anh', accent: '#f97316' },
    { key: '🐱', label: 'Mèo đêm', accent: '#c084fc' },
    { key: '🐉', label: 'Thần long', accent: '#10b981' },
    { key: '🪽', label: 'Đôi cánh', accent: '#60a5fa' }
];
window.USER_NAME_ICONS_META = USER_NAME_ICONS_META;

var USER_NAME_ICONS = USER_NAME_ICONS_META.map(function (it) { return it.key; });
window.USER_NAME_ICONS = USER_NAME_ICONS;

function ensureFlairSvgDefs() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('ap-flair-svg-defs')) return;
    var host = document.body || document.documentElement;
    if (!host) return;
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.id = 'ap-flair-svg-defs';
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
    svg.innerHTML = `<defs>
        <radialGradient id="apf-peach" cx="35%" cy="30%" r="70%"><stop offset="0%" stop-color="#fff1d0"/><stop offset="32%" stop-color="#ff9a76"/><stop offset="72%" stop-color="#fb6376"/><stop offset="100%" stop-color="#d6336c"/></radialGradient>
        <linearGradient id="apf-leaf" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#6ee7b7"/><stop offset="55%" stop-color="#10b981"/><stop offset="100%" stop-color="#047857"/></linearGradient>
        <linearGradient id="apf-flame-o" x1="50%" y1="0%" x2="50%" y2="100%"><stop offset="0%" stop-color="#fde047"/><stop offset="45%" stop-color="#f97316"/><stop offset="100%" stop-color="#dc2626"/></linearGradient>
        <linearGradient id="apf-flame-i" x1="50%" y1="0%" x2="50%" y2="100%"><stop offset="0%" stop-color="#ffffff"/><stop offset="50%" stop-color="#fef08a"/><stop offset="100%" stop-color="#fb923c"/></linearGradient>
        <linearGradient id="apf-bolt" x1="20%" y1="0%" x2="80%" y2="100%"><stop offset="0%" stop-color="#fef9c3"/><stop offset="40%" stop-color="#facc15"/><stop offset="100%" stop-color="#ea580c"/></linearGradient>
        <linearGradient id="apf-gold" x1="15%" y1="0%" x2="85%" y2="100%"><stop offset="0%" stop-color="#fef9c3"/><stop offset="38%" stop-color="#fbbf24"/><stop offset="78%" stop-color="#d97706"/><stop offset="100%" stop-color="#92400e"/></linearGradient>
        <linearGradient id="apf-gem-a" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#e0f2fe"/><stop offset="45%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#2563eb"/></linearGradient>
        <linearGradient id="apf-gem-b" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#a5f3fc"/><stop offset="55%" stop-color="#0284c7"/><stop offset="100%" stop-color="#1d4ed8"/></linearGradient>
        <linearGradient id="apf-wing-p" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#f472b6"/><stop offset="50%" stop-color="#a855f7"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient>
        <linearGradient id="apf-sakura" x1="20%" y1="0%" x2="80%" y2="100%"><stop offset="0%" stop-color="#fff1f5"/><stop offset="45%" stop-color="#f9a8d4"/><stop offset="100%" stop-color="#ec4899"/></linearGradient>
        <linearGradient id="apf-spark" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#ffffff"/><stop offset="40%" stop-color="#fde047"/><stop offset="100%" stop-color="#f59e0b"/></linearGradient>
        <linearGradient id="apf-spark-b" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#e0f2fe"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient>
        <linearGradient id="apf-moon" x1="10%" y1="10%" x2="90%" y2="90%"><stop offset="0%" stop-color="#fef9c3"/><stop offset="50%" stop-color="#fbbf24"/><stop offset="100%" stop-color="#d97706"/></linearGradient>
        <linearGradient id="apf-snow" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#e0f2fe"/><stop offset="50%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#0284c7"/></linearGradient>
        <radialGradient id="apf-berry" cx="35%" cy="30%" r="72%"><stop offset="0%" stop-color="#fca5a5"/><stop offset="40%" stop-color="#ef4444"/><stop offset="100%" stop-color="#b91c1c"/></radialGradient>
        <radialGradient id="apf-cherry" cx="32%" cy="28%" r="70%"><stop offset="0%" stop-color="#fda4af"/><stop offset="42%" stop-color="#e11d48"/><stop offset="100%" stop-color="#881337"/></radialGradient>
        <linearGradient id="apf-obs-heart" x1="20%" y1="0%" x2="85%" y2="100%"><stop offset="0%" stop-color="#818cf8"/><stop offset="32%" stop-color="#334155"/><stop offset="72%" stop-color="#0f172a"/><stop offset="100%" stop-color="#4f46e5"/></linearGradient>
        <linearGradient id="apf-cinema" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#6366f1"/><stop offset="55%" stop-color="#312e81"/><stop offset="100%" stop-color="#1e1b4b"/></linearGradient>
        <linearGradient id="apf-cyber" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#67e8f9"/><stop offset="50%" stop-color="#6366f1"/><stop offset="100%" stop-color="#a855f7"/></linearGradient>
        <linearGradient id="apf-fox" x1="20%" y1="0%" x2="80%" y2="100%"><stop offset="0%" stop-color="#fdba74"/><stop offset="45%" stop-color="#f97316"/><stop offset="100%" stop-color="#c2410c"/></linearGradient>
        <linearGradient id="apf-cat" x1="15%" y1="0%" x2="85%" y2="100%"><stop offset="0%" stop-color="#c4b5fd"/><stop offset="50%" stop-color="#6d28d9"/><stop offset="100%" stop-color="#312e81"/></linearGradient>
        <linearGradient id="apf-dragon" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#6ee7b7"/><stop offset="50%" stop-color="#059669"/><stop offset="100%" stop-color="#064e3b"/></linearGradient>
        <linearGradient id="apf-angel" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#ffffff"/><stop offset="50%" stop-color="#bae6fd"/><stop offset="100%" stop-color="#60a5fa"/></linearGradient>
    </defs>`;
    host.appendChild(svg);
}

var FLAIR_ICON_PATHS = {
    '🍑': `<path d="M12 7.2c-1.8-2.2-6.8-1.4-7.6 3.2-.8 4.4 2.4 9.1 7.6 11.2 5.2-2.1 8.4-6.8 7.6-11.2-.8-4.6-5.8-5.4-7.6-3.2z" fill="url(#apf-peach)"/><path d="M12 7.2c1.2 1.8 1.5 5.4.1 9.5" stroke="#be123c" stroke-opacity=".28" stroke-width="1.2" stroke-linecap="round" fill="none"/><ellipse cx="8.8" cy="10.8" rx="2.1" ry="1.2" transform="rotate(-26 8.8 10.8)" fill="#fff" opacity=".46"/><path d="M12 6.8c.2-2.6 2.6-4.4 5.2-4.1-.3 2.5-2.3 4.3-5.2 4.1z" fill="url(#apf-leaf)"/><path d="M11.6 6.4c-1.6-1.9-3.6-2.2-4.8-1.4.8 1.8 2.5 2.4 4.8 1.4z" fill="url(#apf-leaf)" opacity=".88"/>`,
    '🔥': `<path d="M12.6 2.2c.6 3.2-1.8 5.2-2.7 6.8-.8-1-1.3-2.3-1.2-3.5C6.2 7.6 4.8 10.6 5 13.7c.2 4.1 3.3 7.8 7.2 7.8 4.2 0 7.2-3.3 7-7.7-.2-3.9-2.8-8.1-6.6-11.6z" fill="url(#apf-flame-o)"/><path d="M12.2 10.4c.4 1.6-.9 2.8-1.3 3.8-.5-.5-.7-1.1-.6-1.8-1.2 1.1-1.8 2.5-1.7 4 .1 2.1 1.6 3.7 3.6 3.7 2.1 0 3.6-1.7 3.5-4-.1-2.1-1.5-4.1-3.5-5.7z" fill="url(#apf-flame-i)"/>`,
    '⚡': `<path d="M13.8 2L4.8 13.2h6.1L9.6 22l9.6-11.6h-6.1L13.8 2z" fill="url(#apf-bolt)" stroke="#f59e0b" stroke-width=".6" stroke-linejoin="round"/><path d="M12.7 4.4L7.4 11.4h3.5l1.8-7z" fill="#fff" opacity=".5"/>`,
    '👑': `<path d="M3.2 17.5L2 7.6l5.4 4L12 5.2l4.6 6.4 5.4-4-1.2 9.9c-5.8 1.2-11.8 1.2-17.6 0z" fill="url(#apf-gold)"/><rect x="3.4" y="18.2" width="17.2" height="2.6" rx="1.3" fill="url(#apf-gold)"/><circle cx="12" cy="13.5" r="1.7" fill="#ef4444"/><circle cx="7.2" cy="14.6" r="1.1" fill="#38bdf8"/><circle cx="16.8" cy="14.6" r="1.1" fill="#38bdf8"/><circle cx="12" cy="4.4" r="1.3" fill="#fef08a"/><path d="M12 6.8l2.2 4.4-2.2 1.1-2.2-1.1L12 6.8z" fill="#fff" opacity=".35"/>`,
    '💎': `<polygon points="6.5,4 17.5,4 21.5,9.5 12,21 2.5,9.5" fill="url(#apf-gem-a)"/><polygon points="6.5,4 12,9.5 2.5,9.5" fill="#fff" opacity=".48"/><polygon points="17.5,4 21.5,9.5 12,9.5" fill="#bae6fd" opacity=".42"/><polygon points="12,9.5 17.5,4 6.5,4" fill="#e0f2fe" opacity=".78"/><polygon points="12,9.5 21.5,9.5 12,21" fill="url(#apf-gem-b)" opacity=".65"/><polygon points="8.6,9.5 12,21 15.4,9.5" fill="#7dd3fc" opacity=".45"/>`,
    '🦋': `<path d="M11.6 11.5C9.5 6.2 3.2 4 2.4 8.2c-.5 2.6 2 4.9 4.5 5.2-2.2.8-3.4 3.4-1.8 5.2 1.8 2 5.4.2 6.5-4.2" fill="url(#apf-wing-p)"/><path d="M12.4 11.5c2.1-5.3 8.4-7.5 9.2-3.3.5 2.6-2 4.9-4.5 5.2 2.2.8 3.4 3.4 1.8 5.2-1.8 2-5.4.2-6.5-4.2" fill="url(#apf-wing-p)"/><circle cx="6.8" cy="9.4" r="1.4" fill="#fff" opacity=".48"/><circle cx="17.2" cy="9.4" r="1.4" fill="#fff" opacity=".48"/><rect x="11" y="7.5" width="2" height="10.2" rx="1" fill="#1e1b4b"/><path d="M11.4 7.8c-.7-1.6-1.8-2.4-2.8-2.6M12.6 7.8c.7-1.6 1.8-2.4 2.8-2.6" stroke="#c084fc" stroke-width="1.2" stroke-linecap="round" fill="none"/>`,
    '🌸': `<g fill="url(#apf-sakura)"><path d="M12 2.2c2.2 0 3.6 2.8 2.6 5.6L12 11 9.4 7.8C8.4 5 9.8 2.2 12 2.2z"/><path d="M21.2 9c.7 2.1-1.5 4.3-4.5 4.3L12.6 12l2.3-3.5c2.4-1.7 5.6-1.5 6.3.5z"/><path d="M17.8 20c-1.8 1.3-4.6 0-5.4-2.8L12 12.8l4.1 1c2.4 1.7 3.5 4.9 1.7 6.2z"/><path d="M6.2 20c-1.8-1.3-.7-4.5 1.7-6.2l4.1-1-.4 4.4c-.8 2.8-3.6 4.1-5.4 2.8z"/><path d="M2.8 9c.7-2 3.9-2.2 6.3-.5L11.4 12l-4.1 1.3C4.3 13.3 2.1 11.1 2.8 9z"/></g><circle cx="12" cy="12" r="2.4" fill="#fef08a"/><circle cx="11.4" cy="11.4" r=".8" fill="#fff" opacity=".8"/>`,
    '✨': `<path d="M10.2 2.2l1.9 5.5 5.5 1.9-5.5 1.9-1.9 5.5-1.9-5.5-5.5-1.9 5.5-1.9 1.9-5.5z" fill="url(#apf-spark)"/><path d="M18 12.2l1.1 3 3 1.1-3 1.1-1.1 3-1.1-3-3-1.1 3-1.1 1.1-3z" fill="url(#apf-spark-b)"/><circle cx="17.8" cy="5.4" r="1.4" fill="#fde047"/>`,
    '🌙': `<path d="M19.8 14.8A8.4 8.4 0 0 1 9.2 4.2a8.5 8.5 0 1 0 10.6 10.6z" fill="url(#apf-moon)"/><path d="M8.5 6.2a7 7 0 0 0 6.5 11.5c-3.8-.5-7.4-4.5-6.5-11.5z" fill="#fff" opacity=".28"/><path d="M17.5 4.2l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" fill="#fef08a"/>`,
    '⭐': `<path d="M12 2.4l2.9 6 6.6.9-4.8 4.6 1.2 6.6L12 17.3l-5.9 3.2 1.2-6.6L2.5 9.3l6.6-.9L12 2.4z" fill="url(#apf-gold)"/><path d="M12 2.4l2.9 6 6.6.9-9.5 3.1V2.4z" fill="#fff" opacity=".32"/>`,
    '❄️': `<g stroke="url(#apf-snow)" stroke-width="2" stroke-linecap="round" fill="none"><path d="M12 2.5v19M3.8 7.3l16.4 9.4M20.2 7.3L3.8 16.7"/><path d="M9.5 5L12 7.2 14.5 5M9.5 19l2.5-2.2 2.5 2.2M5.2 11l2.8-1-.8-2.8M18.8 13l-2.8 1 .8 2.8M18.8 11l-2.8-1 .8-2.8M5.2 13l2.8 1-.8 2.8"/></g><circle cx="12" cy="12" r="2.2" fill="#e0f2fe"/>`,
    '🍓': `<path d="M12 21.2c-4.4-1.5-7.4-6.4-6.8-10.3.5-3.2 3.3-4.6 6.8-4.6s6.3 1.4 6.8 4.6c.6 3.9-2.4 8.8-6.8 10.3z" fill="url(#apf-berry)"/><ellipse cx="9.2" cy="11.2" rx="1.6" ry="2.6" transform="rotate(-18 9.2 11.2)" fill="#fff" opacity=".28"/><path d="M7.4 7.4C8.4 4.8 10.5 4.2 12 5.6c1.5-1.4 3.6-.8 4.6 1.8-1.6-.6-3.1-.1-4.6 1-1.5-1.1-3-1.6-4.6-1z" fill="url(#apf-leaf)"/><path d="M12 5.2V3" stroke="#059669" stroke-width="1.6" stroke-linecap="round"/><g fill="#fde68a" opacity=".88"><circle cx="9.6" cy="12.2" r=".7"/><circle cx="14.4" cy="12.2" r=".7"/><circle cx="12" cy="14.2" r=".7"/><circle cx="10.2" cy="16.4" r=".7"/><circle cx="13.8" cy="16.4" r=".7"/></g>`,
    '🍒': `<path d="M9.5 12.6C10.4 8.4 13.5 5 17.5 3.6M15.4 13.4c-.3-3.6.7-7 2.1-9.8" stroke="#10b981" stroke-width="1.8" stroke-linecap="round" fill="none"/><path d="M17.2 3.8c2 .2 3.6 1.5 3.8 3.2-1.8.2-3.5-1.1-3.8-3.2z" fill="url(#apf-leaf)"/><circle cx="8.6" cy="16.4" r="4.5" fill="url(#apf-cherry)"/><circle cx="15.8" cy="17.2" r="4.3" fill="url(#apf-cherry)"/><circle cx="7.2" cy="14.8" r="1.2" fill="#fff" opacity=".48"/><circle cx="14.4" cy="15.6" r="1.1" fill="#fff" opacity=".48"/>`,
    '🍀': `<g fill="url(#apf-leaf)"><circle cx="9.2" cy="8.4" r="4.2"/><circle cx="14.8" cy="8.4" r="4.2"/><circle cx="9.2" cy="14" r="4.2"/><circle cx="14.8" cy="14" r="4.2"/></g><circle cx="8.5" cy="7.5" r="1.2" fill="#fff" opacity=".32"/><circle cx="14.2" cy="7.5" r="1.2" fill="#fff" opacity=".32"/><path d="M12 15.2c0 2.8.8 5 2.4 6.2" stroke="#059669" stroke-width="1.9" stroke-linecap="round" fill="none"/>`,
    '🖤': `<path d="M12 20.6C6.4 17 3 13.2 3 8.8 3 5.8 5.3 3.6 8.2 3.6c1.7 0 3.1.8 3.8 2.1.7-1.3 2.1-2.1 3.8-2.1 2.9 0 5.2 2.2 5.2 5.2 0 4.4-3.4 8.2-9 11.8z" fill="url(#apf-obs-heart)" stroke="#818cf8" stroke-opacity=".55" stroke-width=".8"/><path d="M6.4 7.6c.4-1.4 1.6-2.2 3-2" stroke="#fff" stroke-opacity=".6" stroke-width="1.5" stroke-linecap="round" fill="none"/>`,
    '🎬': `<rect x="3" y="8.2" width="18" height="12.2" rx="2.8" fill="url(#apf-cinema)"/><path d="M3.2 8.2l16.8-3.8 1 3.8H3.2z" fill="#818cf8"/><path d="M6.5 7.4l2.2-1.8M11.5 6.3l2.2-1.8M16.5 5.2l2.1-1.6" stroke="#1e1b4b" stroke-width="1.6" stroke-linecap="round"/><polygon points="10.2,11.6 15.8,14.5 10.2,17.4" fill="#fbbf24"/>`,
    '🍿': `<g fill="#fef08a"><circle cx="8.2" cy="7.6" r="2.6"/><circle cx="12" cy="6.2" r="2.9"/><circle cx="15.8" cy="7.6" r="2.6"/><circle cx="10.2" cy="9.2" r="2.3"/><circle cx="14" cy="9.2" r="2.3"/></g><path d="M5.4 10h13.2l-1.8 11.2H7.2L5.4 10z" fill="#ef4444"/><path d="M9.4 10h2.2l-.5 11.2H9.6L9.4 10zM13.6 10h2l-.7 11.2h-1.6L13.6 10z" fill="#fff7ed" opacity=".92"/>`,
    '🎧': `<path d="M4.5 13.5v-1.2a7.5 7.5 0 0 1 15 0v1.2" stroke="url(#apf-cyber)" stroke-width="2.5" stroke-linecap="round" fill="none"/><rect x="3" y="12.5" width="4.4" height="7.5" rx="2.2" fill="url(#apf-cyber)"/><rect x="16.6" y="12.5" width="4.4" height="7.5" rx="2.2" fill="url(#apf-cyber)"/><path d="M4.6 14.4v3.4M18.2 14.4v3.4" stroke="#fff" stroke-opacity=".55" stroke-width="1.1" stroke-linecap="round"/>`,
    '🎮': `<path d="M6.4 8.2h11.2c2.2 0 3.7 1.8 4 4.1l.4 3.4c.2 1.8-1.1 3.3-2.8 3.3-1 0-1.9-.5-2.5-1.3l-1.3-1.7H8.6l-1.3 1.7c-.6.8-1.5 1.3-2.5 1.3-1.7 0-3-1.5-2.8-3.3l.4-3.4c.3-2.3 1.8-4.1 4-4.1z" fill="url(#apf-cyber)"/><path d="M7.5 11.2v3.6M5.7 13h3.6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><circle cx="15.8" cy="11.8" r="1.1" fill="#fde047"/><circle cx="17.8" cy="13.8" r="1.1" fill="#f472b6"/>`,
    '🦊': `<path d="M4.2 4.2l5 4.2h5.6l5-4.2-.6 8.2L12 20.6 4.8 12.4l-.6-8.2z" fill="url(#apf-fox)"/><path d="M4.8 12.4L9.2 13l2.8 7.6-7.2-8.2zM19.2 12.4L14.8 13 12 20.6l7.2-8.2z" fill="#fff7ed" opacity=".9"/><circle cx="9.2" cy="12" r="1.1" fill="#1c1917"/><circle cx="14.8" cy="12" r="1.1" fill="#1c1917"/><polygon points="10.7,15.6 13.3,15.6 12,17.2" fill="#1c1917"/>`,
    '🐱': `<path d="M4.5 5l4.4 3.4h6.2L19.5 5l.5 7.4c0 4.5-3.4 8.1-8 8.1s-8-3.6-8-8.1L4.5 5z" fill="url(#apf-cat)"/><polygon points="5.8,6.8 8.3,8.6 6.2,10.2" fill="#f472b6" opacity=".8"/><polygon points="18.2,6.8 15.7,8.6 17.8,10.2" fill="#f472b6" opacity=".8"/><circle cx="9.2" cy="13" r="1.3" fill="#67e8f9"/><circle cx="14.8" cy="13" r="1.3" fill="#67e8f9"/><path d="M10.8 15.6l1.2 1 1.2-1" stroke="#f9a8d4" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
    '🐉': `<path d="M18.6 6.2c-2.2-2.6-6.5-3.2-9.8-1.4C5.4 6.7 4 10.6 5.4 14.3c1.3 3.4 4.8 5.6 8.4 5.2 3.1-.3 5.5-2.6 5.7-5.6.2-2.8-1.8-4.8-4.4-4.8-2.2 0-3.7 1.4-3.7 3.2 0 1.4 1 2.4 2.3 2.4" stroke="url(#apf-dragon)" stroke-width="3.2" stroke-linecap="round" fill="none"/><path d="M16.5 4.2l3.8 1.6-2.4 2.8" fill="#fbbf24"/><circle cx="14.2" cy="12.2" r="1.6" fill="#fde047"/>`,
    '🪽': `<path d="M20.4 4.2C14.2 4.4 8.5 7.6 5.2 12.6c-.8 1.2-.2 2.8 1.2 2.8h3.4c-1.8 1.6-2.8 3.2-2.4 4.4 4.8-.6 9.8-3.8 12.4-9.2.8-1.7 1.2-3.9.6-6.4z" fill="url(#apf-angel)" stroke="#38bdf8" stroke-opacity=".45" stroke-width=".7"/><path d="M18.4 7.4c-3.8 1.4-7.2 3.8-9.6 7M17.2 10.8c-2.6 1.2-5 2.9-6.8 5" stroke="#fff" stroke-opacity=".8" stroke-width="1.2" stroke-linecap="round" fill="none"/>`,
    '🐻': `<circle cx="7" cy="7.2" r="3" fill="url(#apf-fox)"/><circle cx="17" cy="7.2" r="3" fill="url(#apf-fox)"/><circle cx="12" cy="13" r="7.2" fill="url(#apf-fox)"/><ellipse cx="12" cy="15.2" rx="3.2" ry="2.4" fill="#fff7ed"/><circle cx="9.6" cy="11.8" r="1.1" fill="#1c1917"/><circle cx="14.4" cy="11.8" r="1.1" fill="#1c1917"/><circle cx="12" cy="14.3" r="1" fill="#1c1917"/>`
};

function normalizeNameIconKey(raw) {
    var clean = String(raw == null ? '' : raw).trim();
    if (clean === '\u2744') return '\u2744\uFE0F';
    return clean;
}
window.normalizeNameIconKey = normalizeNameIconKey;

function renderFlairIconSvg(iconKey, sizePx) {
    ensureFlairSvgDefs();
    var clean = normalizeNameIconKey(iconKey);
    var pathMarkup = FLAIR_ICON_PATHS[clean];
    if (!pathMarkup) return '';
    var sz = sizePx || 16;
    return `<svg class="ap-flair-3d-svg" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${pathMarkup}</svg>`;
}
window.renderFlairIconSvg = renderFlairIconSvg;

function normalizeUserGender(raw) {
    if (typeof raw !== 'string') return '';
    const v = raw.trim().toLowerCase();
    if (!v) return '';
    if (v === 'male' || v === 'nam' || v === 'm' || v === '♂') return 'male';
    if (v === 'female' || v === 'nữ' || v === 'nu' || v === 'f' || v === '♀') return 'female';
    if (v === 'other' || v === 'khác' || v === 'khac' || v === 'secret' || v === 'bí mật' || v === 'không xác định' || v === '∞') return 'other';
    return '';
}
window.normalizeUserGender = normalizeUserGender;

function getUserGender(u) {
    const hasExplicit = Boolean(u && typeof u === 'object' && u.gender !== undefined);
    const raw = hasExplicit
        ? (u.gender || '')
        : (_isCurrentLoggedInUserObj(u) && typeof localStorage !== 'undefined' ? localStorage.getItem('ap_user_gender') : '') || '';
    return normalizeUserGender(raw);
}
window.getUserGender = getUserGender;

var AP_ANIME_POOLS = {
    male: [
        '/images/avatars/anime-boy-1.webp',
        '/images/avatars/anime-boy-2.webp',
        '/images/avatars/anime-boy-3.webp',
        '/images/avatars/anime-boy-4.webp'
    ],
    female: [
        '/images/avatars/anime-girl-1.webp',
        '/images/avatars/anime-girl-2.webp',
        '/images/avatars/anime-girl-3.webp',
        '/images/avatars/anime-girl-4.webp'
    ],
    other: [
        '/images/avatars/anime-cute-1.webp',
        '/images/avatars/anime-cute-2.webp',
        '/images/avatars/anime-cute-3.webp',
        '/images/avatars/anime-cute-4.webp',
        '/images/avatars/anime-boy-1.webp',
        '/images/avatars/anime-girl-1.webp'
    ]
};
window.AP_ANIME_POOLS = AP_ANIME_POOLS;

var AP_AVATAR_GALLERY = [
    {
        id: 'anime',
        name: 'Anime Tuyển Chọn',
        badge: 'Đề xuất',
        icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4L12 2z"/></svg>',
        avatars: [
            { name: 'Sora Băng Giá', tag: 'Nam', url: '/images/avatars/anime-boy-1.webp' },
            { name: 'Sakura Mùa Xuân', tag: 'Nữ', url: '/images/avatars/anime-girl-1.webp' },
            { name: 'Ren Kiếm Sĩ', tag: 'Nam', url: '/images/avatars/anime-boy-2.webp' },
            { name: 'Luna Pháp Sư', tag: 'Nữ', url: '/images/avatars/anime-girl-2.webp' },
            { name: 'Kaito Lửa Đỏ', tag: 'Nam', url: '/images/avatars/anime-boy-3.webp' },
            { name: 'Yuki Màn Đêm', tag: 'Nữ', url: '/images/avatars/anime-girl-3.webp' },
            { name: 'Haru Chill Nhạc', tag: 'Nam', url: '/images/avatars/anime-boy-4.webp' },
            { name: 'Hana Nắng Mai', tag: 'Nữ', url: '/images/avatars/anime-girl-4.webp' }
        ]
    },
    {
        id: 'chibi',
        name: 'Chibi & Dễ Thương',
        icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
        avatars: [
            { name: 'Mèo Đen Hoodie', tag: 'Chibi', url: '/images/avatars/anime-cute-1.webp' },
            { name: 'Hồ Ly Đào Tiên', tag: 'Chibi', url: '/images/avatars/anime-cute-2.webp' },
            { name: 'Phù Thủy Ánh Sao', tag: 'Chibi', url: '/images/avatars/anime-cute-3.webp' },
            { name: 'Thỏ Kem Mùa Đông', tag: 'Chibi', url: '/images/avatars/anime-cute-4.webp' }
        ]
    },
    {
        id: 'cyber',
        name: 'Cyber & Gaming',
        icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="2" y="6" width="20" height="12" rx="4"/><path d="M6 12h4M8 10v4"/><circle cx="15" cy="11" r="1" fill="currentColor"/><circle cx="17.5" cy="13" r="1" fill="currentColor"/></svg>',
        avatars: [
            { name: 'Cyber Samurai', tag: 'Cyber', url: '/images/avatars/cyber-1.webp' },
            { name: 'Neon Hacker', tag: 'Cyber', url: '/images/avatars/cyber-2.webp' },
            { name: 'Mecha Pilot', tag: 'Sci-Fi', url: '/images/avatars/cyber-3.webp' },
            { name: 'Bóng Ma Neon', tag: 'Cyber', url: '/images/avatars/cyber-4.webp' }
        ]
    },
    {
        id: 'cinema',
        name: 'Điện Ảnh & Huyền Bí',
        icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M7 4v16M17 4v16M2 12h20"/></svg>',
        avatars: [
            { name: 'Thám Tử Noir', tag: 'Noir', url: '/images/avatars/cinema-1.webp' },
            { name: 'Hiệp Sĩ Ánh Dương', tag: 'Sử thi', url: '/images/avatars/cinema-2.webp' },
            { name: 'Quý Tộc Mặt Nạ', tag: 'Bí ẩn', url: '/images/avatars/cinema-3.webp' },
            { name: 'Pháp Sư Tinh Vân', tag: 'Huyền ảo', url: '/images/avatars/cinema-4.webp' }
        ]
    },
    {
        id: 'vip',
        name: 'APhim VIP',
        icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>',
        avatars: [
            { name: 'Sư Tử Hoàng Kim', tag: 'VIP', url: '/images/avatars/vip-1.webp' },
            { name: 'Phượng Hoàng Băng', tag: 'VIP', url: '/images/avatars/vip-2.webp' },
            { name: 'Thanh Long Ngọc', tag: 'VIP', url: '/images/avatars/vip-3.webp' },
            { name: 'Đạo Diễn Shiba', tag: 'VIP', url: '/images/avatars/vip-4.webp' },
            { name: 'APhim Official', tag: 'Official', url: '/android-chrome-512x512.png' }
        ]
    }
];
window.AP_AVATAR_GALLERY = AP_AVATAR_GALLERY;

function getAnimeAvatarsByGender(gender) {
    var g = normalizeUserGender(gender);
    if (g === 'male') return AP_ANIME_POOLS.male;
    if (g === 'female') return AP_ANIME_POOLS.female;
    return AP_ANIME_POOLS.other;
}
window.getAnimeAvatarsByGender = getAnimeAvatarsByGender;

var AP_DEFAULT_AVATAR = '/images/avatars/anime-girl-1.webp';
window.AP_DEFAULT_AVATAR = AP_DEFAULT_AVATAR;

function getDefaultAnimeAvatar() {
    return AP_DEFAULT_AVATAR;
}
window.getDefaultAnimeAvatar = getDefaultAnimeAvatar;

function getUserNameIcon(u) {
    var hasExplicit = Boolean(u && (u.nameIcon !== undefined || u.name_icon !== undefined));
    var raw = hasExplicit
        ? (u.nameIcon !== undefined ? u.nameIcon : u.name_icon)
        : (_isCurrentLoggedInUserObj(u) && typeof localStorage !== 'undefined' ? localStorage.getItem('ap_user_name_icon') : '');
    var clean = normalizeNameIconKey(raw);
    return FLAIR_ICON_PATHS[clean] ? clean : '';
}
window.getUserNameIcon = getUserNameIcon;

function renderUserGenderHtml(gender, opts) {
    const norm = normalizeUserGender(gender);
    if (!norm) return '';
    const size = (opts && opts.size) || 'sm';
    const px = size === 'xs' ? 12 : (size === 'md' ? 15 : 13.5);
    if (norm === 'male') {
        return `<span class="ap-gender-sym is-male is-${size}" title="Nam" aria-label="Nam"><svg width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="14" r="5.5"/><path d="M14 10l6-6M15.5 4H20v4.5"/></svg></span>`;
    }
    if (norm === 'female') {
        return `<span class="ap-gender-sym is-female is-${size}" title="Nữ" aria-label="Nữ"><svg width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="9.5" r="5.5"/><path d="M12 15v6M9.2 18.5h5.6"/></svg></span>`;
    }
    return `<span class="ap-gender-sym is-other is-${size}" title="Bí mật" aria-label="Bí mật"><svg width="${px + 1}" height="${px + 1}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg></span>`;
}
window.renderUserGenderHtml = renderUserGenderHtml;

function renderUserFlairHtml(nameIcon, gender, opts) {
    const raw = normalizeNameIconKey(nameIcon);
    const cleanIcon = FLAIR_ICON_PATHS[raw] ? raw : '';
    const genderHtml = renderUserGenderHtml(gender, opts);
    if (!cleanIcon && !genderHtml) return '';
    const size = (opts && opts.size) || 'sm';
    const px = size === 'xs' ? 14 : (size === 'md' ? 17 : 15.5);
    const meta = USER_NAME_ICONS_META.find(function (m) { return m.key === cleanIcon; });
    const iconTitle = meta ? meta.label : '';
    return `<span class="ap-user-flair-group is-${size}">${cleanIcon ? `<span class="ap-user-flair-icon" data-icon="${cleanIcon}" title="${iconTitle}" aria-hidden="true">${renderFlairIconSvg(cleanIcon, px)}</span>` : ''}${genderHtml}</span>`;
}
window.renderUserFlairHtml = renderUserFlairHtml;

// ── Unified 3D Animated Inline Emoji Engine (Comment Text Site-Wide) ──
// 3-tier zero-flicker chain: jsDelivr 3D pack -> Google Noto Animated WebP -> local /images/emojis -> native Unicode text
var AP_ANIM_EMOJI_MAP = {
    '😱': { code: '1f631', file: 'scared.webp', name: 'Kinh ngạc' },
    '😭': { code: '1f62d', file: 'cry.webp', name: 'Khóc cảm động' },
    '😂': { code: '1f602', file: 'laugh.webp', name: 'Cười ra nước mắt' },
    '🤣': { code: '1f923', file: 'rofl.webp', name: 'Cười vỡ bụng' },
    '🥰': { code: '1f970', file: 'love.webp', name: 'Mê mẩn' },
    '😍': { code: '1f60d', file: 'love.webp', name: 'Đáng yêu' },
    '😘': { code: '1f618', file: 'love.webp', name: 'Hôn gió' },
    '😊': { code: '1f60a', file: 'smile.webp', name: 'Vui vẻ' },
    '🥺': { code: '1f97a', file: 'cry.webp', name: 'Xúc động' },
    '😢': { code: '1f622', file: 'cry.webp', name: 'Buồn' },
    '😆': { code: '1f606', file: 'laugh.webp', name: 'Cười tít mắt' },
    '😅': { code: '1f605', file: 'smile.webp', name: 'Cười trừ' },
    '😉': { code: '1f609', file: 'smile.webp', name: 'Nháy mắt' },
    '😎': { code: '1f60e', file: 'cool.webp', name: 'Ngầu đét' },
    '🤔': { code: '1f914', file: 'think.webp', name: 'Suy ngẫm' },
    '😮': { code: '1f62e', file: 'scared.webp', name: 'Ngạc nhiên' },
    '🤯': { code: '1f92f', file: 'mindblown.webp', name: 'Xoắn não' },
    '🤩': { code: '1f929', file: 'star.webp', name: 'Mê ly' },
    '🥳': { code: '1f973', file: 'party.webp', name: 'Tuyệt vời' },
    '😴': { code: '1f634', file: '', name: 'Buồn ngủ' },
    '🥵': { code: '1f975', file: 'fire.webp', name: 'Nóng bỏng' },
    '🥶': { code: '1f976', file: '', name: 'Lạnh gáy' },
    '😡': { code: '1f621', file: 'fire.webp', name: 'Tức giận' },
    '🤬': { code: '1f92c', file: 'fire.webp', name: 'Cay cú' },
    '🤮': { code: '1f92e', file: '', name: 'Ám ảnh' },
    '🤡': { code: '1f921', file: '', name: 'Hề hước' },
    '💀': { code: '1f480', file: '', name: 'Chết cười' },
    '👻': { code: '1f47b', file: '', name: 'Ma mị' },
    '🔥': { code: '1f525', file: 'fire.webp', name: 'Siêu phẩm' },
    '❤️': { code: '2764_fe0f', noto: '2764', file: 'heart.webp', name: 'Trái tim' },
    '❤':  { code: '2764_fe0f', noto: '2764', file: 'heart.webp', name: 'Trái tim' },
    '💔': { code: '1f494', file: 'heart.webp', name: 'Tan vỡ' },
    '💖': { code: '1f496', file: 'sparkle_heart.webp', name: 'Yêu thích' },
    '💗': { code: '1f497', file: 'sparkle_heart.webp', name: 'Trái tim lớn' },
    '💓': { code: '1f493', file: 'sparkle_heart.webp', name: 'Tim đập' },
    '💕': { code: '1f495', file: 'sparkle_heart.webp', name: 'Yêu thương' },
    '💘': { code: '1f498', file: 'sparkle_heart.webp', name: 'Trúng tim' },
    '💝': { code: '1f49d', file: 'sparkle_heart.webp', name: 'Quà tim' },
    '👍': { code: '1f44d', file: 'like.webp', name: 'Thích' },
    '👎': { code: '1f44e', file: 'dislike.webp', name: 'Chưa hay' },
    '👏': { code: '1f44f', file: 'clap.webp', name: 'Vỗ tay' },
    '🙏': { code: '1f64f', file: 'pray.webp', name: 'Cảm ơn' },
    '🎉': { code: '1f389', file: 'party.webp', name: 'Ăn mừng' },
    '✨': { code: '2728', file: 'sparkles.webp', name: 'Lung linh' },
    '💯': { code: '1f4af', file: 'hundred.webp', name: '100 điểm' },
    '⭐': { code: '2b50', file: 'star.webp', name: 'Ngôi sao' },
    '🌟': { code: '1f31f', file: 'star.webp', name: 'Ngôi sao sáng' },
    '👑': { code: '1f451', file: 'crown.webp', name: 'Hoàng gia' },
    '💎': { code: '1f48e', file: 'sparkles.webp', name: 'Kim cương' },
    '🍿': { code: '1f37f', file: 'popcorn.webp', name: 'Bắp rang' },
    '🎬': { code: '1f3ac', file: 'cinema.webp', name: 'Điện ảnh' },
    '⚡': { code: '26a1', file: 'lightning.webp', name: 'Cuốn hút' },
    '🚀': { code: '1f680', file: 'rocket.webp', name: 'Đỉnh nóc' },
    '💣': { code: '1f4a3', file: 'bomb.webp', name: 'Bom tấn' },
    '🏆': { code: '1f3c6', file: 'trophy.webp', name: 'Tuyệt tác' },
    '👀': { code: '1f440', file: 'eyes.webp', name: 'Hóng phim' }
};

var AP_ANIM_EMOJI_REGEX = new RegExp(
    Object.keys(AP_ANIM_EMOJI_MAP)
        .sort(function (a, b) { return b.length - a.length; })
        .map(function (k) { return k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); })
        .join('|'),
    'g'
);

window.__apEmojiFallback = function (img) {
    if (!img || !img.dataset) return;
    var step = Number(img.dataset.fbStep || '0');
    if (step === 0 && img.dataset.noto) {
        img.dataset.fbStep = '1';
        img.src = 'https://fonts.gstatic.com/s/e/notoemoji/latest/' + img.dataset.noto + '/512.webp';
        return;
    }
    if (step <= 1 && img.dataset.local) {
        img.dataset.fbStep = '2';
        img.src = '/images/emojis/' + img.dataset.local;
        return;
    }
    img.onerror = null;
    if (img.parentNode) {
        img.parentNode.replaceChild(document.createTextNode(img.alt || ''), img);
    }
};

function renderAnimatedTextEmojis(escapedHtml, opts) {
    if (!escapedHtml || typeof escapedHtml !== 'string') return escapedHtml || '';
    var cls = (opts && opts.className) ? opts.className : 'ap-anim-emoji';
    var loadingMode = (opts && opts.eager) ? 'eager' : 'lazy';
    var parts = escapedHtml.split(/(<[^>]+>)/g);
    for (var i = 0; i < parts.length; i += 2) {
        if (!parts[i]) continue;
        parts[i] = parts[i].replace(AP_ANIM_EMOJI_REGEX, function (ch) {
            var info = AP_ANIM_EMOJI_MAP[ch];
            if (!info) return ch;
            var noto = info.noto || info.code.replace(/_fe0f$/i, '');
            var localAttr = info.file ? ' data-local="' + info.file + '"' : '';
            return '<img class="' + cls + '" src="https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@emojis/' + info.code + '.webp" data-noto="' + noto + '"' + localAttr + ' alt="' + ch + '" title="' + info.name + '" loading="' + loadingMode + '" decoding="async" referrerpolicy="no-referrer" onerror="window.__apEmojiFallback&&window.__apEmojiFallback(this)">';
        });
    }
    return parts.join('');
}
window.renderAnimatedTextEmojis = renderAnimatedTextEmojis;

// ── 28 Next-Gen 2026 Name Colors (24 Legacy IDs preserved 100% + 4 New 2026 Styles) ──
var NAME_COLORS_MAP = {
    // Phổ thông (5)
    'color_default': {
        id: 'color_default', name: 'Mặc định', rarity: 'common', price: 0,
        darkGrad: '', lightGrad: '', glow: '', anim: '', textStyle: ''
    },
    'color_gold': {
        id: 'color_gold', name: 'Vàng Hoàng Kim', rarity: 'common', price: 100,
        darkGrad: 'linear-gradient(110deg, #fde68a 0%, #f59e0b 32%, #fff3b0 50%, #d97706 72%, #fde68a 100%)',
        lightGrad: 'linear-gradient(110deg, #92400e 0%, #d97706 34%, #f59e0b 52%, #b45309 74%, #92400e 100%)',
        glow: '0 0 10px rgba(245, 158, 11, 0.34)', anim: 'apNcSweep 3.4s linear infinite'
    },
    'color_cyan': {
        id: 'color_cyan', name: 'Xanh Cyberpunk', rarity: 'common', price: 150,
        darkGrad: 'linear-gradient(110deg, #67e8f9 0%, #0ea5e9 34%, #bae6fd 52%, #0284c7 74%, #67e8f9 100%)',
        lightGrad: 'linear-gradient(110deg, #0369a1 0%, #0284c7 34%, #0ea5e9 52%, #0c4a6e 76%, #0369a1 100%)',
        glow: '0 0 10px rgba(56, 189, 248, 0.36)', anim: 'apNcSweep 3.2s linear infinite'
    },
    'color_pink': {
        id: 'color_pink', name: 'Hồng Neon', rarity: 'common', price: 180,
        darkGrad: 'linear-gradient(110deg, #f9a8d4 0%, #ec4899 34%, #fbcfe8 52%, #db2777 74%, #f9a8d4 100%)',
        lightGrad: 'linear-gradient(110deg, #9d174d 0%, #db2777 35%, #ec4899 52%, #831843 76%, #9d174d 100%)',
        glow: '0 0 10px rgba(236, 72, 153, 0.36)', anim: 'apNcSweep 3.1s linear infinite'
    },
    'color_silver': {
        id: 'color_silver', name: 'Bạc Platinum', rarity: 'common', price: 200,
        darkGrad: 'linear-gradient(110deg, #cbd5e1 0%, #94a3b8 32%, #f8fafc 50%, #94a3b8 70%, #cbd5e1 100%)',
        lightGrad: 'linear-gradient(110deg, #334155 0%, #64748b 34%, #475569 52%, #1e293b 76%, #334155 100%)',
        glow: '0 0 8px rgba(226, 232, 240, 0.28)', anim: 'apNcSweep 3.8s linear infinite'
    },

    // Hiếm (8)
    'color_purple': {
        id: 'color_purple', name: 'Tím Cyber', rarity: 'rare', price: 250,
        darkGrad: 'linear-gradient(110deg, #d8b4fe 0%, #a855f7 34%, #f3e8ff 52%, #7e22ce 74%, #d8b4fe 100%)',
        lightGrad: 'linear-gradient(110deg, #581c87 0%, #7e22ce 36%, #9333ea 52%, #4c1d95 76%, #581c87 100%)',
        glow: '0 0 11px rgba(168, 85, 247, 0.42)', anim: 'apNcSweep 3s linear infinite'
    },
    'color_amber': {
        id: 'color_amber', name: 'Cam Hổ Phách', rarity: 'rare', price: 350,
        darkGrad: 'linear-gradient(110deg, #fdba74 0%, #f97316 32%, #fef08a 52%, #ea580c 74%, #fdba74 100%)',
        lightGrad: 'linear-gradient(110deg, #9a3412 0%, #ea580c 34%, #f59e0b 52%, #c2410c 74%, #9a3412 100%)',
        glow: '0 0 11px rgba(249, 115, 22, 0.40)', anim: 'apNcSweep 3.2s linear infinite'
    },
    'color_fire': {
        id: 'color_fire', name: 'Đỏ Huyết Lửa', rarity: 'rare', price: 400,
        darkGrad: 'linear-gradient(110deg, #fca5a5 0%, #ef4444 28%, #fb923c 50%, #dc2626 74%, #fca5a5 100%)',
        lightGrad: 'linear-gradient(110deg, #991b1b 0%, #dc2626 32%, #ea580c 52%, #7f1d1d 76%, #991b1b 100%)',
        glow: '0 0 12px rgba(239, 68, 68, 0.46)', anim: 'apNcSweep 2.6s linear infinite'
    },
    'color_ocean': {
        id: 'color_ocean', name: 'Xanh Đại Dương', rarity: 'rare', price: 450,
        darkGrad: 'linear-gradient(110deg, #93c5fd 0%, #3b82f6 34%, #67e8f9 54%, #2563eb 76%, #93c5fd 100%)',
        lightGrad: 'linear-gradient(110deg, #1e3a8a 0%, #2563eb 34%, #0284c7 54%, #1d4ed8 76%, #1e3a8a 100%)',
        glow: '0 0 11px rgba(59, 130, 246, 0.42)', anim: 'apNcSweep 3.1s linear infinite'
    },
    'color_sakura': {
        id: 'color_sakura', name: 'Hồng Anh Đào', rarity: 'rare', price: 500,
        darkGrad: 'linear-gradient(110deg, #fbcfe8 0%, #f472b6 32%, #fda4af 52%, #ec4899 74%, #fbcfe8 100%)',
        lightGrad: 'linear-gradient(110deg, #9d174d 0%, #e11d48 34%, #ec4899 54%, #be185d 76%, #9d174d 100%)',
        glow: '0 0 11px rgba(244, 114, 182, 0.42)', anim: 'apNcSweep 3s linear infinite'
    },
    'color_frost': {
        id: 'color_frost', name: 'Băng Tuyết Cryo', rarity: 'rare', price: 500,
        darkGrad: 'linear-gradient(110deg, #e0f2fe 0%, #38bdf8 34%, #a5f3fc 54%, #0284c7 76%, #e0f2fe 100%)',
        lightGrad: 'linear-gradient(110deg, #075985 0%, #0284c7 34%, #0891b2 54%, #0369a1 76%, #075985 100%)',
        glow: '0 0 12px rgba(125, 211, 252, 0.48)', anim: 'apNcSweep 2.9s linear infinite'
    },
    'color_lime': {
        id: 'color_lime', name: 'Xanh Chanh Lime', rarity: 'rare', price: 550,
        darkGrad: 'linear-gradient(110deg, #d9f99d 0%, #84cc16 34%, #bef264 52%, #65a30d 74%, #d9f99d 100%)',
        lightGrad: 'linear-gradient(110deg, #365314 0%, #4d7c0f 34%, #65a30d 52%, #3f6212 76%, #365314 100%)',
        glow: '0 0 11px rgba(163, 230, 53, 0.40)', anim: 'apNcSweep 2.9s linear infinite'
    },
    'color_cyber_rose': {
        id: 'color_cyber_rose', name: 'Hồng Khói Obsidian', rarity: 'rare', price: 580,
        darkGrad: 'linear-gradient(110deg, #fda4af 0%, #e11d48 32%, #c084fc 56%, #f43f5e 78%, #fda4af 100%)',
        lightGrad: 'linear-gradient(110deg, #881337 0%, #be123c 34%, #7e22ce 56%, #9f1239 78%, #881337 100%)',
        glow: '0 0 12px rgba(244, 63, 94, 0.44)', anim: 'apNcSweep 2.8s linear infinite'
    },

    // Sử Thi (9)
    'color_emerald': {
        id: 'color_emerald', name: 'Xanh Ngọc Lục', rarity: 'epic', price: 600,
        darkGrad: 'linear-gradient(110deg, #6ee7b7 0%, #10b981 30%, #a7f3d0 50%, #059669 72%, #6ee7b7 100%)',
        lightGrad: 'linear-gradient(110deg, #065f46 0%, #059669 34%, #0d9488 52%, #047857 76%, #065f46 100%)',
        glow: '0 0 13px rgba(16, 185, 129, 0.48)', anim: 'apNcSweep 2.6s linear infinite'
    },
    'color_aurora': {
        id: 'color_aurora', name: 'Laser Aurora', rarity: 'epic', price: 750,
        darkGrad: 'linear-gradient(110deg, #fde047 0%, #f97316 26%, #ec4899 54%, #a855f7 78%, #fde047 100%)',
        lightGrad: 'linear-gradient(110deg, #c2410c 0%, #dc2626 28%, #db2777 56%, #7e22ce 78%, #c2410c 100%)',
        glow: '0 0 14px rgba(236, 72, 153, 0.50)', anim: 'apNcSweep 2.4s linear infinite'
    },
    'color_thunder': {
        id: 'color_thunder', name: 'Sấm Sét Lôi Điện', rarity: 'epic', price: 800,
        darkGrad: 'linear-gradient(110deg, #60a5fa 0%, #2563eb 28%, #fef08a 48%, #38bdf8 68%, #60a5fa 100%)',
        lightGrad: 'linear-gradient(110deg, #1d4ed8 0%, #0284c7 30%, #b45309 50%, #1e40af 74%, #1d4ed8 100%)',
        glow: '0 0 14px rgba(96, 165, 250, 0.54)', anim: 'apNcSweep 2.2s linear infinite'
    },
    'color_dark_magic': {
        id: 'color_dark_magic', name: 'Ma Pháp Hắc Ám', rarity: 'epic', price: 850,
        darkGrad: 'linear-gradient(110deg, #c084fc 0%, #7c3aed 30%, #f472b6 54%, #6d28d9 76%, #c084fc 100%)',
        lightGrad: 'linear-gradient(110deg, #4c1d95 0%, #6d28d9 32%, #a21caf 56%, #3b0764 78%, #4c1d95 100%)',
        glow: '0 0 14px rgba(139, 92, 246, 0.54)', anim: 'apNcSweep 2.5s linear infinite'
    },
    'color_mythic_plat': {
        id: 'color_mythic_plat', name: 'Bạch Kim Glitch', rarity: 'epic', price: 900,
        darkGrad: 'linear-gradient(110deg, #e2e8f0 0%, #67e8f9 30%, #ffffff 50%, #a5b4fc 72%, #e2e8f0 100%)',
        lightGrad: 'linear-gradient(110deg, #1e293b 0%, #0369a1 32%, #4338ca 54%, #334155 76%, #1e293b 100%)',
        glow: '0 0 12px rgba(165, 180, 252, 0.48)', anim: 'apNcSweep 2.4s linear infinite, apNcGlitch 4.2s infinite'
    },
    'color_ruby': {
        id: 'color_ruby', name: 'Hồng Ngọc Ruby', rarity: 'epic', price: 950,
        darkGrad: 'linear-gradient(110deg, #fda4af 0%, #f43f5e 30%, #ffe4e6 50%, #e11d48 72%, #fda4af 100%)',
        lightGrad: 'linear-gradient(110deg, #881337 0%, #e11d48 34%, #f43f5e 52%, #9f1239 76%, #881337 100%)',
        glow: '0 0 13px rgba(244, 63, 94, 0.50)', anim: 'apNcSweep 2.6s linear infinite'
    },
    'color_gradient_sunset': {
        id: 'color_gradient_sunset', name: 'Hoàng Hôn Sunset', rarity: 'epic', price: 1000,
        darkGrad: 'linear-gradient(110deg, #fdba74 0%, #f97316 26%, #ec4899 54%, #8b5cf6 78%, #fdba74 100%)',
        lightGrad: 'linear-gradient(110deg, #c2410c 0%, #ea580c 26%, #be185d 54%, #6d28d9 78%, #c2410c 100%)',
        glow: '0 0 14px rgba(249, 115, 22, 0.48)', anim: 'apNcSweep 2.6s linear infinite'
    },
    'color_jade_imperial': {
        id: 'color_jade_imperial', name: 'Ngọc Bích Hoàng Gia', rarity: 'epic', price: 1050,
        darkGrad: 'linear-gradient(110deg, #5eead4 0%, #14b8a6 30%, #fde68a 52%, #0d9488 74%, #5eead4 100%)',
        lightGrad: 'linear-gradient(110deg, #115e59 0%, #0f766e 32%, #b45309 54%, #065f46 76%, #115e59 100%)',
        glow: '0 0 14px rgba(20, 184, 166, 0.50)', anim: 'apNcSweep 2.6s linear infinite'
    },
    'color_solar_flare': {
        id: 'color_solar_flare', name: 'Bão Mặt Trời', rarity: 'epic', price: 1100,
        darkGrad: 'linear-gradient(110deg, #fef08a 0%, #f59e0b 28%, #ef4444 56%, #fbbf24 78%, #fef08a 100%)',
        lightGrad: 'linear-gradient(110deg, #b45309 0%, #dc2626 32%, #ea580c 56%, #92400e 78%, #b45309 100%)',
        glow: '0 0 14px rgba(245, 158, 11, 0.52)', anim: 'apNcSweep 2.3s linear infinite'
    },

    // Huyền Thoại (6)
    'color_rainbow': {
        id: 'color_rainbow', name: 'Cầu Vồng 7 Màu', rarity: 'legendary', price: 1200,
        darkGrad: 'linear-gradient(110deg, #fb7185 0%, #fbbf24 18%, #34d399 36%, #38bdf8 54%, #818cf8 72%, #f472b6 90%, #fb7185 100%)',
        lightGrad: 'linear-gradient(110deg, #dc2626 0%, #d97706 18%, #059669 36%, #0284c7 54%, #4f46e5 72%, #db2777 90%, #dc2626 100%)',
        glow: '0 0 15px rgba(129, 140, 248, 0.52)', anim: 'apNcSweep 2.6s linear infinite'
    },
    'color_hologram': {
        id: 'color_hologram', name: 'Hologram 2026', rarity: 'legendary', price: 1350,
        darkGrad: 'linear-gradient(110deg, #67e8f9 0%, #a5b4fc 24%, #f9a8d4 50%, #5eead4 76%, #67e8f9 100%)',
        lightGrad: 'linear-gradient(110deg, #0891b2 0%, #4f46e5 26%, #db2777 52%, #0d9488 76%, #0891b2 100%)',
        glow: '0 0 15px rgba(103, 232, 249, 0.54)', anim: 'apNcSweep 2.4s linear infinite'
    },
    'color_galaxy_shift': {
        id: 'color_galaxy_shift', name: 'Ngân Hà Galaxy', rarity: 'legendary', price: 1500,
        darkGrad: 'linear-gradient(110deg, #c084fc 0%, #38bdf8 30%, #f472b6 56%, #818cf8 80%, #c084fc 100%)',
        lightGrad: 'linear-gradient(110deg, #6d28d9 0%, #0284c7 30%, #be185d 56%, #4338ca 80%, #6d28d9 100%)',
        glow: '0 0 16px rgba(168, 85, 247, 0.56)', anim: 'apNcSweep 2.3s linear infinite'
    },
    'color_matrix': {
        id: 'color_matrix', name: 'Matrix Cyber', rarity: 'legendary', price: 1600,
        darkGrad: 'linear-gradient(110deg, #4ade80 0%, #10b981 30%, #dcfce7 50%, #22c55e 72%, #4ade80 100%)',
        lightGrad: 'linear-gradient(110deg, #14532d 0%, #15803d 32%, #059669 52%, #166534 76%, #14532d 100%)',
        glow: '0 0 16px rgba(74, 222, 128, 0.56)', anim: 'apNcSweep 2.1s linear infinite'
    },
    'color_emperor': {
        id: 'color_emperor', name: 'Đế Vương Hoàng Kim', rarity: 'legendary', price: 1800,
        darkGrad: 'linear-gradient(110deg, #fde68a 0%, #f59e0b 26%, #ffffff 48%, #d97706 70%, #fde68a 100%)',
        lightGrad: 'linear-gradient(110deg, #78350f 0%, #b45309 28%, #f59e0b 50%, #92400e 74%, #78350f 100%)',
        glow: '0 0 16px rgba(251, 191, 36, 0.58)', anim: 'apNcSweep 2.2s linear infinite'
    },
    'color_divine_light': {
        id: 'color_divine_light', name: 'Ánh Sáng Thần Thánh', rarity: 'legendary', price: 2000,
        darkGrad: 'linear-gradient(110deg, #fffbeb 0%, #fcd34d 24%, #ffffff 48%, #f59e0b 72%, #fffbeb 100%)',
        lightGrad: 'linear-gradient(110deg, #92400e 0%, #d97706 26%, #f59e0b 50%, #b45309 74%, #78350f 100%)',
        glow: '0 0 18px rgba(253, 224, 71, 0.62)', anim: 'apNcSweep 2s linear infinite'
    }
};

// Populate pre-computed dark-surface textStyle for backward compatibility with external consumers (top-comments.js, etc.)
Object.keys(NAME_COLORS_MAP).forEach(function (id) {
    const c = NAME_COLORS_MAP[id];
    if (id === 'color_default' || !c.darkGrad) {
        c.textStyle = '';
        c.lightTextStyle = '';
        return;
    }
    c.textStyle = `background-image: ${c.darkGrad}; background-size: 240% 100%; -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; color: transparent; filter: drop-shadow(${c.glow}); animation: ${c.anim};`;
    c.lightTextStyle = `background-image: ${c.lightGrad}; background-size: 240% 100%; -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; color: transparent; filter: none; animation: ${c.anim};`;
});
window.NAME_COLORS_MAP = NAME_COLORS_MAP;

var LIGHT_MODE_GRADIENTS = {};
Object.keys(NAME_COLORS_MAP).forEach(function (id) {
    if (NAME_COLORS_MAP[id].lightTextStyle) {
        LIGHT_MODE_GRADIENTS[id] = NAME_COLORS_MAP[id].lightTextStyle;
    }
});
window.LIGHT_MODE_GRADIENTS = LIGHT_MODE_GRADIENTS;

// ── 12 Modern 2026 Ceramic Glass-Metallic Titles (6 Legacy preserved + 6 New) ──
var TITLE_BADGES_MAP = {
    'badge_default': {
        id: 'badge_default', name: 'Cấp độ mặc định', rarity: 'common', price: 0,
        badgeText: 'LV.15', theme: 'level',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>'
    },
    'badge_night_owl': {
        id: 'badge_night_owl', name: 'Cú Đêm Cày Phim', rarity: 'common', price: 150,
        badgeText: 'Cú Đêm', theme: 'indigo',
        svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
    },
    'badge_motphim': {
        id: 'badge_motphim', name: 'Mọt Phim', rarity: 'rare', price: 200,
        badgeText: 'Mọt Phim', theme: 'sakura',
        svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5c1.9 0 3.4 1.5 3.4 3.4 0 2.3-3.4 5.4-3.4 5.4S8.6 8.2 8.6 5.9C8.6 4 10.1 2.5 12 2.5zm-6.1 6.1c1.9 0 3.4 1.5 3.4 3.4 0 2.3-3.4 5.4-3.4 5.4S2.5 14.3 2.5 12c0-1.9 1.5-3.4 3.4-3.4zm12.2 0c1.9 0 3.4 1.5 3.4 3.4 0 2.3-3.4 5.4-3.4 5.4s-3.4-3.1-3.4-5.4c0-1.9 1.5-3.4 3.4-3.4z"/></svg>'
    },
    'badge_cinephile': {
        id: 'badge_cinephile', name: 'Cinephile', rarity: 'rare', price: 250,
        badgeText: 'Cinephile', theme: 'cyan',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><path d="M14.31 8l5.74 9.94M9.69 8h11.48M7.38 12l5.74-9.94M9.69 16L3.95 6.06M14.31 16H2.83m13.79-4l-5.74 9.94"/></svg>'
    },
    'badge_critic': {
        id: 'badge_critic', name: 'Nhà Phê Bình', rarity: 'rare', price: 300,
        badgeText: 'Nhà Phê Bình', theme: 'emerald',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/></svg>'
    },
    'badge_box_office': {
        id: 'badge_box_office', name: 'Thợ Săn Phim Rạp', rarity: 'rare', price: 350,
        badgeText: 'Săn Phim Rạp', theme: 'amber',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2m0 10v2m0-8v2"/></svg>'
    },
    'badge_vip': {
        id: 'badge_vip', name: 'VIP PRO Hoàng Kim', rarity: 'epic', price: 500,
        badgeText: 'VIP PRO', theme: 'gold',
        svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 18h18v2H3v-2zm1-3 2.4-8.5 4.2 3.8L12 4l1.4 6.3 4.2-3.8L20 15H4z"/></svg>'
    },
    'badge_director': {
        id: 'badge_director', name: 'Đạo Diễn Tập Sự', rarity: 'epic', price: 550,
        badgeText: 'Đạo Diễn', theme: 'violet',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8H4Z"/><path d="m4 11-.88-2.87a2 2 0 0 1 1.33-2.5l11.48-3.5a2 2 0 0 1 2.5 1.32l.87 2.87L4 11.01Z"/></svg>'
    },
    'badge_phantom': {
        id: 'badge_phantom', name: 'Bóng Ma Màn Ảnh', rarity: 'epic', price: 650,
        badgeText: 'Màn Ảnh Đêm', theme: 'obsidian',
        svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 14.9 8.6 22 9.3 16.6 14 18.2 21 12 17.3 5.8 21 7.4 14 2 9.3 9.1 8.6 12 2z"/></svg>'
    },
    'badge_vvip': {
        id: 'badge_vvip', name: 'VVIP Lam Ngọc', rarity: 'legendary', price: 800,
        badgeText: 'VVIP', theme: 'sapphire',
        svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 3h12l4 6-10 13L2 9l4-6zm2.2 2L5.5 9h13l-2.7-4H8.2z"/></svg>'
    },
    'badge_admin': {
        id: 'badge_admin', name: 'ADMIN TOP 1', rarity: 'legendary', price: 1200,
        badgeText: 'ADMIN TOP 1', theme: 'crimson',
        svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 18h18v2H3v-2zm1-3 2.4-8.5 4.2 3.8L12 3.5l1.4 6.8 4.2-3.8L20 15H4z"/><circle cx="12" cy="2.6" r="1.4" fill="#fef08a"/></svg>'
    },
    'badge_legend': {
        id: 'badge_legend', name: 'Huyền Thoại Điện Ảnh', rarity: 'legendary', price: 1500,
        badgeText: 'Huyền Thoại', theme: 'prism',
        svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 1.8 14.6 8.8 22 9.4 16.2 14.1 18.1 21.5 12 17.4 5.9 21.5 7.8 14.1 2 9.4 9.4 8.8 12 1.8z"/></svg>'
    }
};
window.TITLE_BADGES_MAP = TITLE_BADGES_MAP;

function resolveTitleBadgeSpec(badgeText) {
    const clean = String(badgeText || '').replace(/[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]/gu, '').trim();
    const low = clean.toLowerCase();
    if (!low) return null;

    // Exact match against TITLE_BADGES_MAP first
    const keys = Object.keys(TITLE_BADGES_MAP);
    for (let i = 0; i < keys.length; i++) {
        const spec = TITLE_BADGES_MAP[keys[i]];
        if (spec.id === low || spec.badgeText.toLowerCase() === low || spec.name.toLowerCase() === low) {
            return { ...spec, displayText: clean || spec.badgeText };
        }
    }
    if (low.includes('admin')) return { ...TITLE_BADGES_MAP.badge_admin, displayText: clean };
    if (low.includes('vvip')) return { ...TITLE_BADGES_MAP.badge_vvip, displayText: clean };
    if (low.includes('vip')) return { ...TITLE_BADGES_MAP.badge_vip, displayText: clean };
    if (low.includes('mọt phim') || low.includes('sakura')) return { ...TITLE_BADGES_MAP.badge_motphim, displayText: clean };
    if (low.includes('cinephile') || low.includes('cyber')) return { ...TITLE_BADGES_MAP.badge_cinephile, displayText: clean };
    if (low.includes('cú đêm')) return { ...TITLE_BADGES_MAP.badge_night_owl, displayText: clean };
    if (low.includes('phê bình')) return { ...TITLE_BADGES_MAP.badge_critic, displayText: clean };
    if (low.includes('phim rạp')) return { ...TITLE_BADGES_MAP.badge_box_office, displayText: clean };
    if (low.includes('đạo diễn')) return { ...TITLE_BADGES_MAP.badge_director, displayText: clean };
    if (low.includes('màn ảnh') || low.includes('bóng ma')) return { ...TITLE_BADGES_MAP.badge_phantom, displayText: clean };
    if (low.includes('huyền thoại')) return { ...TITLE_BADGES_MAP.badge_legend, displayText: clean };
    if (low.startsWith('lv.')) return { ...TITLE_BADGES_MAP.badge_default, displayText: clean };
    return { ...TITLE_BADGES_MAP.badge_gold || TITLE_BADGES_MAP.badge_vip, theme: 'amber', displayText: clean };
}

function ensureNameColorStyles() {
    if (typeof document === 'undefined') return;
    let styleEl = document.getElementById('ap-name-color-styles');
    if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'ap-name-color-styles';
        document.head.appendChild(styleEl);
    }
    let css = `
        @property --ap-nc-pos {
            syntax: '<percentage>';
            inherits: false;
            initial-value: 0%;
        }
        /* ── 12 Distinct 2026 Signature Name Color Keyframes (GPU-Smooth, Zero Uniform L->R!) ── */
        @keyframes apNcSweep {
            0%   { background-position: 0% 50%; }
            50%  { background-position: 100% 50%; }
            100% { background-position: 0% 50%; }
        }
        /* 1. Classic diagonal metallic beam Left -> Right */
        @keyframes apNcBeam {
            0%   { background-position: 115% 50%, 0% 50%; }
            54%  { background-position: -15% 50%, 100% 50%; }
            100% { background-position: -15% 50%, 200% 50%; }
        }
        /* 2. Reverse neon scanner Right -> Left */
        @keyframes apNcBeamRev {
            0%   { background-position: -15% 50%, 200% 50%; }
            54%  { background-position: 115% 50%, 100% 50%; }
            100% { background-position: 115% 50%, 0% 50%; }
        }
        /* 3. Radar / Laser Ping-Pong Left <-> Right */
        @keyframes apNcPingPong {
            0%   { background-position: 108% 50%, 0% 50%; }
            50%  { background-position: -8% 50%, 100% 50%; }
            100% { background-position: 108% 50%, 0% 50%; }
        }
        /* 4. Radial Center Starburst (expands outward from middle of name!) */
        @keyframes apNcCenterBurst {
            0%, 100% { background-size: 16% 65%, 220% 100%; background-position: 50% 50%, 0% 50%; }
            38%      { background-size: 165% 240%, 220% 100%; background-position: 50% 50%, 50% 50%; }
            62%      { background-size: 210% 260%, 220% 100%; background-position: 50% 50%, 100% 50%; }
            78%      { background-size: 14% 55%, 220% 100%; background-position: 50% 50%, 60% 50%; }
        }
        /* 5. Rising Flames / Embers (Bottom -> Top vertical heat wave) */
        @keyframes apNcRiseFlame {
            0%   { background-position: 50% 120%, 50% 100%; }
            50%  { background-position: 50% 40%, 50% 45%; }
            100% { background-position: 50% -25%, 50% 0%; }
        }
        @keyframes apNcFlameFlicker {
            0%, 100% { filter: drop-shadow(0 0 10px rgba(239,68,68,0.48)) brightness(1); transform: translate3d(0, 0, 0); }
            25%      { filter: drop-shadow(0 -2px 16px rgba(251,146,60,0.88)) brightness(1.24); transform: translate3d(0, -0.45px, 0); }
            55%      { filter: drop-shadow(0 0 12px rgba(220,38,38,0.62)) brightness(1.06); transform: translate3d(0, 0.25px, 0); }
            80%      { filter: drop-shadow(0 -2px 19px rgba(254,240,138,0.82)) brightness(1.3); transform: translate3d(0, -0.5px, 0); }
        }
        /* 6. Falling Digital Rain / Cryo Snow (Top -> Bottom vertical cascade) */
        @keyframes apNcRainFall {
            0%   { background-position: 50% -25%, 50% 0%; }
            100% { background-position: 50% 125%, 50% 100%; }
        }
        @keyframes apNcMatrixCrt {
            0%, 100% { filter: drop-shadow(0 0 12px rgba(74,222,128,0.58)) brightness(1.04); }
            18%      { filter: drop-shadow(0 0 20px rgba(134,239,172,0.92)) brightness(1.3); }
            22%      { filter: drop-shadow(0 0 8px rgba(16,185,129,0.4)) brightness(0.92); }
            64%      { filter: drop-shadow(0 0 18px rgba(74,222,128,0.86)) brightness(1.24); }
            68%      { filter: drop-shadow(0 0 10px rgba(34,197,94,0.5)) brightness(0.96); }
        }
        /* 7. Vertical Breathing Wave (Top <-> Bottom dusk / arcane ocean) */
        @keyframes apNcVertWave {
            0%, 100% { background-position: 50% 0%, 50% 0%; }
            50%      { background-position: 50% 100%, 50% 100%; }
        }
        /* 8. Diagonal Petal Drift (Top-Right -> Bottom-Left) */
        @keyframes apNcPetalDrift {
            0%   { background-position: 110% -20%, 100% 0%; }
            100% { background-position: -15% 120%, 0% 100%; }
        }
        /* 9. Twin Opposing Cross-Beams (L->R collides with R->L right in center!) */
        @keyframes apNcCrossBeams {
            0%   { background-position: 115% 50%, -15% 50%, 0% 50%; }
            50%  { background-position: 50% 50%, 50% 50%, 100% 50%; }
            100% { background-position: -15% 50%, 115% 50%, 200% 50%; }
        }
        /* 10. Multi-Point Starfield / Gemstone Facet Twinkle */
        @keyframes apNcStarTwinkle {
            0%, 100% { background-position: 12% 20%, 54% 72%, 88% 30%, 0% 50%; background-size: 26% 120%, 10% 60%, 12% 65%, 240% 100%; }
            33%      { background-position: 14% 25%, 52% 48%, 86% 35%, 80% 50%; background-size: 10% 55%, 30% 145%, 14% 70%, 240% 100%; }
            66%      { background-position: 10% 30%, 50% 62%, 88% 42%, 160% 50%; background-size: 14% 70%, 11% 60%, 30% 140%, 240% 100%; }
        }
        /* 11. Continuous 360° Rainbow Prism Hue Shift */
        @keyframes apNcPrismHue {
            0%   { filter: drop-shadow(0 0 13px rgba(129,140,248,0.58)) hue-rotate(0deg) saturate(1.18); }
            50%  { filter: drop-shadow(0 0 18px rgba(52,211,153,0.78)) hue-rotate(180deg) saturate(1.32); }
            100% { filter: drop-shadow(0 0 13px rgba(129,140,248,0.58)) hue-rotate(360deg) saturate(1.18); }
        }
        @keyframes apNcPrismHueLight {
            0%   { filter: hue-rotate(0deg); }
            100% { filter: hue-rotate(360deg); }
        }
        /* 12. Heartbeat / Arcane Double-Pulse Glow */
        @keyframes apNcHeartbeat {
            0%, 100% { filter: drop-shadow(var(--ap-nc-glow, 0 0 10px rgba(168,85,247,0.42))) brightness(1); transform: scale(1); }
            14%      { filter: drop-shadow(var(--ap-nc-glow-hi, 0 0 22px rgba(244,114,182,0.92))) brightness(1.36); transform: scale(1.03); }
            28%      { filter: drop-shadow(var(--ap-nc-glow, 0 0 10px rgba(168,85,247,0.42))) brightness(0.98); transform: scale(1); }
            42%      { filter: drop-shadow(var(--ap-nc-glow-hi, 0 0 19px rgba(192,132,252,0.88))) brightness(1.26); transform: scale(1.02); }
            62%      { filter: drop-shadow(var(--ap-nc-glow, 0 0 10px rgba(168,85,247,0.42))) brightness(1); transform: scale(1); }
        }
        @keyframes apNcBreatheGlow {
            0%, 100% { filter: drop-shadow(var(--ap-nc-glow, 0 0 10px rgba(255,255,255,0.34))) brightness(0.95); }
            50%      { filter: drop-shadow(var(--ap-nc-glow-hi, 0 0 22px rgba(255,255,255,0.88))) brightness(1.38); }
        }
        @keyframes apNcThunder {
            0%, 36%, 42%, 48%, 74%, 79%, 100% {
                filter: drop-shadow(0 0 9px rgba(96,165,250,0.45)) brightness(0.96);
                transform: translate3d(0, 0, 0);
            }
            39% {
                filter: drop-shadow(0 0 24px rgba(254,240,138,1)) brightness(1.75);
                transform: translate3d(-0.9px, -0.4px, 0) skewX(-3deg);
            }
            45% {
                filter: drop-shadow(0 0 19px rgba(147,197,253,0.96)) brightness(1.48);
                transform: translate3d(0.9px, 0.3px, 0) skewX(2.5deg);
            }
            76.5% {
                filter: drop-shadow(0 0 22px rgba(255,255,255,0.98)) brightness(1.65);
                transform: translate3d(-0.6px, 0, 0);
            }
        }
        @keyframes apNcDivineFloat {
            0%, 100% { filter: drop-shadow(0 0 14px rgba(253,224,71,0.52)) brightness(1.02); transform: translate3d(0, 0, 0); }
            35%      { filter: drop-shadow(0 0 26px rgba(255,255,255,0.96)) brightness(1.44); transform: translate3d(0, -1.2px, 0); }
            65%      { filter: drop-shadow(0 0 18px rgba(251,191,36,0.78)) brightness(1.18); transform: translate3d(0, -0.4px, 0); }
        }
        @keyframes apNcFlash {
            0%, 40%, 60%, 100% { filter: drop-shadow(var(--ap-nc-glow, 0 0 10px rgba(255,255,255,0.3))) brightness(1); }
            50%                { filter: drop-shadow(var(--ap-nc-glow-hi, 0 0 22px rgba(255,255,255,0.88))) brightness(1.4); }
        }
        @keyframes apNcLightBlink {
            0%, 40%, 48%, 76%, 100% { opacity: 1; }
            43% { opacity: 0.68; }
            78% { opacity: 0.78; }
        }
        @keyframes apNcGlitch {
            0%, 72%, 100% {
                transform: translate3d(0, 0, 0) skewX(0deg);
                filter: drop-shadow(0 0 10px rgba(165,180,252,0.48));
            }
            74% {
                transform: translate3d(-2.2px, 0, 0) skewX(-7deg);
                filter: drop-shadow(2px 0 0 rgba(34,211,238,0.92)) drop-shadow(-2px 0 0 rgba(244,114,182,0.92)) brightness(1.28);
            }
            76% {
                transform: translate3d(2px, -0.4px, 0) skewX(6deg);
                filter: drop-shadow(-2px 0 0 rgba(34,211,238,0.9)) drop-shadow(2px 0 0 rgba(192,132,252,0.92));
            }
            79% {
                transform: translate3d(-0.8px, 0.3px, 0) skewX(-2deg);
                filter: drop-shadow(0 0 14px rgba(255,255,255,0.85)) brightness(1.22);
            }
            82% {
                transform: translate3d(0, 0, 0) skewX(0deg);
                filter: drop-shadow(0 0 10px rgba(165,180,252,0.48));
            }
            91% {
                transform: translate3d(1.6px, 0, 0) skewX(5deg);
                filter: drop-shadow(-1.5px 0 0 rgba(56,189,248,0.9)) drop-shadow(1.5px 0 0 rgba(244,63,94,0.88));
            }
            93% {
                transform: translate3d(0, 0, 0) skewX(0deg);
                filter: drop-shadow(0 0 10px rgba(165,180,252,0.48));
            }
        }
        @keyframes apNcGlitchLight {
            0%, 74%, 100% { transform: translate3d(0, 0, 0) skewX(0deg); }
            76% { transform: translate3d(-2px, 0, 0) skewX(-6deg); }
            78% { transform: translate3d(1.8px, 0, 0) skewX(5deg); }
            81% { transform: translate3d(0, 0, 0); }
        }
        @keyframes apNcHoloTilt {
            0%, 100% { filter: drop-shadow(0 0 13px rgba(103,232,249,0.54)) hue-rotate(-14deg) brightness(1.04); }
            50%      { filter: drop-shadow(0 0 22px rgba(244,114,182,0.82)) hue-rotate(26deg) brightness(1.3); }
        }
        @keyframes apNcScanStep {
            0%   { background-position: 50% 0%, 0% 50%; }
            100% { background-position: 50% 100%, 200% 50%; }
        }
        @keyframes apBadgeSheen {
            0%, 72% { transform: translateX(-140%) skewX(-24deg); opacity: 0; }
            84% { opacity: 0.55; }
            100% { transform: translateX(260%) skewX(-24deg); opacity: 0; }
        }

        /* ── Clean Modern 2026 Name Typography (Zero WordArt, Zero Vietnamese Diacritic Clipping) ── */
        .has-custom-name-color,
        .shop-name-text-render {
            font-family: 'Be Vietnam Pro', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif !important;
            font-weight: 800 !important;
            letter-spacing: -0.01em !important;
            text-transform: none !important;
            line-height: 1.32 !important;
            padding-block: 1px;
            display: inline-block;
            vertical-align: middle;
        }

        .ap-nc-color_default {
            background: none !important;
            -webkit-background-clip: initial !important;
            background-clip: initial !important;
            -webkit-text-fill-color: #f8fafc !important;
            color: #f8fafc !important;
            animation: none !important;
            filter: none !important;
            text-shadow: none !important;
            font-weight: 700 !important;
        }
        html.light-mode .ap-nc-color_default:not(.ap-nc-dark-surface),
        .ap-nc-color_default.ap-nc-light-stage {
            background: none !important;
            -webkit-background-clip: initial !important;
            background-clip: initial !important;
            -webkit-text-fill-color: #1c1917 !important;
            color: #1c1917 !important;
        }

        /* ── User Flair Icon + Gender Symbol (plinh 🍑 ∞) — Rendered OUTSIDE gradient text clip ── */
        .ap-user-flair-group {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            margin-left: 4px;
            vertical-align: middle;
            flex-shrink: 0;
            line-height: 1;
            -webkit-text-fill-color: initial !important;
        }
        .ap-user-flair-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            line-height: 1;
            font-style: normal;
            filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.22));
            flex-shrink: 0;
            transform-origin: center 62%;
            animation: apFlairBob 2.6s ease-in-out infinite;
        }
        .ap-user-flair-icon[data-icon="🔥"] { animation: apFlairFlame 1.45s ease-in-out infinite; }
        .ap-user-flair-icon[data-icon="⚡"] { animation: apFlairZap 2.1s ease-in-out infinite; }
        .ap-user-flair-icon[data-icon="👑"],
        .ap-user-flair-icon[data-icon="🐉"] { animation: apFlairCrown 2.4s ease-in-out infinite; }
        .ap-user-flair-icon[data-icon="💎"],
        .ap-user-flair-icon[data-icon="✨"],
        .ap-user-flair-icon[data-icon="⭐"] { animation: apFlairTwinkle 2.2s ease-in-out infinite; }
        .ap-user-flair-icon[data-icon="🦋"],
        .ap-user-flair-icon[data-icon="🪽"] { animation: apFlairFlutter 1.85s ease-in-out infinite; }
        .ap-user-flair-icon[data-icon="🌸"],
        .ap-user-flair-icon[data-icon="🍀"],
        .ap-user-flair-icon[data-icon="🌙"],
        .ap-user-flair-icon[data-icon="🍒"] { animation: apFlairSway 3.1s ease-in-out infinite; }
        .ap-user-flair-icon[data-icon="❄️"] { transform-origin: center center; animation: apFlairSpin 9s linear infinite; }
        .ap-user-flair-icon[data-icon="🖤"],
        .ap-user-flair-icon[data-icon="🎧"] { animation: apFlairBeat 1.75s ease-in-out infinite; }

        .ap-flair-btn:hover .ap-flair-3d-svg,
        .ap-flair-btn.is-active .ap-flair-3d-svg,
        .ap-reg-icon-btn:hover .ap-flair-3d-svg,
        .ap-reg-icon-btn.active .ap-flair-3d-svg {
            animation: apFlairBob 1.8s ease-in-out infinite;
        }

        @keyframes apFlairBob {
            0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
            50% { transform: translate3d(0, -1.6px, 0) scale(1.07); }
        }
        @keyframes apFlairFlame {
            0%, 100% { transform: translate3d(0, 0, 0) scale(1, 1) rotate(-2deg); filter: drop-shadow(0 0 2px rgba(249, 115, 22, 0.35)); }
            35% { transform: translate3d(0, -1.5px, 0) scale(0.95, 1.12) rotate(3deg); filter: drop-shadow(0 0 5px rgba(251, 146, 60, 0.78)); }
            70% { transform: translate3d(0, -0.6px, 0) scale(1.06, 0.96) rotate(-3deg); filter: drop-shadow(0 0 4px rgba(234, 88, 12, 0.6)); }
        }
        @keyframes apFlairZap {
            0%, 76%, 100% { transform: scale(1) rotate(0deg); filter: drop-shadow(0 0 2px rgba(245, 158, 11, 0.32)); }
            82% { transform: scale(1.18) rotate(-6deg); filter: drop-shadow(0 0 6px rgba(253, 224, 71, 0.95)) brightness(1.22); }
            88% { transform: scale(0.96) rotate(4deg); filter: drop-shadow(0 0 2px rgba(245, 158, 11, 0.45)); }
            93% { transform: scale(1.14) rotate(-3deg); filter: drop-shadow(0 0 5px rgba(250, 204, 21, 0.9)) brightness(1.16); }
        }
        @keyframes apFlairCrown {
            0%, 100% { transform: translate3d(0, 0, 0) rotate(-3deg) scale(1); filter: drop-shadow(0 1px 3px rgba(234, 179, 8, 0.38)); }
            50% { transform: translate3d(0, -1.8px, 0) rotate(3deg) scale(1.09); filter: drop-shadow(0 0 6px rgba(253, 224, 71, 0.82)) brightness(1.14); }
        }
        @keyframes apFlairTwinkle {
            0%, 100% { transform: scale(1) rotate(0deg); filter: drop-shadow(0 0 2px rgba(255, 255, 255, 0.28)); }
            45% { transform: scale(1.14) rotate(7deg); filter: drop-shadow(0 0 6px rgba(186, 230, 253, 0.88)) brightness(1.22); }
            75% { transform: scale(0.94) rotate(-5deg); filter: drop-shadow(0 0 2px rgba(255, 255, 255, 0.25)); }
        }
        @keyframes apFlairFlutter {
            0%, 100% { transform: translate3d(0, 0, 0) scaleX(1); }
            25% { transform: translate3d(0, -1.6px, 0) scaleX(0.76); }
            50% { transform: translate3d(0, -0.4px, 0) scaleX(1.06); }
            75% { transform: translate3d(0, -1.4px, 0) scaleX(0.8); }
        }
        @keyframes apFlairSway {
            0%, 100% { transform: translate3d(0, 0, 0) rotate(-6deg); }
            50% { transform: translate3d(0, -1.1px, 0) rotate(6deg); }
        }
        @keyframes apFlairSpin {
            from { transform: rotate(0deg); filter: drop-shadow(0 0 3px rgba(34, 211, 238, 0.45)); }
            to { transform: rotate(360deg); filter: drop-shadow(0 0 3px rgba(34, 211, 238, 0.45)); }
        }
        @keyframes apFlairBeat {
            0%, 100% { transform: scale(1); }
            16% { transform: scale(1.18); }
            30% { transform: scale(0.97); }
            44% { transform: scale(1.13); }
            62% { transform: scale(1); }
        }

        /* ── Inline 3D Animated Comment Emojis (Homepage + Movie Comments) ── */
        .ap-anim-emoji {
            display: inline-block;
            width: 1.24em;
            height: 1.24em;
            vertical-align: -0.22em;
            object-fit: contain;
            margin: 0 1px;
            pointer-events: none;
            user-select: none;
        }
        #homeCommentsSection.is-offscreen .ap-user-flair-icon,
        #homeCommentsSection.is-offscreen .has-custom-name-color {
            animation-play-state: paused !important;
        }
        .ap-flair-3d-svg {
            display: block;
            flex-shrink: 0;
        }
        .ap-gender-sym svg {
            display: block;
            flex-shrink: 0;
        }

        .ap-gender-sym {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-weight: 800;
            line-height: 1;
            user-select: none;
            font-family: 'Segoe UI Symbol', 'Apple Symbols', system-ui, sans-serif;
            letter-spacing: 0;
        }
        .ap-gender-sym.is-xs { font-size: 12px; }
        .ap-gender-sym.is-sm { font-size: 13.5px; }
        .ap-gender-sym.is-md { font-size: 15px; }
        .ap-gender-sym.is-male { color: #38bdf8; }
        .ap-gender-sym.is-female { color: #f472b6; }
        .ap-gender-sym.is-other { color: #94a3b8; font-size: 1.08em; }
        html.light-mode .ap-gender-sym.is-male:not(.on-dark) { color: #0284c7; }
        html.light-mode .ap-gender-sym.is-female:not(.on-dark) { color: #db2777; }
        html.light-mode .ap-gender-sym.is-other:not(.on-dark) { color: #64748b; }

        /* ── 2026 Ceramic Glass-Metallic Title Micro-Badges ── */
        .ap-user-badge-tag {
            position: relative;
            overflow: hidden;
            display: inline-flex;
            align-items: center;
            gap: 4px;
            height: 20px;
            padding: 0 7px;
            border-radius: 6px;
            font-family: 'Be Vietnam Pro', system-ui, sans-serif;
            font-size: 10px;
            font-weight: 800;
            letter-spacing: 0.02em;
            line-height: 1;
            white-space: nowrap;
            vertical-align: middle;
            flex-shrink: 0;
            box-sizing: border-box;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 1px 3px rgba(0, 0, 0, 0.16);
        }
        .ap-user-badge-tag.is-shop {
            height: 26px;
            padding: 0 11px;
            border-radius: 8px;
            font-size: 11.5px;
            gap: 5px;
        }
        .ap-user-badge-tag.is-sidebar {
            height: 24px;
            padding: 0 10px;
            border-radius: 999px;
            font-size: 10.5px;
            gap: 5px;
        }
        .ap-user-badge-tag svg {
            width: 11px;
            height: 11px;
            flex-shrink: 0;
            display: block;
        }
        .ap-user-badge-tag.is-shop svg {
            width: 13px;
            height: 13px;
        }
        .ap-user-badge-tag.has-sheen::after {
            content: '';
            position: absolute;
            inset: 0;
            width: 45%;
            background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.42), transparent);
            pointer-events: none;
            animation: apBadgeSheen 4.4s ease-in-out infinite;
        }

        /* Badge Themes — Crystal Clear Contrast in BOTH Dark & Light Mode */
        .ap-badge-theme-level {
            background: linear-gradient(180deg, rgba(148, 163, 184, 0.22), rgba(71, 85, 105, 0.28));
            color: #e2e8f0;
            border: 1px solid rgba(148, 163, 184, 0.34);
        }
        html.light-mode .ap-badge-theme-level:not(.on-dark) {
            background: linear-gradient(180deg, #f1f5f9, #e2e8f0);
            color: #334155;
            border: 1px solid #cbd5e1;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 1px 2px rgba(15, 23, 42, 0.06);
        }
        .ap-badge-theme-indigo {
            background: linear-gradient(135deg, #312e81 0%, #4f46e5 100%);
            color: #e0e7ff;
            border: 1px solid rgba(165, 180, 252, 0.42);
        }
        .ap-badge-theme-sakura {
            background: linear-gradient(135deg, #be185d 0%, #ec4899 100%);
            color: #fff1f5;
            border: 1px solid rgba(251, 207, 232, 0.45);
        }
        .ap-badge-theme-cyan {
            background: linear-gradient(135deg, #0369a1 0%, #0ea5e9 100%);
            color: #f0f9ff;
            border: 1px solid rgba(186, 230, 253, 0.45);
        }
        .ap-badge-theme-emerald {
            background: linear-gradient(135deg, #047857 0%, #10b981 100%);
            color: #ecfdf5;
            border: 1px solid rgba(167, 243, 208, 0.45);
        }
        .ap-badge-theme-amber {
            background: linear-gradient(135deg, #b45309 0%, #f59e0b 100%);
            color: #fffbeb;
            border: 1px solid rgba(253, 230, 138, 0.5);
        }
        .ap-badge-theme-gold {
            background: linear-gradient(135deg, #fef08a 0%, #f59e0b 52%, #b45309 100%);
            color: #1c1000;
            border: 1px solid rgba(254, 240, 138, 0.85);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55), 0 2px 8px rgba(245, 158, 11, 0.28);
        }
        .ap-badge-theme-violet {
            background: linear-gradient(135deg, #5b21b6 0%, #9333ea 100%);
            color: #f5f3ff;
            border: 1px solid rgba(221, 214, 254, 0.45);
        }
        .ap-badge-theme-obsidian {
            background: linear-gradient(135deg, #0f172a 0%, #334155 55%, #1e293b 100%);
            color: #e2e8f0;
            border: 1px solid rgba(148, 163, 184, 0.48);
        }
        .ap-badge-theme-sapphire {
            background: linear-gradient(135deg, #1e3a8a 0%, #2563eb 52%, #0284c7 100%);
            color: #eff6ff;
            border: 1px solid rgba(147, 197, 253, 0.65);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4), 0 2px 10px rgba(37, 99, 235, 0.34);
        }
        .ap-badge-theme-crimson {
            background: linear-gradient(135deg, #991b1b 0%, #dc2626 52%, #ef4444 100%);
            color: #ffffff;
            border: 1px solid rgba(254, 202, 202, 0.58);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.38), 0 2px 10px rgba(220, 38, 38, 0.34);
        }
        .ap-badge-theme-prism {
            background: linear-gradient(125deg, #4f46e5 0%, #9333ea 35%, #ec4899 68%, #f59e0b 100%);
            color: #ffffff;
            border: 1px solid rgba(255, 255, 255, 0.55);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45), 0 2px 10px rgba(147, 51, 234, 0.35);
        }
        /* Hide header name+flair wrapper cleanly on compact mobile header pill */
        @media (max-width: 768px) {
            .ap-user-bar-trigger .ap-user-name-wrap { display: none !important; }
        }

        /* ── 2026 Studio Jewel-Tone User Dropdown Menu (.ap-dm-*) ── */
        .ap-dm-list {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .ap-dm-item {
            display: flex;
            align-items: center;
            gap: 11px;
            padding: 7px 10px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.045);
            border: 1px solid rgba(255, 255, 255, 0.065);
            text-decoration: none;
            cursor: pointer;
            transition: background-color 0.16s ease, border-color 0.16s ease, transform 0.16s ease, box-shadow 0.16s ease;
        }
        .ap-dm-item:hover {
            background: rgba(255, 255, 255, 0.105);
            border-color: rgba(255, 255, 255, 0.16);
            transform: translateX(2px);
        }
        html.light-mode .ap-user-dropdown-menu .ap-dm-item {
            background: #ffffff !important;
            border: 1px solid rgba(196, 178, 150, 0.42) !important;
            box-shadow: 0 1px 2px rgba(28, 25, 23, 0.04);
        }
        html.light-mode .ap-user-dropdown-menu .ap-dm-item:hover {
            background: #fdf6ea !important;
            border-color: rgba(217, 119, 6, 0.48) !important;
            box-shadow: 0 4px 12px rgba(180, 83, 9, 0.09);
        }
        .ap-dm-label {
            color: #f1f5f9;
            font-size: 13.5px;
            font-weight: 600;
            letter-spacing: -0.005em;
            line-height: 1.2;
        }
        html.light-mode .ap-user-dropdown-menu .ap-dm-label {
            color: #1c1917 !important;
            font-weight: 650;
        }
        .ap-dm-ico {
            width: 31px;
            height: 31px;
            border-radius: 9px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            color: #ffffff !important;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.36), 0 3px 9px -2px var(--dm-glow, rgba(0, 0, 0, 0.35));
            transition: transform 0.16s ease, filter 0.16s ease;
        }
        .ap-dm-ico svg {
            width: 15px;
            height: 15px;
            color: #ffffff !important;
            stroke: #ffffff !important;
            display: block;
            filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.18));
        }
        .ap-dm-item:hover .ap-dm-ico,
        .ap-dm-logout:hover .ap-dm-ico {
            transform: scale(1.06);
            filter: brightness(1.06);
        }
        .ap-dm-t-account      { background: linear-gradient(135deg, #6366f1 0%, #4338ca 100%) !important; --dm-glow: rgba(79, 70, 229, 0.48); }
        .ap-dm-t-notif        { background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%) !important; --dm-glow: rgba(37, 99, 235, 0.48); }
        .ap-dm-t-shop         { background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%) !important; --dm-glow: rgba(217, 119, 6, 0.48); }
        .ap-dm-t-favorites    { background: linear-gradient(135deg, #f43f5e 0%, #be123c 100%) !important; --dm-glow: rgba(225, 29, 72, 0.48); }
        .ap-dm-t-history      { background: linear-gradient(135deg, #10b981 0%, #047857 100%) !important; --dm-glow: rgba(5, 150, 105, 0.46); }
        .ap-dm-t-watchlist    { background: linear-gradient(135deg, #06b6d4 0%, #0284c7 100%) !important; --dm-glow: rgba(2, 132, 199, 0.46); }
        .ap-dm-t-cinema       { background: linear-gradient(135deg, #a855f7 0%, #7e22ce 100%) !important; --dm-glow: rgba(147, 51, 234, 0.48); }
        .ap-dm-t-achievements { background: linear-gradient(135deg, #fb923c 0%, #ea580c 100%) !important; --dm-glow: rgba(234, 88, 12, 0.48); }
        .ap-dm-t-settings     { background: linear-gradient(135deg, #64748b 0%, #334155 100%) !important; --dm-glow: rgba(51, 65, 85, 0.44); }
        .ap-dm-t-logout       { background: linear-gradient(135deg, #ef4444 0%, #b91c1c 100%) !important; --dm-glow: rgba(220, 38, 38, 0.48); }

        .ap-dm-logout-wrap {
            margin-top: 10px;
            padding-top: 10px;
            border-top: 1px solid rgba(255, 255, 255, 0.08);
        }
        html.light-mode .ap-user-dropdown-menu .ap-dm-logout-wrap {
            border-top-color: rgba(196, 178, 150, 0.42);
        }
        .ap-dm-logout {
            width: 100%;
            display: flex;
            align-items: center;
            gap: 11px;
            padding: 7px 10px;
            border-radius: 12px;
            background: rgba(239, 68, 68, 0.11);
            border: 1px solid rgba(239, 68, 68, 0.28);
            cursor: pointer;
            transition: background-color 0.16s ease, border-color 0.16s ease, transform 0.16s ease;
        }
        .ap-dm-logout:hover {
            background: rgba(239, 68, 68, 0.20);
            border-color: rgba(239, 68, 68, 0.48);
            transform: translateX(2px);
        }
        html.light-mode .ap-user-dropdown-menu .ap-dm-logout {
            background: #fff1f2 !important;
            border-color: rgba(225, 29, 72, 0.28) !important;
        }
        html.light-mode .ap-user-dropdown-menu .ap-dm-logout:hover {
            background: #ffe4e6 !important;
            border-color: rgba(225, 29, 72, 0.48) !important;
        }
        .ap-dm-logout-label {
            color: #f87171;
            font-size: 13.5px;
            font-weight: 700;
        }
        html.light-mode .ap-user-dropdown-menu .ap-dm-logout-label {
            color: #dc2626 !important;
        }
        @media (prefers-reduced-motion: reduce) {
            .ap-user-badge-tag.has-sheen::after {
                animation: none !important;
            }
            .ap-user-flair-icon {
                animation-duration: 3.4s;
            }
        }
    `;

    // Overlay highlight layers for each distinct motion archetype
    const ovBeamLR    = 'linear-gradient(112deg, transparent 39%, rgba(255,255,255,0.22) 45%, rgba(255,255,255,0.92) 50%, rgba(255,255,255,0.22) 55%, transparent 61%)';
    const ovBeamRL    = 'linear-gradient(68deg, transparent 38%, rgba(255,255,255,0.22) 45%, rgba(255,255,255,0.92) 50%, rgba(255,255,255,0.22) 55%, transparent 62%)';
    const ovLaser     = 'linear-gradient(100deg, transparent 41%, rgba(255,255,255,0.35) 47%, rgba(255,255,255,1) 50%, rgba(255,255,255,0.35) 53%, transparent 59%)';
    const ovBurst     = 'radial-gradient(ellipse at center, rgba(255,255,255,0.98) 0%, rgba(255,255,255,0.52) 32%, transparent 68%)';
    const ovBurstGold = 'radial-gradient(ellipse at center, rgba(255,255,255,1) 0%, rgba(254,240,138,0.72) 34%, transparent 68%)';
    const ovFlameUp   = 'linear-gradient(0deg, transparent 15%, rgba(254,240,138,0.88) 46%, rgba(255,255,255,0.96) 52%, rgba(251,146,60,0.42) 64%, transparent 84%)';
    const ovRainDown  = 'repeating-linear-gradient(180deg, transparent 0%, transparent 32%, rgba(220,252,231,0.92) 44%, rgba(255,255,255,0.98) 48%, transparent 56%)';
    const ovFrostDown = 'linear-gradient(172deg, transparent 22%, rgba(224,242,254,0.88) 46%, rgba(255,255,255,1) 51%, rgba(165,243,252,0.55) 60%, transparent 78%)';
    const ovVertGlow  = 'linear-gradient(180deg, transparent 18%, rgba(255,255,255,0.78) 48%, rgba(255,255,255,0.24) 62%, transparent 82%)';
    const ovPetal     = 'linear-gradient(142deg, transparent 36%, rgba(255,241,242,0.88) 48%, rgba(255,255,255,0.96) 51%, transparent 62%)';
    const ovStarA     = 'radial-gradient(circle at center, rgba(255,255,255,1) 0%, rgba(255,255,255,0.45) 35%, transparent 66%)';
    const ovStarB     = 'radial-gradient(circle at center, rgba(254,249,195,0.98) 0%, rgba(255,255,255,0.35) 38%, transparent 68%)';
    const ovStarC     = 'radial-gradient(circle at center, rgba(186,230,253,0.98) 0%, rgba(255,255,255,0.38) 38%, transparent 68%)';
    const ovScanline  = 'repeating-linear-gradient(180deg, transparent 0px, transparent 3px, rgba(255,255,255,0.36) 4px, transparent 5px)';
    const ovThunder   = 'linear-gradient(125deg, transparent 34%, rgba(254,240,138,0.95) 45%, rgba(255,255,255,1) 49%, transparent 54%, rgba(147,197,253,0.85) 60%, transparent 68%)';

    // Per-color unique motion mapping (zero adjacent identical effects in the 5-column Shop grid!)
    const NC_MOTION_PROFILE = {
        // Phổ thông (4)
        color_gold:            'beam-lr',       // Quét ánh kim cổ điển Trái -> Phải
        color_cyan:            'beam-rl',       // Quét ngược neon Phải -> Trái
        color_pink:            'pingpong-soft', // Quét qua lại mượt L <-> R + thở nhẹ
        color_silver:          'beam-lr-crisp', // Gương bạch kim sắc nét L -> R
        // Hiếm (8)
        color_purple:          'heartbeat',     // Nhịp đập neon synthwave
        color_amber:           'center-burst',  // Tỏa sáng ấm từ tâm ra 2 bên
        color_fire:            'rise-flame',    // Bốc cháy từ dưới lên + bập bùng
        color_ocean:           'wave-rl',       // Sóng biển lăn ngược R -> L
        color_sakura:          'petal-drift',   // Cánh hoa rơi chéo trên-phải -> dưới-trái
        color_frost:           'frost-fall',    // Tuyết băng rơi từ trên xuống
        color_lime:            'pingpong-fast', // Quét năng lượng nhanh L <-> R + chớp
        color_cyber_rose:      'heartbeat-rose',// Nhịp tim khói đôi
        // Sử Thi (9)
        color_emerald:         'twinkle-gem',   // Lấp lánh 3 điểm giác cắt ngọc
        color_aurora:          'laser-scan',    // Tia laser cực quang quét L <-> R
        color_thunder:         'thunder-arc',   // Sấm sét chớp giật đôi + rung điện
        color_dark_magic:      'arcane-vert',   // Sóng ma pháp dọc ↑↓ + thở tím sâu
        color_mythic_plat:     'glitch-rgb',    // Nhiễu Glitch RGB xanh/hồng + scanline
        color_ruby:            'center-ruby',   // Hồng ngọc bùng sáng từ tâm
        color_gradient_sunset: 'sunset-vert',   // Sóng hoàng hôn dọc ấm áp ↑↓
        color_jade_imperial:   'cross-jade',    // 2 vệt ngọc giao nhau tại tâm (X-cross)
        color_solar_flare:     'solar-burst',   // Bão mặt trời nổ hào quang từ tâm
        // Huyền Thoại (6)
        color_rainbow:         'prism-360',     // Cầu vồng xoay phổ sắc 360° liên tục
        color_hologram:        'holo-cross',    // Hologram 2 luồng ngược chiều + đổi ánh xà cừ
        color_galaxy_shift:    'galaxy-stars',  // Tinh vân ngân hà + sao nhấp nháy đa điểm
        color_matrix:          'matrix-rain',   // Mưa mã xanh rơi từ trên xuống + chớp CRT
        color_emperor:         'cross-emperor', // Đế Vương song quang giao hội + lóe hoàng kim
        color_divine_light:    'divine-burst'   // Thần Thánh bùng sáng tâm + bay nhẹ hào quang
    };

    function buildMotionSpec(mode, baseGrad, isLight) {
        switch (mode) {
            case 'beam-lr':
                return {
                    img: `${ovBeamLR}, ${baseGrad}`,
                    size: '300% 100%, 220% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: 'apNcBeam 3.4s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                };
            case 'beam-lr-crisp':
                return {
                    img: `${ovLaser}, ${baseGrad}`,
                    size: '340% 100%, 200% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcBeam 2.6s ease-in-out infinite'
                        : 'apNcBeam 2.6s ease-in-out infinite, apNcFlash 3.4s ease-in-out infinite'
                };
            case 'beam-rl':
                return {
                    img: `${ovBeamRL}, ${baseGrad}`,
                    size: '300% 100%, 240% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: 'apNcBeamRev 2.9s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                };
            case 'wave-rl':
                return {
                    img: `${ovBeamRL}, ${baseGrad}`,
                    size: '260% 100%, 260% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcBeamRev 3.3s ease-in-out infinite'
                        : 'apNcBeamRev 3.3s ease-in-out infinite, apNcBreatheGlow 3.3s ease-in-out infinite'
                };
            case 'pingpong-soft':
                return {
                    img: `${ovBeamLR}, ${baseGrad}`,
                    size: '270% 100%, 220% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcPingPong 2.9s ease-in-out infinite'
                        : 'apNcPingPong 2.9s ease-in-out infinite, apNcBreatheGlow 2.9s ease-in-out infinite'
                };
            case 'pingpong-fast':
                return {
                    img: `${ovLaser}, ${baseGrad}`,
                    size: '280% 100%, 240% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcPingPong 1.95s ease-in-out infinite'
                        : 'apNcPingPong 1.95s ease-in-out infinite, apNcFlash 1.95s ease-in-out infinite'
                };
            case 'laser-scan':
                return {
                    img: `${ovLaser}, ${baseGrad}`,
                    size: '320% 100%, 260% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcPingPong 2.1s cubic-bezier(0.45, 0, 0.55, 1) infinite'
                        : 'apNcPingPong 2.1s cubic-bezier(0.45, 0, 0.55, 1) infinite, apNcFlash 2.1s ease-in-out infinite'
                };
            case 'center-burst':
                return {
                    img: `${ovBurst}, ${baseGrad}`,
                    size: '20% 80%, 220% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcCenterBurst 2.9s ease-in-out infinite'
                        : 'apNcCenterBurst 2.9s ease-in-out infinite, apNcBreatheGlow 2.9s ease-in-out infinite'
                };
            case 'center-ruby':
                return {
                    img: `${ovBurst}, ${baseGrad}`,
                    size: '18% 70%, 220% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcCenterBurst 2.2s cubic-bezier(0.22, 1, 0.36, 1) infinite'
                        : 'apNcCenterBurst 2.2s cubic-bezier(0.22, 1, 0.36, 1) infinite, apNcFlash 2.2s ease-in-out infinite'
                };
            case 'solar-burst':
                return {
                    img: `${ovBurstGold}, ${baseGrad}`,
                    size: '16% 65%, 240% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcCenterBurst 1.9s ease-out infinite'
                        : 'apNcCenterBurst 1.9s ease-out infinite, apNcFlameFlicker 1.9s ease-in-out infinite'
                };
            case 'divine-burst':
                return {
                    img: `${ovBurstGold}, ${baseGrad}`,
                    size: '18% 70%, 240% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcCenterBurst 2.4s ease-in-out infinite'
                        : 'apNcCenterBurst 2.4s ease-in-out infinite, apNcDivineFloat 2.6s ease-in-out infinite'
                };
            case 'rise-flame':
                return {
                    img: `${ovFlameUp}, ${baseGrad.replace(/110deg/, '0deg')}`,
                    size: '100% 340%, 100% 260%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcRiseFlame 1.75s linear infinite'
                        : 'apNcRiseFlame 1.75s linear infinite, apNcFlameFlicker 1.5s ease-in-out infinite'
                };
            case 'frost-fall':
                return {
                    img: `${ovFrostDown}, ${baseGrad.replace(/110deg/, '180deg')}`,
                    size: '100% 340%, 100% 240%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcRainFall 2.4s ease-in-out infinite'
                        : 'apNcRainFall 2.4s ease-in-out infinite, apNcBreatheGlow 3.2s ease-in-out infinite'
                };
            case 'matrix-rain':
                return {
                    img: `${ovRainDown}, ${baseGrad.replace(/110deg/, '180deg')}`,
                    size: '100% 320%, 100% 260%',
                    repeat: 'repeat, repeat',
                    anim: isLight
                        ? 'apNcRainFall 1.45s linear infinite'
                        : 'apNcRainFall 1.45s linear infinite, apNcMatrixCrt 2.2s steps(2, end) infinite'
                };
            case 'arcane-vert':
                return {
                    img: `${ovVertGlow}, ${baseGrad.replace(/110deg/, '180deg')}`,
                    size: '100% 300%, 100% 260%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcVertWave 2.6s ease-in-out infinite'
                        : 'apNcVertWave 2.6s ease-in-out infinite, apNcBreatheGlow 2.4s ease-in-out infinite'
                };
            case 'sunset-vert':
                return {
                    img: `${ovVertGlow}, ${baseGrad.replace(/110deg/, '180deg')}`,
                    size: '100% 280%, 100% 240%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcVertWave 3.2s ease-in-out infinite'
                        : 'apNcVertWave 3.2s ease-in-out infinite, apNcBreatheGlow 3.6s ease-in-out infinite'
                };
            case 'petal-drift':
                return {
                    img: `${ovPetal}, ${baseGrad.replace(/110deg/, '142deg')}`,
                    size: '280% 280%, 240% 240%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcPetalDrift 3s ease-in-out infinite'
                        : 'apNcPetalDrift 3s ease-in-out infinite, apNcBreatheGlow 3.4s ease-in-out infinite'
                };
            case 'heartbeat':
            case 'heartbeat-rose':
                return {
                    img: `${ovBurst}, ${baseGrad}`,
                    size: '120% 160%, 220% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcSweep 2.8s ease-in-out infinite'
                        : `apNcSweep ${mode === 'heartbeat' ? '3.0s' : '2.5s'} ease-in-out infinite, apNcHeartbeat ${mode === 'heartbeat' ? '2.1s' : '1.75s'} ease-in-out infinite`
                };
            case 'thunder-arc':
                return {
                    img: `${ovThunder}, ${baseGrad}`,
                    size: '300% 100%, 220% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcBeam 2.0s steps(10, end) infinite, apNcLightBlink 1.9s linear infinite'
                        : 'apNcBeam 2.0s ease-out infinite, apNcThunder 2.0s linear infinite'
                };
            case 'glitch-rgb':
                return {
                    img: `${ovScanline}, ${baseGrad}`,
                    size: '100% 180%, 260% 100%',
                    repeat: 'repeat, repeat',
                    anim: isLight
                        ? 'apNcScanStep 1.6s steps(6, end) infinite, apNcGlitchLight 2.4s infinite'
                        : 'apNcScanStep 1.6s steps(6, end) infinite, apNcGlitch 2.4s infinite'
                };
            case 'twinkle-gem':
                return {
                    img: `${ovStarA}, ${ovStarB}, ${ovStarC}, ${baseGrad}`,
                    size: '24% 120%, 14% 70%, 18% 90%, 240% 100%',
                    repeat: 'no-repeat, no-repeat, no-repeat, repeat',
                    anim: isLight
                        ? 'apNcStarTwinkle 2.5s ease-in-out infinite'
                        : 'apNcStarTwinkle 2.5s ease-in-out infinite, apNcFlash 2.9s ease-in-out infinite'
                };
            case 'galaxy-stars':
                return {
                    img: `${ovStarC}, ${ovStarA}, ${ovStarB}, ${baseGrad}`,
                    size: '26% 125%, 16% 80%, 22% 110%, 260% 100%',
                    repeat: 'no-repeat, no-repeat, no-repeat, repeat',
                    anim: isLight
                        ? 'apNcStarTwinkle 2.1s ease-in-out infinite'
                        : 'apNcStarTwinkle 2.1s ease-in-out infinite, apNcBreatheGlow 2.8s ease-in-out infinite'
                };
            case 'cross-jade':
                return {
                    img: `${ovBeamLR}, ${ovBeamRL}, ${baseGrad}`,
                    size: '300% 100%, 300% 100%, 240% 100%',
                    repeat: 'no-repeat, no-repeat, repeat',
                    anim: isLight
                        ? 'apNcCrossBeams 2.8s ease-in-out infinite'
                        : 'apNcCrossBeams 2.8s ease-in-out infinite, apNcFlash 2.8s ease-in-out infinite'
                };
            case 'cross-emperor':
                return {
                    img: `${ovLaser}, ${ovBeamRL}, ${baseGrad}`,
                    size: '320% 100%, 320% 100%, 240% 100%',
                    repeat: 'no-repeat, no-repeat, repeat',
                    anim: isLight
                        ? 'apNcCrossBeams 2.3s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                        : 'apNcCrossBeams 2.3s cubic-bezier(0.4, 0, 0.2, 1) infinite, apNcFlash 2.3s ease-in-out infinite'
                };
            case 'holo-cross':
                return {
                    img: `${ovBeamLR}, ${ovBeamRL}, ${baseGrad}`,
                    size: '280% 100%, 280% 100%, 280% 100%',
                    repeat: 'no-repeat, no-repeat, repeat',
                    anim: isLight
                        ? 'apNcCrossBeams 2.5s ease-in-out infinite'
                        : 'apNcCrossBeams 2.5s ease-in-out infinite, apNcHoloTilt 2.8s ease-in-out infinite'
                };
            case 'prism-360':
                return {
                    img: `${ovStarA}, ${baseGrad}`,
                    size: '36% 120%, 300% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: isLight
                        ? 'apNcPingPong 3.0s linear infinite, apNcPrismHueLight 4.8s linear infinite'
                        : 'apNcPingPong 2.8s linear infinite, apNcPrismHue 4.2s linear infinite'
                };
            default:
                return {
                    img: `${ovBeamLR}, ${baseGrad}`,
                    size: '300% 100%, 240% 100%',
                    repeat: 'no-repeat, repeat',
                    anim: 'apNcBeam 3.1s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                };
        }
    }

    Object.keys(NAME_COLORS_MAP).forEach(function (id) {
        const item = NAME_COLORS_MAP[id];
        if (id === 'color_default' || !item.darkGrad) return;
        const mode = NC_MOTION_PROFILE[id] || 'beam-lr';
        const hiGlow = String(item.glow || '0 0 12px rgba(255,255,255,0.5)').replace(/0 0 \d+px/, '0 0 22px').replace(/0\.\d+\)/, '0.92)');
        const darkSpec = buildMotionSpec(mode, item.darkGrad, false);
        const lightSpec = buildMotionSpec(mode, item.lightGrad, true);
        const lightFilter = mode === 'prism-360' ? '' : 'filter: none !important;';
        css += `
            .ap-nc-${id} {
                --ap-nc-glow: ${item.glow};
                --ap-nc-glow-hi: ${hiGlow};
                background-image: ${darkSpec.img} !important;
                background-size: ${darkSpec.size} !important;
                background-repeat: ${darkSpec.repeat} !important;
                -webkit-background-clip: text !important;
                background-clip: text !important;
                -webkit-text-fill-color: transparent !important;
                color: transparent !important;
                filter: drop-shadow(${item.glow});
                animation: ${darkSpec.anim} !important;
            }
            html.light-mode .ap-nc-${id}:not(.ap-nc-dark-surface),
            .ap-nc-${id}.ap-nc-light-stage {
                background-image: ${lightSpec.img} !important;
                background-size: ${lightSpec.size} !important;
                background-repeat: ${lightSpec.repeat} !important;
                -webkit-background-clip: text !important;
                background-clip: text !important;
                -webkit-text-fill-color: transparent !important;
                color: transparent !important;
                ${lightFilter}
                animation: ${lightSpec.anim} !important;
            }
        `;
    });

    styleEl.textContent = css;
    ensureFlairSvgDefs();
}
ensureNameColorStyles();
if (typeof document !== 'undefined' && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureFlairSvgDefs, { once: true });
}

function getEquippedColorId(u) {
    if (u && typeof u === 'object') {
        const explicit = u.equippedColor !== undefined
            ? u.equippedColor
            : (u.equipped_color !== undefined ? u.equipped_color : u.colorId);
        if (explicit !== undefined) return explicit || 'color_default';
    }
    if (_isCurrentLoggedInUserObj(u)) {
        return localStorage.getItem('ap_equipped_color') || localStorage.getItem('ap_name_color') || 'color_default';
    }
    return 'color_default';
}
window.getEquippedColorId = getEquippedColorId;
window.getEquippedColor = getEquippedColorId;

function getEquippedNameColorClass(u, opts) {
    const id = getEquippedColorId(u);
    const darkCls = (opts && opts.darkSurface) ? ' ap-nc-dark-surface' : '';
    return (id && id !== 'color_default' && id !== 'none' && NAME_COLORS_MAP[id])
        ? `ap-nc-${id} has-custom-name-color${darkCls}`
        : `ap-nc-color_default${darkCls}`;
}
window.getEquippedNameColorClass = getEquippedNameColorClass;

function getEquippedNameColorStyle(u, opts) {
    ensureNameColorStyles();
    const id = getEquippedColorId(u);
    const darkSurface = Boolean(opts && opts.darkSurface);
    const isLightMode = !darkSurface && typeof document !== 'undefined' && document.documentElement && document.documentElement.classList.contains('light-mode');

    if (id === 'color_default' || id === 'none' || !id || !NAME_COLORS_MAP[id]) {
        const ink = isLightMode ? '#1c1917' : '#f8fafc';
        return `background: none; -webkit-background-clip: initial; background-clip: initial; -webkit-text-fill-color: ${ink}; color: ${ink}; animation: none; filter: none; font-weight: 700;`;
    }

    const item = NAME_COLORS_MAP[id];
    return isLightMode ? (item.lightTextStyle || item.textStyle || '') : (item.textStyle || '');
}
window.getEquippedNameColorStyle = getEquippedNameColorStyle;

function applyEquippedNameColor(el, user, opts) {
    if (!el || !el.style) return;
    ensureNameColorStyles();
    const id = getEquippedColorId(user);
    const darkSurface = Boolean((opts && opts.darkSurface) || (el.classList && el.classList.contains('ap-nc-dark-surface')));

    if (el.classList) {
        const toRemove = [];
        el.classList.forEach(c => {
            if (c.startsWith('ap-nc-') && c !== 'ap-nc-dark-surface') toRemove.push(c);
            if (c === 'has-custom-name-color') toRemove.push(c);
        });
        toRemove.forEach(c => el.classList.remove(c));
        if (darkSurface) el.classList.add('ap-nc-dark-surface');
    }

    // Clear stale inline overrides so clean stylesheet rules control Dark/Light switching automatically
    el.style.removeProperty('background');
    el.style.removeProperty('background-image');
    el.style.removeProperty('background-size');
    el.style.removeProperty('-webkit-background-clip');
    el.style.removeProperty('background-clip');
    el.style.removeProperty('-webkit-text-fill-color');
    el.style.removeProperty('color');
    el.style.removeProperty('animation');
    el.style.removeProperty('filter');
    el.style.removeProperty('text-shadow');
    el.style.removeProperty('font-family');
    el.style.removeProperty('font-weight');
    el.style.removeProperty('letter-spacing');

    if (id && id !== 'color_default' && id !== 'none' && NAME_COLORS_MAP[id]) {
        el.classList.add(`ap-nc-${id}`, 'has-custom-name-color');
    } else {
        el.classList.add('ap-nc-color_default');
    }
}
window.applyEquippedNameColor = applyEquippedNameColor;

function getEquippedBadge(u) {
    if (u && typeof u === 'object') {
        const explicit = u.equippedBadge !== undefined
            ? u.equippedBadge
            : (u.equipped_badge !== undefined
                ? u.equipped_badge
                : (u.equippedTitle !== undefined
                    ? u.equippedTitle
                    : (u.badge !== undefined ? u.badge : undefined)));
        if (explicit !== undefined) {
            if (explicit) return explicit;
            if (u.role === 'admin') return 'ADMIN TOP 1';
            if (u.isVip || u.vip) return 'VIP PRO';
            if (u.level) return 'LV.' + u.level;
            return 'LV.15';
        }
    }
    if (_isCurrentLoggedInUserObj(u)) {
        const local = localStorage.getItem('ap_equipped_badge') || localStorage.getItem('ap_equipped_title');
        if (local) return local;
    }
    if (u) {
        if (u.role === 'admin') return 'ADMIN TOP 1';
        if (u.isVip || u.vip) return 'VIP PRO';
        if (u.level) return 'LV.' + u.level;
    }
    return 'LV.15';
}
window.getEquippedBadge = getEquippedBadge;

function renderUserBadgeHtml(badgeText, badgeClass, opts) {
    ensureNameColorStyles();
    if (!badgeText) return '';
    const spec = resolveTitleBadgeSpec(badgeText);
    if (!spec) return '';
    const sizeCls = (opts && opts.size === 'shop') ? ' is-shop' : ((opts && opts.size === 'sidebar') ? ' is-sidebar' : '');
    const darkCls = (opts && opts.darkSurface) ? ' on-dark' : '';
    const sheenCls = (spec.rarity === 'epic' || spec.rarity === 'legendary') ? ' has-sheen' : '';
    const safeText = String(spec.displayText || badgeText).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    return `<span class="ap-user-badge-tag ap-badge-theme-${spec.theme}${sizeCls}${darkCls}${sheenCls} ${badgeClass || ''}">${spec.svg}<span>${safeText}</span></span>`;
}
window.renderUserBadgeHtml = renderUserBadgeHtml;

function renderCosmicStarSvg(size = 18) {
    const s = size || 18;
    return `<span class="ap-vip-modern-badge" title="Thành viên nổi bật" style="display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; vertical-align:middle; margin-left:3px; line-height:1; position:relative; z-index:2;">
        <svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" style="display:block; filter:drop-shadow(0 2px 6px rgba(129,140,248,0.7)); overflow:visible;">
            <defs>
                <linearGradient id="facetNW_g" x1="12" y1="1.5" x2="10" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ffffff"/><stop offset="100%" stop-color="#a5b4fc"/></linearGradient>
                <linearGradient id="facetNE_g" x1="12" y1="1.5" x2="14" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#e0e7ff"/><stop offset="100%" stop-color="#818cf8"/></linearGradient>
                <linearGradient id="facetEN_g" x1="22.5" y1="12" x2="12" y2="9.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#c084fc"/><stop offset="100%" stop-color="#a855f7"/></linearGradient>
                <linearGradient id="facetES_g" x1="22.5" y1="12" x2="12" y2="14.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#f472b6"/><stop offset="100%" stop-color="#c026d3"/></linearGradient>
                <linearGradient id="facetSE_g" x1="12" y1="22.5" x2="14" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ec4899"/><stop offset="100%" stop-color="#9333ea"/></linearGradient>
                <linearGradient id="facetSW_g" x1="12" y1="22.5" x2="10" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#7c3aed"/><stop offset="100%" stop-color="#4f46e5"/></linearGradient>
                <linearGradient id="facetWS_g" x1="1.5" y1="12" x2="12" y2="14.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#2563eb"/></linearGradient>
                <linearGradient id="facetWN_g" x1="1.5" y1="12" x2="12" y2="9.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#67e8f9"/><stop offset="100%" stop-color="#6366f1"/></linearGradient>
            </defs>
            <polygon points="12,1.5 9.5,9.5 12,12" fill="url(#facetNW_g)"/>
            <polygon points="12,1.5 14.5,9.5 12,12" fill="url(#facetNE_g)"/>
            <polygon points="22.5,12 14.5,9.5 12,12" fill="url(#facetEN_g)"/>
            <polygon points="22.5,12 14.5,14.5 12,12" fill="url(#facetES_g)"/>
            <polygon points="12,22.5 14.5,14.5 12,12" fill="url(#facetSE_g)"/>
            <polygon points="12,22.5 9.5,14.5 12,12" fill="url(#facetSW_g)"/>
            <polygon points="1.5,12 9.5,14.5 12,12" fill="url(#facetWS_g)"/>
            <polygon points="1.5,12 9.5,9.5 12,12" fill="url(#facetWN_g)"/>
            <polygon points="12,8.5 13.8,12 12,15.5 10.2,12" fill="#ffffff" opacity="0.9"/>
            <circle cx="20" cy="4" r="1.3" fill="#e0e7ff" opacity="0.95"/>
            <circle cx="4" cy="20" r="1.1" fill="#c084fc" opacity="0.9"/>
        </svg>
    </span>`;
}
window.renderCosmicStarSvg = renderCosmicStarSvg;

var BANNERS_MAP = window.BANNERS_MAP || {
    'banner_default': { id: 'banner_default', name: 'Mặc định', bgStyle: 'background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%) !important;' },
    'banner_gold': { id: 'banner_gold', name: 'Hoàng Gia Gold', bgStyle: 'background: linear-gradient(135deg, #78350f 0%, #b45309 35%, #f59e0b 70%, #fef08a 100%) !important;' },
    'banner_forest': { id: 'banner_forest', name: 'Rừng Đêm Dạ Quang', bgStyle: 'background: linear-gradient(135deg, #064e3b 0%, #047857 35%, #10b981 70%, #6ee7b7 100%) !important;' },
    'banner_cyber': { id: 'banner_cyber', name: 'Cyberpunk Neon 2026', bgStyle: 'background: linear-gradient(135deg, #3b0764 0%, #6b21a8 35%, #a855f7 70%, #38bdf8 100%) !important;' },
    'banner_sakura': { id: 'banner_sakura', name: 'Hoa Anh Đào Sakura', bgStyle: 'background: linear-gradient(135deg, #831843 0%, #be185d 35%, #ec4899 70%, #fbcfe8 100%) !important;' },
    'banner_sunset': { id: 'banner_sunset', name: 'Sóng Biển Hoàng Hôn', bgStyle: 'background: linear-gradient(135deg, #1e1b4b 0%, #431407 30%, #ea580c 70%, #fcd34d 100%) !important;' },
    'banner_space': { id: 'banner_space', name: 'Vũ Trụ Starry Night', bgStyle: 'background: linear-gradient(135deg, #020617 0%, #1e1b4b 35%, #4338ca 70%, #818cf8 100%) !important;' },
    'banner_meteor': { id: 'banner_meteor', name: 'Thiên Thạch Rực Rỡ', bgStyle: 'background: linear-gradient(135deg, #450a0a 0%, #991b1b 35%, #ea580c 70%, #fde047 100%) !important;' },
    'banner_cinema': { id: 'banner_cinema', name: 'Bom Tấn Rạp Phim', bgStyle: 'background: linear-gradient(135deg, #450a0a 0%, #b91c1c 30%, #f59e0b 70%, #fef08a 100%) !important; background-size: 200% 200% !important; animation: shopRainbowShift 4s ease infinite !important;' }
};
window.BANNERS_MAP = BANNERS_MAP;

function getEquippedBannerId(u) {
    if (u && typeof u === 'object') {
        const explicit = u.equippedBanner !== undefined ? u.equippedBanner : u.equipped_banner;
        if (explicit !== undefined) return explicit || 'banner_default';
    }
    if (_isCurrentLoggedInUserObj(u)) {
        return localStorage.getItem('ap_equipped_banner') || 'banner_default';
    }
    return 'banner_default';
}
window.getEquippedBannerId = getEquippedBannerId;

function applyEquippedBanner(coverEl, u) {
    const targets = coverEl ? [coverEl] : Array.from(document.querySelectorAll('#sidebarCoverEl, .sidebar-cover, #rightCoverEl, .avatar-panel-cover'));
    const bannerId = getEquippedBannerId(u);
    const validMap = window.BANNERS_MAP || BANNERS_MAP;
    const cleanId = validMap[bannerId] ? bannerId : 'banner_default';

    targets.forEach(el => {
        if (!el) return;
        const isSidebar = el.id === 'sidebarCoverEl' || el.classList.contains('sidebar-cover');
        const isRight = el.classList.contains('avatar-panel-cover') || el.id === 'rightCoverEl';
        if (typeof window.applyBannerSurfaceClass === 'function') {
            window.applyBannerSurfaceClass(el, cleanId, isSidebar ? 'sidebar' : (isRight ? 'right' : ''));
            return;
        }
        Array.from(el.classList).forEach(c => {
            if (c.startsWith('ap-banner-') || c.startsWith('ap-bn-')) el.classList.remove(c);
        });
        el.classList.add('ap-banner-surface', `ap-banner-${cleanId}`, `ap-bn-${cleanId}`);
        el.classList.toggle('has-custom-banner', cleanId !== 'banner_default' && cleanId !== 'none');
        el.style.removeProperty('background');
        el.style.removeProperty('background-image');
    });

    if (typeof window.applyProfileBannerAura === 'function') {
        window.applyProfileBannerAura(cleanId);
    }
}
window.applyEquippedBanner = applyEquippedBanner;

function updateUserUI() {
    let rawUser = (typeof authService !== 'undefined' && authService.getCurrentUser) ? authService.getCurrentUser() : null;
    if (!rawUser) {
        try {
            rawUser = JSON.parse(localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user') || 'null');
        } catch (e) { }
    }
    const user = (rawUser && _hasAuthCredential()) ? rawUser : null;

    // Đồng bộ class trạng thái trên <html> để triệt tiêu FOUC
    if (typeof document !== 'undefined' && document.documentElement) {
        if (user) {
            document.documentElement.classList.add('user-logged-in');
            document.documentElement.classList.remove('user-guest');
        } else {
            document.documentElement.classList.remove('user-logged-in');
            document.documentElement.classList.add('user-guest');
        }
    }

    if (typeof authService === 'undefined') {
        setTimeout(updateUserUI, 150);
    }

    // Apply equipped banner if sidebar cover is on this page
    applyEquippedBanner(null, user);

    // Synchronize left sidebar if on profile page
    try {
        if (typeof window.initSidebar === 'function') {
            window.initSidebar();
        }
    } catch (e) { }

    const authContainer = document.getElementById('authContainer');
    if (!authContainer) return;

    if (user) {
        window.__apNotifMode = 'auth';
        const userId = user._id || user.id || user.email;
        const avatarKey = userId ? `avatar_${userId}` : 'user_avatar';
        const userGender = getUserGender(user);
        const rawSavedAvatar = (user.avatar || user.avatar_url) || localStorage.getItem(avatarKey) || localStorage.getItem('user_avatar') || '';
        const savedAvatar = (rawSavedAvatar && !/api\.dicebear\.com/i.test(rawSavedAvatar))
            ? rawSavedAvatar
            : getDefaultAnimeAvatar(userId || user.name || 'user', userGender);
        const displayName = user.displayName || user.name || user.fullName || 'Người dùng';
        const initial = displayName.charAt(0).toUpperCase();

        const frameInfo = getEquippedFrameInfo(user);
        const nameColorClass = getEquippedNameColorClass(user);
        const dropdownNameColorClass = getEquippedNameColorClass(user);
        const userNameIcon = getUserNameIcon(user);
        const headerFlairHtml = renderUserFlairHtml(userNameIcon, userGender, { size: 'xs' });
        const dropdownFlairHtml = renderUserFlairHtml(userNameIcon, userGender, { size: 'sm' });
        const dropdownBadgeHtml = renderUserBadgeHtml(getEquippedBadge(user), '', { darkSurface: true });

        // 1. Render Avatar Circle (with frame overlay or CSS frame if equipped)
        const innerAvatar = savedAvatar
            ? `<img src="${savedAvatar}" style="width:100%; height:100%; object-fit:cover; border-radius:50%; display:block;" onerror="this.outerHTML='<span style=\\'color:#1a1100; font-weight:800; font-size:16px;\\'>${initial}</span>'"/>`
            : `<span style="color:#1a1100; font-weight:800; font-size:16px;">${initial}</span>`;

        const avatarHtml = renderAvatarWithFrame(innerAvatar, 32, frameInfo);

        // 2. Render Notification Bell & Unified Compact Dropdown Panel
        const cachedNotifsForShell = (typeof window.getNotifications === 'function') ? window.getNotifications() : [];
        const bellHelper = window.APHeaderBellNotif;
        const notifPanelShell = bellHelper
            ? bellHelper.renderPanelShellHtml(cachedNotifsForShell, window._navNotifFilter || 'all', { mode: 'auth' })
            : `
                <div id="navNotifPanel" class="nav-notif-dropdown invisible opacity-0 scale-95" data-mode="auth" onclick="event.stopPropagation()">
                    <div class="nav-notif-header">
                        <div class="nav-notif-header-top">
                            <div class="nav-notif-title-row">
                                <span class="nav-notif-title-text">Thông báo</span>
                                <span id="notifCountBadge" class="nav-notif-count-pill hidden">0</span>
                            </div>
                            <button type="button" id="navNotifMarkAllBtn" onclick="event.stopPropagation(); if(window.markAllNotifsRead) window.markAllNotifsRead();" class="nav-notif-mark-read-btn" title="Đánh dấu tất cả là đã đọc">
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L7 17l-5-5"/><path d="M22 10l-7.5 7.5L13 16"/></svg>
                                <span>Đã đọc</span>
                            </button>
                        </div>
                        <div class="nav-notif-tabs" role="tablist" aria-label="Lọc thông báo">
                            <button type="button" role="tab" data-filter="all" aria-selected="true" onclick="event.stopPropagation(); if(window.setNavNotifFilter) window.setNavNotifFilter('all', event);" class="nav-notif-tab-btn active"><span>Tất cả</span></button>
                            <button type="button" role="tab" data-filter="unread" aria-selected="false" onclick="event.stopPropagation(); if(window.setNavNotifFilter) window.setNavNotifFilter('unread', event);" class="nav-notif-tab-btn"><span>Chưa đọc</span><span id="navNotifUnreadTabCount" class="nav-notif-tab-count is-zero">0</span></button>
                        </div>
                    </div>
                    <div class="nav-notif-list-wrap"><div id="notifListContainer" class="nav-notif-list"></div></div>
                    <div class="nav-notif-footer">
                        <a href="/profile?tab=notifications" onclick="if(window.navigateToProfileTab){window.navigateToProfileTab('notifications', event);}" class="nav-notif-view-all-btn">
                            <span>Xem tất cả thông báo</span>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
                        </a>
                    </div>
                </div>
            `;
        const notificationBell = `
            <div class="relative flex items-center" id="navNotificationBtn" data-notif-mode="auth" style="cursor:pointer; z-index: 60; margin-right: 0px; flex-shrink:0;">
                <button type="button" class="nav-bell-trigger relative" aria-label="Thông báo" aria-expanded="false" title="Thông báo">
                    <svg class="nav-bell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"></path>
                    </svg>
                    <span id="navNotifBadge" class="nav-bell-badge hidden"></span>
                </button>
                ${notifPanelShell}
            </div>
        `;

        // 3. Render Profile Link & Dropdown Menu (Matching Image 1 & Image 2)
        const profileLink = `
            <div id="userNavProfile" class="flex items-center" style="position: relative; z-index: 50; gap: 8px;">
                ${notificationBell}
                <div class="relative group nav-profile-dropdown" style="padding: 0; overflow: visible !important;">
                    <!-- User Bar Trigger: Avatar + Name + Downward Chevron -->
                    <div class="ap-user-bar-trigger flex items-center gap-2.5 px-2 py-1 rounded-full cursor-pointer transition-all duration-200"
                         style="user-select: none;"
                         title="${displayName.replace(/"/g, '&quot;')}"
                         onclick="window.toggleUserNavDropdown(event)">
                        ${avatarHtml}
                        <span class="ap-user-name-wrap" style="display:inline-flex; align-items:center; min-width:0; max-width:168px;">
                            <span class="ap-user-name-text ${nameColorClass}" title="${displayName.replace(/"/g, '&quot;')}" style="font-size: 13.5px; white-space: nowrap; max-width: 126px; overflow: hidden; text-overflow: ellipsis;">
                                ${displayName}
                            </span>
                            ${headerFlairHtml}
                        </span>
                        <svg class="ap-user-chevron-icon" style="width:14px; height:14px; flex-shrink:0; transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), color 0.2s ease; display:block;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                            <path d="m6 9 6 6 6-6"/>
                        </svg>
                    </div>
                    
                    <!-- Dropdown Menu Box -->
                    <div class="ap-user-dropdown-menu" style="position:absolute; right:0; top:calc(100% + 12px); opacity:0; visibility:hidden; transition: opacity 0.2s ease, transform 0.2s ease, visibility 0.2s; z-index:var(--z-dropdown, 10002); transform: scale(0.95) translateY(-6px); transform-origin: top right; width:280px; background:#1e2235; border:1px solid rgba(255,255,255,0.12); border-radius:20px; box-shadow:0 20px 60px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.04); padding:18px 16px 16px 16px; backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px);">
                        
                        <!-- Top Header: Username + Flair + Equipped Title -->
                        <div style="display:flex; align-items:flex-start; gap:8px; padding:0 4px; margin-bottom:14px;">
                            <a href="/profile?tab=account" class="ap-dropdown-identity-block" onclick="window.navigateToProfileTab('account', event)" style="display:flex; flex-direction:column; gap:5px; text-decoration:none; cursor:pointer; flex:1; min-width:0;">
                                <span style="display:inline-flex; align-items:center; min-width:0; max-width:100%;">
                                    <span class="ap-dropdown-user-name ${dropdownNameColorClass}" style="font-size:15.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:162px; display:inline-block;" title="${displayName.replace(/"/g, '&quot;')}">${displayName}</span>
                                    ${dropdownFlairHtml}
                                </span>
                                <span style="display:inline-flex; align-items:center; gap:5px;">${dropdownBadgeHtml}</span>
                            </a>
                            <span class="ap-vip-modern-badge" title="Thành viên VIP" style="display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; cursor:pointer; transition:transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1), filter 0.3s ease;" onmouseover="this.style.transform='scale(1.25) rotate(15deg)';" onmouseout="this.style.transform='scale(1) rotate(0deg)';" onclick="window.navigateToProfileTab('account', event)">
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" style="display:block; filter:drop-shadow(0 2px 8px rgba(129,140,248,0.7));">
                                    <defs>
                                        <linearGradient id="facetNW" x1="12" y1="1.5" x2="10" y2="12" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stop-color="#ffffff"/>
                                            <stop offset="100%" stop-color="#a5b4fc"/>
                                        </linearGradient>
                                        <linearGradient id="facetNE" x1="12" y1="1.5" x2="14" y2="12" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stop-color="#e0e7ff"/>
                                            <stop offset="100%" stop-color="#818cf8"/>
                                        </linearGradient>
                                        <linearGradient id="facetEN" x1="22.5" y1="12" x2="12" y2="9.5" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stop-color="#c084fc"/>
                                        </linearGradient>
                                        <linearGradient id="facetES" x1="22.5" y1="12" x2="14" y2="14.5" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stop-color="#f472b6"/>
                                        </linearGradient>
                                        <linearGradient id="facetSE" x1="12" y1="22.5" x2="14" y2="14.5" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stop-color="#ec4899"/>
                                        </linearGradient>
                                        <linearGradient id="facetSW" x1="12" y1="22.5" x2="9.5" y2="14.5" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stop-color="#7c3aed"/>
                                        </linearGradient>
                                        <linearGradient id="facetWS" x1="1.5" y1="12" x2="9.5" y2="14.5" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stop-color="#38bdf8"/>
                                        </linearGradient>
                                        <linearGradient id="facetWN" x1="1.5" y1="12" x2="10" y2="9.5" gradientUnits="userSpaceOnUse">
                                            <stop offset="0%" stop-color="#67e8f9"/>
                                        </linearGradient>
                                    </defs>
                                    <polygon points="12,1.5 9.5,9.5 12,12" fill="url(#facetNW)"/>
                                    <polygon points="12,1.5 14.5,9.5 12,12" fill="url(#facetNE)"/>
                                    <polygon points="22.5,12 14.5,9.5 12,12" fill="url(#facetEN)"/>
                                    <polygon points="22.5,12 14.5,14.5 12,12" fill="url(#facetES)"/>
                                    <polygon points="12,22.5 14.5,14.5 12,12" fill="url(#facetSE)"/>
                                    <polygon points="12,22.5 9.5,14.5 12,12" fill="url(#facetSW)"/>
                                    <polygon points="1.5,12 9.5,14.5 12,12" fill="url(#facetWS)"/>
                                    <polygon points="1.5,12 9.5,9.5 12,12" fill="url(#facetWN)"/>
                                    <polygon points="12,8.5 13.8,12 12,15.5 10.2,12" fill="#ffffff" opacity="0.9"/>
                                </svg>
                            </span>
                            <button type="button" class="ap-user-menu-close" onclick="window.toggleUserNavDropdown(event, false)" title="Đóng menu" style="margin-left:auto; width:28px; height:28px; border-radius:9px; background:rgba(255,255,255,0.08); border:1px solid rgba(255,255,255,0.06); display:flex; align-items:center; justify-content:center; cursor:pointer; color:rgba(255,255,255,0.7); transition:all 0.2s ease;">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                            </button>
                        </div>


                        <!-- Menu Items (Synchronized 100% with Profile Tabs — 2026 Jewel-Tone Studio Tiles) -->
                        <div class="ap-dm-list">
                            <!-- 1. Thông tin cá nhân -->
                            <a href="/profile?tab=account" class="ap-dm-item" onclick="window.navigateToProfileTab('account', event)">
                                <span class="ap-dm-ico ap-dm-t-account">
                                    <svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/></svg>
                                </span>
                                <span class="ap-dm-label">Thông tin cá nhân</span>
                            </a>

                            <!-- 2. Cửa hàng -->
                            <a href="/profile?tab=shop" class="ap-dm-item" onclick="window.navigateToProfileTab('shop', event)">
                                <span class="ap-dm-ico ap-dm-t-shop">
                                    <svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/></svg>
                                </span>
                                <span class="ap-dm-label">Cửa hàng</span>
                            </a>

                            <!-- 3. Yêu thích -->
                            <a href="/profile?tab=favorites" class="ap-dm-item" onclick="window.navigateToProfileTab('favorites', event)">
                                <span class="ap-dm-ico ap-dm-t-favorites">
                                    <svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg>
                                </span>
                                <span class="ap-dm-label">Yêu thích</span>
                            </a>

                            <!-- 4. Lịch sử xem -->
                            <a href="/profile?tab=history" class="ap-dm-item" onclick="window.navigateToProfileTab('history', event)">
                                <span class="ap-dm-ico ap-dm-t-history">
                                    <svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                                </span>
                                <span class="ap-dm-label">Lịch sử xem</span>
                            </a>

                            <!-- 5. Danh sách phát -->
                            <a href="/profile?tab=watchlist" class="ap-dm-item" onclick="window.navigateToProfileTab('watchlist', event)">
                                <span class="ap-dm-ico ap-dm-t-watchlist">
                                    <svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 10h16M4 14h10M4 18h7"/></svg>
                                </span>
                                <span class="ap-dm-label">Danh sách phát</span>
                            </a>

                            <!-- 6. Lịch chiếu rạp -->
                            <a href="/profile?tab=cinema" class="ap-dm-item" onclick="window.navigateToProfileTab('cinema', event)">
                                <span class="ap-dm-ico ap-dm-t-cinema">
                                    <svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="m2 7 4.41-4.41A2 2 0 017.83 2h8.34a2 2 0 011.42.59L22 7M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8M15 22v-4a2 2 0 00-2-2h-2a2 2 0 00-2 2v4M2 7h20"/></svg>
                                </span>
                                <span class="ap-dm-label">Lịch chiếu rạp</span>
                            </a>

                            <!-- 7. Thành tựu -->
                            <a href="/profile?tab=achievements" class="ap-dm-item" onclick="window.navigateToProfileTab('achievements', event)">
                                <span class="ap-dm-ico ap-dm-t-achievements">
                                    <svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z"/></svg>
                                </span>
                                <span class="ap-dm-label">Thành tựu</span>
                            </a>

                            <!-- 8. Cài đặt tiện ích -->
                            <a href="/profile?tab=settings" class="ap-dm-item" onclick="window.navigateToProfileTab('settings', event)">
                                <span class="ap-dm-ico ap-dm-t-settings">
                                    <svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
                                </span>
                                <span class="ap-dm-label">Cài đặt tiện ích</span>
                            </a>
                        </div>

                        <!-- Thoát -->
                        <div class="ap-dm-logout-wrap">
                            <button type="button" class="ap-dm-logout" onclick="if(window.doLogout){window.doLogout();}else if(window.authService){window.authService.logout();}else{localStorage.clear();window.location.href='/';}">
                                <span class="ap-dm-ico ap-dm-t-logout">
                                    <svg fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/></svg>
                                </span>
                                <span class="ap-dm-logout-label">Thoát</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // 4. In-place DOM update across all userNavProfile instances if user is already rendered to avoid destroying hover/open states and eliminate flicker
        const existingNavs = document.querySelectorAll('#userNavProfile');
        if (existingNavs.length > 0 && Array.from(existingNavs).every(nav => String(nav.dataset.userId || '') === String(userId || '') && nav.querySelector('.ap-dm-ico') && nav.querySelector('.nav-notif-tabs'))) {
            const safeAttrTitle = displayName.replace(/"/g, '&quot;');
            const dropIdentityHtml = `
                <span style="display:inline-flex; align-items:center; min-width:0; max-width:100%;">
                    <span class="ap-dropdown-user-name ${dropdownNameColorClass}" style="font-size:15.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:162px; display:inline-block;" title="${safeAttrTitle}">${displayName}</span>
                    ${dropdownFlairHtml}
                </span>
                <span style="display:inline-flex; align-items:center; gap:5px;">${dropdownBadgeHtml}</span>
            `;
            existingNavs.forEach(nav => {
                const triggerEl = nav.querySelector('.ap-user-bar-trigger');
                if (triggerEl) {
                    triggerEl.title = displayName;
                    triggerEl.innerHTML = `
                        ${avatarHtml}
                        <span class="ap-user-name-wrap" style="display:inline-flex; align-items:center; min-width:0; max-width:168px;">
                            <span class="ap-user-name-text ${nameColorClass}" title="${safeAttrTitle}" style="font-size: 13.5px; white-space: nowrap; max-width: 126px; overflow: hidden; text-overflow: ellipsis;">
                                ${displayName}
                            </span>
                            ${headerFlairHtml}
                        </span>
                        <svg class="ap-user-chevron-icon" style="width:14px; height:14px; flex-shrink:0; transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), color 0.2s ease; display:block;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                            <path d="m6 9 6 6 6-6"/>
                        </svg>
                    `;
                }
                const identityBlock = nav.querySelector('.ap-dropdown-identity-block');
                if (identityBlock) {
                    identityBlock.innerHTML = dropIdentityHtml;
                } else {
                    const dropNameEl = nav.querySelector('.ap-dropdown-user-name');
                    if (dropNameEl && dropNameEl.parentElement) {
                        const a = document.createElement('a');
                        a.href = '/profile?tab=account';
                        a.className = 'ap-dropdown-identity-block';
                        a.setAttribute('onclick', "window.navigateToProfileTab('account', event)");
                        a.style.cssText = 'display:flex; flex-direction:column; gap:5px; text-decoration:none; cursor:pointer; flex:1; min-width:0;';
                        a.innerHTML = dropIdentityHtml;
                        dropNameEl.replaceWith(a);
                    }
                }
            });
            if (typeof window.rebuildBottomNav === 'function') {
                try { window.rebuildBottomNav(); } catch (e) { }
            }
            if (typeof window.updateMobileMenuUser === 'function') {
                try { window.updateMobileMenuUser(); } catch (e) { }
            }

            // Sync notification bell listener & outside click guard even on in-place update
            const notifBtn = document.getElementById('navNotificationBtn');
            if (notifBtn) {
                notifBtn.onclick = function (e) {
                    if (typeof window.toggleNavNotifPanel === 'function') {
                        window.toggleNavNotifPanel(e);
                    }
                };
            }

            if (!document._apUserClickGuard) {
                document._apUserClickGuard = true;
                const handleOutside = function (e) {
                    if (!e.target.closest('#navNotificationBtn')) {
                        if (window.APHeaderBellNotif) {
                            window.APHeaderBellNotif.setPanelOpen(false);
                        } else {
                            const panel = document.getElementById('navNotifPanel');
                            if (panel && (panel.classList.contains('is-open') || panel.classList.contains('opacity-100'))) {
                                panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                                panel.classList.remove('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0', 'translate-y-4');
                            }
                        }
                    }
                    if (!e.target.closest('.nav-profile-dropdown')) {
                        document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(el => {
                            el.classList.remove('is-open');
                            el.classList.add('is-closing');
                            setTimeout(() => el.classList.remove('is-closing'), 300);
                        });
                    }
                };
                document.addEventListener('click', handleOutside);
                document.addEventListener('touchend', handleOutside, { passive: true });
            }

            if (typeof window.renderNotifications === 'function') {
                try { window.renderNotifications(); } catch(e) {}
            }
            if (typeof updateNotifBadge === 'function') {
                try { updateNotifBadge(); } catch(e) {}
            }
            if (typeof syncNotifications === 'function') {
                setTimeout(() => { try { syncNotifications(false); } catch(e) {} }, 250);
            }
            return;
        }

        // 5. Clean up any duplicated profile dropdowns in header outside container (NEVER remove bottom-nav)
        document.querySelectorAll('header .nav-profile-dropdown, #sofa-header .nav-profile-dropdown').forEach(el => {
            if (!el.closest('#authContainer') && !el.closest('#bottom-nav-dock') && el.id !== 'bn-tab-account') {
                el.remove();
            }
        });

        // 6. Update all container elements
        const containers = document.querySelectorAll('#authContainer');
        containers.forEach(container => {
            container.style.setProperty('overflow', 'visible', 'important');
            container.innerHTML = '';
            container.insertAdjacentHTML('afterbegin', profileLink);
            const renderedNav = container.querySelector('#userNavProfile');
            if (renderedNav) renderedNav.dataset.userId = userId;
        });

        // Universal Navigation Handler for Profile Tabs (Keeps within Standalone PWA & handles in-page tabs)
        if (typeof window.navigateToProfileTab !== 'function') {
            window.navigateToProfileTab = function(tabName, event) {
                if (event) {
                    if (typeof event.preventDefault === 'function') event.preventDefault();
                    if (typeof event.stopPropagation === 'function') event.stopPropagation();
                }
                if (typeof window.toggleUserNavDropdown === 'function') {
                    window.toggleUserNavDropdown(null, false);
                } else {
                    document.querySelectorAll('.nav-profile-dropdown').forEach(function(el) {
                        el.classList.remove('is-open');
                    });
                    document.querySelectorAll('.ap-user-dropdown-menu').forEach(function(m) {
                        m.style.opacity = '0';
                        m.style.visibility = 'hidden';
                    });
                }
                var targetTab = tabName || 'account';
                var targetUrl = '/profile?tab=' + encodeURIComponent(targetTab);

                if (window.location.pathname.startsWith('/profile')) {
                    if (typeof window.switchTab === 'function') {
                        window.switchTab(targetTab);
                    } else if (typeof window.switchProfileTab === 'function') {
                        window.switchProfileTab(targetTab);
                    } else if (typeof switchTab === 'function') {
                        switchTab(targetTab);
                    }
                    try {
                        window.history.replaceState(null, '', targetUrl);
                    } catch (e) { }
                } else {
                    window.location.href = targetUrl;
                }
            };
        }

        // Ensure window.toggleUserNavDropdown is universally available
        if (typeof window.toggleUserNavDropdown !== 'function') {
            window.toggleUserNavDropdown = function(e, forceState) {
                if (e) {
                    if (typeof e.preventDefault === 'function') e.preventDefault();
                    if (typeof e.stopPropagation === 'function') e.stopPropagation();
                }
                const dropdowns = document.querySelectorAll('.nav-profile-dropdown');
                if (!dropdowns.length) return;

                dropdowns.forEach(function(dropdown) {
                    const isOpen = dropdown.classList.contains('is-open');
                    const nextState = (typeof forceState === 'boolean') ? forceState : !isOpen;

                    if (nextState) {
                        document.querySelectorAll('.sofa-logo-box.is-open').forEach(b => b.classList.remove('is-open'));
                        if (window.APHeaderBellNotif) {
                            window.APHeaderBellNotif.setPanelOpen(false);
                        } else {
                            const panel = document.getElementById('navNotifPanel');
                            if (panel && (panel.classList.contains('is-open') || panel.classList.contains('opacity-100'))) {
                                panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                                panel.classList.remove('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0');
                            }
                        }
                        dropdown.classList.remove('is-closing');
                        dropdown.classList.add('is-open');
                    } else {
                        dropdown.classList.remove('is-open');
                        dropdown.classList.add('is-closing');
                        setTimeout(function() {
                            dropdown.classList.remove('is-closing');
                        }, 300);
                    }
                });
            };
        }

        // Inject global dropdown style if not present
        if (!document.getElementById('ap-user-dropdown-bridge-style')) {
            const style = document.createElement('style');
            style.id = 'ap-user-dropdown-bridge-style';
            style.textContent = `
                .nav-profile-dropdown { position: relative; }
                .nav-profile-dropdown.is-open .ap-user-chevron-icon {
                    transform: rotate(180deg) !important;
                    color: #fcd576 !important;
                    stroke: #fcd576 !important;
                }
                .nav-profile-dropdown.is-open .ap-user-dropdown-menu {
                    opacity: 1 !important;
                    visibility: visible !important;
                    transform: scale(1) translateY(0) !important;
                    pointer-events: auto !important;
                    transition: opacity 0.18s ease 0s, transform 0.18s ease 0s, visibility 0s linear 0s !important;
                }
                .nav-profile-dropdown:not(.is-open) .ap-user-dropdown-menu {
                    opacity: 0 !important;
                    visibility: hidden !important;
                    transform: scale(0.95) translateY(-6px) !important;
                    pointer-events: none !important;
                    transition: opacity 0.18s ease 0.14s, transform 0.18s ease 0.14s, visibility 0s linear 0.32s !important;
                }
                .nav-profile-dropdown.is-closing .ap-user-dropdown-menu {
                    opacity: 0 !important;
                    visibility: hidden !important;
                    transform: scale(0.95) translateY(-6px) !important;
                    pointer-events: none !important;
                    transition: opacity 0.14s ease 0s, transform 0.14s ease 0s, visibility 0s linear 0.14s !important;
                }
                .nav-profile-dropdown:not(.is-open) .ap-user-chevron-icon,
                .nav-profile-dropdown.is-closing .ap-user-chevron-icon {
                    transform: rotate(0deg) !important;
                }
                .ap-user-dropdown-menu::before {
                    content: '';
                    position: absolute;
                    top: -22px;
                    left: -12px;
                    right: -12px;
                    height: 24px;
                    background: transparent;
                    pointer-events: inherit;
                }
                @media (min-width: 1025px) and (hover: hover) and (pointer: fine) {
                    .nav-profile-dropdown:not(.is-closing):hover::after {
                        content: '';
                        position: absolute;
                        top: 100%;
                        left: -28px;
                        right: -8px;
                        height: 22px;
                        background: transparent;
                        z-index: 999998;
                    }
                    .nav-profile-dropdown:not(.is-closing):hover .ap-user-chevron-icon {
                        transform: rotate(180deg) !important;
                        color: #fcd576 !important;
                        stroke: #fcd576 !important;
                    }
                    .nav-profile-dropdown:not(.is-closing):hover .ap-user-dropdown-menu {
                        opacity: 1 !important;
                        visibility: visible !important;
                        transform: scale(1) translateY(0) !important;
                        pointer-events: auto !important;
                        transition: opacity 0.18s ease 0s, transform 0.18s ease 0s, visibility 0s linear 0s !important;
                    }
                }
            `;
            document.head.appendChild(style);
        }

        // Sync bottom navigation dock so account tab is always present and active
        if (typeof window.rebuildBottomNav === 'function') {
            try { window.rebuildBottomNav(); } catch (e) { }
        }

        // 7. Sync notification bell click listener
        const notifBtn = document.getElementById('navNotificationBtn');
        if (notifBtn) {
            notifBtn.onclick = function (e) {
                if (typeof window.toggleNavNotifPanel === 'function') {
                    window.toggleNavNotifPanel(e);
                }
            };
        }

        // Close dropdown / notif when clicking outside
        if (!document._apUserClickGuard) {
            document._apUserClickGuard = true;
            const handleOutside = function (e) {
                if (!e.target.closest('#navNotificationBtn')) {
                    if (window.APHeaderBellNotif) {
                        window.APHeaderBellNotif.setPanelOpen(false);
                    } else {
                        const panel = document.getElementById('navNotifPanel');
                        if (panel && (panel.classList.contains('is-open') || panel.classList.contains('opacity-100'))) {
                            panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                            panel.classList.remove('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0', 'translate-y-4');
                        }
                    }
                }
                if (!e.target.closest('.nav-profile-dropdown')) {
                    document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(el => {
                        el.classList.remove('is-open');
                        el.classList.add('is-closing');
                        setTimeout(() => el.classList.remove('is-closing'), 300);
                    });
                }
            };
            document.addEventListener('click', handleOutside);
            document.addEventListener('touchend', handleOutside, { passive: true });
        }

        // 8. Render & sync notifications
        if (typeof window.renderNotifications === 'function') {
            try { window.renderNotifications(); } catch(e) {}
        }
        if (typeof updateNotifBadge === 'function') {
            try { updateNotifBadge(); } catch(e) {}
        }
        if (typeof syncNotifications === 'function') {
            setTimeout(() => { try { syncNotifications(false); } catch(e) {} }, 250);
        }
    } else {
        // CHƯA ĐĂNG NHẬP (GUEST MODE): Render Interactive Guest Notification Bell + Login Button
        window.__apNotifMode = 'guest';
        const bellApi = window.APHeaderBellNotif;
        const guestList = bellApi ? bellApi.buildGuestNotifications() : [];
        const guestUnread = guestList.filter(n => !n.isRead && !n.read).length;
        const guestBadgeHtml = guestUnread > 0
            ? `<span id="navNotifBadge" class="nav-bell-badge" style="display:inline-flex;">${guestUnread > 99 ? '99+' : guestUnread}</span>`
            : `<span id="navNotifBadge" class="nav-bell-badge hidden" style="display:none;"></span>`;
        const guestPanelHtml = bellApi
            ? bellApi.renderPanelShellHtml(guestList, window._navNotifFilter || 'all', { mode: 'guest', expandedMap: window._apGuestExpandedNotifIds })
            : '';
        const guestHeaderHtml = `
            <div id="navNotificationWrapper" class="nav-notif-wrapper" style="display: inline-flex; align-items: center; flex-shrink: 0;">
                <div class="relative flex items-center" id="navNotificationBtn" data-notif-mode="guest" onclick="if(window.toggleNavNotifPanel){window.toggleNavNotifPanel(event);}" style="cursor:pointer; z-index: 60; margin-right: 0px; flex-shrink:0;">
                    <button type="button" class="nav-bell-trigger relative" aria-label="Thông báo" aria-expanded="false" title="Thông báo">
                        <svg class="nav-bell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"></path>
                        </svg>
                        ${guestBadgeHtml}
                    </button>
                    ${guestPanelHtml}
                </div>
            </div>
            <a href="/profile"
               onclick="if(window.showAuthModal){event.preventDefault();event.stopImmediatePropagation();window.showAuthModal('login');return false;}"
               class="sofa-login-rect-btn">Đăng nhập</a>
        `;
        const containers = document.querySelectorAll('#authContainer');
        containers.forEach(container => {
            container.style.setProperty('overflow', 'visible', 'important');
            const hasInteractiveGuestBell = Boolean(
                container.querySelector('#navNotificationWrapper') &&
                container.querySelector('#navNotificationBtn[data-notif-mode="guest"]') &&
                container.querySelector('#navNotifPanel[data-mode="guest"]') &&
                container.querySelector('.sofa-login-rect-btn')
            );
            if (!hasInteractiveGuestBell) {
                container.innerHTML = guestHeaderHtml;
            }
        });
        const guestBellBtn = document.getElementById('navNotificationBtn');
        if (guestBellBtn) {
            guestBellBtn.onclick = function (e) {
                if (typeof window.toggleNavNotifPanel === 'function') {
                    window.toggleNavNotifPanel(e);
                }
            };
        }
        if (typeof window.renderGuestNotifications === 'function') {
            try { window.renderGuestNotifications(); } catch (e) { }
        }
        if (typeof window.syncGuestNotifications === 'function') {
            try { window.syncGuestNotifications(false); } catch (e) { }
        }
    }
}

// Khởi chạy ngay lập tức nếu DOM đã sẵn sàng (zero redundant 100ms rebuild flash)
if (document.readyState !== 'loading') {
    updateUserUI();
} else {
    document.addEventListener('DOMContentLoaded', updateUserUI, { once: true });
}

window.addEventListener('auth:logout', function () {
    window._notifAuthStopped = false;
    window._lastNotifFetchTs = 0;
    window._pendingForceNotifSync = false;
    window.__apNotifMode = 'guest';
    window._navNotifFilter = 'all';
    updateUserUI();
    if (typeof window.syncGuestNotifications === 'function') {
        try { window.syncGuestNotifications(true); } catch (e) { }
    }
});
window.addEventListener('auth:login', function () {
    window._notifAuthStopped = false;
    window._lastNotifFetchTs = 0;
    window.__apNotifMode = 'auth';
    window._navNotifFilter = 'all';
    updateUserUI();
    if (typeof window.syncNotifications === 'function') {
        try { window.syncNotifications(true); } catch (e) { }
    }
});
window.addEventListener('auth:tokenRefreshed', function () {
    window._notifAuthStopped = false;
    window._lastNotifFetchTs = 0;
    if (_isCurrentClientLoggedIn()) {
        window.__apNotifMode = 'auth';
        if (typeof window.syncNotifications === 'function') {
            try { window.syncNotifications(true); } catch (e) { }
        }
    }
});

window.addEventListener('ap:user-updated', function (e) {
    updateUserUI();
});
window.addEventListener('auth:profileUpdated', function (e) {
    updateUserUI();
});
window.addEventListener('auth:profileSynced', function (e) {
    updateUserUI();
});
window.addEventListener('storage', function (e) {
    if (e.key === 'cinestream_user' || e.key === 'user_avatar' || (e.key && e.key.startsWith('avatar_'))) {
        updateUserUI();
    }
    if (e.key === 'cinestream_token' || e.key === 'cinestream_refresh_token') {
        window._notifAuthStopped = false;
        window._lastNotifFetchTs = 0;
        updateUserUI();
        if (_isCurrentClientLoggedIn() && typeof window.syncNotifications === 'function') {
            try { window.syncNotifications(true); } catch (_) { }
        } else if (!_isCurrentClientLoggedIn() && typeof window.syncGuestNotifications === 'function') {
            try { window.syncGuestNotifications(true); } catch (_) { }
        }
        return;
    }
    if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn() && (e.key === 'ap_guest_read_notifs' || e.key === 'ap_guest_deleted_notifs')) {
        if (typeof window.renderGuestNotifications === 'function') window.renderGuestNotifications();
        return;
    }
    if (_isCurrentClientLoggedIn() && (e.key === 'cinestream_notifications' || (e.key && (e.key.startsWith('ap_notifs_') || e.key.startsWith('ap_deleted_notifs_'))))) {
        renderNotifications();
        updateNotifBadge();
    }
});

window.addEventListener('ap:notifications-updated', function () {
    if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn()) {
        if (typeof window.renderGuestNotifications === 'function') window.renderGuestNotifications();
        return;
    }
    renderNotifications();
    updateNotifBadge();
});

if (!window._apNotifVisibilityBound) {
    window._apNotifVisibilityBound = true;
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) return;
        const now = Date.now();
        if (now - (window._apLastVisibilityNotifSyncTs || 0) < 8000) return;
        window._apLastVisibilityNotifSyncTs = now;
        if (_isCurrentClientLoggedIn()) {
            if (typeof window.syncNotifications === 'function') {
                try { window.syncNotifications(true); } catch (_) { }
            }
        } else {
            if (typeof window.syncGuestNotifications === 'function') {
                try { window.syncGuestNotifications(true); } catch (_) { }
            }
        }
    });
    window.addEventListener('pageshow', function (e) {
        if (!e || !e.persisted) return;
        window._apLastVisibilityNotifSyncTs = Date.now();
        if (_isCurrentClientLoggedIn()) {
            if (typeof window.syncNotifications === 'function') {
                try { window.syncNotifications(true); } catch (_) { }
            }
        } else {
            if (typeof window.syncGuestNotifications === 'function') {
                try { window.syncGuestNotifications(true); } catch (_) { }
            }
        }
    });
    window.addEventListener('online', function () {
        window._apLastVisibilityNotifSyncTs = Date.now();
        if (_isCurrentClientLoggedIn()) {
            if (typeof window.syncNotifications === 'function') {
                try { window.syncNotifications(true); } catch (_) { }
            }
        } else {
            if (typeof window.syncGuestNotifications === 'function') {
                try { window.syncGuestNotifications(true); } catch (_) { }
            }
        }
    });
}

// Export để các script khác gọi sau khi login/logout
window.updateUserUI = updateUserUI;

// ── PREMIUM NOTIFICATION & HEADER UI CSS (Toast styles live in /css/toast-system.css) ──
(function injectToastCSS() {
    if (document.getElementById('ap-global-toast-css')) return;
    const s = document.createElement('style');
    s.id = 'ap-global-toast-css';
    s.textContent = `
        /* Notification Bell & Panel */
        .notif-bell-shake { animation: bell-shake 0.5s ease-in-out infinite; }
        @keyframes bell-shake {
            0%, 100% { transform: rotate(0); }
            20%, 60% { transform: rotate(15deg); }
            40%, 80% { transform: rotate(-15deg); }
        }
        
        .notif-item {
            padding: 18px 24px;
            border-bottom: 1px solid rgba(255,255,255,0.03);
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
            cursor: pointer;
            position: relative;
            background: transparent;
        }
        .notif-item:hover { 
            background: linear-gradient(90deg, rgba(232,185,79,0.04), transparent);
            transform: translateX(4px);
        }
        .notif-item.unread { 
            background: rgba(232,185,79,0.02);
        }
        .notif-item.unread::after {
            content: '';
            position: absolute;
            left: 0; top: 0; bottom: 0;
            width: 3px;
            background: #e8b94f;
            box-shadow: 0 0 10px rgba(232,185,79,0.4);
        }
        .notif-item.unread::before {
            content: '';
            position: absolute;
            right: 20px; top: 22px;
            width: 6px; height: 6px;
            background: #e8b94f;
            border-radius: 50%;
            box-shadow: 0 0 8px #e8b94f;
        }
        
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 10px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.2); }

        /* Fallback Confirm Modal Style (Primary UI lives in header-shell.css #ap-confirm-overlay) */
        .ap-confirm-overlay {
            position: fixed; inset: 0; z-index: var(--z-confirm, 25000);
            background: rgba(5, 7, 14, 0.78);
            display: flex; align-items: center; justify-content: center; padding: 20px;
            animation: fadeIn 0.2s ease;
        }
        .ap-confirm-box {
            background: #16161e; border: 1px solid rgba(255,255,255,0.1);
            border-radius: 20px; width: 100%; max-width: 400px; padding: 24px;
            box-shadow: 0 24px 60px rgba(0,0,0,0.65);
            transform: scale(0.95); animation: modalIn 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes modalIn { to { transform: scale(1); } }

        /* ── User Header Dropdown & Trigger Styling (Matching Image 1 & Image 2) ── */
        #authContainer {
            display: inline-flex !important;
            align-items: center !important;
            flex-shrink: 0 !important;
            min-width: max-content !important;
        }
        #userNavProfile {
            display: inline-flex !important;
            align-items: center !important;
            flex-shrink: 0 !important;
            min-width: max-content !important;
        }
        .nav-profile-dropdown {
            display: inline-flex !important;
            align-items: center !important;
        }
        .ap-user-bar-trigger {
            display: inline-flex !important;
            align-items: center !important;
            gap: 7px !important;
            height: 40px !important;
            min-height: 40px !important;
            max-height: 40px !important;
            box-sizing: border-box !important;
            padding: 0 11px 0 3px !important;
            border-radius: 9999px !important;
            background: transparent !important;
            flex-shrink: 0 !important;
            white-space: nowrap !important;
            transition: all 0.2s ease !important;
        }
        .ap-user-bar-trigger .user-avatar-frame-wrap,
        .ap-user-bar-trigger .shop-frame-wrap,
        .ap-user-bar-trigger .ap-user-avatar-badge {
            width: 32px !important;
            height: 32px !important;
            min-width: 32px !important;
            min-height: 32px !important;
        }
        .ap-user-bar-trigger:hover,
        .nav-profile-dropdown.is-open .ap-user-bar-trigger {
            background: rgba(255, 255, 255, 0.08) !important;
        }
        .ap-user-name-text {
            color: #ffffff !important;
            font-size: 13.5px !important;
            font-weight: 500 !important;
            font-family: inherit !important;
            white-space: nowrap !important;
            max-width: 130px !important;
            overflow: hidden !important;
            text-overflow: ellipsis !important;
            display: inline-block !important;
            vertical-align: middle !important;
            flex-shrink: 1 !important;
            cursor: pointer !important;
        }
        @media (max-width: 1280px) {
            .ap-user-name-text {
                max-width: 100px !important;
            }
        }
        @media (max-width: 1024px) {
            .ap-user-name-text {
                max-width: 80px !important;
            }
        }
        /* ── MOBILE: Ẩn tên user, avatar 40px cân bằng với icon tìm kiếm & chuông + bọc nửa viên thuốc nối vào avatar ── */
        @media (max-width: 768px) {
            #userNavProfile {
                gap: 8px !important;
            }
            .ap-user-bar-trigger .ap-user-name-wrap,
            .ap-user-bar-trigger .ap-user-name-text,
            span.ap-user-name-text {
                display: none !important;
            }
            .ap-user-bar-trigger .user-avatar-frame-wrap,
            .ap-user-bar-trigger .shop-frame-wrap,
            .ap-user-bar-trigger .ap-user-avatar-badge {
                width: 40px !important;
                height: 40px !important;
                min-width: 40px !important;
                min-height: 40px !important;
                position: relative !important;
                z-index: 2 !important;
            }
            .ap-user-bar-trigger .ap-user-chevron-icon,
            .ap-user-chevron-icon {
                position: relative !important;
                z-index: 2 !important;
                display: block !important;
                width: 13px !important;
                height: 13px !important;
                margin-left: 0 !important;
                margin-right: 0 !important;
                flex-shrink: 0 !important;
            }
            .ap-user-bar-trigger {
                position: relative !important;
                display: inline-flex !important;
                align-items: center !important;
                height: 40px !important;
                min-height: 40px !important;
                max-height: 40px !important;
                box-sizing: border-box !important;
                padding: 0 9px 0 0 !important;
                gap: 5px !important;
                background: transparent !important;
                border: none !important;
                outline: none !important;
                box-shadow: none !important;
                border-radius: 0 !important;
            }
        }
        .ap-user-chevron-icon {
            fill: none !important;
            transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), color 0.2s ease, stroke 0.2s ease !important;
        }
        .ap-user-bar-trigger:hover .ap-user-chevron-icon,
        .nav-profile-dropdown.is-open .ap-user-chevron-icon,
        .nav-profile-dropdown:hover .ap-user-chevron-icon {
            transform: rotate(180deg) !important;
            color: #fcd576 !important;
            stroke: #fcd576 !important;
        }

        .nav-profile-dropdown.is-open .ap-user-dropdown-menu {
            opacity: 1 !important;
            visibility: visible !important;
            transform: scale(1) translateY(0) !important;
        }

        .ap-menu-item-pill {
            background: rgba(255, 255, 255, 0.07) !important;
            border: 1px solid rgba(255, 255, 255, 0.05) !important;
            border-radius: 18px !important;
            color: rgba(255, 255, 255, 0.88) !important;
            transition: all 0.2s ease !important;
        }

        .ap-menu-item-pill:hover {
            background: rgba(255, 255, 255, 0.15) !important;
            border-color: rgba(255, 255, 255, 0.15) !important;
            color: #ffffff !important;
            transform: translateX(3px) !important;
        }

        .ap-menu-logout-btn:hover {
            opacity: 0.9 !important;
            transform: translateX(3px) !important;
        }

        @media (max-width: 1024px) {
            .ap-user-dropdown-menu {
                position: fixed !important;
                top: calc(70px + env(safe-area-inset-top, 0px)) !important;
                right: 12px !important;
                width: calc(100vw - 24px) !important;
                max-width: 320px !important;
                max-height: calc(100dvh - 88px - env(safe-area-inset-top, 0px)) !important;
                overflow-y: auto !important;
                overscroll-behavior: contain !important;
                backdrop-filter: none !important;
                -webkit-backdrop-filter: none !important;
            }
        }

        /* ── MOBILE: Ẩn chữ "Đăng Nhập", chỉ hiện icon → tiết kiệm diện tích ── */
        @media (max-width: 768px) {
            .auth-btn-text {
                display: none !important;
            }
            .nav-auth-btn {
                display: inline-flex !important;
                align-items: center !important;
                justify-content: center !important;
                padding: 0 !important;
                width: 40px !important;
                height: 40px !important;
                min-width: unset !important;
                gap: 0 !important;
                position: relative !important;
                background: transparent !important;
                border: 1px solid rgba(255, 255, 255, 0.15) !important;
                border-radius: 50% !important;
                backdrop-filter: blur(8px) !important;
                box-shadow: none !important;
                box-sizing: border-box !important;
            }
            .nav-auth-btn .material-icons-round,
            .nav-auth-btn dotlottie-player {
                position: absolute !important;
                top: 50% !important;
                left: 50% !important;
                transform: translate(-50%, -50%) scale(1.85) !important;
                margin: 0 !important;
            }
            .nav-auth-btn .material-icons-round {
                font-size: 1.25rem !important;
                line-height: 1 !important;
                color: #eab308 !important;
            }
        }
    `;
    document.head.appendChild(s);
})();

// Delegate global toast helpers to unified toast-system.js without overriding it
if (typeof window.showMessage !== 'function') {
    window.showMessage = function (message, type = 'info', duration = 4000) {
        if (typeof window.showToast === 'function') {
            return window.showToast(message, type, duration);
        }
    };
}

if (typeof window.showCoinChange !== 'function') {
    window.showCoinChange = function (amount, reason = 'Giao dịch thành công') {
        if (typeof window.showToast === 'function') {
            return window.showToast(reason, {
                type: 'coin',
                title: 'Biến động Xu',
                duration: 5200,
                coinDiff: Number(amount) || 0
            });
        }
    };
}

window.showConfirm = function (title, message, extra) {
    if (typeof window.APConfirm === 'function') {
        return window.APConfirm(title, message, extra);
    }
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'ap-confirm-overlay';
        const box = document.createElement('div');
        box.className = 'ap-confirm-box';
        const h3 = document.createElement('h3');
        h3.style.cssText = 'font-size:18px;font-weight:800;color:#fff;margin:0 0 10px;';
        h3.textContent = String(title || 'Xác nhận');
        const p = document.createElement('p');
        p.style.cssText = 'font-size:14px;color:rgba(255,255,255,0.7);line-height:1.55;margin:0 0 20px;';
        p.textContent = String(message || '');
        const actions = document.createElement('div');
        actions.style.cssText = 'display:flex;gap:10px;';
        const btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.textContent = 'Hủy';
        btnCancel.style.cssText = 'flex:1;min-height:44px;padding:10px;background:rgba(255,255,255,0.08);border:none;border-radius:12px;color:#fff;font-weight:700;cursor:pointer;';
        const btnOk = document.createElement('button');
        btnOk.type = 'button';
        btnOk.textContent = 'Xác nhận';
        btnOk.style.cssText = 'flex:1;min-height:44px;padding:10px;background:#eab308;border:none;border-radius:12px;color:#000;font-weight:800;cursor:pointer;';
        actions.append(btnCancel, btnOk);
        box.append(h3, p, actions);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        const done = (val) => { overlay.remove(); resolve(val); };
        btnCancel.onclick = () => done(false);
        btnOk.onclick = () => done(true);
        overlay.onclick = (e) => { if (e.target === overlay) done(false); };
    });
};

// ── NOTIFICATION SERVICE (PERSISTENT & CLOUD-SYNCED) ──────────────
(function ensureAPHeaderBellNotif() {
    if (window.APHeaderBellNotif) return;

    function escHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeType(rawType) {
        const t = String(rawType || 'system').trim().toLowerCase();
        if (t === 'tv_app') return 'tv_app';
        if (t === 'app_update') return 'app_update';
        if (t === 'vip' || t === 'promotion') return 'vip';
        if (t === 'movie') return 'movie';
        if (t === 'community' || t === 'telegram') return 'community';
        if (t === 'shop' || t === 'purchase') return 'shop';
        if (t === 'coin' || t === 'reward' || t === 'success') return 'coin';
        return 'system';
    }

    const TYPE_META = {
        system: {
            badge: 'Hệ thống',
            icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9.5 12l1.8 1.8 3.5-3.6"/></svg>'
        },
        tv_app: {
            badge: 'App Smart TV',
            icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="13.5" rx="2.5"/><path d="M8 21h8M12 17.5V21"/></svg>'
        },
        app_update: {
            badge: 'Bản cập nhật',
            icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/><path d="M19 3v3M20.5 4.5h-3"/></svg>'
        },
        vip: {
            badge: 'Ưu đãi VIP',
            icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5l4.2 4.3L12 5.5l4.8 6.3L21 7.5l-1.6 9.8a1.5 1.5 0 0 1-1.48 1.2H6.08A1.5 1.5 0 0 1 4.6 17.3L3 7.5z"/></svg>'
        },
        movie: {
            badge: 'Phim mới',
            icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="M7 4v16M17 4v16M2.5 9.5H7M2.5 14.5H7M17 9.5h4.5M17 14.5h4.5"/></svg>'
        },
        community: {
            badge: 'Cộng đồng',
            icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.665 3.717l-17.73 6.837c-1.21.486-1.203 1.161-.222 1.462l4.552 1.42 10.532-6.645c.498-.303.953-.14.579.192l-8.533 7.701h-.002l.002.001-.314 4.692c.46 0 .663-.211.921-.46l2.211-2.15 4.599 3.397c.848.467 1.457.227 1.668-.785l3.019-14.228c.309-1.239-.473-1.8-1.282-1.434z"/></svg>'
        },
        shop: {
            badge: 'Cửa hàng',
            icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>'
        },
        coin: {
            badge: 'Xu & Quà',
            icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9M14.3 9.7c0-1-1-1.7-2.3-1.7s-2.3.7-2.3 1.7c0 1.1 1 1.5 2.3 1.8s2.3.7 2.3 1.8c0 1-1 1.7-2.3 1.7s-2.3-.7-2.3-1.7"/></svg>'
        }
    };

    const NORMALIZED_BADGE_MAP = {
        'HỆ THỐNG': 'Hệ thống',
        'APP SMART TV': 'App Smart TV',
        'BẢN CẬP NHẬT': 'Bản cập nhật',
        'ƯU ĐÃI VIP': 'Ưu đãi VIP',
        'PHIM MỚI': 'Phim mới',
        'CỘNG ĐỒNG': 'Cộng đồng',
        'CỬA HÀNG': 'Cửa hàng',
        'XU & QUÀ': 'Xu & Quà'
    };

    const AUTO_TITLE_MAP = {
        'Chúc Mừng Thăng Cấp Danh Hiệu': 'Thăng cấp danh hiệu',
        'Mua Vật Phẩm Cửa Hàng Thành Công': 'Mua vật phẩm cửa hàng',
        'Điểm Danh Hàng Ngày Thành Công': 'Điểm danh hàng ngày',
        'Hoàn Thành Nhiệm Vụ Ngày': 'Hoàn thành nhiệm vụ ngày',
        'Mở Khóa Rương Hoàn Hảo Ngày': 'Mở khóa rương ngày',
        'Mua Sắm Thành Công': 'Mua sắm cửa hàng',
        'Cộng Xu Thành Công': 'Nhận thưởng Xu',
        'Chào Mừng Đến Với APhim Super!': 'Chào mừng đến với APhim'
    };

    function getTypeMeta(rawType, customBadge) {
        const cls = normalizeType(rawType);
        const base = TYPE_META[cls] || TYPE_META.system;
        let label = base.badge;
        if (typeof customBadge === 'string' && customBadge.trim()) {
            const trimmed = customBadge.trim().slice(0, 24);
            label = NORMALIZED_BADGE_MAP[trimmed.toUpperCase()] || trimmed;
        }
        return { cls, badge: label, iconSvg: base.icon };
    }

    function formatRelativeTime(dateVal) {
        if (!dateVal) return 'Vừa xong';
        const d = new Date(dateVal);
        if (isNaN(d.getTime())) return String(dateVal);
        const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
        if (diffSec < 60) return 'Vừa xong';
        if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút`;
        if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ`;
        if (diffSec < 172800) return 'Hôm qua';
        if (diffSec < 604800) return `${Math.floor(diffSec / 86400)} ngày`;
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        return `${day}/${month}`;
    }

    function highlightTokensHtml(escapedText) {
        if (!escapedText) return '';
        return escapedText.replace(
            /(\(\s*[+-][\d.,]+\s*Xu\s*\)|[+-][\d.,]+\s*(?:Xu|XP)\b|\b(?:Lv\.?\s*\d+|Cấp\s*\d+)\b)/gi,
            (match) => {
                const core = match.replace(/^\(|\)$/g, '').trim();
                if (core.charAt(0) === '+') return `<span class="nav-notif-num is-pos">${match}</span>`;
                if (core.charAt(0) === '-') return `<span class="nav-notif-num is-neg">${match}</span>`;
                return `<span class="nav-notif-num is-lvl">${match}</span>`;
            }
        );
    }

    function isBroadcastItem(n) {
        if (!n) return false;
        return Boolean(n.is_broadcast || String(n.id || n._id || '').startsWith('ann_'));
    }

    function formatTitleHtml(n) {
        let raw = String((n && n.title) || 'Thông báo').trim();
        if (!isBroadcastItem(n) && AUTO_TITLE_MAP[raw]) raw = AUTO_TITLE_MAP[raw];
        return highlightTokensHtml(escHtml(raw));
    }

    function formatMsgHtml(n) {
        let raw = String((n && (n.message || n.content)) || '').trim();
        if (!raw) return '';
        raw = raw
            .replace(/\r\n/g, '\n')
            .replace(/\n+\s*Nội dung:\s*/gi, ' · ')
            .replace(/\s*\n+\s*/g, ' ')
            .replace(/\s{2,}/g, ' ')
            .trim();
        if (!isBroadcastItem(n)) {
            raw = raw
                .replace(/^Tài khoản của bạn đã đạt Cấp độ\s+/i, 'Đạt ')
                .replace(/(Lv\.?\s*\d+)\s*-\s*/i, '$1 · ');
        }
        return highlightTokensHtml(escHtml(raw));
    }

    function formatDetailHtml(rawDetail) {
        let raw = String(rawDetail || '').trim();
        if (!raw) return '';
        raw = raw.replace(/\r\n/g, '\n');
        return highlightTokensHtml(escHtml(raw)).replace(/\n/g, '<br>');
    }

    function getSafeLinkInfo(rawLink) {
        const link = typeof rawLink === 'string' ? rawLink.trim() : '';
        if (/^\/(?!\/)/.test(link)) return { kind: 'internal', url: link };
        if (/^https:\/\//i.test(link)) return { kind: 'external', url: link };
        return { kind: 'default', url: '/profile?tab=notifications' };
    }

    function isProfileInternalPath(url) {
        return /^\/profile(?:\?|$|\/)/i.test(String(url || '').trim());
    }

    const GUEST_READ_KEY = 'ap_guest_read_notifs';
    const GUEST_DELETED_KEY = 'ap_guest_deleted_notifs';
    const GUEST_CACHE_KEY = 'ap_guest_public_cache';

    function getGuestIdList(storageKey) {
        try {
            const raw = JSON.parse(localStorage.getItem(storageKey) || '[]');
            if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
        } catch (e) { }
        return [];
    }

    function saveGuestIdList(storageKey, arr) {
        try {
            const seen = new Set();
            const dedup = [];
            for (const item of arr) {
                const v = String(item || '').trim();
                if (v && !seen.has(v)) {
                    seen.add(v);
                    dedup.push(v);
                }
            }
            localStorage.setItem(storageKey, JSON.stringify(dedup.slice(-100)));
        } catch (e) { }
    }

    function readGuestPublicCache() {
        if (window._apGuestPublicCache && Array.isArray(window._apGuestPublicCache.items)) {
            return window._apGuestPublicCache;
        }
        try {
            const raw = sessionStorage.getItem(GUEST_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.items) && typeof parsed.ts === 'number') {
                    window._apGuestPublicCache = parsed;
                    return parsed;
                }
            }
        } catch (e) { }
        return null;
    }

    function writeGuestPublicCache(items) {
        const entry = { ts: Date.now(), items: Array.isArray(items) ? items : [] };
        window._apGuestPublicCache = entry;
        try {
            sessionStorage.setItem(GUEST_CACHE_KEY, JSON.stringify(entry));
        } catch (e) { }
        return entry;
    }

    function buildGuestNotifications(rawItems) {
        const items = Array.isArray(rawItems) ? rawItems : ((readGuestPublicCache() || {}).items || []);
        const readSet = new Set(getGuestIdList(GUEST_READ_KEY));
        const delSet = new Set(getGuestIdList(GUEST_DELETED_KEY));
        const result = [];
        for (const n of items) {
            if (!n || (!n.title && !n.message && !n.content && !n.detail)) continue;
            const aud = n.target_audience ? String(n.target_audience).trim().toLowerCase() : 'public';
            if (aud !== 'public' && aud !== 'guest') continue;
            const id = String(n.id || n._id || '');
            if (!id || delSet.has(id)) continue;
            const isRead = readSet.has(id);
            result.push({
                id,
                _id: id,
                title: n.title || 'Thông báo',
                message: n.message || n.content || '',
                detail: n.detail || n.message || n.content || '',
                type: n.type || 'system',
                badge_label: n.badge_label || '',
                link: n.link || '',
                cta_label: n.cta_label || '',
                target_audience: aud,
                is_pinned: Boolean(n.is_pinned),
                is_broadcast: true,
                show_toast: Boolean(n.show_toast),
                createdAt: n.createdAt || n.created_at || n.date || new Date().toISOString(),
                read: isRead,
                isRead
            });
        }
        return sortNotifs(result);
    }

    function sortNotifs(list) {
        if (!Array.isArray(list)) return [];
        return list
            .filter(n => n && (n.title || n.message || n.content || n.detail))
            .slice()
            .sort((a, b) => {
                const pinDiff = (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0);
                if (pinDiff !== 0) return pinDiff;
                return new Date(b.createdAt || b.date || 0) - new Date(a.createdAt || a.date || 0);
            });
    }

    function renderItemsHtml(notifList, filterMode, opts) {
        const options = opts || {};
        const isGuest = options.mode === 'guest';
        const expandedMap = options.expandedMap || window._apGuestExpandedNotifIds || {};
        const sorted = sortNotifs(notifList);
        const mode = filterMode === 'unread' ? 'unread' : 'all';
        const filtered = mode === 'unread' ? sorted.filter(n => !n.isRead && !n.read) : sorted;

        if (!filtered.length) {
            if (isGuest && mode === 'all') {
                return '<div class="nav-notif-empty"><div class="nav-notif-empty-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/></svg></div><div class="nav-notif-empty-title">Chưa có thông báo công khai mới</div><div class="nav-notif-empty-desc">Đăng nhập để nhận thông báo cá nhân, Xu &amp; VIP</div><button type="button" class="nav-notif-guest-empty-cta" onclick="event.stopPropagation(); if(window.APHeaderBellNotif){window.APHeaderBellNotif.setPanelOpen(false);} if(window.showAuthModal){window.showAuthModal(\'login\');}else{window.location.href=\'/profile\';}">Đăng nhập nhận thông báo cá nhân</button></div>';
            }
            const emptyTitle = mode === 'unread' ? 'Không có thông báo chưa đọc' : 'Hộp thư thông báo trống';
            const emptyDesc = mode === 'unread'
                ? (isGuest ? 'Bạn đã xem hết các thông báo công khai mới' : 'Bạn đã xem hết tất cả thông báo mới')
                : 'Thông báo mới và ưu đãi sẽ hiển thị tại đây';
            return `<div class="nav-notif-empty"><div class="nav-notif-empty-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/></svg></div><div class="nav-notif-empty-title">${emptyTitle}</div><div class="nav-notif-empty-desc">${emptyDesc}</div></div>`;
        }

        const pinSvg = '<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 2a1 1 0 0 1 .7.3l5 5a1 1 0 0 1-1.4 1.4l-.8-.8-4.4 4.4.7 3.6a1 1 0 0 1-1.7.9L10.3 13l-5.6 5.6-1.4-1.4 5.6-5.6-3.8-3.8a1 1 0 0 1 .9-1.7l3.6.7 4.4-4.4-.8-.8A1 1 0 0 1 16 2z"/></svg>';

        return filtered.slice(0, 12).map(n => {
            const isUnread = !n.isRead && !n.read;
            const isPinned = Boolean(n.is_pinned);
            const notifId = String(n._id || n.id || '');
            const safeId = escHtml(notifId);
            const meta = getTypeMeta(n.type, n.badge_label);
            const safeBadge = escHtml(meta.badge);
            const safeTime = escHtml(formatRelativeTime(n.createdAt || n.date));
            const titleHtml = formatTitleHtml(n);
            const msgHtml = formatMsgHtml(n);
            const linkInfo = getSafeLinkInfo(n.link);
            const isProfileLink = linkInfo.kind === 'internal' && isProfileInternalPath(linkInfo.url);
            const isExpanded = isGuest && Boolean(expandedMap[notifId]);
            const pinHtml = isPinned ? `<span class="nav-notif-pin-tag" title="Thông báo được ghim">${pinSvg}<span>Ghim</span></span>` : '';

            let ctaHtml = '';
            const rawCta = (typeof n.cta_label === 'string') ? n.cta_label.trim() : '';
            if (rawCta && !isExpanded) {
                const ctaArrow = linkInfo.kind === 'external'
                    ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>'
                    : ((isGuest && (linkInfo.kind === 'default' || isProfileLink))
                        ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
                        : '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>');
                ctaHtml = `<div class="nav-notif-cta-row"><span>${escHtml(rawCta)}</span>${ctaArrow}</div>`;
            }

            let inlineDetailHtml = '';
            if (isExpanded) {
                const detailSrc = String(n.detail || n.message || n.content || '').trim();
                const detailBody = formatDetailHtml(detailSrc);
                const loginHintBtn = isProfileLink
                    ? '<button type="button" class="nav-notif-inline-login-link" onclick="event.stopPropagation(); if(window.APHeaderBellNotif){window.APHeaderBellNotif.setPanelOpen(false);} if(window.showAuthModal){window.showAuthModal(\'login\');}else{window.location.href=\'/profile\';}"><span>Đăng nhập để mở</span><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>'
                    : '';
                inlineDetailHtml = `<div class="nav-notif-inline-detail" onclick="event.stopPropagation()">${detailBody ? `<div>${detailBody}</div>` : ''}<div class="nav-notif-inline-detail-foot"><button type="button" class="nav-notif-inline-collapse" data-collapse-id="${safeId}" onclick="event.stopPropagation(); if(window.toggleGuestNotifDetail) window.toggleGuestNotifDetail(this.getAttribute('data-collapse-id'), event);">Thu gọn</button>${loginHintBtn}</div></div>`;
            }

            return `<div class="nav-notif-item ${isUnread ? 'unread' : 'read'} type-${meta.cls}${isPinned ? ' is-pinned' : ''}${isExpanded ? ' is-expanded' : ''}" data-notif-id="${safeId}" onclick="event.stopPropagation(); if(window.handleNavNotifClick) window.handleNavNotifClick(this.getAttribute('data-notif-id'));"><div class="nav-notif-icon-box ${meta.cls}">${meta.iconSvg}</div><div class="nav-notif-content"><div class="nav-notif-head-row"><div class="nav-notif-item-title">${titleHtml}</div><div class="nav-notif-meta-right"><span class="nav-notif-item-time">${safeTime}</span>${isUnread ? '<span class="nav-notif-unread-dot" aria-label="Chưa đọc"></span>' : ''}<button type="button" class="nav-notif-dismiss-btn" data-dismiss-id="${safeId}" onclick="event.stopPropagation(); if(window.deleteNavNotif) window.deleteNavNotif(this.getAttribute('data-dismiss-id'), event);" title="Ẩn thông báo" aria-label="Ẩn thông báo"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div></div>${!isExpanded && msgHtml ? `<div class="nav-notif-item-msg">${msgHtml}</div>` : ''}<div class="nav-notif-sub-row"><div class="nav-notif-meta-left"><span class="nav-notif-type-tag ${meta.cls}">${safeBadge}</span>${pinHtml}</div>${ctaHtml}</div>${inlineDetailHtml}</div></div>`;
        }).join('');
    }

    function computeRenderSig(notifList, filterMode, opts) {
        const options = opts || {};
        const isGuest = options.mode === 'guest';
        const expandedMap = options.expandedMap || window._apGuestExpandedNotifIds || {};
        const sorted = sortNotifs(notifList);
        const mode = filterMode === 'unread' ? 'unread' : 'all';
        const filtered = mode === 'unread' ? sorted.filter(n => !n.isRead && !n.read) : sorted;
        const parts = [isGuest ? 'g' : 'a', mode, String(filtered.length)];
        const slice = filtered.slice(0, 12);
        for (let i = 0; i < slice.length; i++) {
            const n = slice[i];
            const id = String(n._id || n.id || '');
            parts.push([
                id,
                (n.isRead || n.read) ? '1' : '0',
                n.is_pinned ? '1' : '0',
                String(n.type || ''),
                String(n.badge_label || ''),
                String(n.title || ''),
                String(n.message || n.content || ''),
                String(n.cta_label || ''),
                String(n.link || ''),
                (isGuest && expandedMap[id]) ? (`E:${String(n.detail || '')}`) : ''
            ].join('\x1f'));
        }
        return parts.join('\x1e');
    }

    function syncScrollFade(listEl) {
        const el = listEl || document.getElementById('notifListContainer');
        if (!el) return;
        const wrap = el.closest ? el.closest('.nav-notif-list-wrap') : el.parentElement;
        if (!wrap || !wrap.classList || !wrap.classList.contains('nav-notif-list-wrap')) return;
        if (!el._apFadeScrollBound) {
            el._apFadeScrollBound = true;
            let fadeRaf = 0;
            el.addEventListener('scroll', () => {
                if (fadeRaf) return;
                fadeRaf = window.requestAnimationFrame(() => {
                    fadeRaf = 0;
                    const remain = el.scrollHeight - el.clientHeight - el.scrollTop;
                    wrap.classList.toggle('has-more-below', remain > 10);
                });
            }, { passive: true });
        }
        const remaining = el.scrollHeight - el.clientHeight - el.scrollTop;
        wrap.classList.toggle('has-more-below', remaining > 10);
    }

    function alignPanelPosition(panel) {
        const el = panel || document.getElementById('navNotifPanel');
        if (!el) return;
        if (window.innerWidth <= 640) {
            el.style.removeProperty('--nb-right-offset');
            return;
        }
        const btn = document.getElementById('navNotificationBtn');
        if (!btn) return;
        const anchor = document.getElementById('userNavProfile') || document.getElementById('authContainer');
        const btnRect = btn.getBoundingClientRect();
        const anchorRect = anchor ? anchor.getBoundingClientRect() : btnRect;
        const panelW = el.offsetWidth || 388;
        let targetRight = Math.min(anchorRect.right, window.innerWidth - 16);
        if (targetRight - panelW < 12) {
            targetRight = Math.min(window.innerWidth - 12, panelW + 12);
        }
        const rightOffset = Math.round(btnRect.right - targetRight);
        el.style.setProperty('--nb-right-offset', `${rightOffset}px`);
    }

    function renderIntoContainer(container, notifList, filterMode, opts) {
        if (!container) return false;
        const sig = computeRenderSig(notifList, filterMode, opts);
        const prevSig = container._apLastBellRenderSig || container.getAttribute('data-render-sig') || '';
        if (prevSig === sig) {
            window._lastBellRenderSig = sig;
            syncScrollFade(container);
            return false;
        }
        container.innerHTML = renderItemsHtml(notifList, filterMode, opts);
        container._apLastBellRenderSig = sig;
        container.setAttribute('data-render-sig', sig);
        window._lastBellRenderSig = sig;
        window.requestAnimationFrame(() => syncScrollFade(container));
        return true;
    }

    function renderPanelShellHtml(notifList, filterMode, opts) {
        const options = opts || {};
        const isGuest = options.mode === 'guest';
        const sorted = sortNotifs(notifList);
        const unreadCount = sorted.filter(n => !n.isRead && !n.read).length;
        const mode = filterMode === 'unread' ? 'unread' : 'all';
        const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);
        const itemsHtml = renderItemsHtml(sorted, mode, options);
        const sig = computeRenderSig(sorted, mode, options);
        window._lastBellRenderSig = sig;
        const footerHtml = isGuest
            ? '<div class="nav-notif-footer is-guest"><button type="button" onclick="event.stopPropagation(); if(window.APHeaderBellNotif){window.APHeaderBellNotif.setPanelOpen(false);} if(window.showAuthModal){window.showAuthModal(\'login\');}else{window.location.href=\'/profile\';}" class="nav-notif-view-all-btn is-guest-login-cta"><span>Đăng nhập để xem thông báo Xu, VIP &amp; Phim</span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg></button></div>'
            : '<div class="nav-notif-footer"><a href="/profile?tab=notifications" onclick="if(window.navigateToProfileTab){window.navigateToProfileTab(\'notifications\', event);}" class="nav-notif-view-all-btn"><span>Xem tất cả thông báo</span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg></a></div>';
        return `<div id="navNotifPanel" class="nav-notif-dropdown${isGuest ? ' is-guest-mode' : ''} invisible opacity-0 scale-95" data-mode="${isGuest ? 'guest' : 'auth'}" onclick="event.stopPropagation()"><div class="nav-notif-header"><div class="nav-notif-header-top"><div class="nav-notif-title-row"><span class="nav-notif-title-text">Thông báo</span><span id="notifCountBadge" class="nav-notif-count-pill${unreadCount > 0 ? '' : ' hidden'}">${badgeLabel}</span></div><button type="button" id="navNotifMarkAllBtn" onclick="event.stopPropagation(); if(window.markAllNotifsRead) window.markAllNotifsRead();" class="nav-notif-mark-read-btn${unreadCount > 0 ? '' : ' is-all-read'}" title="Đánh dấu tất cả là đã đọc"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L7 17l-5-5"/><path d="M22 10l-7.5 7.5L13 16"/></svg><span>Đã đọc</span></button></div><div class="nav-notif-tabs" role="tablist" aria-label="Lọc thông báo"><button type="button" role="tab" data-filter="all" aria-selected="${mode === 'all' ? 'true' : 'false'}" onclick="event.stopPropagation(); if(window.setNavNotifFilter) window.setNavNotifFilter('all', event);" class="nav-notif-tab-btn${mode === 'all' ? ' active' : ''}"><span>Tất cả</span></button><button type="button" role="tab" data-filter="unread" aria-selected="${mode === 'unread' ? 'true' : 'false'}" onclick="event.stopPropagation(); if(window.setNavNotifFilter) window.setNavNotifFilter('unread', event);" class="nav-notif-tab-btn${mode === 'unread' ? ' active' : ''}"><span>Chưa đọc</span><span id="navNotifUnreadTabCount" class="nav-notif-tab-count${unreadCount > 0 ? '' : ' is-zero'}">${badgeLabel}</span></button></div></div><div class="nav-notif-list-wrap"><div id="notifListContainer" class="nav-notif-list" data-render-sig="${escHtml(sig)}">${itemsHtml}</div></div>${footerHtml}</div>`;
    }

    function setPanelOpen(open) {
        const panel = document.getElementById('navNotifPanel');
        const trigger = document.querySelector('#navNotificationBtn .nav-bell-trigger');
        if (!panel) return;
        if (open) {
            document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(d => d.classList.remove('is-open'));
            document.querySelectorAll('.sofa-logo-box.is-open').forEach(b => b.classList.remove('is-open'));
            alignPanelPosition(panel);
            document.documentElement.classList.add('ap-notif-panel-open');
            panel.classList.remove('invisible', 'opacity-0', 'scale-95', 'translate-y-3', 'translate-y-4');
            panel.classList.add('is-open', 'opacity-100', 'visible', 'scale-100');
            if (trigger) trigger.setAttribute('aria-expanded', 'true');
            window.requestAnimationFrame(() => {
                syncScrollFade(document.getElementById('notifListContainer'));
            });
        } else {
            document.documentElement.classList.remove('ap-notif-panel-open');
            panel.classList.add('invisible', 'opacity-0', 'scale-95');
            panel.classList.remove('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0', 'translate-y-3', 'translate-y-4');
            if (trigger) trigger.setAttribute('aria-expanded', 'false');
        }
    }

    if (!window._apNotifResizeBound) {
        window._apNotifResizeBound = true;
        window.addEventListener('resize', () => {
            const p = document.getElementById('navNotifPanel');
            if (p && p.classList.contains('is-open')) alignPanelPosition(p);
        }, { passive: true });
    }

    function syncTabUI(unreadCount, filterMode) {
        const mode = filterMode === 'unread' ? 'unread' : 'all';
        document.querySelectorAll('#navNotifPanel .nav-notif-tab-btn').forEach(btn => {
            const isActive = btn.getAttribute('data-filter') === mode;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });
        const tabCount = document.getElementById('navNotifUnreadTabCount');
        if (tabCount) {
            tabCount.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
            tabCount.classList.toggle('is-zero', unreadCount <= 0);
        }
        const markBtn = document.getElementById('navNotifMarkAllBtn');
        if (markBtn) markBtn.classList.toggle('is-all-read', unreadCount <= 0);
    }

    function updateBellBadges(unreadCount, filterMode, includeSidebar) {
        const badge = document.getElementById('navNotifBadge');
        const panelBadge = document.getElementById('notifCountBadge');
        const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
        if (badge) {
            if (unreadCount > 0) {
                badge.textContent = badgeText;
                badge.classList.remove('hidden');
                badge.style.display = 'inline-flex';
            } else {
                badge.textContent = '';
                badge.classList.add('hidden');
                badge.style.display = 'none';
            }
        }
        if (panelBadge) {
            if (unreadCount > 0) {
                panelBadge.textContent = badgeText;
                panelBadge.classList.remove('hidden');
                panelBadge.style.display = 'inline-flex';
            } else {
                panelBadge.classList.add('hidden');
                panelBadge.style.display = 'none';
            }
        }
        syncTabUI(unreadCount, filterMode);
        if (includeSidebar) {
            const sidebarBadge = document.getElementById('sidebarNotifBadge');
            if (sidebarBadge) {
                if (unreadCount > 0) {
                    sidebarBadge.textContent = badgeText;
                    sidebarBadge.style.display = 'inline-flex';
                    sidebarBadge.style.alignItems = 'center';
                    sidebarBadge.style.justifyContent = 'center';
                } else {
                    sidebarBadge.style.display = 'none';
                }
            }
        }
    }

    window.APHeaderBellNotif = {
        GUEST_READ_KEY,
        GUEST_DELETED_KEY,
        GUEST_CACHE_KEY,
        escHtml,
        normalizeType,
        getTypeMeta,
        formatRelativeTime,
        formatDetailHtml,
        sortNotifs,
        getSafeLinkInfo,
        isProfileInternalPath,
        getGuestIdList,
        saveGuestIdList,
        readGuestPublicCache,
        writeGuestPublicCache,
        buildGuestNotifications,
        computeRenderSig,
        renderIntoContainer,
        renderItemsHtml,
        renderPanelShellHtml,
        setPanelOpen,
        syncTabUI,
        updateBellBadges
    };
})();

window._apRecentNotifReadOps = window._apRecentNotifReadOps || {};
window._apGuestExpandedNotifIds = window._apGuestExpandedNotifIds || {};

function _hasAuthCredential() {
    try {
        if (typeof authService !== 'undefined' && authService) {
            if (authService._tokenExpired && !authService._refreshPromise) {
                const rtOnly = typeof authService.getRefreshToken === 'function' ? authService.getRefreshToken() : '';
                if (!rtOnly) return false;
            }
            if (authService._refreshPromise) return true;
            if (typeof authService.getToken === 'function' && String(authService.getToken() || '').trim()) return true;
            if (typeof authService.getRefreshToken === 'function' && String(authService.getRefreshToken() || '').trim()) return true;
        }
    } catch (_) { }
    try {
        const tok = localStorage.getItem('cinestream_token') || localStorage.getItem('cinestream_refresh_token');
        if (tok && String(tok).trim()) return true;
    } catch (_) { }
    return false;
}

function _getCurrentAuthUser() {
    let user = null;
    try {
        if (typeof authService !== 'undefined' && authService && typeof authService.getCurrentUser === 'function') {
            user = authService.getCurrentUser();
        }
    } catch (_) { }
    if (!user) {
        try {
            user = JSON.parse(localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user') || 'null');
        } catch (_) { }
    }
    if (user && (user._id || user.id || user.email || user.name || user.displayName)) {
        return user;
    }
    return null;
}

function _isCurrentClientLoggedIn() {
    const u = _getCurrentAuthUser();
    if (!u) return false;
    return _hasAuthCredential();
}

function _getDeletedNotifsStorageKey(userId) {
    const uid = String(userId || '').trim();
    return uid ? `ap_deleted_notifs_${uid}` : 'ap_deleted_notifs';
}

function _readDeletedNotifIdSet(userId) {
    const key = _getDeletedNotifsStorageKey(userId);
    try {
        const rawDel = JSON.parse(localStorage.getItem(key) || '[]');
        if (Array.isArray(rawDel)) return new Set(rawDel.map(String).filter(Boolean));
    } catch (_) { }
    return new Set();
}

function _saveDeletedNotifIdSet(userId, idSet) {
    const key = _getDeletedNotifsStorageKey(userId);
    try {
        localStorage.setItem(key, JSON.stringify(Array.from(idSet).slice(-200)));
    } catch (_) { }
}

window.unhideNotificationId = function (rawId) {
    const clean = String(rawId || '').trim();
    if (!clean) return false;
    const variants = new Set([clean]);
    if (clean.startsWith('ann_')) {
        variants.add(clean.slice(4));
    } else {
        variants.add(`ann_${clean}`);
    }
    let changed = false;

    // 1. Remove from Guest deleted/read lists
    try {
        if (window.APHeaderBellNotif && typeof window.APHeaderBellNotif.removeGuestDeletedId === 'function') {
            if (window.APHeaderBellNotif.removeGuestDeletedId(clean)) changed = true;
        }
    } catch (_) { }

    // 2. Remove from user-scoped deleted list + legacy global key if present
    const u = _getCurrentAuthUser();
    const uid = u ? String(u._id || u.id || '').trim() : '';
    const keysToClean = [];
    if (uid) keysToClean.push(`ap_deleted_notifs_${uid}`);
    keysToClean.push('ap_deleted_notifs');

    keysToClean.forEach((storageKey) => {
        try {
            const raw = localStorage.getItem(storageKey);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return;
            const filtered = parsed.filter((v) => !variants.has(String(v || '').trim()));
            if (filtered.length !== parsed.length) {
                localStorage.setItem(storageKey, JSON.stringify(filtered));
                changed = true;
            }
        } catch (_) { }
    });

    // 3. Clear toast-seen marker so resent announcements can display toast again
    variants.forEach((v) => {
        try { localStorage.removeItem(`ap_toast_seen_${v}`); } catch (_) { }
    });

    return changed;
};

window.getGuestNotifications = function () {
    return window.APHeaderBellNotif ? window.APHeaderBellNotif.buildGuestNotifications() : [];
};

window.renderGuestNotifications = function () {
    if (window.__apNotifMode === 'auth' || _isCurrentClientLoggedIn()) return;
    const api = window.APHeaderBellNotif;
    if (!api) return;
    const list = api.buildGuestNotifications();
    const filterMode = window._navNotifFilter === 'unread' ? 'unread' : 'all';
    const unreadCount = list.filter(n => !n.isRead && !n.read).length;
    const container = document.getElementById('notifListContainer');
    if (container) {
        if (typeof api.renderIntoContainer === 'function') {
            api.renderIntoContainer(container, list, filterMode, { mode: 'guest', expandedMap: window._apGuestExpandedNotifIds });
        } else {
            container.innerHTML = api.renderItemsHtml(list, filterMode, { mode: 'guest', expandedMap: window._apGuestExpandedNotifIds });
        }
    }
    api.updateBellBadges(unreadCount, filterMode, false);
};

window.syncGuestNotifications = async function (force = false) {
    if (_isCurrentClientLoggedIn()) {
        return [];
    }
    window.__apNotifMode = 'guest';
    const api = window.APHeaderBellNotif;
    if (!api) return [];

    const COOLDOWN_MS = 30000;
    // Optimistic instant paint from sessionStorage; dedupe via shared in-flight promise + 30s cooldown
    const cached = api.readGuestPublicCache();
    if (cached && Array.isArray(cached.items)) {
        window.renderGuestNotifications();
        if (cached.ts) {
            window.__apGuestNotifLastTs = Math.max(window.__apGuestNotifLastTs || 0, cached.ts);
        }
    }

    if (!force && window.__apGuestNotifLastTs && (Date.now() - window.__apGuestNotifLastTs < COOLDOWN_MS)) {
        return api.buildGuestNotifications(cached && Array.isArray(cached.items) ? cached.items : undefined);
    }

    const inFlight = window.__apGuestNotifInFlight || window._apGuestNotifInFlight;
    if (inFlight) {
        if (force && !window._apGuestNotifInFlightForced) {
            window._guestNotifPendingForce = true;
        }
        return inFlight;
    }

    const backendUrl = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) ? API_CONFIG.BACKEND_URL : '/api';
    const reqUrl = `${backendUrl}/notifications/public${force ? `?_t=${Date.now()}` : ''}`;
    window._apGuestNotifInFlightForced = Boolean(force);
    const reqPromise = fetch(reqUrl, {
        cache: 'no-store'
    })
        .then(res => (res && res.ok ? res.json() : null))
        .then(payload => {
            if (!payload || !payload.success || !Array.isArray(payload.data)) {
                return cached ? api.buildGuestNotifications(cached.items) : [];
            }
            const isDegraded = Boolean(payload.degraded || payload.broadcastsDegraded);
            if (isDegraded) {
                const hasExisting = Boolean(cached && Array.isArray(cached.items) && cached.items.length > 0);
                if (hasExisting || payload.data.length === 0) {
                    return cached ? api.buildGuestNotifications(cached.items) : [];
                }
                api.writeGuestPublicCache(payload.data, 0);
            } else {
                api.writeGuestPublicCache(payload.data);
                window.__apGuestNotifLastTs = Date.now();
            }
            if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn()) {
                window.renderGuestNotifications();
                return api.buildGuestNotifications(payload.data);
            }
            return [];
        })
        .catch(() => (cached ? api.buildGuestNotifications(cached.items) : []))
        .finally(() => {
            window.__apGuestNotifInFlight = null;
            window._apGuestNotifInFlight = null;
            window._apGuestNotifInFlightForced = false;
            if (window._guestNotifPendingForce) {
                window._guestNotifPendingForce = false;
                if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn()) {
                    setTimeout(() => {
                        try { window.syncGuestNotifications(true); } catch (_) { }
                    }, 0);
                }
            }
        });

    window.__apGuestNotifInFlight = reqPromise;
    window._apGuestNotifInFlight = reqPromise;
    return reqPromise;
};

window.toggleGuestNotifDetail = function (id, e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const cleanId = String(id || '');
    if (!cleanId) return;
    window._apGuestExpandedNotifIds = window._apGuestExpandedNotifIds || {};
    window._apGuestExpandedNotifIds[cleanId] = !window._apGuestExpandedNotifIds[cleanId];
    if (window.__apNotifMode === 'guest') {
        window.renderGuestNotifications();
    }
};

window.syncNotifications = async function (force = false) {
    if (!_isCurrentClientLoggedIn()) {
        return;
    }
    if (window._notifAuthStopped && !force) {
        return;
    }
    if (window._notifSyncInFlight) {
        if (force) {
            window._pendingForceNotifSync = true;
        }
        return;
    }

    // Throttle: chỉ fetch lại sau 15 giây trừ khi có cờ force (chỉ stamp sau 200 OK!)
    const NOTIF_COOLDOWN = 15000;
    const now = Date.now();
    const lastFetch = window._lastNotifFetchTs || 0;
    if (!force && (now - lastFetch < NOTIF_COOLDOWN)) {
        return;
    }

    window._notifSyncInFlight = true;

    try {
        // Wait for AuthService startup refresh if present so we NEVER race at 0ms against an expired JWT
        if (window.authService && window.authService.whenReady) {
            try { await window.authService.whenReady; } catch (e) { }
        }

        const user = _getCurrentAuthUser();
        if (!user) {
            return;
        }

        let token = (window.authService && typeof window.authService.getToken === 'function')
            ? window.authService.getToken()
            : localStorage.getItem('cinestream_token');
        if (!token && window.authService && typeof window.authService.getRefreshToken === 'function' && window.authService.getRefreshToken()) {
            const refreshed = await window.authService.refreshToken('');
            if (refreshed) {
                token = window.authService.getToken();
            }
        }
        if (!token) {
            return;
        }
        if (window.authService && window.authService._tokenExpired && !force) {
            return;
        }

        const userId = user._id || user.id;
        const backendUrl = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) ? API_CONFIG.BACKEND_URL : '/api';
        const reqUrl = `${backendUrl}/notifications${force ? `?_t=${Date.now()}` : ''}`;
        let response = await fetch(reqUrl, {
            headers: { 'Authorization': `Bearer ${token}` },
            cache: 'no-store'
        });

        // Never synchronously wipe cinestream_token on 401! Refresh via authService mutex & retry ONCE.
        if (response.status === 401) {
            if (window.authService && typeof window.authService.refreshToken === 'function') {
                const refreshed = await window.authService.refreshToken(token);
                if (refreshed) {
                    const freshToken = typeof window.authService.getToken === 'function'
                        ? window.authService.getToken()
                        : localStorage.getItem('cinestream_token');
                    if (freshToken) {
                        response = await fetch(`${backendUrl}/notifications?_t=${Date.now()}`, {
                            headers: { 'Authorization': `Bearer ${freshToken}` },
                            cache: 'no-store'
                        });
                    }
                } else {
                    window._notifAuthStopped = true;
                    return;
                }
            } else {
                window._notifAuthStopped = true;
                return;
            }
        }

        if (!response.ok) {
            if (response.status === 401) {
                window._notifAuthStopped = true;
            }
            return;
        }
        window._notifAuthStopped = false;

        const data = await response.json();
        if (data && data.success && Array.isArray(data.data)) {
            const broadcastsDegraded = Boolean(data.broadcastsDegraded || data.degraded);
            if (!broadcastsDegraded) {
                window._lastNotifFetchTs = Date.now();
            }

            // MERGE thông minh: tôn trọng server truth cho broadcasts + bảo vệ thao tác vừa bấm local
            const localNotifs = getNotifications();
            const serverNotifs = data.data;
            const notifMap = new Map();
            const deletedIds = _readDeletedNotifIdSet(userId);

            const recentOps = window._apRecentNotifReadOps || {};
            const nowTs = Date.now();
            Object.keys(recentOps).forEach(k => {
                if (!recentOps[k] || (nowTs - recentOps[k].ts > 12000)) {
                    delete recentOps[k];
                }
            });

            // 1. Đưa server notifs vào map (trừ những ID user vừa xóa; tôn trọng optimistic read op vừa bấm trong 12s)
            serverNotifs.forEach(n => {
                const k = String(n.id || n._id || '');
                if (!k || deletedIds.has(k)) return;
                const copy = { ...n };
                if (recentOps[k]) {
                    copy.read = Boolean(recentOps[k].read);
                    copy.isRead = Boolean(recentOps[k].read);
                } else {
                    const isReadVal = Boolean(copy.read || copy.isRead);
                    copy.read = isReadVal;
                    copy.isRead = isReadVal;
                }
                notifMap.set(k, copy);
            });

            // 2. Giữ lại thông báo cá nhân vừa tạo offline; nếu broadcastsDegraded thì bảo toàn luôn ann_* hiện có
            localNotifs.forEach(n => {
                const k = String(n.id || n._id || '');
                if (!k || deletedIds.has(k) || notifMap.has(k)) return;
                if (n.is_broadcast || k.startsWith('ann_')) {
                    if (broadcastsDegraded) {
                        notifMap.set(k, n);
                    }
                    return;
                }
                if (k.startsWith('notif_')) {
                    const ageMs = nowTs - new Date(n.createdAt || 0).getTime();
                    if (!isNaN(ageMs) && ageMs < 300000) {
                        notifMap.set(k, n);
                    }
                }
            });

            const sortedAll = window.APHeaderBellNotif
                ? window.APHeaderBellNotif.sortNotifs(Array.from(notifMap.values()))
                : Array.from(notifMap.values())
                    .filter(n => n && (n.title || n.message || n.detail))
                    .sort((a, b) => ((b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0)) || (new Date(b.createdAt || 0) - new Date(a.createdAt || 0)));
            const merged = sortedAll.slice(0, 80);

            let dataChanged = true;
            try {
                const serialized = JSON.stringify(merged);
                const prevUserSerialized = userId ? localStorage.getItem(`ap_notifs_${userId}`) : null;
                const prevGlobalSerialized = localStorage.getItem('cinestream_notifications');
                dataChanged = (userId ? (prevUserSerialized !== serialized) : false) || (prevGlobalSerialized !== serialized);
                if (dataChanged) {
                    if (userId) localStorage.setItem(`ap_notifs_${userId}`, serialized);
                    localStorage.setItem('cinestream_notifications', serialized);
                    window.dispatchEvent(new CustomEvent('ap:notifications-updated', { detail: merged }));
                }
            } catch (e) { }

            // Always call renderNotifications & updateNotifBadge (renderIntoContainer skips DOM writes when signature matches -> 0 jitter)
            renderNotifications();
            updateNotifBadge();
            if (dataChanged && typeof updateProfileNotifBadge === 'function') {
                try { updateProfileNotifBadge(); } catch (e) { }
            }

            // 🚀 DELIVER PENDING UNREAD TOASTS (User returned to site)
            const unread = merged.filter(n => !n.isRead && !n.read && n.show_toast !== false).reverse();
            let toastCount = 0;

            unread.forEach((n) => {
                const notifId = n._id || n.id;
                if (!notifId) return;
                // Không spam toast hàng loạt cho các thông báo broadcast cũ không bật show_toast
                if ((n.is_broadcast || String(notifId).startsWith('ann_')) && !n.show_toast) return;

                const toastKey = `ap_toast_seen_${notifId}`;
                if (!localStorage.getItem(toastKey) && toastCount < 2) {
                    toastCount++;

                    setTimeout(() => {
                        const rawMsg = String(n.message || n.title || '').trim();
                        if (!rawMsg) return;
                        const rawType = String(n.type || 'info').toLowerCase();
                        const notifTitle = String(n.badge_label || n.title || '').trim();

                        if (rawType === 'coin' || rawType === 'success') {
                            let reason = 'Giao dịch thành công';
                            if (rawMsg.includes('\nNội dung:')) {
                                const parts = rawMsg.split('\nNội dung:');
                                reason = parts[1].trim() || 'Biến động tài khoản';
                            } else if (n.title) {
                                reason = n.title;
                            }

                            const numMatch = rawMsg.match(/([+-]?[\d\.,]+)\s*Xu/i);
                            if (numMatch && typeof window.showCoinChange === 'function') {
                                const valStr = numMatch[1].replace(/\./g, '').replace(/,/g, '');
                                const val = parseInt(valStr, 10);
                                if (!isNaN(val)) {
                                    window.showCoinChange(val, reason);
                                } else if (typeof window.showToast === 'function') {
                                    window.showToast(rawMsg, { type: rawType === 'coin' ? 'coin' : 'success', title: notifTitle || undefined, duration: 4800 });
                                }
                            } else if (typeof window.showToast === 'function') {
                                window.showToast(rawMsg, { type: rawType === 'coin' ? 'coin' : 'success', title: notifTitle || undefined, duration: 4800 });
                            }
                        } else if (typeof window.showToast === 'function') {
                            let toastType = 'info';
                            if (rawType === 'tv_app' || rawType === 'app_update' || rawType === 'vip' || rawType === 'promotion') {
                                toastType = 'promo';
                            } else if (rawType === 'error') {
                                toastType = 'error';
                            } else if (rawType === 'warning') {
                                toastType = 'warning';
                            }
                            const safeLink = (n.link && typeof n.link === 'string' && /^(\/|https?:\/\/)/i.test(n.link.trim())) ? n.link.trim() : '';
                            window.showToast(rawMsg, {
                                type: toastType,
                                title: notifTitle || undefined,
                                duration: 5500,
                                onClick: safeLink ? () => { window.location.href = safeLink; } : null
                            });
                        } else if (typeof window.showMessage === 'function') {
                            window.showMessage(rawMsg, rawType);
                        }
                        try { localStorage.setItem(toastKey, 'true'); } catch (_) { }
                    }, 1500 + (toastCount * 2000));
                }
            });
        }
    } catch (e) {
        console.warn('Silent fail: could not sync notifications', e);
    } finally {
        window._notifSyncInFlight = false;
        if (window._pendingForceNotifSync) {
            window._pendingForceNotifSync = false;
            if (_isCurrentClientLoggedIn()) {
                setTimeout(() => {
                    try { window.syncNotifications(true); } catch (_) { }
                }, 30);
            }
        }
    }
};

function formatRelativeNotifTime(dateVal) {
    if (!dateVal) return 'Vừa xong';
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return dateVal;
    const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diffSec < 60) return 'Vừa xong';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
    if (diffSec < 172800) return 'Hôm qua';
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    return `${day}/${month}`;
}

window.getNotifications = function () {
    const user = _getCurrentAuthUser();
    const userId = user ? (user._id || user.id) : null;
    let notifs = [];
    try {
        if (userId) {
            const scopedRaw = localStorage.getItem(`ap_notifs_${userId}`);
            if (scopedRaw !== null) {
                notifs = JSON.parse(scopedRaw || '[]');
            } else {
                notifs = [];
            }
        } else {
            notifs = JSON.parse(localStorage.getItem('cinestream_notifications') || '[]');
        }
    } catch (e) { }

    if (Array.isArray(notifs)) {
        // Clean out legacy invalid / undefined items
        const validNotifs = notifs.filter(n => n && (n.title || n.message || n.content));
        return validNotifs;
    }
    return [];
};

window.createUserNotification = function (opts = {}) {
    const user = (typeof authService !== 'undefined') ? authService.getCurrentUser() : null;
    const userId = user ? (user._id || user.id) : null;
    const notifs = getNotifications();

    const title = opts.title || 'Thông báo hệ thống';
    const message = opts.message || opts.content || '';
    const detail = opts.detail || opts.message || opts.content || '';
    const type = opts.type || 'system'; // 'reward' | 'shop' | 'vip' | 'movie' | 'system'
    const amount = opts.amount != null ? opts.amount : 0;
    const link = opts.link || '/profile?tab=notifications';

    const newNotif = {
        id: 'notif_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
        title,
        message,
        detail,
        type,
        amount,
        link,
        createdAt: new Date().toISOString(),
        read: false,
        isRead: false
    };

    notifs.unshift(newNotif);
    const trimmed = notifs.slice(0, 100);

    try {
        localStorage.setItem('cinestream_notifications', JSON.stringify(trimmed));
        if (userId) localStorage.setItem(`ap_notifs_${userId}`, JSON.stringify(trimmed));
    } catch (e) { }

    // Đồng bộ lên Cloud để không bao giờ bị mất khi đổi thiết bị hoặc reset
    const token = localStorage.getItem('cinestream_token');
    const backendUrl = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) ? API_CONFIG.BACKEND_URL : '/api';
    if (token && backendUrl) {
        fetch(`${backendUrl}/notifications`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(newNotif)
        }).catch(() => { });
    }

    // Dispatch global event
    window.dispatchEvent(new CustomEvent('ap:notifications-updated', { detail: { notif: newNotif, all: trimmed } }));

    renderNotifications();
    updateNotifBadge();
    if (typeof updateProfileNotifBadge === 'function') {
        updateProfileNotifBadge();
    }
    if (typeof renderProfileNotifications === 'function' && typeof currentTab !== 'undefined' && currentTab === 'notifications') {
        const panel = document.getElementById('tabPanel');
        if (panel) panel.innerHTML = renderProfileNotifications();
    }

    // Subtle bell shake animation
    const bell = document.querySelector('#navNotificationBtn .nav-bell-icon') || document.querySelector('#navNotificationBtn svg');
    if (bell) {
        bell.classList.add('notif-bell-shake');
        setTimeout(() => bell.classList.remove('notif-bell-shake'), 2500);
    }

    return newNotif;
};

window.addNotification = function (title, message, type = 'system') {
    return window.createUserNotification({ title, message, detail: message, type });
};

window.setNavNotifFilter = function (filterMode, e) {
    if (e && e.stopPropagation) e.stopPropagation();
    window._navNotifFilter = (filterMode === 'unread') ? 'unread' : 'all';
    if (window.__apNotifMode === 'guest') {
        window.renderGuestNotifications();
        return;
    }
    renderNotifications();
    updateNotifBadge();
};

window.toggleNavNotifPanel = function (e) {
    if (e && e.target && e.target.closest && e.target.closest('#navNotifPanel')) {
        return;
    }
    if (e && e.stopPropagation) e.stopPropagation();
    const panel = document.getElementById('navNotifPanel');
    if (!panel) return;
    const isVisible = (panel.classList.contains('is-open') || panel.classList.contains('opacity-100')) && !panel.classList.contains('invisible');
    if (window.APHeaderBellNotif) {
        window.APHeaderBellNotif.setPanelOpen(!isVisible);
    } else if (isVisible) {
        panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
        panel.classList.remove('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0', 'translate-y-4');
    } else {
        panel.classList.remove('invisible', 'opacity-0', 'scale-95', 'translate-y-3', 'translate-y-4');
        panel.classList.add('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0');
    }
    if (!isVisible) {
        if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn()) {
            try { window.renderGuestNotifications(); } catch (err) { }
            try { window.syncGuestNotifications(true); } catch (err) { }
        } else {
            if (typeof window.renderNotifications === 'function') {
                try { window.renderNotifications(); } catch (err) { }
            }
            if (typeof window.syncNotifications === 'function') {
                try { window.syncNotifications(true); } catch (err) { }
            }
        }
    }
};

window.handleNavNotifClick = function (id) {
    const cleanId = String(id || '');

    // Isolated Guest Mode flow: ap_guest_read_notifs only, zero auth API calls, safe internal/external/inline expand
    if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn()) {
        const api = window.APHeaderBellNotif;
        if (!cleanId || !api) return;
        const guestList = api.buildGuestNotifications();
        const clicked = guestList.find(n => String(n._id || n.id || '') === cleanId);
        const readArr = api.getGuestIdList(api.GUEST_READ_KEY);
        readArr.push(cleanId);
        api.saveGuestIdList(api.GUEST_READ_KEY, readArr);

        const linkInfo = api.getSafeLinkInfo(clicked && clicked.link);
        if (linkInfo.kind === 'external') {
            api.setPanelOpen(false);
            window.renderGuestNotifications();
            try {
                if (typeof gtag === 'function' && /t\.me\//i.test(linkInfo.url)) {
                    gtag('event', 'telegram_notif_join', { source: 'header_bell_guest' });
                }
            } catch (_) { }
            window.open(linkInfo.url, '_blank', 'noopener,noreferrer');
            return;
        }
        if (linkInfo.kind === 'internal' && !api.isProfileInternalPath(linkInfo.url)) {
            api.setPanelOpen(false);
            window.renderGuestNotifications();
            window.location.href = linkInfo.url;
            return;
        }
        // Empty, invalid, or /profile* link -> expand detail inline smoothly without bouncing guest to /profile
        window._apGuestExpandedNotifIds = window._apGuestExpandedNotifIds || {};
        window._apGuestExpandedNotifIds[cleanId] = !window._apGuestExpandedNotifIds[cleanId];
        window.renderGuestNotifications();
        return;
    }

    const clickedNotif = getNotifications().find(n => String(n._id || n.id || '') === cleanId);
    if (cleanId && typeof window.markNotifRead === 'function') {
        window.markNotifRead(cleanId);
    }
    if (window.APHeaderBellNotif) {
        window.APHeaderBellNotif.setPanelOpen(false);
    } else {
        const panel = document.getElementById('navNotifPanel');
        if (panel) {
            panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
            panel.classList.remove('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0');
        }
    }

    const linkInfo = window.APHeaderBellNotif
        ? window.APHeaderBellNotif.getSafeLinkInfo(clickedNotif && clickedNotif.link)
        : { kind: 'default', url: '/profile?tab=notifications' };

    if (linkInfo.kind === 'external') {
        try {
            if (typeof gtag === 'function' && /t\.me\//i.test(linkInfo.url)) {
                gtag('event', 'telegram_notif_join', { source: 'header_bell' });
            }
        } catch (_) {}
        window.open(linkInfo.url, '_blank', 'noopener,noreferrer');
        return;
    }

    if (linkInfo.kind === 'internal') {
        const isNotifTabLink = /^\/profile\?tab=notifications(?:&.*)?$/i.test(linkInfo.url);
        if (!isNotifTabLink) {
            const otherProfileTab = linkInfo.url.match(/^\/profile\?tab=([a-z0-9_-]+)$/i);
            if (otherProfileTab && window.location.pathname.startsWith('/profile') && typeof window.navigateToProfileTab === 'function') {
                window.navigateToProfileTab(otherProfileTab[1]);
                return;
            }
            window.location.href = linkInfo.url;
            return;
        }
    }

    if (window.location.pathname.startsWith('/profile')) {
        if (typeof window.switchTab === 'function') {
            window.switchTab('notifications');
        } else if (typeof switchTab === 'function') {
            switchTab('notifications');
        }
        const openDetailFn = (typeof window.openProfileNotifDetail === 'function')
            ? window.openProfileNotifDetail
            : ((typeof openNotifDetailModal === 'function') ? openNotifDetailModal : null);
        if (openDetailFn && cleanId) {
            setTimeout(() => { try { openDetailFn(cleanId); } catch (_) { } }, 100);
        }
    } else {
        window.location.href = cleanId
            ? `/profile?tab=notifications&notifId=${encodeURIComponent(cleanId)}`
            : '/profile?tab=notifications';
    }
};

window.deleteNavNotif = function (id, e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const cleanId = String(id || '');
    if (!cleanId) return;

    // Isolated Guest Mode dismiss: ap_guest_deleted_notifs only, zero auth API call
    if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn()) {
        const api = window.APHeaderBellNotif;
        if (!api) return;
        const delArr = api.getGuestIdList(api.GUEST_DELETED_KEY);
        delArr.push(cleanId);
        api.saveGuestIdList(api.GUEST_DELETED_KEY, delArr);
        if (window._apGuestExpandedNotifIds) delete window._apGuestExpandedNotifIds[cleanId];
        window.renderGuestNotifications();
        return;
    }

    let user = (typeof authService !== 'undefined' && authService.getCurrentUser) ? authService.getCurrentUser() : null;
    if (!user) {
        try {
            user = JSON.parse(localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user') || 'null');
        } catch (_) { }
    }
    const userId = user ? (user._id || user.id) : null;

    try {
        const delSet = _readDeletedNotifIdSet(userId);
        delSet.add(cleanId);
        _saveDeletedNotifIdSet(userId, delSet);
    } catch (_) { }

    const remaining = getNotifications().filter(n => String(n._id || n.id || '') !== cleanId);
    try {
        localStorage.setItem('cinestream_notifications', JSON.stringify(remaining));
        if (userId) localStorage.setItem(`ap_notifs_${userId}`, JSON.stringify(remaining));
        window.dispatchEvent(new CustomEvent('ap:notifications-updated', { detail: remaining }));
    } catch (_) { }

    renderNotifications();
    updateNotifBadge();
    if (typeof updateProfileNotifBadge === 'function') {
        try { updateProfileNotifBadge(); } catch (_) { }
    }

    const token = (window.authService && typeof window.authService.getToken === 'function')
        ? window.authService.getToken()
        : localStorage.getItem('cinestream_token');
    const backendUrl = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) ? API_CONFIG.BACKEND_URL : '/api';
    if (token && backendUrl) {
        fetch(`${backendUrl}/notifications/${encodeURIComponent(cleanId)}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        }).catch(() => { });
    }
};

window.renderNotifications = function () {
    if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn()) {
        window.renderGuestNotifications();
        return;
    }
    const container = document.getElementById('notifListContainer');
    if (!container) return;

    const notifs = getNotifications();
    const filterMode = window._navNotifFilter === 'unread' ? 'unread' : 'all';
    const unreadCount = notifs.filter(n => !n.isRead && !n.read).length;

    if (window.APHeaderBellNotif) {
        if (typeof window.APHeaderBellNotif.renderIntoContainer === 'function') {
            window.APHeaderBellNotif.renderIntoContainer(container, notifs, filterMode, { mode: 'auth' });
        } else {
            container.innerHTML = window.APHeaderBellNotif.renderItemsHtml(notifs, filterMode, { mode: 'auth' });
        }
        window.APHeaderBellNotif.syncTabUI(unreadCount, filterMode);
    }
};

function updateNotifBadge() {
    if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn()) {
        const api = window.APHeaderBellNotif;
        if (!api) return;
        const guestList = api.buildGuestNotifications();
        const guestUnread = guestList.filter(n => !n.isRead && !n.read).length;
        api.updateBellBadges(guestUnread, window._navNotifFilter || 'all', false);
        return;
    }
    const notifs = getNotifications();
    const unreadCount = notifs.filter(n => !n.isRead && !n.read).length;
    if (window.APHeaderBellNotif) {
        window.APHeaderBellNotif.updateBellBadges(unreadCount, window._navNotifFilter || 'all', true);
    }
}

window.markAllNotifsRead = async function () {
    // Isolated Guest Mode mark-all-read: ap_guest_read_notifs only, zero auth API calls
    if (window.__apNotifMode === 'guest' && !_isCurrentClientLoggedIn()) {
        const api = window.APHeaderBellNotif;
        if (!api) return;
        const list = api.buildGuestNotifications();
        const readArr = api.getGuestIdList(api.GUEST_READ_KEY);
        list.forEach(n => {
            const nid = String(n._id || n.id || '');
            if (nid) readArr.push(nid);
        });
        api.saveGuestIdList(api.GUEST_READ_KEY, readArr);
        window.renderGuestNotifications();
        return;
    }

    let user = (typeof authService !== 'undefined' && authService.getCurrentUser) ? authService.getCurrentUser() : null;
    if (!user) {
        try {
            user = JSON.parse(localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user') || 'null');
        } catch (e) { }
    }
    const userId = user ? (user._id || user.id) : null;
    const notifs = getNotifications();
    const nowTs = Date.now();
    window._apRecentNotifReadOps = window._apRecentNotifReadOps || {};
    notifs.forEach(n => {
        n.read = true;
        n.isRead = true;
        const nid = String(n._id || n.id || '');
        if (nid) {
            window._apRecentNotifReadOps[nid] = { read: true, ts: nowTs };
            try { localStorage.setItem(`ap_toast_seen_${nid}`, 'true'); } catch (e) { }
        }
    });
    try {
        localStorage.setItem('cinestream_notifications', JSON.stringify(notifs));
        if (userId) localStorage.setItem(`ap_notifs_${userId}`, JSON.stringify(notifs));
        window.dispatchEvent(new CustomEvent('ap:notifications-updated', { detail: notifs }));
    } catch (e) { }

    renderNotifications();
    updateNotifBadge();
    if (typeof updateProfileNotifBadge === 'function') {
        try { updateProfileNotifBadge(); } catch (e) { }
    }
    if (typeof renderProfileNotifications === 'function' && typeof currentTab !== 'undefined' && currentTab === 'notifications') {
        const panel = document.getElementById('tabPanel');
        if (panel) panel.innerHTML = renderProfileNotifications();
    }
    if (typeof showToast === 'function') {
        showToast('Đã đánh dấu tất cả thông báo là đã đọc', 'success');
    }

    // Sync to backend
    const token = (window.authService && typeof window.authService.getToken === 'function')
        ? window.authService.getToken()
        : localStorage.getItem('cinestream_token');
    const backendUrl = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) ? API_CONFIG.BACKEND_URL : '/api';
    if (token && backendUrl) {
        fetch(`${backendUrl}/notifications/read-all`, {
            method: 'PUT',
            headers: { 'Authorization': `Bearer ${token}` }
        }).catch(() => { });
    }
};

window.markNotifRead = function (id) {
    const cleanId = String(id || '');
    if (!cleanId) return;
    let user = (typeof authService !== 'undefined' && authService.getCurrentUser) ? authService.getCurrentUser() : null;
    if (!user) {
        try {
            user = JSON.parse(localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user') || 'null');
        } catch (e) { }
    }
    const userId = user ? (user._id || user.id) : null;
    const notifs = getNotifications();
    const idx = notifs.findIndex(n => (String(n.id) === cleanId || String(n._id) === cleanId));
    window._apRecentNotifReadOps = window._apRecentNotifReadOps || {};
    window._apRecentNotifReadOps[cleanId] = { read: true, ts: Date.now() };

    if (idx !== -1) {
        notifs[idx].read = true;
        notifs[idx].isRead = true;
        try {
            localStorage.setItem(`ap_toast_seen_${cleanId}`, 'true');
            localStorage.setItem('cinestream_notifications', JSON.stringify(notifs));
            if (userId) localStorage.setItem(`ap_notifs_${userId}`, JSON.stringify(notifs));
            window.dispatchEvent(new CustomEvent('ap:notifications-updated', { detail: notifs }));
        } catch (e) { }
        renderNotifications();
        updateNotifBadge();
        if (typeof updateProfileNotifBadge === 'function') {
            try { updateProfileNotifBadge(); } catch (e) { }
        }
    }

    const token = (window.authService && typeof window.authService.getToken === 'function')
        ? window.authService.getToken()
        : localStorage.getItem('cinestream_token');
    const backendUrl = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) ? API_CONFIG.BACKEND_URL : '/api';
    if (token && backendUrl) {
        fetch(`${backendUrl}/notifications/${encodeURIComponent(cleanId)}/read`, {
            method: 'PUT',
            headers: { 'Authorization': `Bearer ${token}` }
        }).catch(() => { });
    }
};

window.toggleNotif = async function (id, element) {
    const user = (typeof authService !== 'undefined') ? authService.getCurrentUser() : null;
    if (!user) return;

    // 1. Mark as read in storage & Backend
    const userId = user._id || user.id;
    const notifs = getNotifications();
    const idx = notifs.findIndex(n => (String(n._id) === String(id) || String(n.id) === String(id)));

    if (idx !== -1 && !notifs[idx].isRead && !notifs[idx].read) {
        notifs[idx].isRead = true;
        notifs[idx].read = true;
        try {
            localStorage.setItem(`ap_toast_seen_${id}`, 'true');
            localStorage.setItem('cinestream_notifications', JSON.stringify(notifs));
            if (userId) localStorage.setItem(`ap_notifs_${userId}`, JSON.stringify(notifs));
        } catch (e) { }
        updateNotifBadge();

        // Async sync to backend
        const token = localStorage.getItem('cinestream_token');
        const backendUrl = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) ? API_CONFIG.BACKEND_URL : '/api';
        if (token && backendUrl && id) {
            fetch(`${backendUrl}/notifications/${encodeURIComponent(id)}/read`, {
                method: 'PUT',
                headers: { 'Authorization': `Bearer ${token}` }
            }).catch(() => { });
        }
    }

    // 2. Update UI manually without re-rendering everything
    element.classList.remove('unread');
    const unreadDot = element.querySelector('.notif-unread-dot');
    if (unreadDot) unreadDot.remove();

    // 3. Toggle expand
    const msg = element.querySelector('.notif-msg');
    const expandBtn = element.querySelector('.notif-expand-btn');
    if (msg) {
        const isClamped = msg.classList.contains('line-clamp-2');
        if (isClamped) {
            msg.classList.remove('line-clamp-2');
            msg.style.color = 'rgba(255,255,255,0.9)';
            element.style.backgroundColor = 'rgba(255,255,255,0.03)';
            if (expandBtn) expandBtn.textContent = 'Thu gọn';
        } else {
            msg.classList.add('line-clamp-2');
            msg.style.color = 'rgba(255,255,255,0.4)';
            element.style.backgroundColor = 'transparent';
            if (expandBtn) expandBtn.textContent = 'Xem chi tiết';
        }
    }
};

// Toggle panel outside click logic
document.addEventListener('click', (e) => {
    const btn = document.getElementById('navNotificationBtn');
    const panel = document.getElementById('navNotifPanel');
    if (!panel) return;

    if (btn && btn.contains(e.target)) {
        // Handled by window.toggleNavNotifPanel directly
        return;
    }
    if (!panel.contains(e.target)) {
        if (window.APHeaderBellNotif) {
            window.APHeaderBellNotif.setPanelOpen(false);
        } else {
            panel.classList.add('invisible', 'opacity-0', 'translate-y-3', 'scale-95');
            panel.classList.remove('is-open', 'opacity-100', 'visible', 'translate-y-0', 'scale-100');
        }
    }
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && window.APHeaderBellNotif) {
        window.APHeaderBellNotif.setPanelOpen(false);
    }
});

// Initial notifications render from local cache immediately; defer network sync to avoid 0ms token race
try {
    if (!_isCurrentClientLoggedIn()) {
        window.__apNotifMode = 'guest';
        if (typeof window.renderGuestNotifications === 'function') window.renderGuestNotifications();
    } else {
        window.__apNotifMode = 'auth';
        if (typeof window.renderNotifications === 'function') window.renderNotifications();
        if (typeof updateNotifBadge === 'function') updateNotifBadge();
    }
} catch (e) { }

setTimeout(() => {
    try {
        if (!_isCurrentClientLoggedIn()) {
            window.__apNotifMode = 'guest';
            const recentlySynced = Boolean(window.__apGuestNotifLastTs && (Date.now() - window.__apGuestNotifLastTs < 30000));
            const hasInFlight = Boolean(window.__apGuestNotifInFlight || window._apGuestNotifInFlight);
            if (!recentlySynced && !hasInFlight && typeof window.syncGuestNotifications === 'function') {
                window.syncGuestNotifications(false);
            }
        } else {
            window.__apNotifMode = 'auth';
            if (typeof window.renderNotifications === 'function') window.renderNotifications();
            if (typeof updateNotifBadge === 'function') updateNotifBadge();
            if (typeof syncNotifications === 'function') syncNotifications(false);
        }
    } catch (e) { }
}, 800);



/* ═══════════════════════════════════════════════════════════════════════════
   APhim 2026 Unified Banner Catalog & Site-Wide Ambient Reflection Engine
   - Single Source of Truth for 18 Living Animated Banners (9 Legacy + 9 New 2026)
   - Projects soft ambient reflection (#ap-banner-aura) below global navbar on ALL pages
   - Tints header user pill & renders animated mini banner strip in User Dropdown
   - Supports instant "Thử ánh xạ" live preview across the page & profile hero cover
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
    'use strict';

    const DEFAULT_BANNER = 'banner_default';

    const AP_BANNERS_CATALOG = [
        // Phổ thông (4)
        {
            id: 'banner_default', name: 'Mặc định', rarity: 'common', price: 0, fxLabel: '',
            aura: { p: 'transparent', s: 'transparent', a: 'transparent', e: 'transparent', ring: 'transparent', glow: 'transparent' }
        },
        {
            id: 'banner_gold', name: 'Hoàng Gia Gold', rarity: 'common', price: 200, fxLabel: 'Ánh kim',
            aura: { p: 'rgba(245,158,11,0.42)', s: 'rgba(217,119,6,0.34)', a: 'rgba(253,224,71,0.48)', e: 'rgba(254,240,138,0.9)', ring: 'rgba(245,158,11,0.45)', glow: 'rgba(245,158,11,0.36)' }
        },
        {
            id: 'banner_forest', name: 'Rừng Đêm Dạ Quang', rarity: 'common', price: 300, fxLabel: 'Đom đóm',
            aura: { p: 'rgba(16,185,129,0.4)', s: 'rgba(5,150,105,0.32)', a: 'rgba(110,231,183,0.46)', e: 'rgba(167,243,208,0.88)', ring: 'rgba(16,185,129,0.44)', glow: 'rgba(16,185,129,0.35)' }
        },
        {
            id: 'banner_ocean', name: 'Đại Dương Pha Lê', rarity: 'common', price: 350, fxLabel: 'Sóng biếc',
            aura: { p: 'rgba(2,132,199,0.42)', s: 'rgba(6,182,212,0.34)', a: 'rgba(103,232,249,0.48)', e: 'rgba(186,230,253,0.9)', ring: 'rgba(14,165,233,0.45)', glow: 'rgba(14,165,233,0.36)' }
        },

        // Hiếm (5)
        {
            id: 'banner_cyber', name: 'Cyberpunk Neon 2026', rarity: 'rare', price: 400, fxLabel: 'Lưới Neon',
            aura: { p: 'rgba(147,51,234,0.44)', s: 'rgba(6,182,212,0.38)', a: 'rgba(192,132,252,0.5)', e: 'rgba(103,232,249,0.92)', ring: 'rgba(168,85,247,0.48)', glow: 'rgba(147,51,234,0.4)' }
        },
        {
            id: 'banner_sakura', name: 'Hoa Anh Đào Sakura', rarity: 'rare', price: 600, fxLabel: 'Cánh hoa',
            aura: { p: 'rgba(236,72,153,0.4)', s: 'rgba(244,114,182,0.34)', a: 'rgba(251,113,133,0.46)', e: 'rgba(251,207,232,0.92)', ring: 'rgba(236,72,153,0.44)', glow: 'rgba(236,72,153,0.36)' }
        },
        {
            id: 'banner_frost', name: 'Băng Tuyết Bắc Cực', rarity: 'rare', price: 650, fxLabel: 'Tuyết rơi',
            aura: { p: 'rgba(56,189,248,0.42)', s: 'rgba(14,165,233,0.34)', a: 'rgba(186,230,253,0.52)', e: 'rgba(224,242,254,0.95)', ring: 'rgba(56,189,248,0.48)', glow: 'rgba(56,189,248,0.38)' }
        },
        {
            id: 'banner_sunset', name: 'Sóng Biển Hoàng Hôn', rarity: 'rare', price: 700, fxLabel: 'Hoàng hôn',
            aura: { p: 'rgba(234,88,12,0.44)', s: 'rgba(245,158,11,0.34)', a: 'rgba(251,146,60,0.48)', e: 'rgba(254,215,170,0.92)', ring: 'rgba(234,88,12,0.46)', glow: 'rgba(234,88,12,0.38)' }
        },
        {
            id: 'banner_velvet', name: 'Nhung Tím Huyền Ảo', rarity: 'rare', price: 750, fxLabel: 'Lụa tím',
            aura: { p: 'rgba(124,58,237,0.44)', s: 'rgba(217,70,239,0.34)', a: 'rgba(232,121,249,0.46)', e: 'rgba(245,208,254,0.9)', ring: 'rgba(168,85,247,0.46)', glow: 'rgba(124,58,237,0.38)' }
        },

        // Sử Thi (5)
        {
            id: 'banner_space', name: 'Vũ Trụ Starry Night', rarity: 'epic', price: 900, fxLabel: 'Ngàn sao',
            aura: { p: 'rgba(79,70,229,0.46)', s: 'rgba(124,58,237,0.38)', a: 'rgba(165,180,252,0.5)', e: 'rgba(199,210,254,0.94)', ring: 'rgba(99,102,241,0.5)', glow: 'rgba(79,70,229,0.42)' }
        },
        {
            id: 'banner_aurora', name: 'Cực Quang Bắc Đẩu', rarity: 'epic', price: 1100, fxLabel: 'Cực quang',
            aura: { p: 'rgba(16,185,129,0.44)', s: 'rgba(139,92,246,0.4)', a: 'rgba(34,211,238,0.52)', e: 'rgba(167,243,208,0.94)', ring: 'rgba(34,211,238,0.5)', glow: 'rgba(16,185,129,0.42)' }
        },
        {
            id: 'banner_meteor', name: 'Thiên Thạch Rực Rỡ', rarity: 'epic', price: 1200, fxLabel: 'Sao băng',
            aura: { p: 'rgba(220,38,38,0.46)', s: 'rgba(234,88,12,0.4)', a: 'rgba(250,204,21,0.5)', e: 'rgba(254,240,138,0.95)', ring: 'rgba(234,88,12,0.52)', glow: 'rgba(220,38,38,0.42)' }
        },
        {
            id: 'banner_bloodmoon', name: 'Huyết Nguyệt Ma Pháp', rarity: 'epic', price: 1300, fxLabel: 'Nhật thực',
            aura: { p: 'rgba(190,18,60,0.48)', s: 'rgba(225,29,72,0.38)', a: 'rgba(251,113,133,0.5)', e: 'rgba(254,205,211,0.92)', ring: 'rgba(225,29,72,0.52)', glow: 'rgba(190,18,60,0.44)' }
        },
        {
            id: 'banner_jade', name: 'Ngọc Bích Đế Đô', rarity: 'epic', price: 1350, fxLabel: 'Ngọc quang',
            aura: { p: 'rgba(13,148,136,0.44)', s: 'rgba(245,158,11,0.36)', a: 'rgba(94,234,212,0.5)', e: 'rgba(254,240,138,0.92)', ring: 'rgba(20,184,166,0.5)', glow: 'rgba(13,148,136,0.4)' }
        },

        // Huyền Thoại (4)
        {
            id: 'banner_cinema', name: 'Bom Tấn Rạp Phim', rarity: 'legendary', price: 1500, fxLabel: 'Đèn rạp',
            aura: { p: 'rgba(185,28,28,0.48)', s: 'rgba(245,158,11,0.44)', a: 'rgba(254,240,138,0.55)', e: 'rgba(255,251,235,0.96)', ring: 'rgba(245,158,11,0.58)', glow: 'rgba(220,38,38,0.45)' }
        },
        {
            id: 'banner_holo', name: 'Hologram Prism 2026', rarity: 'legendary', price: 1800, fxLabel: 'Xà cừ 3D',
            aura: { p: 'rgba(129,140,248,0.46)', s: 'rgba(244,114,182,0.44)', a: 'rgba(34,211,238,0.52)', e: 'rgba(255,255,255,0.95)', ring: 'rgba(129,140,248,0.56)', glow: 'rgba(244,114,182,0.44)' }
        },
        {
            id: 'banner_matrix', name: 'Matrix Cyber Storm', rarity: 'legendary', price: 1900, fxLabel: 'Mưa mã',
            aura: { p: 'rgba(22,163,74,0.48)', s: 'rgba(16,185,129,0.42)', a: 'rgba(74,222,128,0.54)', e: 'rgba(220,252,231,0.95)', ring: 'rgba(34,197,94,0.56)', glow: 'rgba(22,163,74,0.44)' }
        },
        {
            id: 'banner_divine', name: 'Thiên Đường Thần Thánh', rarity: 'legendary', price: 2200, fxLabel: 'Hào quang',
            aura: { p: 'rgba(245,158,11,0.5)', s: 'rgba(253,224,71,0.46)', a: 'rgba(255,251,235,0.62)', e: 'rgba(255,255,255,1)', ring: 'rgba(251,191,36,0.65)', glow: 'rgba(245,158,11,0.5)' }
        }
    ];

    const BANNERS_MAP = {};
    AP_BANNERS_CATALOG.forEach(function (b) {
        BANNERS_MAP[b.id] = b;
    });

    window.AP_BANNERS_CATALOG = AP_BANNERS_CATALOG;
    window.BANNERS_MAP = BANNERS_MAP;

    let _previewTimer = null;
    let _activePreviewId = '';

    function isUserLoggedIn() {
        try {
            if (typeof authService !== 'undefined' && typeof authService.isLoggedIn === 'function') {
                return Boolean(authService.isLoggedIn());
            }
            const savedUser = JSON.parse(localStorage.getItem('cinestream_user') || 'null');
            const token = localStorage.getItem('cinestream_token');
            return Boolean(savedUser && (savedUser._id || savedUser.id || savedUser.email || savedUser.username) && token);
        } catch (e) {
            return false;
        }
    }

    function getEquippedBannerId() {
        try {
            if (!isUserLoggedIn()) return DEFAULT_BANNER;
            const savedUser = JSON.parse(localStorage.getItem('cinestream_user') || 'null');
            const raw = (savedUser && (savedUser.equippedBanner || savedUser.equipped_banner))
                || localStorage.getItem('ap_equipped_banner')
                || DEFAULT_BANNER;
            return BANNERS_MAP[raw] ? raw : DEFAULT_BANNER;
        } catch (error) {
            return DEFAULT_BANNER;
        }
    }

    function getAuraElement() {
        let aura = document.getElementById('ap-banner-aura');
        if (!aura) {
            aura = document.createElement('div');
            aura.id = 'ap-banner-aura';
            aura.setAttribute('aria-hidden', 'true');
            if (document.body) {
                document.body.appendChild(aura);
            } else {
                document.addEventListener('DOMContentLoaded', function () {
                    if (!document.getElementById('ap-banner-aura') && document.body) {
                        document.body.appendChild(aura);
                    }
                }, { once: true });
            }
        } else if (aura.parentElement && aura.parentElement !== document.body) {
            document.body.appendChild(aura);
        }
        return aura;
    }

    function stripBannerClasses(el) {
        if (!el || !el.classList) return;
        Array.from(el.classList).forEach(function (c) {
            if (c.startsWith('ap-banner-') || c.startsWith('ap-bn-')) el.classList.remove(c);
        });
    }

    function applyBannerClassToElement(el, bannerId, role) {
        if (!el) return;
        const cleanId = (bannerId && BANNERS_MAP[bannerId]) ? bannerId : DEFAULT_BANNER;
        const isCustom = cleanId !== DEFAULT_BANNER && cleanId !== 'none';
        stripBannerClasses(el);
        el.classList.add('ap-banner-surface', 'ap-banner-' + cleanId, 'ap-bn-' + cleanId);
        el.classList.toggle('has-custom-banner', isCustom);

        // Preserve structural positioning WITHOUT inline background override so CSS ::before/::after animations play!
        el.style.removeProperty('background');
        el.style.removeProperty('background-image');
        el.style.removeProperty('background-color');
        el.style.removeProperty('background-size');
        el.style.removeProperty('animation');

        if (role === 'sidebar') {
            el.style.position = 'absolute';
            el.style.inset = '0';
            el.style.width = '100%';
            el.style.height = '100%';
            el.style.minHeight = '100%';
            el.style.borderRadius = 'inherit';
            el.style.zIndex = '1';
            el.style.overflow = 'hidden';
        } else if (role === 'right') {
            el.style.height = '105px';
            el.style.minHeight = '105px';
            el.style.position = 'relative';
            el.style.overflow = 'hidden';
            el.style.flexShrink = '0';
        }
    }

    function syncDropdownBannerStrips(bannerId) {
        const cleanId = (bannerId && BANNERS_MAP[bannerId]) ? bannerId : DEFAULT_BANNER;
        const isCustom = isUserLoggedIn() && cleanId !== DEFAULT_BANNER && cleanId !== 'none';
        document.querySelectorAll('.ap-user-dropdown-menu').forEach(function (menu) {
            let strip = menu.querySelector(':scope > .ap-dm-banner-strip');
            if (!isCustom) {
                if (strip) strip.remove();
                menu.classList.remove('has-ap-banner');
                return;
            }
            if (!strip) {
                strip = document.createElement('div');
                strip.className = 'ap-dm-banner-strip';
                strip.setAttribute('aria-hidden', 'true');
                menu.insertBefore(strip, menu.firstChild);
            }
            stripBannerClasses(strip);
            strip.classList.add('ap-banner-surface', 'ap-bn-' + cleanId);
            menu.classList.add('has-ap-banner');
        });
    }
    window.syncDropdownBannerStrips = syncDropdownBannerStrips;

    function syncProfileCoverElements(bannerId) {
        const targets = document.querySelectorAll('#sidebarCoverEl, .sidebar-cover, #rightCoverEl, .avatar-panel-cover');
        targets.forEach(function (el) {
            const isSidebar = el.id === 'sidebarCoverEl' || el.classList.contains('sidebar-cover');
            const isRight = el.id === 'rightCoverEl' || el.classList.contains('avatar-panel-cover');
            applyBannerClassToElement(el, bannerId, isSidebar ? 'sidebar' : (isRight ? 'right' : ''));
        });
    }

    function applyProfileBannerAura(bannerId, opts) {
        const isPreview = Boolean(opts && opts.preview);
        const aura = getAuraElement();
        const root = document.documentElement;

        if (!isUserLoggedIn() && !isPreview) {
            if (aura) {
                aura.dataset.banner = DEFAULT_BANNER;
                aura.classList.remove('is-active', 'is-previewing');
                aura.style.display = 'none';
            }
            if (root) {
                root.removeAttribute('data-ap-banner');
                root.style.removeProperty('--ap-bn-ring');
                root.style.removeProperty('--ap-bn-glow');
                root.style.removeProperty('--ap-aura-p');
                root.style.removeProperty('--ap-aura-s');
                root.style.removeProperty('--ap-aura-a');
                root.style.removeProperty('--ap-aura-e');
            }
            syncDropdownBannerStrips(DEFAULT_BANNER);
            return;
        }

        const rawId = bannerId || _activePreviewId || getEquippedBannerId();
        const cleanId = BANNERS_MAP[rawId] ? rawId : DEFAULT_BANNER;
        const def = BANNERS_MAP[cleanId] || BANNERS_MAP[DEFAULT_BANNER];
        const isActive = Boolean(cleanId && cleanId !== DEFAULT_BANNER && cleanId !== 'none');

        if (aura) {
            aura.dataset.banner = cleanId;
            if (isActive && def.aura) {
                aura.style.setProperty('--aura-primary', def.aura.p);
                aura.style.setProperty('--aura-secondary', def.aura.s);
                aura.style.setProperty('--aura-accent', def.aura.a);
                aura.style.setProperty('--aura-edge', def.aura.e);
            }
            aura.classList.toggle('is-active', isActive);
            aura.classList.toggle('is-previewing', isActive && isPreview);
            aura.style.display = isActive ? 'block' : 'none';
        }

        if (root) {
            if (isActive && def.aura) {
                root.setAttribute('data-ap-banner', cleanId);
                root.style.setProperty('--ap-bn-ring', def.aura.ring);
                root.style.setProperty('--ap-bn-glow', def.aura.glow);
                root.style.setProperty('--ap-aura-p', def.aura.p);
                root.style.setProperty('--ap-aura-s', def.aura.s);
                root.style.setProperty('--ap-aura-a', def.aura.a);
                root.style.setProperty('--ap-aura-e', def.aura.e);
            } else {
                root.removeAttribute('data-ap-banner');
                root.style.removeProperty('--ap-bn-ring');
                root.style.removeProperty('--ap-bn-glow');
                root.style.removeProperty('--ap-aura-p');
                root.style.removeProperty('--ap-aura-s');
                root.style.removeProperty('--ap-aura-a');
                root.style.removeProperty('--ap-aura-e');
            }
        }

        syncDropdownBannerStrips(cleanId);
    }

    function stopBannerPreview() {
        if (_previewTimer) {
            clearTimeout(_previewTimer);
            _previewTimer = null;
        }
        _activePreviewId = '';
        const realId = getEquippedBannerId();
        applyProfileBannerAura(realId, { preview: false });
        syncProfileCoverElements(realId);
        document.querySelectorAll('.shop-banner-try-btn.is-active').forEach(function (b) {
            b.classList.remove('is-active');
            b.textContent = 'Thử';
        });
        const toast = document.getElementById('ap-banner-preview-toast');
        if (toast) toast.classList.remove('is-show');
    }
    window.stopBannerPreview = stopBannerPreview;

    function previewProfileBannerAura(bannerId, event) {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        const cleanId = BANNERS_MAP[bannerId] ? bannerId : DEFAULT_BANNER;
        if (_activePreviewId === cleanId) {
            stopBannerPreview();
            return;
        }
        if (_previewTimer) clearTimeout(_previewTimer);
        _activePreviewId = cleanId;
        const def = BANNERS_MAP[cleanId];

        applyProfileBannerAura(cleanId, { preview: true });
        syncProfileCoverElements(cleanId);

        document.querySelectorAll('.shop-banner-try-btn').forEach(function (b) {
            const match = b.getAttribute('data-try-banner') === cleanId;
            b.classList.toggle('is-active', match);
            b.textContent = match ? 'Đang thử' : 'Thử';
        });

        let toast = document.getElementById('ap-banner-preview-toast');
        if (!toast && document.body) {
            toast = document.createElement('div');
            toast.id = 'ap-banner-preview-toast';
            document.body.appendChild(toast);
        }
        if (toast) {
            toast.innerHTML = '<span>✨ Đang thử ánh xạ: <strong>' + String(def.name || '').replace(/</g, '&lt;') + '</strong></span><button type="button" onclick="window.stopBannerPreview()">Tắt</button>';
            toast.classList.add('is-show');
        }

        _previewTimer = setTimeout(stopBannerPreview, 6000);
    }
    window.previewProfileBannerAura = previewProfileBannerAura;
    window.applyProfileBannerAura = applyProfileBannerAura;
    window.applyBannerSurfaceClass = applyBannerClassToElement;

    // Unified global applyEquippedBanner (supersedes legacy inline flat-gradient versions!)
    window.applyEquippedBanner = function (coverEl, u) {
        const raw = (u && (u.equippedBanner || u.equipped_banner)) || getEquippedBannerId();
        const cleanId = BANNERS_MAP[raw] ? raw : DEFAULT_BANNER;
        if (coverEl) {
            const isSidebar = coverEl.id === 'sidebarCoverEl' || coverEl.classList.contains('sidebar-cover');
            const isRight = coverEl.id === 'rightCoverEl' || coverEl.classList.contains('avatar-panel-cover');
            applyBannerClassToElement(coverEl, cleanId, isSidebar ? 'sidebar' : (isRight ? 'right' : ''));
        } else {
            syncProfileCoverElements(cleanId);
        }
        if (!_activePreviewId) {
            applyProfileBannerAura(cleanId);
        }
    };

    function bootstrap() {
        applyProfileBannerAura();
        syncProfileCoverElements(getEquippedBannerId());
    }

    if (document.body) {
        bootstrap();
    }
    document.addEventListener('DOMContentLoaded', bootstrap);
    window.addEventListener('load', function () {
        bootstrap();
        // Catch late-hydrated dropdown menus created by user-ui.js
        setTimeout(function () { syncDropdownBannerStrips(_activePreviewId || getEquippedBannerId()); }, 600);
    });

    window.addEventListener('aphim:banner-equipped', function (event) {
        if (_previewTimer) { clearTimeout(_previewTimer); _previewTimer = null; }
        _activePreviewId = '';
        const toast = document.getElementById('ap-banner-preview-toast');
        if (toast) toast.classList.remove('is-show');
        const id = (event.detail && event.detail.bannerId) || getEquippedBannerId();
        applyProfileBannerAura(id);
        syncProfileCoverElements(id);
    });

    window.addEventListener('ap:user-updated', bootstrap);
    window.addEventListener('auth:profileUpdated', bootstrap);
    window.addEventListener('auth:login', bootstrap);
    window.addEventListener('auth:logout', function () {
        try { localStorage.removeItem('ap_equipped_banner'); } catch (e) { }
        stopBannerPreview();
        applyProfileBannerAura(DEFAULT_BANNER);
        syncProfileCoverElements(DEFAULT_BANNER);
    });

    document.addEventListener('click', function (ev) {
        if (ev.target && ev.target.closest && ev.target.closest('.ap-user-bar-trigger')) {
            syncDropdownBannerStrips(_activePreviewId || getEquippedBannerId());
        }
    }, true);

    window.addEventListener('storage', function (event) {
        if (event.key === 'ap_equipped_banner' || event.key === 'cinestream_user' || event.key === 'cinestream_token') {
            bootstrap();
        }
    });

    // Cross-tab instant banner aura sync
    try {
        if (typeof BroadcastChannel !== 'undefined') {
            const bc = new BroadcastChannel('ap_user_sync');
            bc.onmessage = function (ev) {
                if (ev && ev.data && ev.data.type === 'banner_updated') {
                    if (ev.data.bannerId) {
                        try { localStorage.setItem('ap_equipped_banner', ev.data.bannerId); } catch (_) { }
                    }
                    applyProfileBannerAura(ev.data.bannerId || getEquippedBannerId());
                    syncProfileCoverElements(ev.data.bannerId || getEquippedBannerId());
                }
            };
        }
    } catch (_) { }
})();

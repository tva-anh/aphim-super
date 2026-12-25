/* APhim Profile Page Logic (Extracted from views/profile.ejs for long-term browser caching) */
      // ═══ PROFILE PAGE LOGIC ═══
      let currentTab = 'account';
      let currentUser = null;

      // Security Helpers: Prevent Stored/DOM XSS across all user & external API fields
      function _escHtml(val) {
        return String(val == null ? '' : val)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }
      function _safeUrl(url, fallback) {
        const fb = fallback || '';
        if (!url || typeof url !== 'string') return fb;
        const t = url.trim();
        if (/^(javascript:|vbscript:|data:image\/svg|data:text\/html)/i.test(t)) return fb;
        if (/^(https?:\/\/|\/|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(t)) return t;
        return fb;
      }
      const PROFILE_POSTER_FALLBACK = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 300'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%231e2436'/%3E%3Cstop offset='100%25' stop-color='%230f1320'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='200' height='300' fill='url(%23g)'/%3E%3Ccircle cx='100' cy='135' r='26' fill='rgba(250,204,21,0.12)' stroke='%23facc15' stroke-opacity='0.45' stroke-width='2'/%3E%3Cpolygon points='94,124 112,135 94,146' fill='%23facc15' fill-opacity='0.75'/%3E%3Ctext x='100' y='184' text-anchor='middle' fill='%2394a3b8' font-family='sans-serif' font-size='12' font-weight='700'%3EA PHIM%3C/text%3E%3C/svg%3E";

      // Dọn dẹp dữ liệu test cũ để luôn dùng tài khoản & dữ liệu thật từ cơ sở dữ liệu
      function purgeLegacyTestData() {
        try {
          const u = getUser();
          if (u && (u.email === 'testuser@aphim.vn' || u.id === 'test_user_vip' || u.id === 'demo_user_test')) {
            localStorage.removeItem('cinestream_user');
            localStorage.removeItem('cinestream_token');
            localStorage.removeItem('cinestream_favorites');
            localStorage.removeItem('cinestream_watch_history');
            localStorage.removeItem('cinestream_watch_progress');
            localStorage.removeItem('cinestream_playlists');
            localStorage.removeItem('cinestream_xu');
          }
        } catch (e) { }
      }
      purgeLegacyTestData();

      function getUser() {
        try {
          if (typeof authService !== 'undefined' && typeof authService.getCurrentUser === 'function') {
            const u = authService.getCurrentUser();
            if (u) return u;
          }
          return JSON.parse(localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user') || 'null');
        } catch (e) { return null; }
      }

      function getProfileCoins(u) {
        if (!u) u = currentUser || getUser();
        if (u && (u.xu != null || u.coins != null)) {
          const val = Number(u.xu != null ? u.xu : u.coins);
          localStorage.setItem('cinestream_xu', String(val));
          return val;
        }
        if (typeof window.GamificationCore !== 'undefined' && typeof window.GamificationCore.getXu === 'function') {
          return window.GamificationCore.getXu();
        }
        const rawLocal = localStorage.getItem('cinestream_xu');
        if (rawLocal !== null && rawLocal !== '' && !isNaN(Number(rawLocal))) {
          return Number(rawLocal);
        }
        return 20;
      }
      window.getProfileCoins = getProfileCoins;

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

      const PROFILE_FRAME_ID_TO_CLASS = {
        vien_don: 'av-frame-simple',
        dut_doan: 'av-frame-dash',
        vien_kep: 'av-frame-double',
        hao_quang: 'av-frame-glow',
        neon: 'av-frame-neon',
        film: 'av-frame-film',
        vhs: 'av-frame-vhs',
        gradient: 'av-frame-gradient',
        trai_tim: 'av-frame-heart',
        tai_tho: 'av-frame-bunny',
        canh_than: 'av-frame-angel-wings',
        sung_quy: 'av-frame-devil',
        ech_xanh: 'av-frame-frog',
        meo_hong: 'av-frame-cat_pink',
        cao_cam: 'av-frame-fox_orange',
        meo_lam: 'av-frame-cat_blue',
        rotate: 'av-frame-rotate',
        sam_chop: 'av-frame-lightning',
        lap_lanh: 'av-frame-sparkle',
        hologram: 'av-frame-hologram-v2',
        hoang_gia: 'av-frame-royal-v2',
        vang_oscar: 'av-frame-oscar-v2',
        cau_vong: 'av-frame-rainbow-v2',
        rong_bay: 'av-frame-dragon',
        meo_den: 'av-frame-purple_glow',
        meo_canh: 'av-frame-rose',
        phu_thuy: 'av-frame-witch-v2',
        thien_than: 'av-frame-angel-v2',
        fire: 'av-frame-fire-mythic',
        ice: 'av-frame-ice-v2',
        lightning2: 'av-frame-lightning-mythic',
        gold_oscar: 'av-frame-oscar-v2',
        sakura: 'av-frame-sakura',
        matrix: 'av-frame-matrix',
        cyber: 'av-frame-cyber',
        galaxy: 'av-frame-galaxy-v2',
        phoenix: 'av-frame-phoenix',
        diamond: 'av-frame-diamond-v2',
        winter: 'av-frame-snow',
        dragon_v2: 'av-frame-dragon-v2',
        king_crown: 'av-frame-king',
        storm_v2: 'av-frame-storm'
      };

      function _syncProfileSessionBanner(forceExpired) {
        try {
          const isExpired = typeof forceExpired === 'boolean'
            ? forceExpired
            : Boolean(typeof authService !== 'undefined' && authService && authService._tokenExpired);
          const existing = document.getElementById('apProfileSessionBanner');
          if (!isExpired) {
            if (existing) existing.remove();
            return;
          }
          if (existing) return;
          const tabPanel = document.getElementById('tabPanel');
          const parent = tabPanel ? tabPanel.parentNode : document.querySelector('.profile-content');
          if (!parent) return;

          const banner = document.createElement('div');
          banner.id = 'apProfileSessionBanner';
          banner.setAttribute('role', 'alert');
          banner.style.cssText = [
            'display:flex',
            'align-items:center',
            'justify-content:space-between',
            'gap:12px',
            'flex-wrap:wrap',
            'margin:0 0 16px 0',
            'padding:12px 16px',
            'border-radius:14px',
            'border:1px solid rgba(245,158,11,0.45)',
            'background:linear-gradient(135deg, rgba(245,158,11,0.16) 0%, rgba(239,68,68,0.14) 100%)',
            'color:inherit',
            'box-shadow:0 8px 24px rgba(0,0,0,0.12)'
          ].join(';');
          banner.innerHTML =
            '<div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">' +
              '<span style="font-size:18px;line-height:1;flex-shrink:0;">⚠️</span>' +
              '<div style="font-size:13px;line-height:1.45;">' +
                '<strong style="display:block;font-weight:800;margin-bottom:2px;">Phiên đăng nhập đã hết hạn</strong>' +
                '<span style="opacity:0.9;">Thay đổi hồ sơ (icon, ảnh đại diện, giới tính, trang bị...) sẽ chưa thể lưu lên máy chủ cho đến khi bạn đăng nhập lại.</span>' +
              '</div>' +
            '</div>' +
            '<button type="button" onclick="window._reloginFromExpiredSession()" style="flex-shrink:0;padding:8px 14px;border-radius:10px;border:none;cursor:pointer;font-size:12.5px;font-weight:800;background:linear-gradient(135deg,#f59e0b 0%,#ea580c 100%);color:#fff;box-shadow:0 4px 12px rgba(234,88,12,0.35);">Đăng nhập lại</button>';

          if (tabPanel && tabPanel.parentNode === parent) {
            parent.insertBefore(banner, tabPanel);
          } else {
            parent.prepend(banner);
          }
        } catch (e) { }
      }
      window._syncProfileSessionBanner = _syncProfileSessionBanner;

      function _reloginFromExpiredSession() {
        if (typeof window.showAuthModal === 'function') {
          window.showAuthModal('login');
          return;
        }
        if (typeof doLogout === 'function') {
          doLogout();
        } else if (typeof authService !== 'undefined' && typeof authService.logout === 'function') {
          authService.logout();
        }
      }
      window._reloginFromExpiredSession = _reloginFromExpiredSession;

      function _isProfileCloudSynced(res) {
        return Boolean(res && res.success === true && !res.tokenExpired && !res.savedLocalOnly);
      }

      function _getProfileSyncWarning(res, actionLabel) {
        if (res && res.tokenExpired) {
          _syncProfileSessionBanner(true);
          return '⚠️ Chưa đồng bộ được lên server (phiên đăng nhập hết hạn) — vui lòng đăng nhập lại!';
        }
        if (res && res.success === false && res.message) {
          return `⚠️ ${res.message}`;
        }
        return `⚠️ Chưa đồng bộ được ${actionLabel || 'thay đổi'} lên server (phiên hết hạn hoặc lỗi mạng) — vui lòng thử lại hoặc đăng nhập lại!`;
      }

      function _getTabSenderId() {
        if (typeof authService !== 'undefined' && authService && authService.instanceId) {
          return authService.instanceId;
        }
        if (window.authService && window.authService.instanceId) {
          return window.authService.instanceId;
        }
        if (!window._apProfileTabSenderId) {
          window._apProfileTabSenderId = 'prof_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
        }
        return window._apProfileTabSenderId;
      }

      function _broadcastCrossTab(channelName, payload) {
        try {
          if (typeof BroadcastChannel === 'undefined') return;
          const bc = new BroadcastChannel(channelName);
          bc.postMessage(Object.assign({}, payload, { senderId: _getTabSenderId() }));
          bc.close();
        } catch (e) { }
      }

      function _resolveShopFramePayload(id) {
        const cleanId = String(id || '').trim();
        if (!cleanId || cleanId === 'frame_none' || cleanId === 'none') {
          return { id: 'frame_none', frameUrl: '', frameClass: '' };
        }
        let frameUrl = '';
        let frameClass = '';

        if (/^(https?:\/\/|data:image\/)/i.test(cleanId)) {
          frameUrl = cleanId;
        } else {
          const shopItem = (window._shopFramesMap && window._shopFramesMap[cleanId]) || null;
          if (shopItem) {
            if (typeof shopItem === 'string') frameUrl = shopItem;
            else {
              if (shopItem.frameImg) frameUrl = shopItem.frameImg;
              if (shopItem.class) frameClass = shopItem.class;
            }
          }
          if (!frameUrl && window.DISCORD_FRAMES_MAP && window.DISCORD_FRAMES_MAP[cleanId]) {
            frameUrl = window.DISCORD_FRAMES_MAP[cleanId];
          }
          if (!frameUrl && typeof window.resolveFrameUrl === 'function') {
            try {
              const resolvedUrl = window.resolveFrameUrl(cleanId);
              if (resolvedUrl) frameUrl = resolvedUrl;
            } catch (e) { }
          }
          if (!frameUrl && !frameClass) {
            const globalClassMap = (typeof window.FRAME_ID_TO_CLASS === 'object' && window.FRAME_ID_TO_CLASS) || PROFILE_FRAME_ID_TO_CLASS;
            if (Object.prototype.hasOwnProperty.call(globalClassMap, cleanId)) {
              frameClass = globalClassMap[cleanId];
            } else if (Object.prototype.hasOwnProperty.call(PROFILE_FRAME_ID_TO_CLASS, cleanId)) {
              frameClass = PROFILE_FRAME_ID_TO_CLASS[cleanId];
            } else if (cleanId.startsWith('av-frame-')) {
              frameClass = cleanId;
            }
          }
        }

        if (frameUrl) {
          frameClass = '';
        } else if (frameClass) {
          frameUrl = '';
        }

        return { id: cleanId, frameUrl, frameClass };
      }

      function applyEquippedBanner(coverEl, u) {
        const targets = coverEl ? [coverEl] : Array.from(document.querySelectorAll('#sidebarCoverEl, .sidebar-cover, #rightCoverEl, .avatar-panel-cover'));
        const rawBanner = u && (u.equippedBanner !== undefined ? u.equippedBanner
          : (u.equipped_banner !== undefined ? u.equipped_banner
            : (u.banner_aura !== undefined ? u.banner_aura : u.profile_aura)));
        const bannerId = (rawBanner !== undefined && rawBanner !== null)
          ? (rawBanner || 'banner_default')
          : (localStorage.getItem('ap_equipped_banner') || 'banner_default');
        const validMap = window.BANNERS_MAP || BANNERS_MAP;
        const cleanId = validMap[bannerId] ? bannerId : 'banner_default';
        const rawCover = (u && u.profileCover !== undefined) ? u.profileCover
          : (u && u.profile_cover !== undefined ? u.profile_cover : localStorage.getItem('ap_profile_cover'));
        const safeCoverUrl = (cleanId === 'banner_default' && rawCover) ? _safeUrl(String(rawCover), '') : '';

        targets.forEach(el => {
          if (!el) return;
          const isSidebar = el.id === 'sidebarCoverEl' || el.classList.contains('sidebar-cover');
          const isRight = el.classList.contains('avatar-panel-cover') || el.id === 'rightCoverEl';
          if (typeof window.applyBannerSurfaceClass === 'function') {
            window.applyBannerSurfaceClass(el, cleanId, isSidebar ? 'sidebar' : (isRight ? 'right' : ''));
          } else {
            Array.from(el.classList).forEach(c => {
              if (c.startsWith('ap-banner-') || c.startsWith('ap-bn-')) el.classList.remove(c);
            });
            el.classList.add('ap-banner-surface', `ap-banner-${cleanId}`, `ap-bn-${cleanId}`);
            el.classList.toggle('has-custom-banner', cleanId !== 'banner_default' && cleanId !== 'none');
            el.style.removeProperty('background');
            el.style.removeProperty('background-image');
            if (isSidebar) {
              el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;min-height:100%;border-radius:inherit;z-index:1;overflow:hidden;';
            } else if (isRight) {
              el.style.cssText = 'height:105px;min-height:105px;position:relative;overflow:hidden;flex-shrink:0;';
            }
          }
          if (safeCoverUrl) {
            el.style.backgroundImage = `url("${safeCoverUrl.replace(/"/g, '\\"')}")`;
            el.style.backgroundSize = 'cover';
            el.style.backgroundPosition = 'center';
            el.classList.add('has-custom-banner');
          } else {
            el.style.removeProperty('background-image');
          }
        });

        // Đồng bộ ánh xạ hào quang toàn trang & dropdown
        if (typeof window.applyProfileBannerAura === 'function') {
          window.applyProfileBannerAura(cleanId);
        }
        window.dispatchEvent(new CustomEvent('aphim:banner-equipped', { detail: { bannerId: cleanId, profileCover: safeCoverUrl } }));
      }
      window.applyEquippedBanner = applyEquippedBanner;

      async function updateProfileCover(coverUrl, auraId) {
        const cleanCover = coverUrl ? _safeUrl(String(coverUrl), '') : '';
        if (coverUrl && !cleanCover) {
          if (typeof showToast === 'function') showToast('⚠️ URL ảnh bìa không hợp lệ!', 'warning');
          return { success: false };
        }
        const cleanAura = auraId !== undefined
          ? String(auraId || '').trim()
          : ((currentUser && (currentUser.banner_aura || currentUser.profile_aura || currentUser.equippedBanner || currentUser.equipped_banner)) || '');
        const normalizedAura = (cleanAura && cleanAura !== 'banner_default' && cleanAura !== 'none') ? cleanAura : '';

        if (!currentUser) currentUser = getUser() || {};
        currentUser.profileCover = cleanCover;
        currentUser.profile_cover = cleanCover;
        if (auraId !== undefined) {
          currentUser.banner_aura = normalizedAura;
          currentUser.profile_aura = normalizedAura;
          currentUser.equippedBanner = normalizedAura || 'banner_default';
          currentUser.equipped_banner = normalizedAura || 'banner_default';
        }
        try {
          if (cleanCover) localStorage.setItem('ap_profile_cover', cleanCover);
          else localStorage.removeItem('ap_profile_cover');
          if (auraId !== undefined) localStorage.setItem('ap_equipped_banner', normalizedAura || 'banner_default');
          localStorage.setItem('cinestream_user', JSON.stringify(currentUser));
        } catch (e) { }

        const payload = {
          profile_cover: cleanCover,
          profileCover: cleanCover,
          banner_aura: normalizedAura,
          profile_aura: normalizedAura,
          bannerAura: normalizedAura,
          profileAura: normalizedAura
        };
        if (auraId !== undefined) {
          payload.equippedBanner = normalizedAura || 'banner_default';
          payload.equipped_banner = normalizedAura || 'banner_default';
        }

        let res = null;
        if (typeof authService !== 'undefined' && typeof authService.updateProfile === 'function') {
          try {
            res = await authService.updateProfile(payload);
          } catch (e) {
            res = { success: false, savedLocalOnly: true, message: 'Không thể kết nối máy chủ khi lưu ảnh bìa.' };
          }
        }
        if (!_isProfileCloudSynced(res)) {
          if (typeof showToast === 'function') showToast(_getProfileSyncWarning(res, 'ảnh bìa / hào quang'), 'warning', 4000);
          return { success: false, res };
        }
        if (res.user) {
          currentUser = { ...currentUser, ...res.user };
        }
        applyEquippedBanner(null, currentUser);
        if (typeof showToast === 'function') showToast('✅ Đã lưu & đồng bộ ảnh bìa hồ sơ thành công!', 'success');
        const uid = currentUser && (currentUser.id || currentUser._id || currentUser.email);
        _broadcastCrossTab('ap_user_sync', { type: 'banner_updated', bannerId: currentUser.equippedBanner || 'banner_default', profileCover: currentUser.profileCover || '' });
        _broadcastCrossTab('aphim_cloud_sync_bus', { type: 'cloud_data_synced', userId: uid, timestamp: Date.now() });
        return { success: true, res };
      }
      window.updateProfileCover = updateProfileCover;

      function initSidebar() {
        let u = currentUser || getUser();
        if (!u) {
          try {
            u = JSON.parse(localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || 'null');
          } catch (e) { }
        }
        currentUser = u;

        const nameEl = document.getElementById('sidebarNameEl');
        const emailEl = document.getElementById('sidebarEmailEl');
        const histEl = document.getElementById('sidebarHistCount');
        const favEl = document.getElementById('sidebarFavCount');
        const levelTxt = document.getElementById('sidebarLevelTxt');
        const xpTxt = document.getElementById('sidebarXpTxt');
        const fillEl = document.getElementById('sidebarProgressFill');

        // Apply equipped banner to top-left sidebar cover
        try {
          if (typeof applyEquippedBanner === 'function') {
            applyEquippedBanner(document.getElementById('sidebarCoverEl'), u);
          }
        } catch (e) { console.warn('[Profile] Banner apply warning:', e); }

        if (u) {
          const displayName = u.displayName || u.name || u.fullName || 'Người dùng';
          if (nameEl) {
            nameEl.textContent = displayName;
            try {
              if (typeof applyEquippedNameColor === 'function') {
                applyEquippedNameColor(nameEl, u);
              }
            } catch (e) { console.warn('[Profile] NameColor apply warning:', e); }
          }
          const flairEl = document.getElementById('sidebarFlairEl');
          if (flairEl && typeof renderUserFlairHtml === 'function') {
            const gVal = typeof getUserGender === 'function' ? getUserGender(u) : (u.gender || '');
            const iVal = typeof getUserNameIcon === 'function' ? getUserNameIcon(u) : (u.nameIcon || u.name_icon || '');
            flairEl.innerHTML = renderUserFlairHtml(iVal, gVal, { size: 'md' });
          }
          if (emailEl) {
            if (u.email) {
              emailEl.textContent = u.email;
              emailEl.style.visibility = 'visible';
              emailEl.style.display = 'block';
            } else if (window.innerWidth >= 1024) {
              emailEl.textContent = '\u00a0';
              emailEl.style.visibility = 'hidden';
              emailEl.style.display = 'block';
            } else {
              emailEl.style.display = 'none';
            }
          }

          const letter = displayName.charAt(0).toUpperCase();
          const frameInfo = typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(u) : { type: 'none', value: '' };

          const uid = (u && (u.id || u._id || u.email)) || '';
          const rawSavedAvatar = (u && (u.avatar || u.avatar_url))
            || (uid ? localStorage.getItem(`avatar_${uid}`) : null)
            || localStorage.getItem('user_avatar')
            || '';
          const savedAvatar = (rawSavedAvatar && !/api\.dicebear\.com/i.test(rawSavedAvatar))
            ? rawSavedAvatar
            : (typeof getDefaultAnimeAvatar === 'function' ? getDefaultAnimeAvatar(uid || displayName, u && u.gender) : '/images/avatars/anime-girl-1.webp');

          const avatarWrap = document.getElementById('sidebarAvatarWrap');
          if (avatarWrap) {
            const isMobile = typeof window !== 'undefined' && window.innerWidth <= 1023;
            const avaSize = isMobile ? 80 : 68;
            const fallbackCircle = `<span style="width:100%;height:100%;border-radius:50%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#fde68a 0%,#f59e0b 100%);font-size:${isMobile ? '30px' : '26px'};font-weight:900;color:#1a1000;box-shadow:0 4px 14px rgba(245,158,11,0.32),inset 0 1px 2px rgba(255,255,255,0.55);">${_escHtml(letter)}</span>`;
            const innerAvatarContent = savedAvatar
              ? `<img src="${_safeUrl(savedAvatar, '')}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.outerHTML='<span style=\\'width:100%;height:100%;border-radius:50%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#fde68a,#f59e0b);font-size:${isMobile ? '30px' : '26px'};font-weight:900;color:#1a1000;\\'>${_escHtml(letter)}</span>'">`
              : fallbackCircle;

            const renderedAvatarHtml = typeof renderAvatarWithFrame === 'function'
              ? renderAvatarWithFrame(innerAvatarContent, avaSize, frameInfo)
              : `<div class="sidebar-avatar" style="overflow:visible;position:relative;">${innerAvatarContent}</div>`;

            avatarWrap.innerHTML = `
              <div id="sidebarAvatarEl" style="overflow:visible; position:relative; display:inline-flex; align-items:center; justify-content:center;">${renderedAvatarHtml}</div>
              <button type="button" class="mobile-avatar-add-btn" onclick="openPresetAvatarModal()" title="Đổi ảnh đại diện" aria-label="Đổi ảnh đại diện">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19"></line>
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
              </button>
            `;
          }

          const topbarName = document.getElementById('mobileTopbarName');
          if (topbarName && displayName) {
            topbarName.textContent = '@' + displayName.replace(/^@/, '');
          }

          // Cập nhật tiểu sử Bio
          if (typeof updateSidebarBio === 'function') {
            updateSidebarBio(u);
          }

          // Cập nhật danh hiệu đang trang bị
          updateSidebarEquippedTitle(u);
        }
        window.initSidebar = initSidebar;

        function updateSidebarBio(u) {
          if (!u) u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : (typeof getUser === 'function' ? getUser() : {});
          const bioWrap = document.getElementById('sidebarBioWrap');
          if (!bioWrap) return;
          const bioText = (u && u.bio != null ? String(u.bio).trim() : '');
          const hasCustomBio = bioText !== '' && bioText !== 'Thành viên VIP APhim Super';

          if (hasCustomBio) {
            const safeBio = _escHtml(bioText);
            bioWrap.innerHTML = `
              <div class="sidebar-bio-text" title="${safeBio}">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:200px;display:inline-block;">${safeBio}</span>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="opacity:0.6;flex-shrink:0;"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              </div>
            `;
          } else {
            bioWrap.innerHTML = `
              <div class="sidebar-bio-pill">
                <span style="font-weight:800;font-size:11px;">+ Thêm tiểu sử</span>
                <span style="color:#64748b;font-size:10px;">·</span>
                <span style="color:#ef4444;font-size:11px;display:inline-flex;align-items:center;">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </span>
                <span style="font-weight:500;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Tôi quan tâm đến...</span>
              </div>
            `;
          }
        }
        window.updateSidebarBio = updateSidebarBio;

        // ── Hàm cập nhật danh hiệu đang trang bị (Thay thế ô Thành viên VIP — Đồng bộ Engine 2026) ──
        function updateSidebarEquippedTitle(u) {
          if (!u) u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : (typeof getUser === 'function' ? getUser() : {});
          const vipBadge = document.getElementById('sidebarVipBadge');
          const titleEl = document.getElementById('sidebarEquippedTitle');

          let equipped = '';
          if (u && (u.equippedBadge || u.badge)) {
            equipped = u.equippedBadge || u.badge || '';
          }
          if (!equipped) {
            equipped = localStorage.getItem('ap_equipped_badge') || localStorage.getItem('ap_equipped_title') || '';
          }
          if (!equipped && u && u.role === 'admin') {
            equipped = 'ADMIN TOP 1';
          }

          const isDefault = !equipped || /^lv\.\d+$/i.test(equipped.trim()) || equipped === 'Thành viên VIP';

          if (!isDefault && titleEl) {
            if (vipBadge) {
              vipBadge.classList.add('is-hidden-by-title');
              vipBadge.style.setProperty('display', 'none', 'important');
            }
            titleEl.classList.add('show');
            titleEl.title = 'Danh hiệu đang trang bị: ' + equipped;
            if (typeof renderUserBadgeHtml === 'function') {
              titleEl.style.cssText = 'display:inline-flex; align-items:center; justify-content:center; background:transparent; border:none; padding:0; box-shadow:none; cursor:default;';
              titleEl.innerHTML = renderUserBadgeHtml(equipped, '', { size: 'sidebar' });
            } else {
              titleEl.style.display = 'inline-flex';
              titleEl.textContent = equipped;
            }
          } else {
            if (vipBadge) {
              vipBadge.classList.remove('is-hidden-by-title');
              vipBadge.style.display = 'inline-flex';
            }
            if (titleEl) {
              titleEl.classList.remove('show');
              titleEl.style.display = 'none';
            }
          }
        }
        window.updateSidebarEquippedTitle = updateSidebarEquippedTitle;

        function openBioModal() {
          let modal = document.getElementById('editBioModal');
          if (!modal) {
            modal = document.createElement('div');
            modal.id = 'editBioModal';
            modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.72);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);z-index:999999;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;animation:bioModalFadeIn 0.2s ease;';
            modal.onclick = function (e) {
              if (e.target === modal) closeBioModal();
            };
            document.body.appendChild(modal);
          }

          const u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : (typeof getUser === 'function' ? getUser() : {});
          const currentBio = (u && u.bio && u.bio !== 'Thành viên VIP APhim Super') ? u.bio : '';
          const isLight = document.documentElement.classList.contains('light-mode');

          modal.innerHTML = `
            <div class="bio-modal-card" style="background:${isLight ? '#ffffff' : '#1a1d28'};border:1px solid ${isLight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.12)'};border-radius:24px;width:100%;max-width:440px;box-shadow:${isLight ? '0 25px 60px -15px rgba(0,0,0,0.18)' : '0 30px 70px -15px rgba(0,0,0,0.75)'};overflow:hidden;padding:20px 22px 22px;box-sizing:border-box;position:relative;animation:bioCardSlideUp 0.25s cubic-bezier(0.16, 1, 0.3, 1);">
              <!-- Top Action Bar -->
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
                <button type="button" onclick="closeBioModal()" style="background:${isLight ? '#f1f5f9' : 'rgba(255,255,255,0.08)'};border:none;color:${isLight ? '#475569' : '#cbd5e1'};font-size:13.5px;font-weight:700;cursor:pointer;padding:6px 14px;border-radius:999px;transition:all 0.15s ease;">Hủy</button>
                <div style="font-size:16px;font-weight:800;color:${isLight ? '#0f172a' : '#ffffff'};display:flex;align-items:center;gap:6px;">
                  <span>Tiểu sử</span>
                  <span style="font-size:10px;padding:2px 7px;border-radius:6px;background:${isLight ? '#fef3c7' : 'rgba(252,213,118,0.18)'};color:${isLight ? '#b45309' : '#fcd576'};font-weight:800;letter-spacing:0.02em;">Hồ sơ</span>
                </div>
                <button type="button" id="bioModalSaveBtn" onclick="saveBioFromModal()" style="background:linear-gradient(135deg, #f59e0b 0%, #d97706 100%);border:none;color:#ffffff;font-size:13.5px;font-weight:800;cursor:pointer;padding:6px 18px;border-radius:999px;box-shadow:0 3px 12px rgba(217,119,6,0.35);transition:all 0.15s ease;">Lưu</button>
              </div>

              <!-- Subtitle -->
              <p style="font-size:12.5px;color:${isLight ? '#64748b' : '#94a3b8'};margin:0 0 14px;line-height:1.45;font-weight:500;">
                Viết đôi dòng giới thiệu về bản thân hoặc chia sẻ gu xem phim của bạn.
              </p>

              <!-- Textarea Box -->
              <div style="background:${isLight ? '#f8fafc' : 'rgba(255,255,255,0.04)'};border:1.5px solid ${isLight ? '#e2e8f0' : 'rgba(255,255,255,0.1)'};border-radius:16px;padding:12px 14px 10px;position:relative;transition:border-color 0.2s ease, box-shadow 0.2s ease;" id="bioTextareaWrap">
                <textarea id="bioModalInput" maxlength="240" placeholder="Ví dụ: Mê phim hoạt hình Ghibli & anime phép thuật ✨" style="width:100%;border:none !important;outline:none !important;box-shadow:none !important;-webkit-appearance:none;appearance:none;background:transparent !important;color:${isLight ? '#0f172a' : '#ffffff'};font-size:14px;font-family:inherit;line-height:1.5;resize:none;min-height:90px;box-sizing:border-box;display:block;padding:0;margin:0;" oninput="handleBioInput(this)">${_escHtml(currentBio)}</textarea>
                
                <!-- Bottom Toolbar inside input (Char Count) -->
                <div style="display:flex;align-items:center;justify-content:flex-end;margin-top:8px;padding-top:6px;border-top:1px solid ${isLight ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)'};">
                  <span id="bioModalCharCount" style="font-size:11.5px;color:${isLight ? '#94a3b8' : '#64748b'};font-weight:700;letter-spacing:0.3px;">${currentBio.length}/240</span>
                </div>
              </div>

              <!-- Quick Suggestion Tags -->
              <div style="margin-top:14px;">
                <div style="font-size:11px;font-weight:700;color:${isLight ? '#94a3b8' : '#64748b'};text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;">Gợi ý nhanh</div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;">
                  <button type="button" onclick="insertBioTag('🍿 Mê phim chiếu rạp')" style="background:${isLight ? '#f1f5f9' : 'rgba(255,255,255,0.06)'};border:1px solid ${isLight ? '#e2e8f0' : 'rgba(255,255,255,0.08)'};border-radius:999px;padding:4px 10px;font-size:11.5px;color:${isLight ? '#475569' : '#cbd5e1'};cursor:pointer;font-weight:600;transition:all 0.15s ease;">🍿 Mê phim rạp</button>
                  <button type="button" onclick="insertBioTag('🎬 Nghiện cày Phim Bộ')" style="background:${isLight ? '#f1f5f9' : 'rgba(255,255,255,0.06)'};border:1px solid ${isLight ? '#e2e8f0' : 'rgba(255,255,255,0.08)'};border-radius:999px;padding:4px 10px;font-size:11.5px;color:${isLight ? '#475569' : '#cbd5e1'};cursor:pointer;font-weight:600;transition:all 0.15s ease;">🎬 Cày phim bộ</button>
                  <button type="button" onclick="insertBioTag('✨ Fan cuồng Anime')" style="background:${isLight ? '#f1f5f9' : 'rgba(255,255,255,0.06)'};border:1px solid ${isLight ? '#e2e8f0' : 'rgba(255,255,255,0.08)'};border-radius:999px;padding:4px 10px;font-size:11.5px;color:${isLight ? '#475569' : '#cbd5e1'};cursor:pointer;font-weight:600;transition:all 0.15s ease;">✨ Fan Anime</button>
                  <button type="button" onclick="insertBioTag('💎 Thành viên VIP')" style="background:${isLight ? '#fef3c7' : 'rgba(252,213,118,0.14)'};border:1px solid ${isLight ? '#fde68a' : 'rgba(252,213,118,0.3)'};border-radius:999px;padding:4px 10px;font-size:11.5px;color:${isLight ? '#b45309' : '#fcd576'};cursor:pointer;font-weight:700;transition:all 0.15s ease;">💎 Thành viên VIP</button>
                </div>
              </div>
            </div>
          `;
          modal.style.display = 'flex';
          setTimeout(() => {
            const input = document.getElementById('bioModalInput');
            const wrap = document.getElementById('bioTextareaWrap');
            if (input) {
              input.focus();
              input.setSelectionRange(input.value.length, input.value.length);
              input.addEventListener('focus', () => {
                if (wrap) {
                  wrap.style.borderColor = '#f59e0b';
                  wrap.style.boxShadow = '0 0 0 3px rgba(245, 158, 11, 0.16)';
                }
              });
              input.addEventListener('blur', () => {
                if (wrap) {
                  wrap.style.borderColor = isLight ? '#e2e8f0' : 'rgba(255,255,255,0.1)';
                  wrap.style.boxShadow = 'none';
                }
              });
            }
          }, 60);
        }
        window.openBioModal = openBioModal;

        function insertBioTag(text) {
          const input = document.getElementById('bioModalInput');
          if (!input) return;
          const current = input.value.trim();
          if (!current) {
            input.value = text;
          } else if (!current.includes(text)) {
            input.value = (current + ' • ' + text).slice(0, 240);
          }
          input.focus();
          handleBioInput(input);
        }
        window.insertBioTag = insertBioTag;

        function closeBioModal() {
          const modal = document.getElementById('editBioModal');
          if (modal) modal.style.display = 'none';
        }
        window.closeBioModal = closeBioModal;

        function handleBioInput(el) {
          const countEl = document.getElementById('bioModalCharCount');
          if (countEl) countEl.textContent = `${el.value.length}/240`;
          const saveBtn = document.getElementById('bioModalSaveBtn');
          if (saveBtn) {
            saveBtn.style.opacity = '1';
          }
        }
        window.handleBioInput = handleBioInput;
        window.handleBioInput = handleBioInput;

        async function saveBioFromModal() {
          const input = document.getElementById('bioModalInput');
          const newBio = input ? input.value.trim().slice(0, 240) : '';

          const prevUserSnapshot = Object.assign({}, (typeof getUser === 'function' ? getUser() : null) || currentUser || {});

          let cloudRes = null;
          if (typeof authService !== 'undefined' && typeof authService.updateProfile === 'function') {
            try {
              cloudRes = await authService.updateProfile({ bio: newBio });
            } catch (err) {
              cloudRes = { success: false, savedLocalOnly: false, message: 'Không thể kết nối máy chủ để đồng bộ tiểu sử.' };
            }
          } else {
            cloudRes = { success: false, savedLocalOnly: false, message: 'Dịch vụ xác thực chưa sẵn sàng.' };
          }

          if (!_isProfileCloudSynced(cloudRes)) {
            currentUser = Object.assign({}, prevUserSnapshot);
            const warnMsg = _getProfileSyncWarning(cloudRes, 'tiểu sử');
            if (typeof showToast === 'function') showToast(warnMsg, 'error', 4000);
            else if (typeof showCustomAlert === 'function') showCustomAlert(warnMsg, 'error');
            return;
          }

          _syncProfileSessionBanner(false);
          currentUser = Object.assign({}, prevUserSnapshot, (cloudRes && cloudRes.user) ? cloudRes.user : {}, { bio: newBio });

          // Đồng bộ với textarea Giới thiệu bản thân ở mục Sửa hồ sơ
          const accBio = document.getElementById('accBio');
          if (accBio) {
            accBio.value = newBio;
            if (typeof updateAccountBioCounter === 'function') updateAccountBioCounter(accBio);
          }
          updateSidebarBio(currentUser);
          closeBioModal();

          if (window._apAccountFormSnapshot) {
            window._apAccountFormSnapshot.bio = newBio;
          }
          const uid = currentUser && (currentUser.id || currentUser._id || currentUser.email);
          _broadcastCrossTab('aphim_cloud_sync_bus', { type: 'cloud_data_synced', userId: uid, timestamp: Date.now() });

          if (typeof showToast === 'function') {
            showToast('✅ Đã lưu & đồng bộ tiểu sử thành công!', 'success');
          } else if (typeof showCustomAlert === 'function') {
            showCustomAlert('Đã lưu & đồng bộ tiểu sử thành công!', 'success');
          }
        }
        window.saveBioFromModal = saveBioFromModal;

        try {
          let hist = [];
          try { hist = JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]'); } catch (e) { }
          if ((!hist || hist.length === 0) && u && Array.isArray(u.watchHistory)) hist = u.watchHistory;
          let favs = [];
          try {
            if (typeof userService !== 'undefined' && typeof userService.getFavorites === 'function') favs = userService.getFavorites();
            else favs = JSON.parse(localStorage.getItem('cinestream_favorites') || '[]');
          } catch (e) { }
          if ((!favs || favs.length === 0) && u && Array.isArray(u.favorites)) favs = u.favorites;

          if (histEl) histEl.textContent = hist.length;
          if (favEl) favEl.textContent = favs.length;

          // Đồng bộ 100% XP & VIP Level từ GamificationCore (cùng nguồn với Thành Tựu, không tự tính giả /100 XP)
          let totalXP = 0;
          let lvlInfo = { level: 1, currentLvlXP: 0, nextLvlXP: 150, progressPct: 0 };
          if (window.GamificationCore && typeof window.GamificationCore.getXP === 'function' && typeof window.GamificationCore.calculateLevel === 'function') {
            totalXP = window.GamificationCore.getXP();
            lvlInfo = window.GamificationCore.calculateLevel(totalXP);
          } else {
            totalXP = Math.max(Number(u && u.xp) || 0, Number(localStorage.getItem('cinestream_xp') || 0));
            const lvl = Math.floor(totalXP / 150) + 1;
            const cur = totalXP % 150;
            lvlInfo = { level: lvl, currentLvlXP: cur, nextLvlXP: 150, progressPct: Math.min(100, Math.round((cur / 150) * 100)) };
          }

          if (levelTxt) levelTxt.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9v3a6 6 0 0012 0V9M6 9H4a2 2 0 01-2-2V5a2 2 0 012-2h2m12 6h2a2 2 0 002-2V5a2 2 0 00-2-2h-2M12 18v3m-4 0h8"/></svg> VIP Level ${lvlInfo.level}`;
          if (xpTxt) xpTxt.textContent = `${lvlInfo.currentLvlXP} / ${lvlInfo.nextLvlXP} XP`;
          if (fillEl) fillEl.style.width = `${Math.max(4, lvlInfo.progressPct)}%`;

          // Synchronize Mobile Stats Bar (Coins & Level Badges)
          const coinCountEl = document.getElementById('sidebarCoinCount');
          if (coinCountEl) {
            const coins = getProfileCoins(u);
            coinCountEl.textContent = Number(coins).toLocaleString();
          }
          const levelBadgeEl = document.getElementById('sidebarLevelBadge');
          if (levelBadgeEl) {
            levelBadgeEl.textContent = `VIP ${lvlInfo.level}`;
          }
          const xpBadgeEl = document.getElementById('sidebarXpBadge');
          if (xpBadgeEl) {
            xpBadgeEl.textContent = `${totalXP} XP`;
          }
        } catch (e) { }
      }

      function toggleProfileTheme() {
        const isLight = document.documentElement.classList.toggle('light-mode');
        try {
          localStorage.setItem('aphim_theme', isLight ? 'light' : 'dark');
          window.dispatchEvent(new CustomEvent('aphim:theme-changed', { detail: { isLight } }));
        } catch (e) { }
      }
      window.toggleProfileTheme = toggleProfileTheme;

      function switchTab(tab, options) {
        options = options || {};
        if (!currentUser) currentUser = getUser();
        const u = currentUser;

        // Tự động đồng bộ tên mới nhất từ ô input tài khoản khi chuyển tab (ví dụ sang Shop)
        try {
          const accNameInput = document.getElementById('accDisplayName');
          if (accNameInput && accNameInput.value) {
            const freshName = accNameInput.value.trim() || 'Người dùng';
            if (!currentUser) currentUser = getUser() || {};
            currentUser.displayName = freshName;
            currentUser.name = freshName;
            currentUser.fullName = freshName;
            try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }
            if (typeof authService !== 'undefined') {
              if (authService.currentUser) {
                authService.currentUser.displayName = freshName;
                authService.currentUser.name = freshName;
                authService.currentUser.fullName = freshName;
              }
              if (typeof authService.saveUser === 'function') authService.saveUser(currentUser);
            }
          }
        } catch (e) { }

        try { initSidebar(); } catch (e) { }

        const isTabChange = currentTab !== tab;
        currentTab = tab;

        // Mobile 2-tier architecture: switch from Hub to Detail view (only when changing tabs)
        if (window.innerWidth < 1024 && !options.keepHub) {
          const layout = document.querySelector('.profile-layout');
          if (layout) {
            const wasHub = layout.classList.contains('mobile-view-hub');
            layout.classList.remove('mobile-view-hub');
            layout.classList.add('mobile-view-detail');
            if (wasHub || (isTabChange && !options.preserveScroll)) {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }
        }

        // Update quick action pills active state on mobile
        document.querySelectorAll('.quick-action-pill').forEach(el => el.classList.remove('active', 'is-active'));
        if (tab === 'account') {
          const pAccount = document.getElementById('quick-pill-account');
          if (pAccount) pAccount.classList.add('active');
        } else if (tab === 'shop') {
          const pShop = document.getElementById('quick-pill-shop');
          if (pShop) pShop.classList.add('active');
        }

        // Update sidebar nav active
        document.querySelectorAll('.sidebar-nav-item').forEach(el => el.classList.remove('active'));
        const isMobile = window.innerWidth < 1024;
        const isNavTab = ['account', 'favorites', 'history', 'watchlist', 'cinema', 'shop', 'notifications', 'achievements', 'settings'].includes(tab);
        const activeNav = document.getElementById('snav-' + tab);
        if (activeNav && (!isMobile || isNavTab)) {
          activeNav.classList.add('active');
          if (isTabChange && !isMobile) {
            try {
              activeNav.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            } catch (e) { }
          }
        }

        // Update header text
        const configs = {
          account: { title: 'Tài khoản & Thiết bị', sub: 'Cập nhật thông tin cá nhân và quản lý đăng nhập', badge: 'Thành viên VIP' },
          shop: { title: 'Cửa hàng VIP APhim', sub: 'Đổi Xu lấy gói VIP Premium, vật phẩm & quà tặng', badge: 'Cửa hàng VIP' },
          favorites: { title: 'Bộ sưu tập Yêu thích', sub: 'Danh sách các bộ phim bạn đã lưu', badge: '' },
          history: { title: 'Lịch sử xem phim', sub: 'Các bộ phim bạn đã theo dõi gần đây', badge: '' },
          watchlist: { title: 'Danh sách phát', sub: 'Quản lý các danh sách phát và phim đã lưu của bạn', badge: '' },
          cinema: { title: 'Lịch chiếu rạp Quốc Gia', sub: 'Phim đang và sắp chiếu tại các cụm rạp', badge: 'Cập nhật 2026' },
          achievements: { title: 'Thành tựu & Huy hiệu', sub: 'Danh hiệu và mốc thành tích xem phim của bạn', badge: 'Bảng Vàng' },
          settings: { title: 'Cài đặt tiện ích', sub: 'Tùy chỉnh trải nghiệm xem phim', badge: 'Cá nhân hóa' },
          notifications: { title: 'Trung tâm thông báo', sub: 'Thông báo cập nhật phim mới & ưu đãi VIP', badge: 'Thông báo' },
        };
        const cfg = configs[tab] || configs.account;
        document.getElementById('headerTitle').textContent = cfg.title;
        document.getElementById('headerSub').textContent = cfg.sub;
        const badgeEl = document.getElementById('headerBadge');
        const coinChip = document.getElementById('headerCoinChip');
        const dailyBtn = document.getElementById('headerDailyBonusBtn');

        if (isMobile) {
          if (tab === 'shop') {
            if (coinChip) {
              coinChip.style.display = 'inline-flex';
              const valEl = document.getElementById('headerCoinVal');
              const cCoins = getProfileCoins(u);
              if (valEl) valEl.textContent = Number(cCoins).toLocaleString();
            }
            if (dailyBtn) dailyBtn.style.display = 'none';
            if (badgeEl) badgeEl.style.display = 'none';
          } else {
            if (coinChip) coinChip.style.display = 'none';
            if (dailyBtn) dailyBtn.style.display = 'inline-flex';
            // Count badge
            try {
              if (tab === 'favorites') {
                let n = 0;
                try {
                  if (typeof userService !== 'undefined' && typeof userService.getFavorites === 'function') n = userService.getFavorites().length;
                  else n = JSON.parse(localStorage.getItem('cinestream_favorites') || '[]').length;
                } catch (e) { }
                if (n === 0 && u && Array.isArray(u.favorites)) n = u.favorites.length;
                badgeEl.textContent = `${n} phim đã lưu`;
                badgeEl.style.display = '';
              } else if (tab === 'history') {
                const n = JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]').length;
                badgeEl.textContent = `${n} bộ phim`;
                badgeEl.style.display = '';
              } else if (tab === 'watchlist' || tab === 'playlists') {
                let n = 0;
                try {
                  if (typeof playlistService !== 'undefined') n = playlistService.getAll().length;
                  else n = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]').length;
                } catch (e) { }
                badgeEl.textContent = `${n} danh sách`;
                badgeEl.style.display = '';
              } else if (cfg.badge) {
                badgeEl.textContent = cfg.badge;
                badgeEl.style.display = '';
              } else {
                badgeEl.style.display = 'none';
              }
            } catch (e) { }
          }
        } else {
          // Desktop: Always hide mobile coin chip, always show Daily bonus, and badge
          if (coinChip) coinChip.style.display = 'none';
          if (dailyBtn) dailyBtn.style.display = 'inline-flex';
          try {
            if (tab === 'favorites') {
              let n = 0;
              try {
                if (typeof userService !== 'undefined' && typeof userService.getFavorites === 'function') n = userService.getFavorites().length;
                else n = JSON.parse(localStorage.getItem('cinestream_favorites') || '[]').length;
              } catch (e) { }
              if (n === 0 && u && Array.isArray(u.favorites)) n = u.favorites.length;
              badgeEl.textContent = `${n} phim đã lưu`;
              badgeEl.style.display = '';
            } else if (tab === 'history') {
              const n = JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]').length;
              badgeEl.textContent = `${n} bộ phim`;
              badgeEl.style.display = '';
            } else if (tab === 'watchlist' || tab === 'playlists') {
              let n = 0;
              try {
                if (typeof playlistService !== 'undefined') n = playlistService.getAll().length;
                else n = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]').length;
              } catch (e) { }
              badgeEl.textContent = `${n} danh sách`;
              badgeEl.style.display = '';
            } else if (cfg.badge) {
              badgeEl.textContent = cfg.badge;
              badgeEl.style.display = '';
            } else {
              badgeEl.style.display = 'none';
            }
          } catch (e) { }
        }

        // Render panel
        renderTab(tab);

        // Persistent storage & URL state
        try { sessionStorage.setItem('aphim_active_profile_tab', tab); } catch (e) { }
        if (!options.silentUrl) {
          try {
            if (window.innerWidth < 1024 && !options.replace) {
              window.history.pushState({ view: 'detail', tab: tab }, '', '/profile?tab=' + tab);
            } else {
              window.history.replaceState({ tab: tab }, '', '/profile?tab=' + tab);
            }
          } catch (e) { }
        }

        // Load cinema if needed (fetch 3 pages concurrently for ~72 movies)
        if (tab === 'cinema' && !window._cinemaCache) {
          window._cinemaCache = null; // ensure loading state
          const BASE = 'https://phimapi.com/v1/api/danh-sach/phim-chieu-rap?page=';
          Promise.all([1, 2, 3].map(p => fetch(BASE + p).then(r => r.json()).catch(() => null)))
            .then(pages => {
              const all = [];
              pages.forEach(d => {
                const items = (d && d.data && d.data.items) ? d.data.items : (d && d.items ? d.items : []);
                items.forEach(it => { if (!all.find(x => x.slug === it.slug)) all.push(it); });
              });
              window._cinemaCache = all;
              window._cineGenre = null;
              if (currentTab === 'cinema') renderTab('cinema');
            }).catch(() => { window._cinemaCache = []; if (currentTab === 'cinema') renderTab('cinema'); });
        }
      }
      window.switchTab = switchTab;
      window.switchProfileTab = switchTab;

      function showMobileProfileHub() {
        const layout = document.querySelector('.profile-layout');
        if (layout) {
          layout.classList.remove('mobile-view-detail');
          layout.classList.add('mobile-view-hub');
        }
        try {
          window.history.pushState({ view: 'hub' }, '', '/profile');
        } catch (e) { }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      window.showMobileProfileHub = showMobileProfileHub;

      window.addEventListener('popstate', function (event) {
        if (window.innerWidth >= 1024) return;
        const layout = document.querySelector('.profile-layout');
        if (!layout) return;
        const params = new URLSearchParams(window.location.search);
        const tab = params.get('tab');
        if (tab) {
          layout.classList.remove('mobile-view-hub');
          layout.classList.add('mobile-view-detail');
          switchTab(tab, { silentUrl: true });
        } else {
          layout.classList.remove('mobile-view-detail');
          layout.classList.add('mobile-view-hub');
        }
      });

      window._movieTabPages = window._movieTabPages || {
        favorites: 1,
        history: 1,
        watchlist: 1,
        cinema: 1,
        playlist_movies: 1,
        playlists_list: 1
      };

      function _isMobileProfileView() {
        return typeof window !== 'undefined' && window.innerWidth <= 768;
      }

      // Auto re-render active tab when crossing the 768px mobile/desktop pagination breakpoint
      if (typeof window !== 'undefined' && window.matchMedia && !window._apProfBpBound) {
        window._apProfBpBound = true;
        try {
          const mq = window.matchMedia('(max-width: 768px)');
          const onBpChange = function () {
            if (typeof currentTab !== 'undefined' && currentTab && typeof renderTab === 'function') {
              renderTab(currentTab);
            }
          };
          if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onBpChange);
          else if (typeof mq.addListener === 'function') mq.addListener(onBpChange);
        } catch (_) { }
      }

      function setTabMoviePage(tabKey, p) {
        window._movieTabPages = window._movieTabPages || {};
        window._movieTabPages[tabKey] = Math.max(1, p);
        if (tabKey === 'favorites' || tabKey === 'history' || tabKey === 'cinema') {
          renderTab(tabKey);
        } else if (tabKey === 'watchlist' || tabKey === 'playlists' || tabKey === 'playlist_movies' || tabKey === 'playlists_list') {
          renderTab('watchlist');
        } else if (tabKey === 'ach_badges' || tabKey === 'ach_lb') {
          const panelEl = document.getElementById('tabPanel');
          if (panelEl && typeof renderAchievements === 'function') {
            panelEl.innerHTML = renderAchievements(currentUser);
          }
        }

        const panel = document.getElementById('tabPanel');
        if (panel) {
          const rect = panel.getBoundingClientRect();
          if (rect.top < 0 || rect.top > 250) {
            window.scrollTo({ top: window.scrollY + rect.top - 80, behavior: 'smooth' });
          }
        }
      }
      window.setTabMoviePage = setTabMoviePage;

      function _buildPaginationSequence(curPage, totalPages, radius) {
        if (totalPages <= (radius * 2 + 3)) {
          return Array.from({ length: totalPages }, (_, i) => i + 1);
        }
        const seq = [1];
        let start = Math.max(2, curPage - radius);
        let end = Math.min(totalPages - 1, curPage + radius);
        // Keep balanced minimum window at edges so Page 1 shows [1][2][3][4]…[N] without giant empty voids
        const minEdgeSpan = radius + 2;
        if (curPage <= minEdgeSpan) {
          start = 2;
          end = Math.min(totalPages - 1, radius * 2 + 2);
        } else if (curPage >= totalPages - minEdgeSpan + 1) {
          end = totalPages - 1;
          start = Math.max(2, totalPages - (radius * 2 + 1));
        }
        if (start === 3) start = 2;
        if (end === totalPages - 2) end = totalPages - 1;
        if (start > 2) seq.push('...');
        for (let p = start; p <= end; p++) seq.push(p);
        if (end < totalPages - 1) seq.push('...');
        seq.push(totalPages);
        return seq;
      }

      const _AP_PAGE_DOTS_SVG = '<svg width="12" height="4" viewBox="0 0 12 4" fill="currentColor" aria-hidden="true"><circle cx="1.8" cy="2" r="1.25"/><circle cx="6" cy="2" r="1.25"/><circle cx="10.2" cy="2" r="1.25"/></svg>';

      function renderMoviePagination(tabKey, curPage, totalPages, totalItems) {
        if (totalPages <= 1) return '';
        const isMob = _isMobileProfileView();
        const seq = _buildPaginationSequence(curPage, totalPages, isMob ? 1 : 2);
        const pagePills = seq.map(item => {
          if (item === '...') {
            return `<span class="shop-page-ellipsis" aria-hidden="true">${_AP_PAGE_DOTS_SVG}</span>`;
          }
          const isCur = item === curPage;
          return `<button type="button" onclick="setTabMoviePage('${tabKey}', ${item})" class="shop-pill-btn ${isCur ? 'active' : ''}" aria-current="${isCur ? 'page' : 'false'}">${item}</button>`;
        }).join('');

        return `
            <div class="shop-pagination-bar tab-movies-pagination-bar">
                <button type="button" onclick="setTabMoviePage('${tabKey}', ${curPage - 1})" class="shop-page-nav-btn shop-page-prev-btn" ${curPage <= 1 ? 'disabled' : ''} aria-label="Trang trước">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
                    <span>${isMob ? 'Trước' : 'Trang trước'}</span>
                </button>
                <div class="shop-page-pills">${pagePills}</div>
                <button type="button" onclick="setTabMoviePage('${tabKey}', ${curPage + 1})" class="shop-page-nav-btn shop-page-next-btn" ${curPage >= totalPages ? 'disabled' : ''} aria-label="Trang sau">
                    <span>${isMob ? 'Sau' : 'Trang sau'}</span>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>
                </button>
            </div>
        `;
      }

      // ─── CINEMA GENRE FILTER ───
      function setCineGenre(g) {
        window._cineGenre = g;
        if (window._movieTabPages) window._movieTabPages.cinema = 1;
        renderTab('cinema');
      }

      function refreshCinema() {
        window._cinemaCache = null;
        window._cineGenre = null;
        switchTab('cinema');
      }

      // 📱 Mobile Return Navigation Bar for Sub-Views
      function getMobileReturnBar(title, returnTab) {
        returnTab = returnTab || 'favorites';
        return `
          <div class="mobile-subview-return-bar">
            <button type="button" class="mobile-subview-return-btn" onclick="switchTab('${returnTab}')" aria-label="Quay lại danh sách phim">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M19 12H5M12 19l-7-7 7-7"/>
              </svg>
              <span>Quay lại phim</span>
            </button>
            <span class="mobile-subview-title">${title}</span>
          </div>
        `;
      }
      window.getMobileReturnBar = getMobileReturnBar;

      function renderTab(tab) {
        const panel = document.getElementById('tabPanel');
        if (!panel) return;
        if (!currentUser || (!currentUser.displayName && !currentUser.name)) {
          currentUser = getUser() || currentUser;
        }
        const u = currentUser;
        const isMobile = window.innerWidth < 1024;

        try {
          if (tab === 'account') {
            if (!u) {
              panel.innerHTML = renderEmpty('Vui lòng đăng nhập', 'Đăng nhập để quản lý tài khoản, đồng bộ lịch sử xem và nhận quà VIP.', 'login');
              return;
            }
            const returnBarHtml = isMobile ? getMobileReturnBar('Tài khoản & Thiết bị') : '';
            panel.innerHTML = returnBarHtml + renderAccount(u);
            try { initToggles(); } catch (e) { }
            try {
              if (typeof applyEquippedBanner === 'function') {
                applyEquippedBanner(document.getElementById('rightCoverEl'), u);
              }
            } catch (e) { }
            setTimeout(alignAvatarPanel, 30);
            setTimeout(alignAvatarPanel, 150);
          } else if (tab === 'shop') {
            panel.innerHTML = renderShop(u);
          } else if (tab === 'favorites') {
            let items = [];
            try {
              if (typeof userService !== 'undefined' && typeof userService.getFavorites === 'function') {
                items = userService.getFavorites();
              } else {
                items = JSON.parse(localStorage.getItem('cinestream_favorites') || '[]');
              }
            } catch (e) { }

            // Đồng bộ dự phòng nếu localStorage bị trống nhưng trong tài khoản user đã có
            if ((!items || items.length === 0) && u && Array.isArray(u.favorites) && u.favorites.length > 0) {
              items = u.favorites;
              try { localStorage.setItem('cinestream_favorites', JSON.stringify(items)); } catch (e) { }
            }

            if (!items || !items.length) { panel.innerHTML = renderEmpty('Chưa có phim yêu thích', 'Nhấn vào biểu tượng tim khi xem phim để lưu vào bộ sưu tập cá nhân.', 'favorites'); return; }

            const ITEMS_PER_PAGE = _isMobileProfileView() ? 6 : 12;
            const totalPages = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));
            let curPage = Math.min(Math.max(1, (window._movieTabPages && window._movieTabPages.favorites) || 1), totalPages);
            if (!window._movieTabPages) window._movieTabPages = {};
            window._movieTabPages.favorites = curPage;

            const pagedItems = items.slice((curPage - 1) * ITEMS_PER_PAGE, curPage * ITEMS_PER_PAGE);
            const badgeText = totalPages > 1 ? `${curPage}/${totalPages} · ${items.length} phim` : `${items.length} phim`;

            const headerHtml = `
            <div class="panel-sub-header">
                <div class="panel-sub-header-left">
                    <h3 class="panel-sub-title">Bộ sưu tập Yêu thích</h3>
                    <span class="panel-sub-badge">${badgeText}</span>
                </div>
            </div>
        `;
            panel.innerHTML = `<div class="panel-card" style="min-height: 520px; display: flex; flex-direction: column;">${headerHtml}<div class="movie-grid" style="flex: 1;">${pagedItems.map(it => renderMovieCard(it, 'favorites')).join('')}</div>${renderMoviePagination('favorites', curPage, totalPages, items.length)}</div>`;
          } else if (tab === 'history') {
            let items = [];
            try {
              if (typeof userService !== 'undefined') items = userService.getWatchHistory();
              else items = JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]');
            } catch (e) { }
            if (!items.length) { panel.innerHTML = renderEmpty('Chưa có lịch sử xem phim', 'Bạn chưa xem bộ phim nào. Hãy khám phá ngay kho phim bom tấn!', 'history'); return; }

            const ITEMS_PER_PAGE = _isMobileProfileView() ? 6 : 12;
            const totalPages = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));
            let curPage = Math.min(Math.max(1, (window._movieTabPages && window._movieTabPages.history) || 1), totalPages);
            if (!window._movieTabPages) window._movieTabPages = {};
            window._movieTabPages.history = curPage;

            const pagedItems = items.slice((curPage - 1) * ITEMS_PER_PAGE, curPage * ITEMS_PER_PAGE);
            const badgeText = totalPages > 1 ? `${curPage}/${totalPages} · ${items.length} phim` : `${items.length} phim`;

            const headerHtml = `
            <div class="panel-sub-header">
                <div class="panel-sub-header-left">
                    <h3 class="panel-sub-title">Lịch sử xem</h3>
                    <span class="panel-sub-badge">${badgeText}</span>
                </div>
                <button onclick="clearHistory()" class="panel-sub-clear-btn">Xóa tất cả</button>
            </div>
        `;
            panel.innerHTML = `<div class="panel-card" style="min-height: 520px; display: flex; flex-direction: column;">${headerHtml}<div class="movie-grid" style="flex: 1;">${pagedItems.map(it => renderMovieCard(it, 'history')).join('')}</div>${renderMoviePagination('history', curPage, totalPages, items.length)}</div>`;
          } else if (tab === 'watchlist' || tab === 'playlists') {
            panel.innerHTML = renderPlaylistsTab(u);
          } else if (tab === 'cinema') {
            const movies = window._cinemaCache;
            if (!movies) {
              panel.innerHTML = `
              <div class="panel-card" style="min-height:420px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;">
                <div style="position:relative;width:52px;height:52px;">
                  <div style="position:absolute;inset:0;border-radius:50%;border:3px solid rgba(245,158,11,0.16);"></div>
                  <div style="position:absolute;inset:0;border-radius:50%;border:3px solid transparent;border-top-color:#f59e0b;animation:spin 0.85s linear infinite;"></div>
                </div>
                <div style="text-align:center;">
                  <div class="cinema-loading-title" style="font-size:15px;font-weight:800;margin-bottom:5px;">Đang tải danh sách phim chiếu rạp...</div>
                  <div class="cinema-loading-sub" style="font-size:12.5px;color:#64748b;">Đang đồng bộ danh mục mới nhất</div>
                </div>
              </div>
            `;
              return;
            }
            if (!movies.length) { panel.innerHTML = renderEmpty('Chưa có phim chiếu rạp', 'Dữ liệu phim chiếu rạp đang được đồng bộ định kỳ, vui lòng quay lại sau.', 'cinema'); return; }

            // Build genre list from data
            const allGenres = new Set();
            movies.forEach(m => (m.category || []).forEach(c => { if (c && c.name) allGenres.add(c.name); }));
            const genreList = ['Tất cả', ...Array.from(allGenres).slice(0, 8)];
            const activeGenre = window._cineGenre || 'Tất cả';
            const filtered = activeGenre === 'Tất cả' ? movies : movies.filter(m => (m.category || []).some(c => c && c.name === activeGenre));

            const ITEMS_PER_PAGE = _isMobileProfileView() ? 6 : 12;
            const totalPages = Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE));
            let curPage = Math.min(Math.max(1, (window._movieTabPages && window._movieTabPages.cinema) || 1), totalPages);
            if (!window._movieTabPages) window._movieTabPages = {};
            window._movieTabPages.cinema = curPage;

            const pagedMovies = filtered.slice((curPage - 1) * ITEMS_PER_PAGE, curPage * ITEMS_PER_PAGE);
            const badgeText = totalPages > 1 ? `${curPage}/${totalPages} · ${filtered.length} phim` : `${filtered.length} phim`;

            const genrePillsHtml = genreList.map(g => {
              const isActive = g === activeGenre;
              const safeG = _escHtml(g);
              const jsG = String(g).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
              return `<button onclick="setCineGenre('${jsG}')" class="cine-genre-pill ${isActive ? 'active' : ''}">${safeG}</button>`;
            }).join('');

            const headerHtml = `
            <div class="panel-sub-header cinema-sub-header">
                <div class="panel-sub-header-left">
                    <h3 class="panel-sub-title" style="display:inline-flex;align-items:center;gap:8px;">
                      <span class="cine-header-icon-box" aria-hidden="true">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2.5"/><path d="M2 9h20M7 4l2 5M15 4l2 5"/></svg>
                      </span>
                      Phim chiếu rạp tuyển chọn
                    </h3>
                    <span class="panel-sub-badge">${badgeText}</span>
                </div>
                <button onclick="refreshCinema()" class="cinema-refresh-btn" title="Tải lại dữ liệu">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
                  Làm mới
                </button>
            </div>
            <div class="cine-genre-scroll-bar">
              ${genrePillsHtml}
            </div>
          `;
            panel.innerHTML = `<div class="panel-card" style="min-height: 520px; display: flex; flex-direction: column;">${headerHtml}<div class="movie-grid cinema-movie-grid" style="flex: 1;">${pagedMovies.map(it => renderCinemaCard(it)).join('')}</div>${renderMoviePagination('cinema', curPage, totalPages, filtered.length)}</div>`;
          } else if (tab === 'achievements') {
            panel.innerHTML = renderAchievements(u);
          } else if (tab === 'settings') {
            const returnBarHtml = isMobile ? getMobileReturnBar('Cài đặt tiện ích') : '';
            panel.innerHTML = returnBarHtml + renderSettings();
            initToggles();
          } else if (tab === 'notifications') {
            if (typeof mountProfileNotificationsPanel === 'function') {
              mountProfileNotificationsPanel(panel);
            } else {
              panel.innerHTML = renderProfileNotifications();
            }
            if (typeof fetchProfileNotificationsFromServer === 'function') {
              fetchProfileNotificationsFromServer(false);
            }
          }
        } catch (err) {
          console.error('[Profile] renderTab critical error:', err);
        }
      }

      // Parse watch progress map once per frame instead of re-parsing per card
      function getWatchProgressCacheMap() {
        const now = Date.now();
        if (window._apProgMapCache && (now - (window._apProgMapCacheTs || 0)) < 400) {
          return window._apProgMapCache;
        }
        let prog = {};
        try { prog = JSON.parse(localStorage.getItem('cinestream_watch_progress') || '{}'); } catch (e) { }
        window._apProgMapCache = (prog && typeof prog === 'object') ? prog : {};
        window._apProgMapCacheTs = now;
        return window._apProgMapCache;
      }

      function formatProfileEpisodeLabel(rawEp) {
        if (!rawEp) return 'Bản Full';
        const s = String(rawEp).trim();
        if (!s || /^(full|tap-full|tập\s*full)$/i.test(s)) return 'Bản Full';
        const cleaned = s.replace(/^tap[-_\s]*/i, '').replace(/^tập\s*/i, '').trim();
        if (!cleaned || /^full$/i.test(cleaned)) return 'Bản Full';
        return `Tập ${cleaned}`;
      }

      // ─── MOVIE CARD RENDERER (History, Favorites, Playlist — Cinema Pro UI) ───
      function renderMovieCard(item, type) {
        const rawSlug = String(item.slug || item.id || '');
        const safeSlugAttr = rawSlug.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const slugUrl = encodeURIComponent(rawSlug);
        const title = _escHtml(item.name || item.title || item.name_vi || 'Phim');
        const year = _escHtml(item.year || '2026');

        let poster = item.poster || item.thumb || item.thumb_url || item.poster_url || '';
        if (poster && !poster.startsWith('http') && !poster.startsWith('/') && !poster.startsWith('data:')) {
          poster = 'https://phimimg.com/' + poster.replace(/^\/+/, '');
        }
        poster = _safeUrl(poster, PROFILE_POSTER_FALLBACK);

        let removeOnClick = '';
        if (type === 'favorites') removeOnClick = `removeFav('${safeSlugAttr}')`;
        if (type === 'history') removeOnClick = `removeHist('${safeSlugAttr}')`;
        if (type === 'watchlist' || type === 'playlist') removeOnClick = `removeWl('${safeSlugAttr}')`;

        let removeBtnHtml = '';
        if (removeOnClick) {
          removeBtnHtml = `
            <button onclick="event.preventDefault(); event.stopPropagation(); ${removeOnClick};"
                    title="Xóa khỏi danh sách"
                    class="movie-card-remove-btn ap-card-del-btn"
                    aria-label="Xóa">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          `;
        }

        let badgeHtml = '';
        let progressLine = '';
        let subText = `Năm ${year}`;
        const epLabel = formatProfileEpisodeLabel(item.episode || item.episodeSlug);

        if (type === 'history') {
          const prog = getWatchProgressCacheMap();
          const epKey = item.episodeSlug ? `${rawSlug}_${item.episodeSlug}` : rawSlug;
          const normEpKey = item.episodeSlug ? `${rawSlug}_${String(item.episodeSlug).replace(/^tap-/i, '')}` : rawSlug;
          const p = prog[epKey] || prog[normEpKey] || prog[rawSlug] || {};
          const curr = Math.max(0, Number(p.currentTime || item.currentTime || 0));
          const dur = Math.max(0, Number(p.duration || item.duration || 0));
          const pct = (dur > 0 && curr > 0) ? Math.min(100, Math.round((curr / dur) * 100)) : (p.completed ? 100 : 0);
          const isCompleted = Boolean(p.completed || pct >= 95);

          badgeHtml = isCompleted
            ? `<div class="movie-card-badge hist-badge hist-completed"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg><span>Đã xem</span></div>`
            : `<div class="movie-card-badge hist-badge"><span class="hist-live-dot"></span><span>Đang xem</span></div>`;

          const currMin = Math.floor(curr / 60);
          const durMin = Math.floor(dur / 60);

          if (isCompleted) {
            subText = durMin > 0 ? `${_escHtml(epLabel)} · Đã xem xong (${durMin}p)` : `${_escHtml(epLabel)} · Đã xem xong`;
          } else if (durMin > 0 && curr >= 60) {
            subText = `${_escHtml(epLabel)} · ${currMin}p / ${durMin}p`;
          } else if (durMin > 0 && curr > 0) {
            subText = `${_escHtml(epLabel)} · ${Math.round(curr)}s / ${durMin}p`;
          } else if (durMin > 0) {
            subText = `${_escHtml(epLabel)} · ${durMin} phút`;
          } else if (pct > 0) {
            subText = `${_escHtml(epLabel)} · ${pct}%`;
          } else {
            subText = `${_escHtml(epLabel)} · Năm ${year}`;
          }

          const barWidth = isCompleted ? 100 : (pct > 0 ? Math.max(pct, 4) : 0);
          progressLine = `
            <div class="movie-poster-bottom-fade"></div>
            <div class="movie-poster-progress-track${barWidth === 0 ? ' is-empty' : ''}">
                <div class="movie-poster-progress-fill${isCompleted ? ' is-done' : ''}" style="width:${barWidth}%;"></div>
            </div>
          `;
        } else if (type === 'favorites') {
          const qualityBadge = item.quality ? `<span class="fav-meta-dot">·</span><span>${_escHtml(item.quality)}</span>` : '';
          badgeHtml = `<div class="movie-card-badge fav-badge"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg><span>Yêu thích</span></div>`;
          subText = `Năm ${year}${qualityBadge}`;
        } else if (type === 'watchlist' || type === 'playlist') {
          badgeHtml = `<div class="movie-card-badge pl-badge"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg><span>Đã lưu</span></div>`;
          subText = `Năm ${year}`;
        }

        let movieLink = `/phim/${slugUrl}`;
        if (type === 'history') {
          const epSlugRaw = String(item.episodeSlug || '').trim();
          const epNameRaw = String(item.episode || '').trim();
          if (epSlugRaw && !/^(full|tap-full)$/i.test(epSlugRaw)) {
            const ep = epSlugRaw.startsWith('tap-') ? epSlugRaw : `tap-${epSlugRaw}`;
            movieLink = `/xem-phim/${slugUrl}/${encodeURIComponent(ep)}`;
          } else if (epNameRaw && !/^(full|bản full|tập\s*full)$/i.test(epNameRaw)) {
            const rawEp = epNameRaw.toLowerCase().replace(/^tập\s*/i, '').replace(/\s+/g, '-');
            movieLink = `/xem-phim/${slugUrl}/${encodeURIComponent('tap-' + rawEp)}`;
          } else {
            movieLink = `/xem-phim/${slugUrl}`;
          }
        }

        const tiktokPlayText = type === 'history' ? _escHtml(epLabel) : _escHtml(item.quality || 'HD');

        return `
        <div class="movie-card ap-profile-movie-card">
            <a href="${movieLink}" style="display:block;text-decoration:none;">
                <div class="movie-poster-wrap">
                    <img src="${poster}" class="movie-poster" alt="${title}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src=PROFILE_POSTER_FALLBACK;">
                    <div class="ap-card-hover-play" aria-hidden="true">
                        <span class="ap-card-play-orb"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg></span>
                    </div>
                    ${badgeHtml}
                    ${removeBtnHtml}
                    ${progressLine}
                    <div class="movie-tiktok-play-overlay">
                        <svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                        <span>${tiktokPlayText}</span>
                    </div>
                </div>
                <div class="movie-info">
                    <div class="movie-title" title="${title}">${title}</div>
                    <div class="movie-subtitle">${subText}</div>
                </div>
            </a>
        </div>
    `;
      }

      // ─── CINEMA CARD RENDERER (Unified Cinema Glass UI — Light & Dark Safe) ───
      function renderCinemaCard(item) {
        const rawSlug = String(item.slug || '');
        const slugUrl = encodeURIComponent(rawSlug);
        const name = _escHtml(item.name || 'Phim chiếu rạp');
        const originName = _escHtml(item.origin_name || '');
        let img = item.poster_url || item.thumb_url || '';
        if (img && !img.startsWith('http') && !img.startsWith('/') && !img.startsWith('data:')) {
          img = 'https://phimimg.com/' + img.replace(/^\/+/, '');
        }
        img = _safeUrl(img, PROFILE_POSTER_FALLBACK);
        const quality = _escHtml(item.quality || 'HD');
        const lang = String(item.lang || '');
        const genre = (item.category && item.category[0] && item.category[0].name) ? _escHtml(item.category[0].name) : '';
        const year = item.year ? _escHtml(item.year) : '';
        const langShort = lang.includes('Lồng Tiếng') ? 'LT' : lang.includes('Thuyết Minh') ? 'TM' : lang.includes('Vietsub') ? 'VS' : 'VS';
        const langFull = lang.includes('Lồng Tiếng') ? 'Lồng Tiếng' : lang.includes('Thuyết Minh') ? 'Thuyết Minh' : 'Vietsub';

        return `
        <div class="movie-card ap-profile-movie-card ap-cinema-card">
            <a href="/phim/${slugUrl}" style="display:block;text-decoration:none;">
                <div class="movie-poster-wrap">
                    <img src="${img}" class="movie-poster" alt="${name}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src=PROFILE_POSTER_FALLBACK;">
                    <div class="ap-card-hover-play" aria-hidden="true">
                        <span class="ap-card-play-orb"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg></span>
                    </div>
                    <div class="cine-badge-theater">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2.5"/><path d="M2 9h20M7 4l2 5M15 4l2 5"/></svg>
                        <span>Chiếu Rạp</span>
                    </div>
                    <div class="cine-badge-lang" title="${langFull} · ${quality}">
                        <span>${langShort}</span>
                        <span class="cine-badge-q">${quality}</span>
                    </div>
                </div>
                <div class="movie-info ap-cinema-info">
                    <div class="movie-title" title="${name}">${name}</div>
                    ${originName ? `<div class="ap-cinema-origin" title="${originName}">${originName}</div>` : ''}
                    <div class="ap-cinema-meta">
                        ${genre ? `<span class="ap-cinema-genre">${genre}</span>` : ''}
                        ${year ? `<span class="ap-cinema-year">${year}</span>` : ''}
                    </div>
                </div>
            </a>
        </div>
    `;
      }

      // ─── ACCOUNT TAB RENDERER ───
      function renderAccount(u) {
        const letter = (u && (u.displayName || u.name || u.email || 'U')).charAt(0).toUpperCase();
        const frameInfo = typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(u) : { type: 'none', value: '' };
        const uid = (u && (u.id || u._id || u.email)) || '';
        const rawSavedAvatar = (u && (u.avatar || u.avatar_url)) || (uid ? localStorage.getItem(`avatar_${uid}`) : null) || localStorage.getItem('user_avatar') || '';
        const savedAvatar = (rawSavedAvatar && !/api\.dicebear\.com/i.test(rawSavedAvatar))
          ? rawSavedAvatar
          : (typeof getDefaultAnimeAvatar === 'function' ? getDefaultAnimeAvatar(uid || letter, u && u.gender) : '/images/avatars/anime-girl-1.webp');
        const innerContent = savedAvatar
          ? `<img src="${_safeUrl(savedAvatar, '')}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.outerHTML='<span style=\\'width:100%;height:100%;border-radius:50%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#fde68a,#f59e0b);font-size:26px;font-weight:900;color:#1a1000;\\'>${_escHtml(letter)}</span>'">`
          : `<span style="width:100%;height:100%;border-radius:50%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#fde68a 0%,#f59e0b 100%);font-size:26px;font-weight:900;color:#1a1000;box-shadow:0 4px 14px rgba(245,158,11,0.32),inset 0 1px 2px rgba(255,255,255,0.55);">${_escHtml(letter)}</span>`;
        const avatarHtml = typeof renderAvatarWithFrame === 'function' ? renderAvatarWithFrame(innerContent, 68, frameInfo) : innerContent;
        const coins = getProfileCoins(u);
        const _snapNormGender = typeof normalizeUserGender === 'function' ? (normalizeUserGender(u.gender) || 'other') : (u.gender || 'other');
        const _snapCurIcon = typeof getUserNameIcon === 'function' ? getUserNameIcon(u) : (u.nameIcon || u.name_icon || '');
        const _snapIsPublic = u.isPublic !== undefined ? u.isPublic !== false : localStorage.getItem('ap_privacy') !== 'false';
        const _snapInitialBio = (u && typeof u.bio === 'string') ? u.bio : (localStorage.getItem('user_bio') || '');
        window._apAccountFormSnapshot = {
          displayName: String(u.displayName || u.name || '').trim(),
          phone: String(u.phone || '').trim(),
          birthday: String(u.birthday || '2000-01-01'),
          gender: _snapNormGender,
          nameIcon: _snapCurIcon,
          isPublic: _snapIsPublic,
          bio: String(_snapInitialBio || '').trim().slice(0, 240)
        };

        return `
        <div class="panel-card">
            <div class="account-grid">
                <div class="form-section">
                    <!-- VIEW 1: THÔNG TIN CÁ NHÂN (HÌNH 1) -->
                    <div id="accountInfoView" style="display:flex; flex-direction:column; justify-content:space-between; height:100%; box-sizing:border-box;">
                        <div class="account-form-grid">
                            <div class="form-group" style="margin-bottom:0;">
                                <label class="form-label" style="font-size:11px; margin-bottom:5px;">Email tài khoản</label>
                                <input type="email" class="form-input" value="${_escHtml(u.email || '')}" readonly style="opacity:0.65;cursor:not-allowed;padding:9px 13px;width:100%;box-sizing:border-box;">
                            </div>
                            <div class="form-group" style="margin-bottom:0;">
                                <label class="form-label" style="font-size:11px; margin-bottom:5px;">Tên hiển thị</label>
                                <input type="text" id="accDisplayName" class="form-input" value="${_escHtml(u.displayName || u.name || '')}" placeholder="Nhập tên của bạn" oninput="previewDisplayName(this.value); previewIdentityFlair();" style="padding:9px 13px;width:100%;box-sizing:border-box;">
                            </div>
                            <div class="form-group" style="margin-bottom:0;">
                                <label class="form-label" style="font-size:11px; margin-bottom:5px;">Số điện thoại</label>
                                <input type="tel" id="accPhone" class="form-input" value="${_escHtml(u.phone || '')}" placeholder="0912 345 678" style="padding:9px 13px;width:100%;box-sizing:border-box;">
                            </div>
                            <div class="form-group" style="margin-bottom:0;">
                                <label class="form-label" style="font-size:11px; margin-bottom:5px;">Ngày sinh</label>
                                <input type="date" id="accBirthday" class="form-input" value="${_escHtml(u.birthday || '2000-01-01')}" style="padding:9px 13px;width:100%;box-sizing:border-box;">
                            </div>
                            <div class="form-group" style="margin-bottom:0;">
                                <label class="form-label" style="font-size:11px; margin-bottom:5px;">Giới tính (Ký hiệu cạnh tên)</label>
                                ${(function () {
                                  const normG = typeof normalizeUserGender === 'function' ? (normalizeUserGender(u.gender) || 'other') : (u.gender || 'other');
                                  const svgM = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="14" r="5.5"/><path d="M14 10l6-6M15.5 4H20v4.5"/></svg>`;
                                  const svgF = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="9.5" r="5.5"/><path d="M12 15v6M9.2 18.5h5.6"/></svg>`;
                                  const svgO = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg>`;
                                  const chk = `<span class="ap26-g-check" aria-hidden="true"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>`;
                                  return `
                                  <div class="ap26-gender-seg" role="radiogroup" aria-label="Chọn giới tính">
                                      <label class="ap26-gender-pill is-male ${normG === 'male' ? 'is-selected' : ''}">
                                          <input type="radio" class="sr-only" name="accGender" value="male" ${normG === 'male' ? 'checked' : ''} onchange="syncAccountGenderUI(); previewIdentityFlair()">
                                          <span class="ap26-g-sym is-male">${svgM}</span>
                                          <span>Nam</span>
                                          ${chk}
                                      </label>
                                      <label class="ap26-gender-pill is-female ${normG === 'female' ? 'is-selected' : ''}">
                                          <input type="radio" class="sr-only" name="accGender" value="female" ${normG === 'female' ? 'checked' : ''} onchange="syncAccountGenderUI(); previewIdentityFlair()">
                                          <span class="ap26-g-sym is-female">${svgF}</span>
                                          <span>Nữ</span>
                                          ${chk}
                                      </label>
                                      <label class="ap26-gender-pill is-other ${normG === 'other' ? 'is-selected' : ''}">
                                          <input type="radio" class="sr-only" name="accGender" value="other" ${normG === 'other' ? 'checked' : ''} onchange="syncAccountGenderUI(); previewIdentityFlair()">
                                          <span class="ap26-g-sym is-other">${svgO}</span>
                                          <span>Bí mật</span>
                                          ${chk}
                                      </label>
                                  </div>`;
                                })()}
                            </div>
                            <div class="form-group" style="margin-bottom:0;">
                                <label class="form-label" style="font-size:11px; margin-bottom:5px;">Công khai hồ sơ</label>
                                <div class="privacy-toggle-box" style="display:flex; align-items:center; justify-content:space-between; height:38px; padding:0 12px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.07); border-radius:12px; box-sizing:border-box;">
                                    <span style="font-size:12px; color:#cbd5e1; font-weight:600;">Xem phim & Yêu thích</span>
                                    <label style="cursor:pointer; position:relative; display:inline-block; margin:0;">
                                        <input type="checkbox" id="privacyToggle" class="sr-only" ${(u.isPublic !== undefined ? u.isPublic !== false : localStorage.getItem('ap_privacy') !== 'false') ? 'checked' : ''} onchange="toggleSettingSwitch(this,'ap_privacy')">
                                        <div class="setting-toggle-track" style="width:36px;height:20px;border-radius:10px;background:${(u.isPublic !== undefined ? u.isPublic !== false : localStorage.getItem('ap_privacy') !== 'false') ? '#22c55e' : '#374151'};position:relative;display:inline-block;transition:background .2s;">
                                            <span class="setting-toggle-knob" style="width:14px;height:14px;border-radius:50%;background:#fff;position:absolute;top:3px;left:3px;transform:${(u.isPublic !== undefined ? u.isPublic !== false : localStorage.getItem('ap_privacy') !== 'false') ? 'translateX(16px)' : 'translateX(0)'};box-shadow:0 1px 3px rgba(0,0,0,0.3);display:block;transition:transform .2s;"></span>
                                        </div>
                                    </label>
                                </div>
                            </div>
                            <div class="form-group form-group-full" style="margin-bottom:0;">
                                <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px; margin-bottom:7px;">
                                    <label class="form-label" style="font-size:11px; margin:0;">Icon 3D đi kèm tên hiển thị</label>
                                    <span id="accIdentityLivePreview" class="ap-flair-live-preview">
                                        <span class="${typeof getEquippedNameColorClass === 'function' ? getEquippedNameColorClass(u) : ''}">${_escHtml(u.displayName || u.name || 'Người dùng')}</span>${typeof renderUserFlairHtml === 'function' ? renderUserFlairHtml(typeof getUserNameIcon === 'function' ? getUserNameIcon(u) : '', typeof getUserGender === 'function' ? getUserGender(u) : (u.gender || 'other'), { size: 'sm' }) : ''}
                                    </span>
                                </div>
                                ${(function () {
                                  const curIcon = typeof getUserNameIcon === 'function' ? getUserNameIcon(u) : (u.nameIcon || u.name_icon || '');
                                  const metaList = (typeof USER_NAME_ICONS_META !== 'undefined' && Array.isArray(USER_NAME_ICONS_META))
                                    ? USER_NAME_ICONS_META
                                    : (typeof USER_NAME_ICONS !== 'undefined' ? USER_NAME_ICONS.map(k => ({ key: k, label: k, accent: '#f59e0b' })) : []);
                                  const isExpanded = Boolean(window._flairPickerExpanded);
                                  const activeIdx = curIcon ? metaList.findIndex(m => m.key === curIcon) : -1;
                                  const mobFirstLimit = activeIdx >= 5 ? 4 : 5;
                                  const extraCount = Math.max(0, metaList.length - 5);
                                  return `
                                    <input type="hidden" id="accNameIcon" value="${_escHtml(curIcon)}">
                                    <div class="ap26-flair-grid ${isExpanded ? 'is-expanded' : 'is-collapsed-mobile'}" id="accNameIconGrid">
                                      <button type="button" class="ap26-flair-btn is-none ${!curIcon ? 'active' : ''}" data-icon="" onclick="selectAccountNameIcon('')" title="Không dùng icon">
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                                      </button>
                                      ${metaList.map((m, idx) => {
                                        const svgHtml = typeof renderFlairIconSvg === 'function' ? renderFlairIconSvg(m.key, 20) : m.key;
                                        const isAct = curIcon === m.key;
                                        const isExtraMob = !isAct && idx >= mobFirstLimit;
                                        const pinCls = (isAct && activeIdx >= 5) ? 'is-mob-pinned' : '';
                                        return `<button type="button" class="ap26-flair-btn ${isAct ? 'active' : ''} ${pinCls}" ${isExtraMob ? 'data-mob-extra="1"' : ''} style="--flair-accent:${m.accent || '#f59e0b'};" data-icon="${m.key}" onclick="selectAccountNameIcon('${m.key}')" title="${_escHtml(m.label)}">${svgHtml}</button>`;
                                      }).join('')}
                                    </div>
                                    ${extraCount > 0 ? `
                                      <button type="button" id="accFlairMoreBtn" class="ap26-flair-more-btn ${isExpanded ? 'is-expanded' : ''}" data-extra-count="${extraCount}" onclick="toggleAccountFlairExpand()" aria-expanded="${isExpanded ? 'true' : 'false'}">
                                        <span>${isExpanded ? 'Thu gọn' : `Xem thêm ${extraCount} icon`}</span>
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                                      </button>
                                    ` : ''}
                                  `;
                                })()}
                            </div>
                            <div class="form-group form-group-full" style="margin-bottom:0;">
                                ${(function () {
                                  const initialBio = (u && typeof u.bio === 'string') ? u.bio : (localStorage.getItem('user_bio') || '');
                                  const bioPresets = [
                                    { label: 'Mọt phim bộ', text: 'Mọt phim bộ chính hiệu, thích cày xuyên đêm' },
                                    { label: 'Fan phim chiếu rạp', text: 'Fan cứng phim chiếu rạp & bom tấn điện ảnh' },
                                    { label: 'Cày Anime', text: 'Tín đồ Anime & Hoạt hình Nhật Bản' },
                                    { label: 'Mê hành động', text: 'Đam mê phim hành động, trinh thám & viễn tưởng' },
                                    { label: 'Fan ngôn tình', text: 'Yêu thích phim tình cảm, lãng mạn & chữa lành' }
                                  ];
                                  return `
                                    <div class="ap26-bio-header">
                                      <label class="form-label" for="accBio" style="font-size:11px; margin:0;">Giới thiệu bản thân</label>
                                      <span id="accBioCounter" class="ap26-bio-counter">${initialBio.length} / 240</span>
                                    </div>
                                    <textarea id="accBio" maxlength="240" rows="3" class="form-input form-textarea ap26-bio-textarea" oninput="updateAccountBioCounter(this)" placeholder="Chia sẻ đôi chút về gu xem phim hoặc câu nói yêu thích của bạn...">${_escHtml(initialBio)}</textarea>
                                    <div class="ap26-bio-chips">
                                      <span class="ap26-bio-chips-lbl">Gợi ý nhanh:</span>
                                      ${bioPresets.map(p => `<button type="button" class="ap26-bio-chip" onclick="applyAccountBioPreset('${p.text.replace(/'/g, "\\'")}')">+ ${p.label}</button>`).join('')}
                                    </div>
                                  `;
                                })()}
                            </div>
                        </div>
                        <div class="form-actions" style="display:flex; align-items:center; gap:12px; margin-top:16px; margin-bottom:0; flex-wrap:wrap;">
                            <button type="button" class="btn-primary btn-save-profile" onclick="saveAccount()" style="padding: 10px 24px; font-weight: 800; font-size: 13.5px; border-radius: 11px; cursor: pointer;">
                                Lưu thay đổi
                            </button>
                            <button type="button" class="btn-secondary btn-change-password-toggle" onclick="toggleAccountView('password')" style="padding: 10px 20px; font-weight: 700; font-size: 13.5px; border-radius: 11px; cursor: pointer; display: inline-flex; align-items: center; gap: 7px;">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                                    <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                                </svg>
                                <span>Đổi mật khẩu</span>
                            </button>
                        </div>
                    </div>

                    <!-- VIEW 2: ĐỔI MẬT KHẨU (HÌNH 2 TONE MÀU ĐỒNG BỘ APHIM) -->
                    <div id="accountPasswordView" style="display:none; flex-direction:column; justify-content:space-between; height:100%; box-sizing:border-box; animation: fadeIn 0.25s ease;">
                        <div>
                            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom: 8px;">
                                <button type="button" class="btn-secondary" onclick="toggleAccountView('info')" style="padding: 7px 14px; border-radius: 9px; font-size: 12.5px; font-weight: 700; display: inline-flex; align-items: center; gap: 6px; cursor: pointer;">
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                        <polyline points="15 18 9 12 15 6"></polyline>
                                    </svg>
                                    <span>Cập nhật</span>
                                </button>
                            </div>

                            <div style="font-size: 13px; font-weight: 600; color: #94a3b8; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
                                <span>Đặt mật khẩu, nhấn vào đây</span>
                            </div>
                        </div>

                        <form class="password-card-container" id="profilePasswordForm" onsubmit="event.preventDefault(); submitChangePassword();" style="
                            background: rgba(255, 255, 255, 0.025);
                            border: 1px solid rgba(255, 255, 255, 0.08);
                            border-radius: 16px;
                            padding: 20px 22px;
                            display: flex;
                            flex-direction: column;
                            gap: 14px;
                            box-sizing: border-box;
                            flex: 1;
                            justify-content: space-between;
                        ">
                            <div class="form-group" style="margin-bottom: 0;">
                                <label class="form-label" style="font-size: 11px; margin-bottom: 5px;">Mật khẩu hiện tại</label>
                                <div style="position: relative;">
                                    <input type="password" id="pwCurrent" class="form-input" placeholder="Nhập mật khẩu hiện tại" autocomplete="current-password" style="padding:9px 13px; padding-right: 40px;">
                                    <button type="button" onclick="togglePwVisibility('pwCurrent', this)" aria-label="Hiện/Ẩn mật khẩu" style="position: absolute; right: 8px; top: 50%; transform: translateY(-50%); background: none; border: none; color: #94a3b8; cursor: pointer; padding: 4px; display: flex; align-items: center;">
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                                    </button>
                                </div>
                            </div>

                            <div class="form-group" style="margin-bottom: 0;">
                                <label class="form-label" style="font-size: 11px; margin-bottom: 5px;">Mật khẩu mới</label>
                                <div style="position: relative;">
                                    <input type="password" id="pwNew" class="form-input" placeholder="Nhập mật khẩu mới (tối thiểu 6 ký tự)" autocomplete="new-password" style="padding:9px 13px; padding-right: 40px;">
                                    <button type="button" onclick="togglePwVisibility('pwNew', this)" aria-label="Hiện/Ẩn mật khẩu" style="position: absolute; right: 8px; top: 50%; transform: translateY(-50%); background: none; border: none; color: #94a3b8; cursor: pointer; padding: 4px; display: flex; align-items: center;">
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                                    </button>
                                </div>
                            </div>

                            <div class="form-group" style="margin-bottom: 0;">
                                <label class="form-label" style="font-size: 11px; margin-bottom: 5px;">Xác nhận mật khẩu mới</label>
                                <div style="position: relative;">
                                    <input type="password" id="pwConfirm" class="form-input" placeholder="Nhập lại mật khẩu mới" autocomplete="new-password" style="padding:9px 13px; padding-right: 40px;">
                                    <button type="button" onclick="togglePwVisibility('pwConfirm', this)" aria-label="Hiện/Ẩn mật khẩu" style="position: absolute; right: 8px; top: 50%; transform: translateY(-50%); background: none; border: none; color: #94a3b8; cursor: pointer; padding: 4px; display: flex; align-items: center;">
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                                    </button>
                                </div>
                            </div>

                            <div id="pwErrorMsg" style="display:none; font-size:12px; color:#ef4444; font-weight:700; margin-top:-2px;"></div>

                            <div style="margin-top: 4px;">
                                <button type="submit" id="btnDoSetPassword" class="btn-primary" style="padding: 10px 24px; font-size: 13.5px; font-weight: 800; border-radius: 10px; cursor: pointer;">
                                    Đặt mật khẩu
                                </button>
                            </div>
                        </form>
                    </div>
                </div>

                <div class="avatar-panel">
                    <div class="avatar-panel-cover" id="rightCoverEl"></div>
                    <div class="avatar-panel-body">
                        <div class="avatar-large">${avatarHtml}</div>
                        <div class="avatar-label-row">
                            <div class="avatar-label ${typeof getEquippedNameColorClass === 'function' ? getEquippedNameColorClass(u) : ''}">${_escHtml(u.displayName || u.name || 'Người dùng')}</div>
                            <span id="rightFlairEl">${typeof renderUserFlairHtml === 'function' ? renderUserFlairHtml(typeof getUserNameIcon === 'function' ? getUserNameIcon(u) : '', typeof getUserGender === 'function' ? getUserGender(u) : (u.gender || ''), { size: 'md' }) : ''}</span>
                        </div>
                        <div class="avatar-sublabel">${_escHtml(u.email || '')}</div>
                        <div style="display:flex;flex-direction:row;align-items:center;justify-content:center;gap:8px;width:100%;margin-top:4px;">
                            <label class="btn-avatar-compact" style="position:relative;overflow:hidden;cursor:pointer;" title="Tải ảnh từ máy tính hoặc điện thoại">
                                <input type="file" id="avatarFileInput" accept="image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif" style="position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer;z-index:5;" onchange="handleAvatarFileSelected(this)">
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                                <span>Tải ảnh lên</span>
                            </label>
                            <button class="btn-avatar-vip" onclick="openPresetAvatarModal()" title="Chọn ảnh đại diện có sẵn từ kho APhim">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                                <span>Ảnh có sẵn</span>
                            </button>
                        </div>
                        <div class="avatar-wallet-box" style="margin-top:8px;padding:8px 12px;background:linear-gradient(135deg, rgba(252,213,118,0.08) 0%, rgba(252,213,118,0.02) 100%);border:1px solid rgba(252,213,118,0.18);border-radius:14px;width:100%;box-sizing:border-box;">
                            <div class="avatar-wallet-title" style="font-size:10.5px;font-weight:800;color:#fcd576;margin-bottom:2px;text-transform:uppercase;display:flex;align-items:center;justify-content:center;gap:4px;">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v12M15 9.5H10.5a1.5 1.5 0 0 0 0 3h3a1.5 1.5 0 0 1 0 3H9"/></svg>
                                Ví Xu của bạn
                            </div>
                            <div class="avatar-wallet-balance" style="font-size:20px;font-weight:900;color:#ffffff;letter-spacing:-0.03em;"><span class="avatar-wallet-val">${coins.toLocaleString()}</span> <span class="avatar-wallet-unit" style="font-size:11px;color:#fcd576;font-weight:700;">XU</span></div>
                            <button class="btn-vip" style="width:100%;margin-top:6px;padding:6px;" onclick="openGamificationModal()">+ Điểm danh & Kiếm Xu</button>
                        </div>
                        <div style="margin-top:6px;padding:7px 10px;background:rgba(34,197,94,0.06);border:1px solid rgba(34,197,94,0.15);border-radius:12px;width:100%;box-sizing:border-box;text-align:left;display:flex;align-items:center;gap:8px;">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
                            <div>
                                <div style="font-size:11px;color:#4ade80;font-weight:700;">Xác minh tài khoản chính thức</div>
                                <div style="font-size:9.5px;color:#64748b;margin-top:1px;">Bảo vệ 2 lớp SSL 256-bit</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- STREAMING DEVICES MANAGEMENT (Dữ liệu thực nhận diện từ thiết bị) -->
            ${(function () {
            const ua = navigator.userAgent;
            let browser = 'Trình duyệt Web';
            let os = 'Thiết bị';
            let type = 'desktop';
            let typeLabel = 'Máy tính này';

            if (/Windows NT 10.0/i.test(ua)) os = 'Windows 10/11';
            else if (/Windows NT 6.3/i.test(ua)) os = 'Windows 8.1';
            else if (/Windows NT 6.2/i.test(ua)) os = 'Windows 8';
            else if (/Windows NT 6.1/i.test(ua)) os = 'Windows 7';
            else if (/Windows/i.test(ua)) os = 'Windows';
            else if (/iPhone/i.test(ua)) { os = 'iOS (iPhone)'; type = 'mobile'; typeLabel = 'Điện thoại này'; }
            else if (/iPad/i.test(ua) || (/Macintosh|Mac OS X/i.test(ua) && (navigator.maxTouchPoints || 0) > 1)) { os = 'iPadOS'; type = 'tablet'; typeLabel = 'Máy tính bảng này'; }
            else if (/Android/i.test(ua)) {
              os = 'Android';
              type = /Mobile/i.test(ua) ? 'mobile' : 'tablet';
              typeLabel = type === 'mobile' ? 'Điện thoại này' : 'Máy tính bảng này';
            }
            else if (/Macintosh|Mac OS X/i.test(ua)) { os = 'macOS'; type = 'desktop'; typeLabel = 'Máy tính Mac này'; }
            else if (/Linux/i.test(ua)) { os = 'Linux'; type = 'desktop'; typeLabel = 'Máy tính Linux này'; }
            else if (/SmartTV|Tizen|Web0S|LG NetCast/i.test(ua)) { os = 'Smart TV'; type = 'tv'; typeLabel = 'Tivi này'; }

            if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
            else if (/CocCoc/i.test(ua)) browser = 'Cốc Cốc';
            else if (/OPR\/|Opera\//i.test(ua)) browser = 'Opera';
            else if (/SamsungBrowser\//i.test(ua)) browser = 'Samsung Internet';
            else if (/Chrome\//i.test(ua)) browser = 'Google Chrome';
            else if (/Safari\//i.test(ua)) browser = 'Apple Safari';
            else if (/Firefox\//i.test(ua)) browser = 'Mozilla Firefox';

            // Nhận diện chính xác độ phân giải hiển thị thực tế (tránh sai lệch 800x600 trên trình duyệt ảo/viewport nhỏ)
            const sw = (window.screen && window.screen.width) || 0;
            const sh = (window.screen && window.screen.height) || 0;
            const vw = window.innerWidth || 0;
            const vh = window.innerHeight || 0;
            const dispW = (sw >= vw && sw >= 320) ? sw : vw;
            const dispH = (sh >= vh && sh >= 320) ? sh : vh;
            const dpr = window.devicePixelRatio && window.devicePixelRatio > 1 ? ` (${Math.round(window.devicePixelRatio * 10) / 10}x)` : '';
            const screenRes = (dispW && dispH) ? `${dispW} × ${dispH}${dpr}` : '';
            const iconSvg = type === 'mobile'
              ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="2" width="14" height="20" rx="3"/><line x1="12" y1="18" x2="12.01" y2="18" stroke-width="2.5" stroke-linecap="round"/></svg>'
              : (type === 'tablet'
                ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18" stroke-width="2.5" stroke-linecap="round"/></svg>'
                : (type === 'tv'
                  ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M7 20h10M12 17v3"/></svg>'
                  : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>'
                )
              );

            return `
                <div class="devices-container">
                    <div class="devices-header">
                        <div class="devices-title-box">
                            <div class="devices-title-icon">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                            </div>
                            <div>
                                <div class="devices-title">Thiết bị đang xem & Đăng nhập (1 thiết bị)</div>
                                <div class="devices-sub">Quản lý phiên đăng nhập thực tế và bảo mật tài khoản</div>
                            </div>
                        </div>
                        <button class="btn-logout-all" onclick="logoutOtherDevices()">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
                            Đăng xuất thiết bị khác
                        </button>
                    </div>

                    <div class="device-list">
                        <!-- Real Device -->
                        <div class="device-item active-device">
                            <div class="device-info">
                                <div class="device-icon-box ${type}">
                                    ${iconSvg}
                                </div>
                                <div>
                                    <div class="device-name">${browser} trên ${os} (${typeLabel})</div>
                                    <div class="device-meta">
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                                        Phiên đăng nhập hiện tại${screenRes ? ' • Màn hình: ' + screenRes : ''}
                                    </div>
                                </div>
                            </div>
                            <div class="device-badge-active">
                                <span class="pulse-dot"></span>
                                Đang xem (Hiện tại)
                            </div>
                        </div>
                    </div>
                </div>
                `;
          })()}
        </div>
    `;
      }

      // ─── SHOP TAB RENDERER (ULTRA FAST 60FPS OPTIMIZED) ───
      window._shopActiveCategory = window._shopActiveCategory || 'frame';
      // ───── SHOP STATE ─────
      window._shopActiveCategory = window._shopActiveCategory || 'frame';
      window._shopActiveRarity = window._shopActiveRarity || 'all';
      window._shopSearchQuery = window._shopSearchQuery || '';
      window._shopPage = window._shopPage || 1;

      // ───── TURBO SHOP NAVIGATION ─────
      // Instead of replacing the whole panel on every pagination click,
      // we only diff and replace the grid + pagination bar (same technique
      // used by Shopee, Lazada, Netflix) so the rest of the layout
      // (header, tabs, filters) stays in the DOM and never flickers.

      function _shopFastRefresh(direction) {
        // direction: 'next' | 'prev' | null (for filter changes)
        const panel = document.getElementById('tabPanel');
        if (!panel) { renderTab('shop'); return; }

        const gridEl = panel.querySelector('.shop-items-grid');
        const pageBar = panel.querySelector('.shop-pagination-bar');
        const infoEl = panel.querySelector('.shop-page-info-bar');
        const countEl = panel.querySelector('.shop-count-label');
        const pillsEl = panel.querySelector('.shop-rarity-pills');
        const tabsEl = panel.querySelector('.shop-tabs-bar');
        const coinEl = panel.querySelector('.shop-coin-amount');
        const stageSlotEl = panel.querySelector('.shop-stage-switcher-slot');

        // If key elements are missing we need a full render
        if (!gridEl) { renderTab('shop'); return; }

        // Build the new HTML string (renderShop returns the full outer html)
        if (!currentUser || !currentUser.displayName) currentUser = getUser() || currentUser;
        const newHtml = renderShop(currentUser);
        const tmpDiv = document.createElement('div');
        tmpDiv.innerHTML = newHtml;

        const newGrid = tmpDiv.querySelector('.shop-items-grid');
        const newBar = tmpDiv.querySelector('.shop-pagination-bar');
        const newInfo = tmpDiv.querySelector('.shop-page-info-bar');
        const newCount = tmpDiv.querySelector('.shop-count-label');
        const newPills = tmpDiv.querySelector('.shop-rarity-pills');
        const newTabs = tmpDiv.querySelector('.shop-tabs-bar');
        const newCoin = tmpDiv.querySelector('.shop-coin-amount');
        const newStageSlot = tmpDiv.querySelector('.shop-stage-switcher-slot');

        if (!newGrid) { renderTab('shop'); return; }

        // Update coin balance if changed
        if (newCoin && coinEl) coinEl.innerHTML = newCoin.innerHTML;
        if (newStageSlot && stageSlotEl) stageSlotEl.innerHTML = newStageSlot.innerHTML;
        gridEl.className = newGrid.className;
        gridEl.setAttribute('style', newGrid.getAttribute('style') || '');

        // Swap category tabs in-place (updates active tab indicator & badges)
        if (newTabs && tabsEl) {
          const prevScroll = tabsEl.scrollLeft;
          tabsEl.replaceWith(newTabs);
          if (prevScroll > 0) {
            newTabs.scrollLeft = prevScroll;
            requestAnimationFrame(() => { newTabs.scrollLeft = prevScroll; });
          }
        }

        // Swap rarity pills in-place
        if (newPills && pillsEl) {
          const prevScroll = pillsEl.scrollLeft;
          pillsEl.replaceWith(newPills);
          if (prevScroll > 0) {
            newPills.scrollLeft = prevScroll;
            requestAnimationFrame(() => { newPills.scrollLeft = prevScroll; });
          }
        }

        // ── Animate the grid out then swap (sequence-guarded against overlapping refreshes) ──
        window._shopFastRefreshSeq = (window._shopFastRefreshSeq || 0) + 1;
        const myRefreshSeq = window._shopFastRefreshSeq;
        clearTimeout(window._shopFastRefreshTimer);

        const slideOut = direction === 'next' ? 'translateX(-28px)' :
          direction === 'prev' ? 'translateX(28px)' : 'translateX(0)';
        const slideIn = direction === 'next' ? 'translateX(28px)' :
          direction === 'prev' ? 'translateX(-28px)' : 'translateX(0)';

        gridEl.style.transition = 'opacity 0.12s ease, transform 0.12s ease';
        gridEl.style.opacity = '0';
        gridEl.style.transform = slideOut;

        requestAnimationFrame(function () {
          window._shopFastRefreshTimer = setTimeout(function () {
            if (myRefreshSeq !== window._shopFastRefreshSeq) return;
            const liveGrid = panel.querySelector('.shop-items-grid');
            const liveInfo = panel.querySelector('.shop-page-info-bar');
            const liveCount = panel.querySelector('.shop-count-label');
            const liveBar = panel.querySelector('.shop-pagination-bar');
            if (!liveGrid) return;

            // Swap the grid
            newGrid.style.opacity = '0';
            newGrid.style.transform = slideIn;
            liveGrid.replaceWith(newGrid);

            // Swap page info bar (Hiển thị X / Y)
            if (newInfo && liveInfo) liveInfo.replaceWith(newInfo);
            if (newCount && liveCount) liveCount.replaceWith(newCount);

            // Swap pagination bar
            if (newBar && liveBar) liveBar.replaceWith(newBar);
            else if (newBar && !liveBar) {
              const shopBody = panel.querySelector('.shop-body-scroll') || panel;
              if (shopBody) shopBody.appendChild(newBar);
            } else if (!newBar && liveBar) {
              liveBar.remove();
            }

            // Animate the new grid in
            requestAnimationFrame(function () {
              newGrid.style.transition = 'opacity 0.16s ease, transform 0.16s ease';
              newGrid.style.opacity = '1';
              newGrid.style.transform = 'translateX(0)';
            });
          }, 80);
        });
      }

      function setShopCategory(cat) {
        window._shopActiveCategory = cat;
        window._shopPage = 1;
        if (!currentUser || !currentUser.displayName) currentUser = getUser() || currentUser;
        _shopFastRefresh(null);
      }

      function setShopRarity(rarity) {
        window._shopActiveRarity = rarity;
        window._shopPage = 1;
        _shopFastRefresh(null);
      }

      let _shopSearchTimer = null;
      function onShopSearch(inputElem) {
        const rawVal = typeof inputElem === 'string' ? inputElem : (inputElem ? inputElem.value : '');
        window._shopRawSearchQuery = rawVal;
        window._shopSearchQuery = rawVal.toLowerCase().trim();
        window._shopPage = 1;
        const cursorPos = (inputElem && inputElem.selectionStart != null) ? inputElem.selectionStart : rawVal.length;
        clearTimeout(_shopSearchTimer);
        _shopSearchTimer = setTimeout(function () {
          _shopFastRefresh(null);
          const newInput = document.getElementById('shop-search-input');
          if (newInput) {
            newInput.focus();
            try { newInput.setSelectionRange(cursorPos, cursorPos); } catch (e) { }
          }
        }, 160);
      }

      function setShopPage(p) {
        const prevPage = window._shopPage || 1;
        window._shopPage = Math.max(1, p);
        const dir = p > prevPage ? 'next' : 'prev';
        _shopFastRefresh(dir);

        // Auto scroll to top on mobile so user views items from the beginning
        if (window.innerWidth < 1024) {
          const anchor = document.querySelector('.shop-tabs-bar') || document.querySelector('.shop-main-panel') || document.getElementById('tabPanel');
          if (anchor) {
            const y = anchor.getBoundingClientRect().top + window.pageYOffset - 68;
            window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
          } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }
      }


      // Lazy-load 221-frame Shop catalog only when user opens Shop tab (saves ~65KB parse on other tabs)
      window._apShopDataLoading = false;
      window._apShopDataCallbacks = [];
      function ensureShopCatalogLoaded(cb) {
        if (window.AP_PROFILE_SHOP_DATA) {
          if (typeof cb === 'function') cb(window.AP_PROFILE_SHOP_DATA);
          return;
        }
        if (typeof cb === 'function') window._apShopDataCallbacks.push(cb);
        if (window._apShopDataLoading) return;
        window._apShopDataLoading = true;
        const s = document.createElement('script');
        s.src = '/js/profile-shop-data.js?v=20261207pro3';
        s.async = true;
        s.onload = function () {
          window._apShopDataLoading = false;
          const cbs = window._apShopDataCallbacks.splice(0);
          cbs.forEach(fn => { try { fn(window.AP_PROFILE_SHOP_DATA); } catch (e) {} });
        };
        s.onerror = function () {
          window._apShopDataLoading = false;
          window._apShopDataCallbacks.length = 0;
        };
        document.head.appendChild(s);
      }
      window.ensureShopCatalogLoaded = ensureShopCatalogLoaded;

      function getShopItemName(item) {
        if (!item) return '';
        const rawName = typeof item === 'string' ? item : (item.name || item.title || item.id || '');
        const map = (window.AP_PROFILE_SHOP_DATA && window.AP_PROFILE_SHOP_DATA.FRAME_VN_MAP) || {};
        if (map[rawName]) return map[rawName];
        if (typeof item === 'object' && item.id && map[item.id]) return map[item.id];
        if (/^Frame\s*\d+/i.test(rawName)) return rawName.replace(/^Frame/i, 'Khung');
        return rawName;
      }
      window.getShopItemName = getShopItemName;

      function renderShop(u) {
        if (!u) u = currentUser || (typeof getUser === 'function' ? getUser() : null) || {};
        const coins = getProfileCoins(u);

        // User inventory & equipped items (read from user object u first, fallback to localStorage only if missing on u)
        let localItems = [];
        try { localItems = JSON.parse(localStorage.getItem('ap_user_items') || '["frame_none","color_default","banner_default","frame_single"]'); } catch (e) { localItems = ["frame_none", "color_default", "banner_default"]; }
        if (!Array.isArray(localItems)) localItems = ["frame_none", "color_default", "banner_default"];
        const serverOwned = (u && (Array.isArray(u.ownedItems) ? u.ownedItems : (Array.isArray(u.owned_items) ? u.owned_items : null))) || null;
        let userItems = (serverOwned && serverOwned.length > 0) ? serverOwned.slice() : localItems.slice();
        ['frame_none', 'color_default', 'banner_default'].forEach(defId => { if (!userItems.includes(defId)) userItems.push(defId); });
        if (u && Array.isArray(u.ownedFrames)) u.ownedFrames.forEach(x => { if (x && !userItems.includes(x)) userItems.push(x); });
        if (u && Array.isArray(u.owned_frames)) u.owned_frames.forEach(x => { if (x && !userItems.includes(x)) userItems.push(x); });
        if (u && Array.isArray(u.ownedBanners)) u.ownedBanners.forEach(x => { if (x && !userItems.includes(x)) userItems.push(x); });
        if (u && Array.isArray(u.owned_banners)) u.owned_banners.forEach(x => { if (x && !userItems.includes(x)) userItems.push(x); });

        const rawUFrame = (u && u.equippedFrame !== undefined && u.equippedFrame !== null)
          ? u.equippedFrame
          : (u && u.equipped_frame !== undefined && u.equipped_frame !== null ? u.equipped_frame : undefined);
        const equippedFrame = (rawUFrame !== undefined)
          ? (rawUFrame || 'frame_none')
          : (localStorage.getItem('ap_equipped_frame') || localStorage.getItem('ap_frame_id') || 'frame_none');

        const rawUColor = (u && u.equippedColor !== undefined && u.equippedColor !== null)
          ? u.equippedColor
          : (u && u.equipped_color !== undefined && u.equipped_color !== null ? u.equipped_color : undefined);
        const equippedColor = (rawUColor !== undefined)
          ? (rawUColor || 'color_default')
          : (localStorage.getItem('ap_equipped_color') || localStorage.getItem('ap_name_color') || 'color_default');

        const rawUBanner = (u && u.equippedBanner !== undefined && u.equippedBanner !== null)
          ? u.equippedBanner
          : (u && u.equipped_banner !== undefined && u.equipped_banner !== null
            ? u.equipped_banner
            : (u && u.banner_aura !== undefined && u.banner_aura !== null ? u.banner_aura : undefined));
        const equippedBanner = (rawUBanner !== undefined)
          ? (rawUBanner || 'banner_default')
          : (localStorage.getItem('ap_equipped_banner') || 'banner_default');

        const rawUBadge = (u && u.equippedBadge !== undefined && u.equippedBadge !== null)
          ? u.equippedBadge
          : (u && u.equipped_badge !== undefined && u.equipped_badge !== null
            ? u.equipped_badge
            : (u && u.badge !== undefined && u.badge !== null ? u.badge : undefined));
        const equippedBadgeText = (rawUBadge !== undefined && rawUBadge !== '')
          ? rawUBadge
          : (typeof getEquippedBadge === 'function' ? getEquippedBadge(u) : (localStorage.getItem('ap_equipped_badge') || 'LV.15'));
        const shopStageMode = window._shopPreviewStage || 'dark';
        const isStageDark = shopStageMode === 'dark';

        if (!window.AP_PROFILE_SHOP_DATA || !window.AP_PROFILE_SHOP_DATA.allShopData) {
          ensureShopCatalogLoaded(function () {
            if (typeof currentTab !== 'undefined' && currentTab === 'shop') {
              const p = document.getElementById('tabPanel');
              if (p) p.innerHTML = renderShop(currentUser || (typeof getUser === 'function' ? getUser() : null) || {});
            }
          });
          return `
            <div class="panel-card" style="min-height:420px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;">
              <div style="position:relative;width:46px;height:46px;">
                <div style="position:absolute;inset:0;border-radius:50%;border:3px solid rgba(245,158,11,0.16);"></div>
                <div style="position:absolute;inset:0;border-radius:50%;border:3px solid transparent;border-top-color:#f59e0b;animation:spin 0.85s linear infinite;"></div>
              </div>
              <div style="text-align:center;">
                <div style="font-size:15px;font-weight:800;margin-bottom:4px;">Đang mở Cửa hàng vật phẩm...</div>
                <div style="font-size:12.5px;color:#64748b;">Đang tải danh mục khung avatar, màu tên & danh hiệu</div>
              </div>
            </div>
          `;
        }
        const allShopData = window.AP_PROFILE_SHOP_DATA.allShopData;

        window.DISCORD_FRAMES_MAP = window.DISCORD_FRAMES_MAP || {};
        window._shopFramesMap = window._shopFramesMap || {};
        window._allShopFramesList = allShopData.frame;
        if (allShopData.frame) {
          allShopData.frame.forEach(f => {
            window._shopFramesMap[f.id] = f;
            if (f.frameImg) window.DISCORD_FRAMES_MAP[f.id] = f.frameImg;
          });
        }

        const curCat = window._shopActiveCategory || 'frame';
        const curRarity = window._shopActiveRarity || 'all';
        const rawSearchQuery = window._shopRawSearchQuery != null ? window._shopRawSearchQuery : (window._shopSearchQuery || '');
        const searchQuery = window._shopSearchQuery || '';

        let catItems = (allShopData[curCat] || allShopData.frame).slice();

        const isBadgeItemEquipped = (it) => {
          if (!it || curCat !== 'badge') return false;
          if (it.id === 'badge_default') return /^lv\.\d+$/i.test(String(equippedBadgeText || '').trim());
          return String(equippedBadgeText || '').toLowerCase() === String(it.badgeText || '').toLowerCase();
        };

        // 1. Filter by Rarity / Owned status
        if (curRarity === 'owned') {
          catItems = catItems.filter(it => userItems.includes(it.id) || it.price === 0 || equippedFrame === it.id || equippedColor === it.id || equippedBanner === it.id || isBadgeItemEquipped(it));
        } else if (curRarity !== 'all') {
          catItems = catItems.filter(it => it.rarity === curRarity);
        }

        // 2. Filter by Search Query
        if (searchQuery) {
          catItems = catItems.filter(it => {
            const vn = (typeof getShopItemName === 'function' ? getShopItemName(it) : '').toLowerCase();
            const orig = (it.name || '').toLowerCase();
            return vn.includes(searchQuery) || orig.includes(searchQuery);
          });
        }

        // 3. Sort items: Currently Equipped FIRST -> Owned items (newest to oldest) -> Unowned items
        catItems.sort((a, b) => {
          const isEquippedA = (curCat === 'frame' && equippedFrame === a.id) || (curCat === 'name_color' && equippedColor === a.id) || (curCat === 'banner' && equippedBanner === a.id) || isBadgeItemEquipped(a);
          const isEquippedB = (curCat === 'frame' && equippedFrame === b.id) || (curCat === 'name_color' && equippedColor === b.id) || (curCat === 'banner' && equippedBanner === b.id) || isBadgeItemEquipped(b);
          if (isEquippedA && !isEquippedB) return -1;
          if (!isEquippedA && isEquippedB) return 1;

          const isOwnedA = userItems.includes(a.id) || a.price === 0;
          const isOwnedB = userItems.includes(b.id) || b.price === 0;

          if (isOwnedA && !isOwnedB) return -1;
          if (!isOwnedA && isOwnedB) return 1;

          if (isOwnedA && isOwnedB) {
            const idxA = userItems.indexOf(a.id);
            const idxB = userItems.indexOf(b.id);
            if (idxA !== -1 && idxB !== -1) return idxB - idxA;
          }

          return 0;
        });

        // 3. Ultra Fast Pagination (Desktop: 28 name_color / 20 others; Mobile: uniform 6/page so every tab has steady length)
        const isMobShop = _isMobileProfileView();
        const ITEMS_PER_PAGE = isMobShop ? 6 : (curCat === 'name_color' ? 28 : 20);
        const totalPages = Math.max(1, Math.ceil(catItems.length / ITEMS_PER_PAGE));
        let curPage = Math.min(Math.max(1, window._shopPage || 1), totalPages);
        window._shopPage = curPage;

        const pagedItems = catItems.slice((curPage - 1) * ITEMS_PER_PAGE, curPage * ITEMS_PER_PAGE);

        const rarityLabels = {
          common: 'PHỔ THÔNG',
          rare: 'HIẾM',
          epic: 'SỬ THI',
          legendary: 'HUYỀN THOẠI'
        };

        // Render Page Number Pills (never replace a single digit with ellipsis; compact on mobile!)
        const shopSeq = _buildPaginationSequence(curPage, totalPages, isMobShop ? 1 : 2);
        const pagePills = shopSeq.map(item => {
          if (item === '...') {
            return `<span class="shop-page-ellipsis" aria-hidden="true">${_AP_PAGE_DOTS_SVG}</span>`;
          }
          const isCur = item === curPage;
          return `<button type="button" onclick="setShopPage(${item})" class="shop-pill-btn ${isCur ? 'active' : ''}" aria-current="${isCur ? 'page' : 'false'}">${item}</button>`;
        }).join('');

        const shopRenderOutput = `
        <style>
            @keyframes shopSkeletonPulse {
                0%, 100% { opacity: 0.35; transform: translate(-50%, -50%) scale(0.96); }
                50% { opacity: 0.75; transform: translate(-50%, -50%) scale(1.02); }
            }
            .shop-frame-skeleton {
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                width: 58px;
                height: 58px;
                border-radius: 50%;
                background: radial-gradient(circle, rgba(252,213,118,0.25) 0%, rgba(245,158,11,0.08) 55%, transparent 70%);
                border: 1.5px dashed rgba(252,213,118,0.35);
                animation: shopSkeletonPulse 1.3s ease-in-out infinite;
                pointer-events: none;
                z-index: 3;
                transition: opacity 0.25s ease;
            }
            .shop-frame-img {
                opacity: 1 !important;
                display: block !important;
            }
        </style>
        <div class="panel-card shop-main-panel" style="padding: 14px 18px; display: flex; flex-direction: column; gap: 10px;">
            <!-- Header Row (Title, Subtitle & Balance Card) - Hidden on mobile to prioritize category tabs and header coin chip -->
            <div class="shop-top-header-row" style="display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px;">
                <div>
                    <h2 class="shop-header-title" style="font-size: 20px; font-weight: 800; color: #ffffff; margin: 0 0 2px 0; letter-spacing: -0.02em;">Cửa hàng vật phẩm</h2>
                    <div class="shop-header-sub" style="font-size: 12px; color: #94a3b8; font-weight: 500;">Mua khung avatar, màu tên và banner bằng xu tích lũy.</div>
                </div>
                <div class="shop-balance-card" style="display: flex; align-items: center; gap: 8px; padding: 6px 14px; background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(252, 213, 118, 0.3); border-radius: 12px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);">
                    <div style="width: 32px; height: 32px; border-radius: 50%; background: linear-gradient(135deg, rgba(252,213,118,0.25), rgba(245,158,11,0.1)); border: 1px solid rgba(252,213,118,0.4); display: flex; align-items: center; justify-content: center;">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                            <circle cx="15.5" cy="14.5" r="6.5" fill="#78350f"/>
                            <circle cx="15.5" cy="14.5" r="5" fill="#1a1000"/>
                            <circle cx="9.5" cy="9.5" r="7.5" fill="#fef08a"/>
                            <circle cx="9.5" cy="9.5" r="6" fill="#1a1000"/>
                            <circle cx="9.5" cy="9.5" r="4.5" fill="#fef08a"/>
                            <circle cx="9.5" cy="9.5" r="3" fill="#1a1000"/>
                        </svg>
                    </div>
                    <div>
                        <div style="font-size: 10px; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em;">SỐ DƯ</div>
                        <div class="shop-coin-amount" style="font-size: 16px; font-weight: 900; color: #fcd576; letter-spacing: -0.02em;">${coins.toLocaleString()} <span style="font-size: 11px; font-weight: 700; color: #94a3b8;">Xu</span></div>
                    </div>
                    <button onclick="openGamificationModal()" title="Điểm danh & Kiếm thêm Xu" style="margin-left: 6px; padding: 5px 12px; background: linear-gradient(135deg, #fcd576, #f59e0b); border: none; border-radius: 8px; color: #1a1000; font-size: 11.5px; font-weight: 800; cursor: pointer;">+ Kiếm Xu</button>
                </div>
            </div>

            <!-- Level 1 Segmented Tabs (Khung avatar / Màu tên / Banner / Danh hiệu) — 2026 Studio SVG Tiles -->
            <div class="shop-tabs-bar" role="tablist" aria-label="Danh mục cửa hàng">
                <button type="button" role="tab" aria-selected="${curCat === 'frame'}" data-cat="frame" onclick="setShopCategory('frame')" class="shop-cat-tab is-cat-frame ${curCat === 'frame' ? 'active' : ''}">
                    <span class="shop-tab-icon is-t-frame" aria-hidden="true">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/><path d="m12 7 1.3 3.2L16.5 11.5l-3.2 1.3L12 16l-1.3-3.2-3.2-1.3 3.2-1.3L12 7z"/></svg>
                    </span>
                    <span class="shop-tab-title">Khung avatar</span>
                    <span class="shop-tab-badge">${allShopData.frame.length}</span>
                </button>
                <button type="button" role="tab" aria-selected="${curCat === 'name_color'}" data-cat="name_color" onclick="setShopCategory('name_color')" class="shop-cat-tab is-cat-color ${curCat === 'name_color' ? 'active' : ''}">
                    <span class="shop-tab-icon is-t-color" aria-hidden="true">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4L12 2z"/><path d="M5 3v4M3 5h4M19 17v4M17 19h4"/></svg>
                    </span>
                    <span class="shop-tab-title">Màu tên</span>
                    <span class="shop-tab-badge">${allShopData.name_color.length}</span>
                </button>
                <button type="button" role="tab" aria-selected="${curCat === 'banner'}" data-cat="banner" onclick="setShopCategory('banner')" class="shop-cat-tab is-cat-banner ${curCat === 'banner' ? 'active' : ''}">
                    <span class="shop-tab-icon is-t-banner" aria-hidden="true">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="3"/><circle cx="8.5" cy="10" r="1.5"/><path d="m21 15-4.5-4.5L9 18"/></svg>
                    </span>
                    <span class="shop-tab-title">Banner</span>
                    <span class="shop-tab-badge">${allShopData.banner.length}</span>
                </button>
                <button type="button" role="tab" aria-selected="${curCat === 'badge'}" data-cat="badge" onclick="setShopCategory('badge')" class="shop-cat-tab is-cat-badge ${curCat === 'badge' ? 'active' : ''}">
                    <span class="shop-tab-icon is-t-badge" aria-hidden="true">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.5" r="5.5"/><path d="M8.2 13.8 7 21.5l5-2.5 5 2.5-1.2-7.7"/></svg>
                    </span>
                    <span class="shop-tab-title">Danh hiệu</span>
                    <span class="shop-tab-badge">${(allShopData.badge || []).length}</span>
                </button>
            </div>

            <!-- Level 2 Sub-filter Pills & Search Bar -->
            <div class="shop-controls-row" style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
                <div class="shop-rarity-pills" style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    ${['all', 'owned', 'common', 'rare', 'epic', 'legendary'].map(rar => {
          const isActive = curRarity === rar;
          const isOwnedBtn = rar === 'owned';
          const labels = { all: 'Tất cả', owned: 'Đã sở hữu', common: 'Phổ thông', rare: 'Hiếm', epic: 'Sử thi', legendary: 'Huyền thoại' };
          return `
                            <button type="button" data-rarity="${rar}" onclick="setShopRarity('${rar}')" class="shop-pill-btn is-rar-${rar} ${isActive ? 'active' : ''} ${isOwnedBtn ? 'pill-owned' : ''}">
                                ${rar !== 'all' ? `<span class="shop-rar-dot" aria-hidden="true"></span>` : ''}<span>${labels[rar]}</span>
                            </button>
                        `;
        }).join('')}
                </div>

                <!-- Instant Search Box + Live Dark/Light Preview Stage Switcher (for Name Color & Title tabs) -->
                <div class="shop-tools-row" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <div class="shop-stage-switcher-slot" style="display:inline-flex; align-items:center;">
                    ${(curCat === 'name_color' || curCat === 'badge') ? `
                        <div class="shop-stage-switcher" role="group" aria-label="Xem thử nền tối / sáng">
                            <button type="button" onclick="setShopPreviewStage('dark')" class="shop-stage-btn ${isStageDark ? 'active' : ''}" title="Xem thử trên nền tối (Dark Mode / Bình luận trang chủ)">
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
                                <span>Nền tối</span>
                            </button>
                            <button type="button" onclick="setShopPreviewStage('light')" class="shop-stage-btn ${!isStageDark ? 'active' : ''}" title="Xem thử trên nền sáng (Light Mode)">
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>
                                <span>Nền sáng</span>
                            </button>
                        </div>
                    ` : ''}
                    </div>
                    <div class="shop-search-wrap" style="position: relative; width: 210px;">
                        <svg class="shop-search-ico" style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none;" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
                        <input id="shop-search-input" class="shop-search-input" type="text" value="${_escHtml(rawSearchQuery)}" oninput="onShopSearch(this)" placeholder="Tìm vật phẩm..." style="width: 100%; padding: 4px 10px 4px 30px; border-radius: 16px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09); color: #ffffff; font-size: 11.5px; outline: none; box-sizing: border-box;">
                    </div>
                </div>
            </div>

            <!-- Page Counter Info -->
            <div class="shop-page-info-bar" style="display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #94a3b8; font-weight: 600;">
                <div class="shop-count-label">Hiển thị <span style="color: #fcd576; font-weight: 800;">${pagedItems.length}</span> / ${catItems.length} vật phẩm</div>
                <div>Trang <span style="color: #ffffff; font-weight: 800;">${curPage}</span> / ${totalPages}</div>
            </div>

            <!-- Product Grid (Responsive Desktop/Tablet/Mobile — roomy 5-col grid for Name Colors so full name + flair never clips) -->
            <div class="shop-items-grid is-cat-${curCat}" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(${curCat === 'name_color' ? '186px' : (curCat === 'badge' ? '176px' : '156px')}, 1fr)); gap: 10px;">
                ${pagedItems.length === 0 ? `
                    <div class="shop-empty-search" style="grid-column: 1 / -1; padding: 42px 16px; text-align: center; color: #94a3b8; font-size: 13.5px; font-weight: 600; display: flex; flex-direction: column; align-items: center; gap: 10px;">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="opacity: 0.6;"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
                        <span>Không tìm thấy vật phẩm phù hợp với bộ lọc.</span>
                    </div>
                ` : pagedItems.map(item => {
          // Get current user's display name and avatar for live preview
          const freshUser = currentUser || (typeof getUser === 'function' ? getUser() : null) || u;
          const previewName = (freshUser && (freshUser.displayName || freshUser.name || freshUser.fullName)) || (u && (u.displayName || u.name)) || 'Người dùng';
          const userInitial = previewName.charAt(0).toUpperCase();
          const shopUid = (freshUser && (freshUser.id || freshUser._id || freshUser.email)) || '';
          const shopAvatar = (freshUser && (freshUser.avatar || freshUser.avatar_url))
            || (shopUid ? localStorage.getItem(`avatar_${shopUid}`) : null)
            || localStorage.getItem('user_avatar')
            || '/android-chrome-512x512.png';

          const innerShopAvatar = shopAvatar
            ? `<img src="${shopAvatar}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.outerHTML='<span style=\\'font-size:22px;font-weight:900;color:#ffffff;\\'>${userInitial}</span>'">`
            : `<span style="font-size:22px;font-weight:900;color:#ffffff;">${userInitial}</span>`;

          const isOwned = userItems.includes(item.id) || item.price === 0;

          let isEquipped = false;
          if (curCat === 'frame') isEquipped = equippedFrame === item.id;
          if (curCat === 'name_color') isEquipped = equippedColor === item.id;
          if (curCat === 'banner') isEquipped = equippedBanner === item.id;
          if (curCat === 'badge') {
            isEquipped = isBadgeItemEquipped(item);
          }

          const itemDisplayName = typeof getShopItemName === 'function' ? getShopItemName(item) : (item.name || '');
          let previewContent = '';
          const itemRarity = item.rarity || 'common';
          if (curCat === 'frame') {
            if (item.id === 'frame_none' || !item.frameImg) {
              previewContent = `
                <div class="shop-frame-preview-stage" style="position: relative; width: 56px; height: 56px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
                    <div style="width: 54px; height: 54px; border-radius: 50%; background: linear-gradient(135deg, #1e1b4b, #312e81); display: flex; align-items: center; justify-content: center; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.35); border: 2px solid rgba(255,255,255,0.2);">
                        ${innerShopAvatar}
                    </div>
                </div>
              `;
            } else {
              let thumbSrc = item.frameImg || '';
              previewContent = `
                <div class="shop-frame-preview-stage" style="position: relative; width: 56px; height: 56px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
                    <div style="width: 54px; height: 54px; border-radius: 50%; background: linear-gradient(135deg, #1e1b4b, #312e81); display: flex; align-items: center; justify-content: center; overflow: hidden; position: relative; z-index: 2; box-shadow: 0 4px 12px rgba(0,0,0,0.35);">
                        ${innerShopAvatar}
                    </div>
                    <img src="${thumbSrc}" 
                         loading="lazy" 
                         decoding="async" 
                         referrerpolicy="no-referrer" 
                         class="shop-frame-img"
                         alt="${_escHtml(itemDisplayName)}" 
                         style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 120%; height: 120%; max-width: none; max-height: none; pointer-events: none; object-fit: contain; z-index: 5;" 
                         onerror="this.style.display='none';">
                </div>
              `;
            }
          } else if (curCat === 'name_color') {
            const ncCls = (item.id === 'color_default' ? 'ap-nc-color_default' : ('ap-nc-' + item.id + ' has-custom-name-color')) + (isStageDark ? ' ap-nc-dark-surface' : ' ap-nc-light-stage');
            const previewFlair = typeof renderUserFlairHtml === 'function'
              ? renderUserFlairHtml(
                  typeof getUserNameIcon === 'function' ? getUserNameIcon(freshUser) : '',
                  typeof getUserGender === 'function' ? getUserGender(freshUser) : '',
                  { size: 'xs' }
                )
              : '';
            previewContent = `
              <div class="shop-name-preview-chip">
                  <span class="shop-name-text-render ${ncCls}" title="${_escHtml(previewName)}">${_escHtml(previewName)}</span>${previewFlair}
              </div>
            `;
          } else if (curCat === 'banner') {
            const safeBnId = String(item.id || 'banner_default').replace(/[^a-z0-9_-]/gi, '');
            const metaBn = (window.BANNERS_MAP && window.BANNERS_MAP[safeBnId]) || item;
            const fxLabel = metaBn.fxLabel || item.fxLabel || '';
            const showTry = safeBnId !== 'banner_default' && !isEquipped;
            previewContent = `
              <div class="ap-banner-surface ap-bn-${safeBnId} shop-banner-stage" title="${_escHtml(itemDisplayName)}">
                ${fxLabel ? `<span class="shop-banner-fx-tag"><span class="fx-dot"></span>${_escHtml(fxLabel)}</span>` : '<span></span>'}
                ${showTry ? `<button type="button" class="shop-banner-try-btn" data-try-banner="${safeBnId}" onclick="window.previewProfileBannerAura && window.previewProfileBannerAura('${safeBnId}', event)" title="Xem thử hiệu ứng ánh xạ lên đầu trang & ảnh bìa">Thử</button>` : ''}
              </div>
            `;
          } else if (curCat === 'badge') {
            const dynamicBadgeText = item.id === 'badge_default'
              ? ('LV.' + Math.max(1, Number(freshUser && freshUser.level) || 15))
              : item.badgeText;
            previewContent = typeof renderUserBadgeHtml === 'function'
              ? renderUserBadgeHtml(dynamicBadgeText, item.badgeClass, { size: 'shop', darkSurface: isStageDark })
              : `<span class="user-badge ${item.badgeClass}">${_escHtml(dynamicBadgeText)}</span>`;
          }

          // Button Renderer
          let btnHtml = '';
          if (isEquipped) {
            btnHtml = `
              <button class="shop-btn-equipped" style="width: 100%; padding: 7px 8px; border-radius: 9px; background: rgba(34, 197, 94, 0.16); border: 1px solid rgba(34, 197, 94, 0.45); color: #4ade80; font-size: 12px; font-weight: 800; cursor: default; display: flex; align-items: center; justify-content: center; gap: 5px; box-shadow: 0 0 10px rgba(34, 197, 94, 0.2);">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">
                      <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Đang dùng</span>
              </button>
            `;
          } else if (isOwned) {
            btnHtml = `
              <button onclick="equipShopItem('${curCat}', '${item.id}')" class="shop-btn-equip" style="width: 100%; padding: 6px 8px; border-radius: 9px; background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.18); color: #ffffff; font-size: 12px; font-weight: 750; cursor: pointer; transition: all 0.2s; display: flex; align-items: center; justify-content: center; gap: 5px;">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" style="flex-shrink:0; color:#f59e0b; filter:drop-shadow(0 1px 3px rgba(245, 158, 11, 0.4));">
                      <path fill-rule="evenodd" d="M14.615 1.595a.75.75 0 01.359.852L12.982 9.75h7.268a.75.75 0 01.548 1.262l-10.5 11.25a.75.75 0 01-1.272-.71l1.992-7.302H3.75a.75.75 0 01-.548-1.262l10.5-11.25a.75.75 0 01.913-.143z" clip-rule="evenodd" />
                  </svg>
                  <span>Trang bị</span>
              </button>
            `;
          } else {
            btnHtml = `
              <button onclick="buyAndEquipItem('${curCat}', '${item.id}', ${item.price}, '${itemDisplayName.replace(/'/g, "\\'")}')" class="shop-btn-buy" style="width: 100%; padding: 5px 8px; border-radius: 8px; background: linear-gradient(135deg, #fcd576 0%, #f59e0b 50%, #d97706 100%); border: none; color: #1a1000; font-size: 11.5px; font-weight: 900; cursor: pointer; transition: all 0.2s; box-shadow: 0 4px 14px rgba(245, 158, 11, 0.4); display: flex; align-items: center; justify-content: center; gap: 4px;">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;">
                      <circle cx="15.5" cy="14.5" r="6.5" fill="#78350f"/>
                      <circle cx="15.5" cy="14.5" r="5" fill="#1a1000"/>
                      <circle cx="9.5" cy="9.5" r="7.5" fill="#fef08a"/>
                      <circle cx="9.5" cy="9.5" r="6" fill="#1a1000"/>
                      <circle cx="9.5" cy="9.5" r="4.5" fill="#fef08a"/>
                      <circle cx="9.5" cy="9.5" r="3" fill="#1a1000"/>
                  </svg>
                  ${item.price.toLocaleString()} Xu
              </button>
            `;
          }

          return `
            <div class="shop-item-card rarity-${itemRarity} ${isEquipped ? 'equipped' : ''}" 
                 onclick="previewShopItem('${curCat}', '${item.id}')"
                 title="${itemDisplayName} - Nhấn để xem trước">
                <!-- Top Right Checkmark Badge if owned -->
                ${isOwned ? `
                    <div class="shop-corner-badge" style="
                        position: absolute; top: 7px; right: 7px; width: 18px; height: 18px; border-radius: 50%;
                        background: ${isEquipped ? 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)' : 'rgba(255,255,255,0.14)'};
                        border: 1.5px solid ${isEquipped ? '#ffffff' : 'rgba(255,255,255,0.22)'};
                        box-shadow: ${isEquipped ? '0 2px 8px rgba(34, 197, 94, 0.45)' : 'none'};
                        display: flex; align-items: center; justify-content: center; color: #ffffff; z-index: 6;
                    ">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                    </div>
                ` : ''}

                <!-- Preview Box -->
                <div class="shop-preview-box ${(curCat === 'name_color' || curCat === 'badge') ? (isStageDark ? 'is-stage-dark' : 'is-stage-light') : ''} ${curCat === 'name_color' ? 'is-nc-stage' : (curCat === 'badge' ? 'is-badge-stage' : '')}">
                    ${previewContent}
                </div>

                <!-- Info Section -->
                <div style="text-align: center; width: 100%; overflow: hidden; box-sizing: border-box;">
                    <div class="shop-rarity-tag" style="font-size: 9px; font-weight: 800; color: #94a3b8; letter-spacing: 0.05em; margin-bottom: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                        ${rarityLabels[item.rarity] || 'PHỔ THÔNG'}
                    </div>
                    <div class="shop-item-name" style="font-size: 11.5px; font-weight: 800; color: #ffffff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; display: block; box-sizing: border-box; padding: 0 2px;" title="${itemDisplayName}">
                        ${itemDisplayName}
                    </div>
                </div>

                <!-- Button Area -->
                <div style="margin-top: auto;">
                    ${btnHtml}
                </div>
            </div>
          `;
        }).join('')}
            </div>

            <!-- Pagination Navigation Footer Bar -->
            ${totalPages > 1 ? `
                <div class="shop-pagination-bar">
                    <button type="button" onclick="setShopPage(${curPage - 1})" class="shop-page-nav-btn shop-page-prev-btn" ${curPage <= 1 ? 'disabled' : ''} aria-label="Trang trước">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
                        <span>${isMobShop ? 'Trước' : 'Trang trước'}</span>
                    </button>
                    <div class="shop-page-pills">${pagePills}</div>
                    <button type="button" onclick="setShopPage(${curPage + 1})" class="shop-page-nav-btn shop-page-next-btn" ${curPage >= totalPages ? 'disabled' : ''} aria-label="Trang sau">
                        <span>${isMobShop ? 'Sau' : 'Trang sau'}</span>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>
                    </button>
                </div>
            ` : ''}
        </div>
    `;

        // Expose badge metadata globally so equipShopItem('badge', id) never throws ReferenceError
        window._apShopBadges = allShopData.badge || [];

        // Light thermal-safe preload: ONLY prefetch next 1 page (max 10 items) on Desktop idle — never warm up all 221 animated frames!
        if (window.innerWidth >= 1024 && curCat === 'frame' && curPage < totalPages && catItems && catItems.length) {
          setTimeout(function () {
            try {
              var nextSlice = catItems.slice(curPage * ITEMS_PER_PAGE, curPage * ITEMS_PER_PAGE + 8);
              nextSlice.forEach(function (it) {
                if (it && it.frameImg) {
                  var im = new Image();
                  im.decoding = 'async';
                  im.src = it.frameImg;
                }
              });
            } catch (e) { }
          }, 500);
        }

        return shopRenderOutput;
      }

      function previewShopItem(cat, id) {
        const u = currentUser || getUser() || {};
        const uid = u.id || u._id || u.email;
        const letter = (u.displayName || u.name || u.email || 'U').charAt(0).toUpperCase();
        const savedAvatar = (u && (u.avatar || u.avatar_url)) || (uid ? localStorage.getItem('avatar_' + uid) : null) || localStorage.getItem('user_avatar') || '';
        const inner = savedAvatar
          ? `<img src="${savedAvatar}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.outerHTML='<span style=\\'font-size:28px;font-weight:900;color:#1a1000;\\'>${letter}</span>'">`
          : `<span style="font-size:28px;font-weight:900;color:#1a1000;">${letter}</span>`;

        if (cat === 'frame') {
          const item = (window._shopFramesMap && window._shopFramesMap[id]) || (window.DISCORD_FRAMES_MAP && window.DISCORD_FRAMES_MAP[id]);
          const frameUrl = typeof item === 'string' ? item : (item ? item.frameImg : '');
          const frameInfo = frameUrl ? { type: 'url', value: frameUrl } : { type: 'none', value: '' };

          // Preview on right avatar panel
          const rightAvatarEl = document.querySelector('.avatar-panel .avatar-large');
          if (rightAvatarEl) {
            rightAvatarEl.innerHTML = typeof renderAvatarWithFrame === 'function' ? renderAvatarWithFrame(inner, 68, frameInfo) : inner;
          }
          // Preview on left sidebar avatar
          const avatarWrap = document.getElementById('sidebarAvatarWrap');
          if (avatarWrap) {
            const sidebarAvatarHtml = typeof renderAvatarWithFrame === 'function' ? renderAvatarWithFrame(inner, 64, frameInfo) : inner;
            avatarWrap.innerHTML = `<div id="sidebarAvatarEl" style="overflow:visible; position:relative; display:inline-flex; align-items:center; justify-content:center;">${sidebarAvatarHtml}</div>`;
          }
        } else if (cat === 'name_color') {
          const dummyUser = Object.assign({}, u, { equippedColor: id });
          const sidebarNameEl = document.getElementById('sidebarNameEl');
          const rightNameEl = document.querySelector('.avatar-panel .avatar-label');
          if (sidebarNameEl && typeof applyEquippedNameColor === 'function') applyEquippedNameColor(sidebarNameEl, dummyUser);
          if (rightNameEl && typeof applyEquippedNameColor === 'function') applyEquippedNameColor(rightNameEl, dummyUser);
        } else if (cat === 'banner') {
          const dummyUser = Object.assign({}, u, { equippedBanner: id });
          if (typeof applyEquippedBanner === 'function') {
            applyEquippedBanner(document.getElementById('sidebarCoverEl'), dummyUser);
            applyEquippedBanner(document.getElementById('rightCoverEl'), dummyUser);
          }
        } else if (cat === 'badge') {
          const item = (window._apShopBadges || []).find(b => b.id === id);
          const badgeText = item
            ? (item.id === 'badge_default' ? ('LV.' + Math.max(1, Number(u && u.level) || 15)) : item.badgeText)
            : id;
          if (typeof updateSidebarEquippedTitle === 'function') {
            updateSidebarEquippedTitle(Object.assign({}, u, { equippedBadge: badgeText, badge: badgeText }));
          }
        }
      }
      window.previewShopItem = previewShopItem;

      function setShopPreviewStage(mode) {
        window._shopPreviewStage = mode === 'light' ? 'light' : 'dark';
        _shopFastRefresh(null);
      }
      window.setShopPreviewStage = setShopPreviewStage;

      function _buildShopEquipPayload(cat, id) {
        if (!currentUser) currentUser = getUser() || {};
        if (cat === 'frame') {
          const resolved = _resolveShopFramePayload(id);
          return {
            cat: 'frame',
            payload: {
              equipped_frame: resolved.id,
              equipped_frame_url: resolved.frameUrl,
              equipped_frame_class: resolved.frameClass,
              equippedFrame: resolved.id,
              equippedFrameUrl: resolved.frameUrl,
              equippedFrameClass: resolved.frameClass
            },
            meta: resolved
          };
        }
        if (cat === 'name_color') {
          const cleanColor = String(id || 'color_default').trim() || 'color_default';
          return {
            cat: 'name_color',
            payload: {
              equippedColor: cleanColor,
              equipped_color: cleanColor
            },
            meta: { id: cleanColor }
          };
        }
        if (cat === 'banner') {
          const cleanRaw = String(id || 'banner_default').trim() || 'banner_default';
          const isUrlCover = /^(https?:\/\/|\/|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(cleanRaw);
          const bannerId = isUrlCover ? 'banner_default' : cleanRaw;
          const auraVal = (bannerId !== 'banner_default' && bannerId !== 'none') ? bannerId : '';
          const coverVal = isUrlCover ? _safeUrl(cleanRaw, '') : '';
          return {
            cat: 'banner',
            payload: {
              equippedBanner: bannerId,
              equipped_banner: bannerId,
              banner_aura: auraVal,
              profile_aura: auraVal,
              bannerAura: auraVal,
              profileAura: auraVal,
              profile_cover: coverVal,
              profileCover: coverVal
            },
            meta: { bannerId, auraVal, coverVal }
          };
        }
        if (cat === 'badge') {
          const badgeList = window._apShopBadges
            || (window.AP_PROFILE_SHOP_DATA && window.AP_PROFILE_SHOP_DATA.allShopData && window.AP_PROFILE_SHOP_DATA.allShopData.badge)
            || [];
          const item = badgeList.find(b => b.id === id);
          const badgeText = item
            ? (item.id === 'badge_default' ? ('LV.' + Math.max(1, Number(currentUser && currentUser.level) || 15)) : item.badgeText)
            : (id === 'badge_default' ? '' : String(id || ''));
          return {
            cat: 'badge',
            payload: {
              equippedBadge: badgeText,
              equipped_badge: badgeText,
              badge: badgeText
            },
            meta: { id, badgeText }
          };
        }
        return null;
      }

      function _applyLocalShopEquipState(cat, built) {
        if (!built) return;
        if (!currentUser) currentUser = getUser() || {};

        if (cat === 'frame') {
          const { id: frameId, frameUrl, frameClass } = built.meta;
          try {
            localStorage.setItem('ap_equipped_frame', frameId);
            localStorage.setItem('ap_frame_id', frameId);
            if (frameUrl) {
              localStorage.setItem('ap_frame_url', frameUrl);
              localStorage.setItem('ap_equipped_frame_url', frameUrl);
              localStorage.removeItem('ap_frame_class');
            } else if (frameClass) {
              localStorage.removeItem('ap_frame_url');
              localStorage.removeItem('ap_equipped_frame_url');
              localStorage.setItem('ap_frame_class', frameClass);
            } else {
              localStorage.removeItem('ap_frame_url');
              localStorage.removeItem('ap_equipped_frame_url');
              localStorage.removeItem('ap_frame_class');
            }
          } catch (e) { }
          currentUser.equippedFrame = frameId;
          currentUser.equipped_frame = frameId;
          currentUser.equippedFrameUrl = frameUrl;
          currentUser.equipped_frame_url = frameUrl;
          currentUser.equippedFrameClass = frameClass;
          currentUser.equipped_frame_class = frameClass;
        } else if (cat === 'name_color') {
          const colorId = built.meta.id;
          try {
            localStorage.setItem('ap_equipped_color', colorId);
            localStorage.setItem('ap_name_color', colorId);
          } catch (e) { }
          currentUser.equippedColor = colorId;
          currentUser.equipped_color = colorId;
        } else if (cat === 'banner') {
          const { bannerId, auraVal, coverVal } = built.meta;
          try {
            localStorage.setItem('ap_equipped_banner', bannerId);
            if (coverVal) localStorage.setItem('ap_profile_cover', coverVal);
            else localStorage.removeItem('ap_profile_cover');
          } catch (e) { }
          currentUser.equippedBanner = bannerId;
          currentUser.equipped_banner = bannerId;
          currentUser.banner_aura = auraVal;
          currentUser.profile_aura = auraVal;
          currentUser.bannerAura = auraVal;
          currentUser.profileAura = auraVal;
          currentUser.profileCover = coverVal;
          currentUser.profile_cover = coverVal;
        } else if (cat === 'badge') {
          const badgeText = built.meta.badgeText;
          try {
            localStorage.setItem('ap_equipped_badge', badgeText);
            localStorage.setItem('ap_equipped_title', badgeText);
          } catch (e) { }
          currentUser.equippedBadge = badgeText;
          currentUser.equipped_badge = badgeText;
          currentUser.badge = badgeText;
        }

        try {
          localStorage.setItem('cinestream_user', JSON.stringify(currentUser));
          if (cat === 'badge') {
            localStorage.setItem('A Phim_user', JSON.stringify(currentUser));
            localStorage.setItem('user', JSON.stringify(currentUser));
          }
        } catch (e) { }

        if (typeof authService !== 'undefined') {
          if (authService.currentUser) {
            Object.assign(authService.currentUser, built.payload);
          }
          if (typeof authService.saveUser === 'function' && currentUser) {
            authService.saveUser(currentUser);
          }
        }

        if (cat === 'banner') {
          applyEquippedBanner(null, currentUser);
        }
      }

      function _syncShopProfileUI() {
        if (typeof updateUserUI === 'function') updateUserUI();
        if (typeof updateMobileMenuUser === 'function') updateMobileMenuUser();
        if (typeof rebuildMobileMenu === 'function') rebuildMobileMenu();
        if (typeof initSidebar === 'function') initSidebar();
        if (typeof updateSidebarEquippedTitle === 'function') updateSidebarEquippedTitle(currentUser);

        const rightNameEl = document.querySelector('.avatar-panel .avatar-label');
        if (rightNameEl && typeof applyEquippedNameColor === 'function') {
          applyEquippedNameColor(rightNameEl, currentUser);
        }
        const rightAvatarEl = document.querySelector('.avatar-panel .avatar-large');
        if (rightAvatarEl && currentUser) {
          const letter = (currentUser.displayName || currentUser.name || currentUser.email || 'U').charAt(0).toUpperCase();
          const frameInfo = typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(currentUser) : { type: 'none', value: '' };
          const uid = currentUser && (currentUser.id || currentUser._id || currentUser.email);
          const savedAvatar = (currentUser && (currentUser.avatar || currentUser.avatar_url)) || (uid ? localStorage.getItem(`avatar_${uid}`) : null) || localStorage.getItem('user_avatar') || '';
          const innerContent = savedAvatar
            ? `<img src="${savedAvatar}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.outerHTML='<span style=\\'font-size:28px;font-weight:900;color:#1a1000;\\'>${letter}</span>'">`
            : `<span style="font-size:28px;font-weight:900;color:#1a1000;">${letter}</span>`;
          rightAvatarEl.innerHTML = typeof renderAvatarWithFrame === 'function' ? renderAvatarWithFrame(innerContent, 80, frameInfo) : innerContent;
        }

        const accNameInput = document.getElementById('accDisplayName');
        if (accNameInput && currentUser) {
          accNameInput.value = currentUser.displayName || currentUser.name || '';
        }

        const headerNameText = document.querySelector('.ap-user-name-text');
        if (headerNameText && typeof applyEquippedNameColor === 'function') {
          applyEquippedNameColor(headerNameText, currentUser);
        }
        const dropdownNameText = document.querySelector('.ap-dropdown-user-name');
        if (dropdownNameText && typeof applyEquippedNameColor === 'function') {
          applyEquippedNameColor(dropdownNameText, currentUser);
        }
      }

      async function equipShopItem(cat, id) {
        if (!currentUser) currentUser = getUser() || {};
        const built = _buildShopEquipPayload(cat, id);
        if (!built) return { success: false };

        window._apEquipSeq = (window._apEquipSeq || 0) + 1;
        const mySeq = window._apEquipSeq;

        // Cập nhật UI tức thì trên tab hiện tại (0ms) — KHÔNG phát BroadcastChannel trước khi server lưu xong!
        _applyLocalShopEquipState(cat, built);
        _syncShopProfileUI();
        _shopFastRefresh(null);

        let res = null;
        if (typeof authService !== 'undefined' && typeof authService.updateProfile === 'function') {
          try {
            res = await authService.updateProfile(built.payload);
          } catch (err) {
            console.warn('[ShopEquip] updateProfile error:', err);
            res = { success: false, savedLocalOnly: true, message: 'Lỗi kết nối máy chủ khi lưu vật phẩm.' };
          }
        } else {
          res = { success: false, savedLocalOnly: true, message: 'Dịch vụ xác thực chưa sẵn sàng.' };
        }

        if (!_isProfileCloudSynced(res)) {
          if (mySeq === window._apEquipSeq) {
            const warnMsg = _getProfileSyncWarning(res, 'vật phẩm trang bị');
            if (typeof showToast === 'function') showToast(warnMsg, 'warning', 4000);
            else if (typeof showCustomAlert === 'function') showCustomAlert(warnMsg, 'warning');
          }
          return { success: false, res };
        }

        if (res.user) {
          currentUser = Object.assign({}, currentUser, res.user);
        }
        if (cat === 'banner') {
          applyEquippedBanner(null, currentUser);
        }
        _syncShopProfileUI();
        _shopFastRefresh(null);

        // Phát sự kiện & BroadcastChannel CHỈ SAU KHI server đã lưu thành công (kèm senderId chống tự nhận lại)
        try {
          window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: currentUser }));
          window.dispatchEvent(new CustomEvent('auth:profileUpdated', { detail: currentUser }));
          if (cat === 'banner') {
            _broadcastCrossTab('ap_user_sync', {
              type: 'banner_updated',
              bannerId: built.meta.bannerId,
              profileCover: built.meta.coverVal
            });
          }
          _broadcastCrossTab('ap_user_sync', {
            type: 'item_equipped',
            category: cat,
            id: id,
            user: currentUser
          });
          _broadcastCrossTab('aphim_cloud_sync_bus', {
            type: 'cloud_data_synced',
            userId: currentUser && (currentUser.id || currentUser._id),
            timestamp: Date.now()
          });
        } catch (e) { }

        if (mySeq === window._apEquipSeq) {
          if (typeof showToast === 'function') showToast('Đã trang bị vật phẩm thành công!', 'success');
          else if (typeof showCustomAlert === 'function') showCustomAlert('Đã trang bị vật phẩm thành công!', 'success');
        }
        return { success: true, res };
      }
      window.equipShopItem = equipShopItem;

      async function buyAndEquipItem(cat, id, price, name) {
        if (window._apShopPurchaseInFlight) return { success: false };
        if (!currentUser) currentUser = getUser() || {};

        let currentXu = getProfileCoins(currentUser);
        const vnName = (typeof getShopItemName === 'function' ? getShopItemName(name || id) : name) || name;

        if (currentXu < price) {
          const diff = (price - currentXu).toLocaleString();
          const alertMsg = `Bạn cần thêm <b>${diff} Xu</b> để mua <b>"${vnName}"</b>. Vui lòng kiếm thêm hoặc nạp thêm Xu!`;
          if (typeof showCustomAlert === 'function') {
            showCustomAlert(alertMsg, 'warning');
          } else if (typeof showToast === 'function') {
            showToast(`Bạn cần thêm ${diff} Xu để mua "${vnName}". Vui lòng nạp thêm Xu!`, 'warning');
          }
          return { success: false };
        }

        window._apShopPurchaseInFlight = true;
        try {
          currentXu -= price;
          localStorage.setItem('cinestream_xu', String(currentXu));
          currentUser.xu = currentXu;
          currentUser.coins = currentXu;

          let userItems = [];
          try {
            const rawLocal = JSON.parse(localStorage.getItem('ap_user_items') || '[]');
            if (Array.isArray(rawLocal)) userItems = rawLocal.slice();
          } catch (e) { }
          const cloudOwned = Array.isArray(currentUser.ownedItems)
            ? currentUser.ownedItems
            : (Array.isArray(currentUser.owned_items) ? currentUser.owned_items : []);
          cloudOwned.forEach(x => { if (x && !userItems.includes(x)) userItems.push(x); });
          if (!userItems.includes(id)) userItems.push(id);
          localStorage.setItem('ap_user_items', JSON.stringify(userItems));
          currentUser.ownedItems = userItems;
          currentUser.owned_items = userItems;

          const built = _buildShopEquipPayload(cat, id);
          const mergedPayload = Object.assign({}, built ? built.payload : {}, {
            xu: currentXu,
            coins: currentXu,
            ownedItems: userItems,
            owned_items: userItems,
            shopPurchase: true
          });

          if (cat === 'frame') {
            let ownedFrames = [];
            try { ownedFrames = JSON.parse(localStorage.getItem('ap_owned_frames') || '[]'); } catch (e) { }
            if (!Array.isArray(ownedFrames)) ownedFrames = [];
            if (Array.isArray(currentUser.ownedFrames)) currentUser.ownedFrames.forEach(x => { if (x && !ownedFrames.includes(x)) ownedFrames.push(x); });
            if (!ownedFrames.includes(id)) ownedFrames.push(id);
            try { localStorage.setItem('ap_owned_frames', JSON.stringify(ownedFrames)); } catch (e) { }
            currentUser.ownedFrames = ownedFrames;
            currentUser.owned_frames = ownedFrames;
            mergedPayload.ownedFrames = ownedFrames;
            mergedPayload.owned_frames = ownedFrames;
          } else if (cat === 'banner') {
            let ownedBanners = [];
            try { ownedBanners = JSON.parse(localStorage.getItem('ap_owned_banners') || '[]'); } catch (e) { }
            if (!Array.isArray(ownedBanners)) ownedBanners = [];
            if (Array.isArray(currentUser.ownedBanners)) currentUser.ownedBanners.forEach(x => { if (x && !ownedBanners.includes(x)) ownedBanners.push(x); });
            if (!ownedBanners.includes(id)) ownedBanners.push(id);
            try { localStorage.setItem('ap_owned_banners', JSON.stringify(ownedBanners)); } catch (e) { }
            currentUser.ownedBanners = ownedBanners;
            currentUser.owned_banners = ownedBanners;
            mergedPayload.ownedBanners = ownedBanners;
            mergedPayload.owned_banners = ownedBanners;
          }

          // Cập nhật Gamification Engine cục bộ (skipServerSync=true để KHÔNG bắn PUT thứ 2 gây race!)
          if (window.GamificationCore && typeof window.GamificationCore.setXu === 'function') {
            window.GamificationCore.setXu(currentXu, true);
          }

          // Cập nhật tất cả coin UI elements + equip UI cục bộ ngay lập tức
          const allShopCoinEls = document.querySelectorAll('.shop-coin-amount, .header-coin-val, #headerCoinVal, #sidebarCoinVal, .avatar-wallet-val, .ap-header-coin-val');
          allShopCoinEls.forEach(el => {
            if (el.classList.contains('shop-coin-amount')) {
              el.innerHTML = `${currentXu.toLocaleString()} <span style="font-size: 11px; font-weight: 700; color: #94a3b8;">Xu</span>`;
            } else {
              el.textContent = currentXu.toLocaleString();
            }
          });
          if (built) _applyLocalShopEquipState(cat, built);
          _syncShopProfileUI();
          _shopFastRefresh(null);

          // ĐỒNG BỘ SUPABASE + MONGODB BẰNG 1 SINGLE AWAITED PUT (tránh 3 PUT chồng nhau ghi đè nhau!)
          let res = null;
          if (typeof authService !== 'undefined') {
            if (authService.currentUser) {
              Object.assign(authService.currentUser, mergedPayload);
            }
            if (typeof authService.saveUser === 'function' && currentUser) {
              authService.saveUser(currentUser);
            }
            if (typeof authService.updateProfile === 'function') {
              try {
                const numericPrice = Number(price) > 0 ? Math.round(Number(price)) : 0;
                const requestPayload = numericPrice > 0
                  ? Object.assign({}, mergedPayload, { transactionLog: { title: 'Mua: ' + vnName, amount: -numericPrice } })
                  : mergedPayload;
                res = await authService.updateProfile(requestPayload);
              } catch (err) {
                console.warn('[ShopBuyEquip] updateProfile error:', err);
                res = { success: false, savedLocalOnly: true, message: 'Lỗi kết nối máy chủ khi mua vật phẩm.' };
              }
            }
          }

          if (!_isProfileCloudSynced(res)) {
            const warnMsg = _getProfileSyncWarning(res, `mua & trang bị "${vnName}"`);
            if (typeof showToast === 'function') showToast(warnMsg, 'warning', 4500);
            else if (typeof showCustomAlert === 'function') showCustomAlert(warnMsg, 'warning');
            return { success: false, res };
          }

          if (res.user) {
            currentUser = Object.assign({}, currentUser, res.user);
          }
          if (cat === 'banner') {
            applyEquippedBanner(null, currentUser);
          }
          _syncShopProfileUI();
          _shopFastRefresh(null);

          // Broadcast sang các tab khác CHỈ SAU KHI server lưu xong (kèm senderId)
          try {
            window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: currentUser }));
            window.dispatchEvent(new CustomEvent('auth:profileUpdated', { detail: currentUser }));
            if (cat === 'banner' && built) {
              _broadcastCrossTab('ap_user_sync', {
                type: 'banner_updated',
                bannerId: built.meta.bannerId,
                profileCover: built.meta.coverVal
              });
            }
            _broadcastCrossTab('ap_user_sync', {
              type: 'item_equipped',
              category: cat,
              id: id,
              user: currentUser
            });
            _broadcastCrossTab('aphim_cloud_sync_bus', {
              type: 'xu_updated',
              xu: currentXu,
              timestamp: Date.now()
            });
            _broadcastCrossTab('aphim_cloud_sync_bus', {
              type: 'cloud_data_synced',
              userId: currentUser && (currentUser.id || currentUser._id),
              timestamp: Date.now()
            });
          } catch (e) { }

          if (typeof showToast === 'function') {
            showToast(`🎉 Mua và trang bị "${vnName}" thành công!`, 'success');
          }

          if (typeof window.createUserNotification === 'function') {
            const categoryName = cat === 'frame' ? 'Khung Avatar' : (cat === 'banner' ? 'Ảnh Bìa Profile' : 'Vật phẩm');
            window.createUserNotification({
              title: 'Mua Vật Phẩm Cửa Hàng Thành Công',
              message: `Mua "${vnName}" (-${price.toLocaleString()} Xu)`,
              detail: `Bạn đã thanh toán thành công ${price.toLocaleString()} Xu để mua "${vnName}" (${categoryName}). Vật phẩm đã được lưu trữ vĩnh viễn trong Túi đồ cá nhân và tự động trang bị hiển thị trên hồ sơ của bạn. Số dư ví còn lại: ${currentXu.toLocaleString()} Xu.`,
              type: 'shop',
              amount: -price,
              link: '/profile?tab=notifications'
            });
          }

          return { success: true, res };
        } finally {
          window._apShopPurchaseInFlight = false;
        }
      }
      window.buyAndEquipItem = buyAndEquipItem;

      async function buyShopItem(title, price) {
        if (window._apShopPurchaseInFlight) return { success: false };
        if (!currentUser) currentUser = getUser() || {};

        let currentXu = getProfileCoins(currentUser);
        const vnTitle = (typeof getShopItemName === 'function' ? getShopItemName(title) : title) || title;
        if (currentXu < price) {
          const diff = (price - currentXu).toLocaleString();
          const alertMsg = `Bạn cần thêm <b>${diff} Xu</b> để đổi <b>"${vnTitle}"</b>. Vui lòng kiếm thêm hoặc nạp thêm Xu!`;
          if (typeof showCustomAlert === 'function') {
            showCustomAlert(alertMsg, 'warning');
          } else if (typeof showToast === 'function') {
            showToast(`Bạn cần thêm ${diff} Xu để đổi "${vnTitle}". Vui lòng nạp thêm Xu!`, 'warning');
          }
          return { success: false };
        }

        window._apShopPurchaseInFlight = true;
        try {
          currentXu -= price;
          localStorage.setItem('cinestream_xu', String(currentXu));
          currentUser.xu = currentXu;
          currentUser.coins = currentXu;
          try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }

          // skipServerSync=true để KHÔNG bắn PUT trùng với lệnh updateProfile phía dưới
          if (window.GamificationCore && typeof window.GamificationCore.setXu === 'function') {
            window.GamificationCore.setXu(currentXu, true);
          }

          // Cập nhật tất cả coin UI elements trong thời gian thực
          const allShopCoinEls = document.querySelectorAll('.shop-coin-amount, .header-coin-val, #headerCoinVal, #sidebarCoinVal, .avatar-wallet-val, .ap-header-coin-val');
          allShopCoinEls.forEach(el => {
            if (el.classList.contains('shop-coin-amount')) {
              el.innerHTML = `${currentXu.toLocaleString()} <span style="font-size: 11px; font-weight: 700; color: #94a3b8;">Xu</span>`;
            } else {
              el.textContent = currentXu.toLocaleString();
            }
          });

          // ĐỒNG BỘ 1 SINGLE AWAITED PUT
          let res = null;
          if (typeof authService !== 'undefined') {
            if (authService.currentUser) {
              authService.currentUser.xu = currentXu;
              authService.currentUser.coins = currentXu;
            }
            if (typeof authService.saveUser === 'function' && currentUser) {
              authService.saveUser(currentUser);
            }
            if (typeof authService.updateProfile === 'function') {
              try {
                let userItems = [];
                try {
                  const rawLocal = JSON.parse(localStorage.getItem('ap_user_items') || '[]');
                  if (Array.isArray(rawLocal)) userItems = rawLocal.slice();
                } catch (e) { }
                const cloudOwned = Array.isArray(currentUser.ownedItems)
                  ? currentUser.ownedItems
                  : (Array.isArray(currentUser.owned_items) ? currentUser.owned_items : []);
                cloudOwned.forEach(x => { if (x && !userItems.includes(x)) userItems.push(x); });
                const numericPrice = Number(price) > 0 ? Math.round(Number(price)) : 0;
                const shopPayload = {
                  xu: currentXu,
                  coins: currentXu,
                  ownedItems: userItems,
                  owned_items: userItems,
                  shopPurchase: true,
                  ...(numericPrice > 0 ? { transactionLog: { title: 'Mua: ' + vnTitle, amount: -numericPrice } } : {})
                };
                res = await authService.updateProfile(shopPayload);
              } catch (err) {
                console.warn('[ShopBuy] updateProfile error:', err);
                res = { success: false, savedLocalOnly: true, message: 'Lỗi kết nối máy chủ khi đổi vật phẩm.' };
              }
            }
          }

          if (!_isProfileCloudSynced(res)) {
            const warnMsg = _getProfileSyncWarning(res, `đổi "${vnTitle}"`);
            if (typeof showToast === 'function') showToast(warnMsg, 'warning', 4500);
            else if (typeof showCustomAlert === 'function') showCustomAlert(warnMsg, 'warning');
            return { success: false, res };
          }

          if (res.user) {
            currentUser = Object.assign({}, currentUser, res.user);
          }

          // Broadcast CHỈ SAU KHI server lưu xong (kèm senderId)
          _broadcastCrossTab('aphim_cloud_sync_bus', {
            type: 'xu_updated',
            xu: currentXu,
            timestamp: Date.now()
          });
          _broadcastCrossTab('aphim_cloud_sync_bus', {
            type: 'cloud_data_synced',
            userId: currentUser && (currentUser.id || currentUser._id),
            timestamp: Date.now()
          });

          if (typeof window.createUserNotification === 'function') {
            window.createUserNotification({
              title: 'Mua Vật Phẩm Cửa Hàng Thành Công',
              message: `Đổi thành công "${vnTitle}" (-${price.toLocaleString()} Xu)`,
              detail: `Bạn đã thanh toán thành công ${price.toLocaleString()} Xu để mua "${vnTitle}". Vật phẩm đã được bổ sung vào Túi đồ của bạn. Số dư ví hiện tại: ${currentXu.toLocaleString()} Xu.`,
              type: 'shop',
              amount: -price,
              link: '/profile?tab=notifications'
            });
          }

          if (typeof showCustomAlert === 'function') {
            showCustomAlert(`🎉 Chúc mừng! Bạn đã đổi thành công <b>"${vnTitle}"</b>.<br><span style="color:#fcd576;font-weight:700;">Số dư Xu còn lại: ${currentXu.toLocaleString()} Xu</span>`, 'success');
          } else if (typeof showToast === 'function') {
            showToast(`🎉 Bạn đã đổi thành công "${vnTitle}". Số dư còn lại: ${currentXu.toLocaleString()} Xu`, 'success');
          }
          _shopFastRefresh(null);
          initSidebar();
          return { success: true, res };
        } finally {
          window._apShopPurchaseInFlight = false;
        }
      }
      window.buyShopItem = buyShopItem;

      function addDemoCoins() {
        openGamificationModal();
      }

      function claimDailyBonus() {
        openGamificationModal();
      }

      // ─── CLOSE HELPER: unlock scroll & remove modal ───
      window.closeGamifyModal = function () {
        const m = document.getElementById('ap-gamify-modal');
        if (m) m.remove();
        if (window.APScrollLock) {
          window.APScrollLock.unlock('gamify-modal');
        } else {
          document.body.style.overflow = '';
          document.body.style.paddingRight = '';
        }
        document.documentElement.style.overflow = '';
        if (window._gamifyEscListener) {
          document.removeEventListener('keydown', window._gamifyEscListener);
          window._gamifyEscListener = null;
        }
      };

      function openGamificationModal(activeSubTab = 'streak') {
        let modal = document.getElementById('ap-gamify-modal');
        if (modal) modal.remove();

        // Lock background scroll without layout shift (ref-counted APScrollLock)
        if (window.APScrollLock) {
          window.APScrollLock.lock('gamify-modal');
        } else {
          const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
          if (scrollbarWidth > 0) document.body.style.paddingRight = `${scrollbarWidth}px`;
          document.body.style.overflow = 'hidden';
        }

        const core = window.GamificationCore || {};
        const streakData = (typeof core.getDailyStreakData === 'function')
          ? core.getDailyStreakData()
          : { streak: 0, isClaimedToday: false, todayDayIndex: 1, streakRewards: [] };

        const missionsData = (typeof core.getDailyMissionsData === 'function')
          ? core.getDailyMissionsData()
          : [];

        const curXu = (typeof core.getXu === 'function' ? core.getXu() : Number(localStorage.getItem('cinestream_xu') || 0));
        const curXP = (typeof core.getXP === 'function' ? core.getXP() : Number(localStorage.getItem('cinestream_xp') || 0));
        const lvlInfo = (typeof core.calculateLevel === 'function')
          ? core.calculateLevel(curXP)
          : { level: Math.floor(curXP / 150) + 1, currentLvlXP: curXP % 150, nextLvlXP: 150, progressPct: Math.round(((curXP % 150) / 150) * 100), rankTitle: 'Thành viên', rankIcon: '🎬' };

        const missionMeta = {
          watch15: {
            tone: 'sky',
            svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="2.5"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/></svg>'
          },
          watch45: {
            tone: 'amber',
            svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>'
          },
          comment: {
            tone: 'violet',
            svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>'
          },
          favorite: {
            tone: 'rose',
            svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>'
          },
          share: {
            tone: 'emerald',
            svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>'
          }
        };
        missionMeta.m_watch_15 = missionMeta.watch15;
        missionMeta.m_watch_45 = missionMeta.watch45;
        missionMeta.m_comment_1 = missionMeta.comment;
        missionMeta.m_fav_1 = missionMeta.favorite;
        missionMeta.m_share_1 = missionMeta.share;

        const coinSvg = `
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" class="ap-gamify-svg-coin">
            <circle cx="12" cy="12" r="10" fill="url(#gCoinBg)" stroke="#fcd576" stroke-width="1.2"/>
            <circle cx="12" cy="12" r="7.5" fill="url(#gCoinIn)" stroke="#f59e0b" stroke-width="0.8"/>
            <polygon points="12 6.5 13.5 10 17 10.5 14.5 13 15.2 16.5 12 14.7 8.8 16.5 9.5 13 7 10.5 10.5 10" fill="#ffffff" opacity="0.95"/>
          </svg>
        `;

        const chestSvg = `
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" class="ap-gamify-svg-chest">
            <rect x="3" y="10" width="18" height="11" rx="2.5" fill="url(#gChestBody)" stroke="#fcd576" stroke-width="1.2"/>
            <path d="M2 9.5C2 7 5 5 12 5C19 5 22 7 22 9.5V10.5H2V9.5Z" fill="url(#gChestLid)" stroke="#fcd576" stroke-width="1.2"/>
            <rect x="10.5" y="9" width="3" height="4.5" rx="1" fill="#fef08a" stroke="#78350f" stroke-width="0.8"/>
            <circle cx="12" cy="11" r="0.8" fill="#78350f"/>
            <path d="M7 5V21M17 5V21" stroke="#fcd576" stroke-width="1" stroke-dasharray="1.5 1.5"/>
          </svg>
        `;

        const checkSvg = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" class="ap-gamify-svg-check">
            <circle cx="12" cy="12" r="10" fill="url(#gCheckBg)" stroke="#4ade80" stroke-width="1.2"/>
            <polyline points="7.5 12 10.5 15 16.5 9" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        `;

        const rewardsList = streakData.streakRewards || [];
        const completedCount = missionsData.filter(m => m.isCompleted).length;
        const claimedMissionsCount = missionsData.filter(m => m.isClaimed).length;
        const allMissionsClaimed = missionsData.length > 0 && claimedMissionsCount === missionsData.length;

        const streakDotsHtml = rewardsList.map((_, idx) => {
          const dayNum = idx + 1;
          const isClaimed = streakData.isClaimedToday ? (dayNum <= streakData.todayDayIndex) : (dayNum < streakData.todayDayIndex);
          const isCurrent = !streakData.isClaimedToday && (dayNum === streakData.todayDayIndex);
          return `<span class="ap-streak-dot ${isClaimed ? 'is-done' : (isCurrent ? 'is-today' : '')}" title="Ngày ${dayNum}"></span>`;
        }).join('');

        const streakCardsHtml = rewardsList.map((r, idx) => {
          const dayNum = idx + 1;
          const isClaimed = streakData.isClaimedToday ? (dayNum <= streakData.todayDayIndex) : (dayNum < streakData.todayDayIndex);
          const isCurrent = !streakData.isClaimedToday && (dayNum === streakData.todayDayIndex);
          const isDay7 = dayNum === 7;
          const stateCls = isClaimed ? 'is-claimed' : (isCurrent ? 'is-current ap-streak-card-active' : 'is-upcoming');
          const iconElement = isClaimed ? checkSvg : (isDay7 ? chestSvg : coinSvg);
          const stateCaption = isClaimed ? 'Đã nhận' : (isCurrent ? 'Hôm nay' : (isDay7 ? 'Rương tuần' : 'Chờ mở'));

          return `
            <div class="ap-streak-card ${isDay7 ? 'ap-streak-card-day7' : ''} ${stateCls}" data-day="${dayNum}" data-current="${isCurrent ? 'true' : 'false'}">
              <div class="ap-streak-card-top">
                <span class="ap-streak-day-num">${isDay7 ? '👑 N.7' : 'N.' + dayNum}</span>
                ${isCurrent ? '<span class="ap-streak-live-dot" aria-hidden="true"></span>' : ''}
              </div>
              <div class="ap-streak-icon-wrap">${iconElement}</div>
              <div class="ap-streak-card-info">
                <div class="ap-streak-reward-xu">+${r.xu} Xu</div>
                <div class="ap-streak-reward-xp">+${r.xp} XP</div>
                <div class="ap-streak-state-tag">${stateCaption}</div>
              </div>
            </div>
          `;
        }).join('');

        const missionCardsHtml = missionsData.map(m => {
          const meta = missionMeta[m.id] || {
            tone: 'sky',
            svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="5"/></svg>'
          };
          const progressPct = Math.min(100, Math.round((m.current / m.target) * 100));
          const stateCls = m.isClaimed ? 'is-claimed' : (m.isCompleted ? 'is-ready' : 'is-pending');

          const actionHtml = m.isClaimed
            ? `<div class="ap-mission-status is-claimed">
                 <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>
                 <span>Đã Nhận</span>
               </div>`
            : (m.isCompleted
              ? `<button type="button" onclick="handleClaimMission('${m.id}')" class="ap-mission-claim-btn">
                   <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                   <span>Nhận Quà</span>
                 </button>`
              : `<div class="ap-mission-status is-pending">Đang Làm</div>`);

          return `
            <div class="ap-mission-card ${stateCls}">
              <div class="ap-mission-head-row">
                <div class="ap-mission-icon-wrap tone-${meta.tone}">${meta.svg}</div>
                <div class="ap-mission-copy">
                  <div class="ap-mission-title-line">
                    <span class="ap-mission-title">${m.title}</span>
                    <div class="ap-mission-rewards">
                      <span class="ap-reward-chip is-xp">+${m.xp} XP</span>
                      <span class="ap-reward-chip is-xu">+${m.xu} Xu</span>
                    </div>
                  </div>
                  <div class="ap-mission-desc">${m.desc}</div>
                </div>
                <div class="ap-mission-action-slot">${actionHtml}</div>
              </div>
              <div class="ap-mission-progress-row">
                <div class="ap-mission-bar-track">
                  <div class="ap-mission-bar-fill ${m.isCompleted ? 'is-complete' : ''}" style="width:${progressPct}%;"></div>
                </div>
                <span class="ap-mission-counter">${m.current}/${m.target} ${m.unit}</span>
              </div>
            </div>
          `;
        }).join('');

        const vipPackages = [
          {
            days: 1,
            cost: 100,
            tierCls: 'tier-1',
            badge: 'Trải Nghiệm',
            title: 'VIP 1 Ngày',
            desc: 'Không quảng cáo 24h & mở khóa Full HD 1080p.',
            label: 'Gói VIP 1 Ngày',
            icon: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>'
          },
          {
            days: 3,
            cost: 250,
            tierCls: 'tier-3',
            badge: 'Tiết kiệm 50 Xu',
            title: 'VIP 3 Ngày',
            desc: 'Cuối tuần cày phim trọn vẹn, máy chủ Fast CDN.',
            label: 'Gói VIP 3 Ngày',
            icon: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
          },
          {
            days: 7,
            cost: 500,
            tierCls: 'tier-7',
            badge: '🔥 Bán Chạy',
            title: 'VIP 7 Ngày',
            desc: 'Trọn tuần giải trí cao cấp, xem trước phim mới.',
            label: 'Gói VIP 7 Ngày',
            icon: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>'
          },
          {
            days: 30,
            cost: 1800,
            tierCls: 'tier-30',
            badge: '👑 Hoàng Gia',
            title: 'VIP 30 Ngày',
            desc: 'Trọn tháng thả ga + Tặng Huy hiệu VIP Vàng.',
            label: 'Gói VIP 30 Ngày',
            icon: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 9v3a6 6 0 0012 0V9M6 9H4a2 2 0 01-2-2V5a2 2 0 012-2h2m12 6h2a2 2 0 002-2V5a2 2 0 00-2-2h-2M12 18v3m-4 0h8"/></svg>'
          }
        ];

        const vipCardsHtml = vipPackages.map(pkg => {
          const canAfford = curXu >= pkg.cost;
          const missingXu = Math.max(0, pkg.cost - curXu);
          return `
            <div class="ap-vip-pkg-card ${pkg.tierCls}">
              <div>
                <div class="ap-vip-card-head">
                  <div class="ap-vip-card-icon">${pkg.icon}</div>
                  <span class="ap-vip-card-badge">${pkg.badge}</span>
                </div>
                <div class="ap-vip-card-title">${pkg.title}</div>
                <div class="ap-vip-card-desc">${pkg.desc}</div>
              </div>
              <div class="ap-vip-card-foot">
                <button type="button" onclick="handleModalRedeemVip(${pkg.days}, ${pkg.cost}, '${pkg.label}')" class="ap-vip-cta ${canAfford ? 'can-afford' : 'is-locked'}">
                  <span>💎 Đổi ${pkg.cost.toLocaleString()} Xu</span>
                </button>
                ${!canAfford ? `<div class="ap-vip-missing">Thiếu ${missingXu.toLocaleString()} Xu</div>` : ''}
              </div>
            </div>
          `;
        }).join('');

        const localVipExp = localStorage.getItem('ap_vip_expires');
        let vipStatusHtml = '🛡️ Chưa kích hoạt VIP · Đổi Xu để thưởng thức phim không quảng cáo & Full HD 1080p!';
        let isVipActiveNow = false;
        if (localVipExp) {
          const expDate = new Date(localVipExp);
          if (expDate > new Date()) {
            isVipActiveNow = true;
            const daysLeft = Math.ceil((expDate - new Date()) / (1000 * 60 * 60 * 24));
            vipStatusHtml = `<span class="ap-vip-active-tag">👑 Đang kích hoạt VIP PRO</span> · Hết hạn: ${expDate.toLocaleDateString('vi-VN')} (Còn ${daysLeft} ngày)`;
          }
        }

        modal = document.createElement('div');
        modal.id = 'ap-gamify-modal';

        modal.innerHTML = `
          <!-- Global SVG Gradient Definitions -->
          <svg style="position:absolute; width:0; height:0; overflow:hidden;" aria-hidden="true">
            <defs>
              <linearGradient id="gCoinBg" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
                <stop stop-color="#fef08a"/>
                <stop offset="0.5" stop-color="#f59e0b"/>
                <stop offset="1" stop-color="#b45309"/>
              </linearGradient>
              <linearGradient id="gCoinIn" x1="5" y1="5" x2="19" y2="19" gradientUnits="userSpaceOnUse">
                <stop stop-color="#f59e0b"/>
                <stop offset="1" stop-color="#78350f"/>
              </linearGradient>
              <linearGradient id="gChestBody" x1="3" y1="10" x2="21" y2="21" gradientUnits="userSpaceOnUse">
                <stop stop-color="#f59e0b"/>
                <stop offset="0.7" stop-color="#b45309"/>
                <stop offset="1" stop-color="#78350f"/>
              </linearGradient>
              <linearGradient id="gChestLid" x1="2" y1="5" x2="22" y2="10.5" gradientUnits="userSpaceOnUse">
                <stop stop-color="#fef08a"/>
                <stop offset="0.5" stop-color="#f59e0b"/>
                <stop offset="1" stop-color="#b45309"/>
              </linearGradient>
              <linearGradient id="gCheckBg" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
                <stop stop-color="#34d399"/>
                <stop offset="1" stop-color="#059669"/>
              </linearGradient>
            </defs>
          </svg>

          <div class="ap-gamify-box" role="dialog" aria-modal="true" aria-labelledby="apGamifyModalTitle">
            <div class="ap-gamify-drag-pill" aria-hidden="true"><span></span></div>

            <!-- Modal Header -->
            <div class="ap-gamify-header">
              <div class="ap-gamify-header-left">
                <div class="ap-gamify-icon">
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="#1a1000" stroke-width="2.3">
                    <path d="M20 12v10H4V12"/>
                    <path d="M22 7H2v5h20V7z"/>
                    <path d="M12 22V7"/>
                    <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/>
                    <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>
                  </svg>
                </div>
                <div class="ap-gamify-title-wrap">
                  <div class="ap-gamify-title-row">
                    <h3 id="apGamifyModalTitle" class="ap-gamify-title">Điểm Danh & Nhiệm Vụ</h3>
                    <span class="ap-gamify-badge">${lvlInfo.rankIcon || '👑'} Cấp ${lvlInfo.level}</span>
                  </div>
                  <div class="ap-gamify-sub">${lvlInfo.rankTitle} · Tích lũy XP thăng hạng & nhận Xu đổi VIP</div>
                </div>
              </div>
              <button type="button" onclick="closeGamifyModal()" class="ap-gamify-close" aria-label="Đóng cửa sổ">✕</button>
            </div>

            <!-- Balance & XP KPI Strip -->
            <div class="ap-gamify-statusbar">
              <div class="ap-gamify-chip ap-gamify-chip-xu">
                <div class="ap-chip-ico is-xu">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><circle cx="12" cy="12" r="9"/><path d="M12 6v12M15 9.5a3 3 0 0 0-6 0c0 3 6 2 6 5a3 3 0 0 1-6 0"/></svg>
                </div>
                <div class="ap-chip-meta">
                  <span class="ap-chip-label">Ví Xu khả dụng</span>
                  <span id="modalChipXuVal" class="ap-chip-value is-xu">${curXu.toLocaleString()} Xu</span>
                </div>
              </div>
              <div class="ap-gamify-chip ap-gamify-chip-xp">
                <div class="ap-chip-ico is-xp">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                </div>
                <div class="ap-chip-meta">
                  <div class="ap-chip-label-row">
                    <span class="ap-chip-label" id="modalXpLvlLabel">Cấp ${lvlInfo.level} (${lvlInfo.currentLvlXP}/${lvlInfo.nextLvlXP})</span>
                    <span id="modalChipXpVal" class="ap-chip-value is-xp">${curXP.toLocaleString()} XP</span>
                  </div>
                  <div class="ap-chip-xp-track">
                    <div id="modalXpBarFill" class="ap-chip-xp-fill" style="width:${Math.max(4, lvlInfo.progressPct)}%;"></div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Segmented Tab Switcher -->
            <div class="ap-gamify-tabs-wrap">
              <div class="ap-gamify-tabs" role="tablist">
                <button type="button" role="tab" onclick="switchGamifySubTab('streak')" id="gamifyTabStreak" class="ap-gamify-tab-btn ${activeSubTab === 'streak' ? 'active' : ''}">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>
                  <span class="tab-text-label">Chuỗi 7N</span>
                  <span id="gamifyStreakTabPill" class="ap-gamify-tab-pill">${streakData.streak}N</span>
                </button>
                <button type="button" role="tab" onclick="switchGamifySubTab('missions')" id="gamifyTabMissions" class="ap-gamify-tab-btn ${activeSubTab === 'missions' ? 'active' : ''}">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>
                  <span class="tab-text-label">Nhiệm Vụ</span>
                  <span class="ap-gamify-tab-pill">${completedCount}/${missionsData.length}</span>
                </button>
                <button type="button" role="tab" onclick="switchGamifySubTab('vip')" id="gamifyTabVip" class="ap-gamify-tab-btn ${activeSubTab === 'vip' ? 'active' : ''}">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  <span class="tab-text-label">Đổi VIP</span>
                  <span class="ap-gamify-tab-pill is-hot">HOT</span>
                </button>
              </div>
            </div>

            <!-- Content Tab 1: Streak -->
            <div id="gamifyContentStreak" class="ap-gamify-content" style="display:${activeSubTab === 'streak' ? 'block' : 'none'};">
              <div class="ap-streak-summary">
                <div class="ap-streak-summary-left">
                  <span class="ap-streak-summary-label">Chuỗi hiện tại: <strong>${streakData.streak} ngày</strong></span>
                  <div class="ap-streak-dots">${streakDotsHtml}</div>
                </div>
                <span class="ap-streak-summary-status ${streakData.isClaimedToday ? 'is-done' : 'is-ready'}">
                  ${streakData.isClaimedToday ? '✓ Đã điểm danh hôm nay' : '✨ Sẵn sàng nhận quà'}
                </span>
              </div>

              <div class="ap-gamify-streak-grid" id="gamifyStreakGrid">${streakCardsHtml}</div>

              <button type="button" id="btnModalClaimStreak" onclick="handleModalClaimStreak(event)" class="ap-gamify-cta ${streakData.isClaimedToday ? 'is-claimed' : 'is-ready'}" ${streakData.isClaimedToday ? 'disabled' : ''}>
                ${streakData.isClaimedToday ? `
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                  <span>Hôm nay bạn đã điểm danh rồi</span>
                ` : `
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><path d="M20 12v10H4V12"/><path d="M22 7H2v5h20V7z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>
                  <span>Điểm Danh Ngay (+Xu, +XP)</span>
                `}
              </button>
            </div>

            <!-- Content Tab 2: Missions -->
            <div id="gamifyContentMissions" class="ap-gamify-content ap-gamify-missions-list" style="display:${activeSubTab === 'missions' ? 'flex' : 'none'};">
              ${missionCardsHtml}

              <div class="ap-perfect-chest-banner ${allMissionsClaimed ? 'is-unlocked' : ''}">
                <div class="ap-perfect-chest-left">
                  <div class="ap-perfect-chest-icon">${chestSvg}</div>
                  <div>
                    <div class="ap-perfect-chest-title">Rương Hoàn Hảo Ngày</div>
                    <div class="ap-perfect-chest-sub">${allMissionsClaimed ? 'Đã hoàn thành 5/5 nhiệm vụ & mở khóa rương!' : `Hoàn thành 5/5 nhiệm vụ ngày (${claimedMissionsCount}/5 đã nhận)`}</div>
                  </div>
                </div>
                <div class="ap-perfect-chest-reward">+80 XP · +5 Xu</div>
              </div>
            </div>

            <!-- Content Tab 3: VIP Exchange -->
            <div id="gamifyContentVip" class="ap-gamify-content ap-gamify-vip-wrap" style="display:${activeSubTab === 'vip' ? 'flex' : 'none'};">
              <div class="ap-vip-status-banner ${isVipActiveNow ? 'is-active' : ''}">
                <div class="ap-vip-status-icon">
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="#1a1000" stroke-width="2.3"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                </div>
                <div class="ap-vip-status-body">
                  <div class="ap-vip-status-title">Đặc Quyền Thành Viên VIP</div>
                  <div id="vipStatusText" class="ap-vip-status-sub">${vipStatusHtml}</div>
                </div>
              </div>

              <div class="ap-vip-grid">${vipCardsHtml}</div>
            </div>

          </div>
        `;

        document.body.appendChild(modal);

        modal.addEventListener('click', function (e) {
          if (e.target === modal) window.closeGamifyModal();
        });
        if (window._gamifyEscListener) {
          document.removeEventListener('keydown', window._gamifyEscListener);
        }
        window._gamifyEscListener = function (e) {
          if (e.key === 'Escape') window.closeGamifyModal();
        };
        document.addEventListener('keydown', window._gamifyEscListener);

        window.switchGamifySubTab = function (tab) {
          const sTab = document.getElementById('gamifyTabStreak');
          const mTab = document.getElementById('gamifyTabMissions');
          const vTab = document.getElementById('gamifyTabVip');
          const sCont = document.getElementById('gamifyContentStreak');
          const mCont = document.getElementById('gamifyContentMissions');
          const vCont = document.getElementById('gamifyContentVip');

          [sTab, mTab, vTab].forEach(t => t && t.classList.remove('active'));
          [sCont, mCont, vCont].forEach(c => c && (c.style.display = 'none'));

          if (tab === 'streak') {
            if (sTab) sTab.classList.add('active');
            if (sCont) sCont.style.display = 'block';
          } else if (tab === 'missions') {
            if (mTab) mTab.classList.add('active');
            if (mCont) mCont.style.display = 'flex';
          } else if (tab === 'vip') {
            if (vTab) vTab.classList.add('active');
            if (vCont) vCont.style.display = 'flex';
          }

          const scrollArea = document.querySelector('#ap-gamify-modal .ap-gamify-content');
          if (scrollArea) scrollArea.scrollTop = 0;
        };

        window.handleModalClaimStreak = function (e) {
          if (e && e.preventDefault) e.preventDefault();
          if (e && e.stopPropagation) e.stopPropagation();

          if (window._isClaimingCheckinLock) return;

          const btn = document.getElementById('btnModalClaimStreak') || (e && e.currentTarget) || document.querySelector('.ap-gamify-cta');

          if (window.GamificationCore && typeof window.GamificationCore.getDailyStreakData === 'function') {
            const dataNow = window.GamificationCore.getDailyStreakData();
            if (dataNow.isClaimedToday) {
              if (btn) {
                btn.disabled = true;
                btn.classList.remove('is-ready');
                btn.classList.add('is-claimed');
                btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg><span>Hôm nay bạn đã điểm danh rồi</span>`;
              }
              if (typeof showGamificationToast === 'function') {
                showGamificationToast('⚠️ Bạn đã điểm danh hôm nay rồi! Hãy quay lại vào ngày mai nhé.', 'info');
              }
              return;
            }
          }

          const origBtnHtml = btn ? btn.innerHTML : '';
          window._isClaimingCheckinLock = true;
          if (btn) {
            btn.disabled = true;
            btn.classList.remove('is-ready');
            btn.innerHTML = `<span>Đang điểm danh...</span>`;
          }

          if (window.GamificationCore && typeof window.GamificationCore.claimDailyCheckin === 'function') {
            Promise.resolve(window.GamificationCore.claimDailyCheckin()).then((ok) => {
              if (ok) {
                if (btn) {
                  btn.disabled = true;
                  btn.classList.remove('is-ready');
                  btn.classList.add('is-claimed');
                  btn.innerHTML = `
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                    <span>Hôm nay bạn đã điểm danh rồi</span>
                  `;
                }

                const activeCard = document.querySelector('.ap-streak-card[data-current="true"]') || document.querySelector('.ap-streak-card-active');
                if (activeCard) {
                  activeCard.setAttribute('data-current', 'false');
                  activeCard.classList.remove('ap-streak-card-active', 'is-current', 'is-upcoming');
                  activeCard.classList.add('is-claimed');

                  const liveDot = activeCard.querySelector('.ap-streak-live-dot');
                  if (liveDot) liveDot.remove();

                  const stateTag = activeCard.querySelector('.ap-streak-state-tag');
                  if (stateTag) stateTag.textContent = 'Đã nhận';

                  const iconWrap = activeCard.querySelector('.ap-streak-icon-wrap');
                  if (iconWrap) {
                    iconWrap.innerHTML = `
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" class="ap-gamify-svg-check">
                        <defs><linearGradient id="gCK_dyn" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop stop-color="#34d399"/><stop offset="1" stop-color="#059669"/></linearGradient></defs>
                        <circle cx="12" cy="12" r="10" fill="url(#gCK_dyn)" stroke="#4ade80" stroke-width="1.2"/>
                        <polyline points="7.5 12 10.5 15 16.5 9" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
                      </svg>
                    `;
                  }
                }

                const summaryStatus = modal.querySelector('.ap-streak-summary-status');
                if (summaryStatus) {
                  summaryStatus.classList.remove('is-ready');
                  summaryStatus.classList.add('is-done');
                  summaryStatus.textContent = '✓ Đã điểm danh hôm nay';
                }

                const xuEl = document.getElementById('modalChipXuVal');
                const xpEl = document.getElementById('modalChipXpVal');
                const xpLbl = document.getElementById('modalXpLvlLabel');
                const xpBar = document.getElementById('modalXpBarFill');

                if (xuEl && window.GamificationCore.getXu) {
                  xuEl.textContent = `${window.GamificationCore.getXu().toLocaleString()} Xu`;
                }
                if (xpEl && window.GamificationCore.getXP) {
                  const newXpVal = window.GamificationCore.getXP();
                  xpEl.textContent = `${newXpVal.toLocaleString()} XP`;
                  if (window.GamificationCore.calculateLevel) {
                    const nLvl = window.GamificationCore.calculateLevel(newXpVal);
                    if (xpLbl) xpLbl.textContent = `Cấp ${nLvl.level} (${nLvl.currentLvlXP}/${nLvl.nextLvlXP})`;
                    if (xpBar) xpBar.style.width = `${Math.max(4, nLvl.progressPct)}%`;
                  }
                }

                const streakPill = document.getElementById('gamifyStreakTabPill');
                const sData = window.GamificationCore.getDailyStreakData();
                if (streakPill && sData) {
                  streakPill.textContent = `${sData.streak}N`;
                }
                const summaryStrong = modal.querySelector('.ap-streak-summary-label strong');
                if (summaryStrong && sData) {
                  summaryStrong.textContent = `${sData.streak} ngày`;
                }

                if (typeof currentTab !== 'undefined' && currentTab === 'achievements' && typeof renderTab === 'function') {
                  renderTab('achievements');
                }
                if (typeof initSidebar === 'function') initSidebar();
              } else if (btn) {
                btn.disabled = false;
                btn.classList.add('is-ready');
                btn.innerHTML = origBtnHtml;
              }
            }).catch(() => {
              if (btn) {
                btn.disabled = false;
                btn.classList.add('is-ready');
                btn.innerHTML = origBtnHtml;
              }
            });
          }

          setTimeout(() => {
            window._isClaimingCheckinLock = false;
          }, 3000);
        };

        window.handleClaimMission = function (mId) {
          if (window.GamificationCore && typeof window.GamificationCore.claimDailyMission === 'function') {
            const ok = window.GamificationCore.claimDailyMission(mId);
            if (ok) {
              openGamificationModal('missions');
              if (typeof currentTab !== 'undefined' && currentTab === 'achievements' && typeof renderTab === 'function') {
                renderTab('achievements');
              }
              if (typeof initSidebar === 'function') initSidebar();
            }
          }
        };

        window.handleModalRedeemVip = function (days, cost, title) {
          const currentXu = (window.GamificationCore ? window.GamificationCore.getXu() : Number(localStorage.getItem('cinestream_xu') || 150));
          if (currentXu < cost) {
            showCustomAlert(`Không đủ Xu! Cần <b>${cost.toLocaleString()} Xu</b> nhưng hiện chỉ có <b>${currentXu.toLocaleString()} Xu</b>.<br><span style="color:#94a3b8;font-size:12px;">Hãy điểm danh & hoàn thành nhiệm vụ để kiếm thêm Xu!</span>`, 'error');
            return;
          }

          showCustomConfirm({
            icon: '💎',
            title: 'Xác nhận đổi VIP',
            message: `Bạn sắp dùng <span style="color:#fcd576;font-weight:800;">${cost.toLocaleString()} Xu</span> để kích hoạt <span style="color:#a78bfa;font-weight:800;">${title}</span>.<br><span style="color:#94a3b8;font-size:12px;">Đặc quyền VIP sẽ được cộng dồn ngay vào tài khoản!</span>`,
            confirmText: `💎 Đổi ${cost.toLocaleString()} Xu`,
            cancelText: 'Hủy',
            onConfirm: function () {
              if (window.GamificationCore && typeof window.GamificationCore.redeemVipDays === 'function') {
                Promise.resolve(window.GamificationCore.redeemVipDays(days, cost)).then((ok) => {
                  if (ok) {
                    openGamificationModal('vip');
                    if (typeof currentTab !== 'undefined' && typeof renderTab === 'function') {
                      renderTab(currentTab);
                    }
                    if (typeof initSidebar === 'function') initSidebar();
                  }
                }).catch(() => {});
              } else {
                let curXuLocal = Number(localStorage.getItem('cinestream_xu') || 0);
                if (curXuLocal < cost) { showCustomAlert('Không đủ Xu!', 'error'); return; }
                curXuLocal -= cost;
                localStorage.setItem('cinestream_xu', curXuLocal);
                const now = new Date();
                const exp = localStorage.getItem('ap_vip_expires');
                const base = (exp && new Date(exp) > now) ? new Date(exp) : now;
                base.setDate(base.getDate() + days);
                localStorage.setItem('ap_vip_expires', base.toISOString());
                openGamificationModal('vip');
                if (typeof initSidebar === 'function') initSidebar();
              }
            }
          });
        };
      }

      // ════════════════════════════════════════════════════════════
      // CUSTOM CONFIRM / ALERT — Unified through window.APConfirm (Dual-Theme, Zero Keydown Leak)
      // ════════════════════════════════════════════════════════════
      window.showCustomConfirm = function (opts) {
        var cfg = (opts && typeof opts === 'object') ? opts : { title: String(opts || 'Xác nhận'), message: '' };
        if (typeof window.APConfirm === 'function') {
          return window.APConfirm({
            title: cfg.title || 'Xác nhận',
            message: cfg.message || '',
            icon: cfg.icon || '',
            confirmText: cfg.confirmText || 'Xác nhận',
            cancelText: cfg.cancelText === null ? null : (cfg.cancelText || 'Hủy'),
            alertOnly: cfg.cancelText === null,
            danger: cfg.danger === true || cfg.type === 'danger',
            allowHtml: true,
            onConfirm: cfg.onConfirm,
            onCancel: cfg.onCancel
          });
        }
        return Promise.resolve(false);
      };

      window.showCustomAlert = function (message, type) {
        var metaMap = {
          error: { icon: '❌', title: 'Lỗi', danger: true },
          success: { icon: '✅', title: 'Thành công!', danger: false },
          warning: { icon: '⚠️', title: 'Cảnh báo', danger: false },
          info: { icon: 'ℹ️', title: 'Thông báo', danger: false }
        };
        var c = metaMap[type] || metaMap.info;
        return window.showCustomConfirm({
          icon: c.icon,
          title: c.title,
          message: message,
          confirmText: 'Đã hiểu',
          cancelText: null,
          danger: c.danger,
          onConfirm: function () { }
        });
      };

      function redeemVipInProfile(days, xuCost) {
        if (window.GamificationCore && typeof window.GamificationCore.redeemVipDays === 'function') {
          Promise.resolve(window.GamificationCore.redeemVipDays(days, xuCost)).then((success) => {
            if (success) {
              renderTab(currentTab || 'shop');
              initSidebar();
            }
          }).catch(() => {});
        }
      }

      function logoutOtherDevices() {
        if (typeof showCustomAlert === 'function') {
          showCustomAlert('🔒 Tài khoản của bạn hiện chỉ có 1 phiên đăng nhập duy nhất trên thiết bị này!', 'info');
        } else if (window.GamificationCore && typeof window.GamificationCore.showGamificationToast === 'function') {
          window.GamificationCore.showGamificationToast('🔒 Tài khoản hiện chỉ đang đăng nhập trên thiết bị này!', 'info');
        }
      }

      // ─── PLAYLISTS TAB RENDERER (EXACT MATCH TO USER SCREENSHOT 1) ───
      function renderPlaylistsTab(u) {
        let playlists = [];
        try {
          if (typeof playlistService !== 'undefined') playlists = playlistService.getAll() || [];
          else playlists = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]');
        } catch (e) { }

        if (!Array.isArray(playlists) || playlists.length === 0) {
          try {
            const raw = localStorage.getItem('cinestream_playlists') || localStorage.getItem('ap_playlists');
            if (raw) playlists = JSON.parse(raw);
          } catch (e) { }
        }

        if ((!Array.isArray(playlists) || playlists.length === 0) && u && Array.isArray(u.playlists) && u.playlists.length > 0) {
          playlists = u.playlists;
          try { localStorage.setItem('cinestream_playlists', JSON.stringify(playlists)); } catch (e) { }
        }

        if (!Array.isArray(playlists)) playlists = [];

        // Check if we are viewing a specific playlist detail
        if (window._activePlaylistId) {
          const pl = playlists.find(p => p.id === window._activePlaylistId);
          if (pl) {
            const plMovies = pl.movies || [];
            const count = plMovies.length;
            const ITEMS_PER_PAGE = _isMobileProfileView() ? 6 : 12;
            const totalPages = Math.max(1, Math.ceil(count / ITEMS_PER_PAGE));
            let curPage = Math.min(Math.max(1, (window._movieTabPages && window._movieTabPages.playlist_movies) || 1), totalPages);
            if (!window._movieTabPages) window._movieTabPages = {};
            window._movieTabPages.playlist_movies = curPage;

            const pagedMovies = plMovies.slice((curPage - 1) * ITEMS_PER_PAGE, curPage * ITEMS_PER_PAGE);
            const countText = totalPages > 1 ? `${curPage}/${totalPages} · ${count} phim` : `${count} phim`;

            const safePlId = String(pl.id || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
            const safePlName = _escHtml(pl.name || 'Playlist cá nhân');
            const safePlDesc = _escHtml(pl.desc || pl.description || 'Danh sách phát cá nhân');
            return `
                <div class="panel-card playlist-detail-panel" style="display:flex; flex-direction:column; gap:18px; width:100%; padding:20px; box-sizing:border-box;">
                    <!-- Back Button -->
                    <div class="playlist-detail-back-bar">
                        <button class="playlist-back-btn" onclick="window.closePlaylistDetail()">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"></polyline></svg>
                            Quay lại tất cả playlist
                        </button>
                    </div>
                    
                    <!-- Playlist Info Card -->
                    <div class="playlist-info-card" style="background:#191c28; border:1px solid rgba(255,255,255,0.06); border-radius:16px; padding:22px 24px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:16px;">
                        <div style="min-width:0; flex:1;">
                            <div style="display:flex; align-items:center; gap:10px; margin-bottom:10px; flex-wrap:wrap;">
                                <span class="playlist-tag-badge" style="background:rgba(252,213,118,0.15); border:1px solid rgba(252,213,118,0.3); color:#fcd576; font-size:10px; font-weight:800; padding:4px 10px; border-radius:20px; text-transform:uppercase; letter-spacing:0.5px;">Playlist cá nhân</span>
                                <span class="playlist-count-text" style="color:#94a3b8; font-size:13px; font-weight:600;">${countText}</span>
                            </div>
                            <h2 class="playlist-detail-title" style="font-size:22px; font-weight:800; color:#fff; margin:0 0 6px 0; word-break:break-word;">${safePlName}</h2>
                            <div class="playlist-detail-desc" style="font-size:13px; color:#64748b; word-break:break-word;">${safePlDesc}</div>
                        </div>
                        <div style="display:flex; gap:10px; flex-wrap:wrap;">
                            <button class="playlist-edit-btn" onclick="window.editPlaylist('${safePlId}')" style="display:flex; align-items:center; gap:8px; padding:9px 16px; border-radius:12px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:#fff; font-size:13px; font-weight:600; cursor:pointer; transition:all 0.2s;">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                                Chỉnh sửa
                            </button>
                            <button class="playlist-delete-btn" onclick="deletePlaylist('${safePlId}')" style="display:flex; align-items:center; gap:8px; padding:9px 16px; border-radius:12px; background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.25); color:#f87171; font-size:13px; font-weight:600; cursor:pointer; transition:all 0.2s;">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                                Xóa playlist
                            </button>
                        </div>
                    </div>
                    
                    <!-- Movies List Area -->
                    <div class="playlist-movies-area" style="background:#191c28; border:1px solid rgba(255,255,255,0.06); border-radius:16px; padding:20px 16px 12px; display:flex; flex-direction:column; align-items:center; flex:1; min-height:400px;">
                        ${count === 0 ? `
                            <div class="playlist-empty-icon-box" style="width:54px; height:54px; border-radius:14px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); display:flex; align-items:center; justify-content:center; color:#64748b; margin: 40px auto 16px;">
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                            </div>
                            <div class="playlist-empty-text" style="font-size:14px; color:#94a3b8; font-weight:500; margin-bottom:20px;">Danh sách phát này chưa có phim nào.</div>
                            <a href="/" style="padding:10px 24px; background:linear-gradient(135deg,#fcd576,#f59e0b); border-radius:12px; color:#1a1000; font-size:13px; font-weight:800; text-decoration:none; box-shadow:0 6px 20px rgba(252,213,118,0.35); transition:all 0.2s ease;">
                                Khám phá phim ngay
                            </a>
                        ` : `
                            <div class="movie-grid" style="padding:0; width:100%; flex:1;">
                                ${pagedMovies.map(m => renderMovieCard(m, 'playlist')).join('')}
                            </div>
                            ${renderMoviePagination('playlist_movies', curPage, totalPages, count)}
                        `}
                    </div>
                </div>
            `;
          } else {
            window._activePlaylistId = null; // invalid ID, reset
          }
        }

        const PL_PER_PAGE = _isMobileProfileView() ? 4 : 6;
        const totalPlPages = Math.max(1, Math.ceil(playlists.length / PL_PER_PAGE));
        let curPlPage = Math.min(Math.max(1, (window._movieTabPages && window._movieTabPages.playlists_list) || 1), totalPlPages);
        if (!window._movieTabPages) window._movieTabPages = {};
        window._movieTabPages.playlists_list = curPlPage;

        const pagedPlaylists = playlists.slice((curPlPage - 1) * PL_PER_PAGE, curPlPage * PL_PER_PAGE);
        const badgeText = totalPlPages > 1 ? `${curPlPage}/${totalPlPages} · ${playlists.length} mục` : `${playlists.length} mục`;

        const headerHtml = `
        <div class="panel-sub-header playlist-sub-header">
            <div class="panel-sub-header-left">
                <h3 class="panel-sub-title">Danh sách phát</h3>
                <span class="panel-sub-badge">${badgeText}</span>
            </div>
            <div class="playlist-header-actions">
                <button onclick="window.openCreatePlaylistModalStandalone()" class="playlist-btn-create">
                    + Tạo mới
                </button>
            </div>
        </div>
    `;

        if (!playlists.length) {
          return renderEmpty('Bạn chưa tạo danh sách phát nào', 'Tạo các danh sách phát riêng để lưu trữ và quản lý những bộ phim yêu thích theo phong cách của bạn.', 'playlists');
        }

        return `
        <div class="panel-card" style="min-height: 520px; display: flex; flex-direction: column;">
            ${headerHtml}
            <div class="playlists-grid">
                ${pagedPlaylists.map(pl => {
          const count = pl.movies ? pl.movies.length : 0;
          const firstMovie = (pl.movies && pl.movies.length > 0) ? pl.movies[0] : null;
          let poster = firstMovie ? (firstMovie.poster || firstMovie.thumb_url || firstMovie.poster_url || '') : '';
          if (poster && !poster.startsWith('http') && !poster.startsWith('/') && !poster.startsWith('data:')) poster = 'https://phimimg.com/' + poster.replace(/^\/+/, '');
          poster = poster ? _safeUrl(poster, '') : '';
          const safeId = String(pl.id || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
          const safeName = _escHtml(pl.name || 'Playlist cá nhân');
          const safeDesc = _escHtml(pl.desc || pl.description || 'Danh sách phát cá nhân');

          return `
                        <div class="playlist-grid-card group" onclick="window.openPlaylistDetail('${safeId}')">
                            <!-- Thumbnail Area -->
                            <div class="playlist-card-thumb-area">
                                ${poster ? `
                                    <img src="${poster}" class="playlist-card-thumb-img group-hover:scale-105" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">
                                    <div class="playlist-card-thumb-fallback" style="display:none;">
                                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="1.8"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                                    </div>
                                    <div class="playlist-card-thumb-overlay"></div>
                                ` : `
                                    <div class="playlist-card-empty-thumb">
                                        <div class="playlist-card-empty-icon">
                                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                                        </div>
                                        <span class="playlist-card-empty-label">Chưa có phim</span>
                                    </div>
                                `}
                                <!-- Count badge on top right -->
                                <div class="playlist-card-count-badge">
                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                                    ${count}
                                </div>
                            </div>
                            
                            <!-- Info Area -->
                            <div class="playlist-card-info">
                                <h4 class="playlist-card-title" title="${safeName}">${safeName}</h4>
                                <p class="playlist-card-desc">${safeDesc}</p>
                            </div>
                            
                            <!-- Footer Actions Area -->
                            <div class="playlist-card-footer">
                                <span class="playlist-card-pill">${count} phim</span>
                                <div class="playlist-card-actions">
                                    <button class="playlist-card-btn-edit" onclick="event.stopPropagation(); window.editPlaylist('${safeId}')" title="Đổi tên">
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                                    </button>
                                    <button class="playlist-card-btn-delete" onclick="event.stopPropagation(); deletePlaylist('${safeId}')" title="Xóa playlist">
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                                    </button>
                                </div>
                            </div>
                        </div>
                    `;
        }).join('')}
            </div>
            ${renderMoviePagination('playlists_list', curPlPage, totalPlPages, playlists.length)}
        </div>
    `;
      }

      function deletePlaylist(id) {
        if (typeof window.openDeletePlaylistModal === 'function') {
          window.openDeletePlaylistModal(id);
          return;
        }
        try {
          if (typeof playlistService !== 'undefined') {
            playlistService.delete(id);
          } else {
            let playlists = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]');
            playlists = playlists.filter(p => p.id !== id);
            localStorage.setItem('cinestream_playlists', JSON.stringify(playlists));
          }
          if (typeof showToast === 'function') showToast('Đã xóa danh sách phát', 'info');
          if (window._activePlaylistId === id) window._activePlaylistId = null;
          renderTab(currentTab || 'playlists');
        } catch (e) { }
      }

      window.deletePlaylist = deletePlaylist;

      window.editPlaylist = function (id) {
        if (typeof window.openEditPlaylistModal === 'function') {
          window.openEditPlaylistModal(id);
          return;
        }
        if (typeof showToast === 'function') {
          showToast('Trình chỉnh sửa danh sách phát đang tải, vui lòng thử lại.', 'info');
        }
      };

      window.openPlaylistDetail = function (id) {
        window._activePlaylistId = id;
        renderTab('watchlist');
      };
      window.closePlaylistDetail = function () {
        window._activePlaylistId = null;
        renderTab('watchlist');
      };

      function renderAchievements(u) {
        const subView = window._achieveSubView || 'badges';
        const lbTf = window._leaderboardTf || 'weekly';

        window.setAchieveSubView = function (view) {
          if (window._achieveSubView === view) return;
          window._achieveSubView = view;
          const panel = document.getElementById('tabPanel');
          if (panel) {
            panel.innerHTML = renderAchievements(currentUser);
          }
          if (view === 'leaderboard' && window.GamificationCore && typeof window.GamificationCore.fetchLeaderboard === 'function') {
            window.GamificationCore.fetchLeaderboard(window._leaderboardTf || 'weekly').then((data) => {
              if (window._achieveSubView === 'leaderboard' && data) {
                const p = document.getElementById('tabPanel');
                if (p) {
                  const prevScroll = window.scrollY;
                  p.innerHTML = renderAchievements(currentUser);
                  if (prevScroll > 0) {
                    requestAnimationFrame(() => {
                      window.scrollTo({ top: prevScroll, behavior: 'instant' });
                    });
                  }
                }
              }
            });
          }
        };

        window.setLeaderboardTf = function (tf) {
          if (window._leaderboardTf === tf) return;
          window._leaderboardTf = tf;
          if (window._movieTabPages) window._movieTabPages.ach_lb = 1;
          const panel = document.getElementById('tabPanel');
          const prevScroll = window.scrollY;
          if (panel) {
            panel.innerHTML = renderAchievements(currentUser);
            if (prevScroll > 0) {
              requestAnimationFrame(() => {
                window.scrollTo({ top: prevScroll, behavior: 'instant' });
              });
            }
          }
          if (window.GamificationCore && typeof window.GamificationCore.fetchLeaderboard === 'function') {
            window.GamificationCore.fetchLeaderboard(tf).then((data) => {
              if (window._achieveSubView === 'leaderboard' && window._leaderboardTf === tf && data) {
                const p = document.getElementById('tabPanel');
                if (p) {
                  const s = window.scrollY;
                  p.innerHTML = renderAchievements(currentUser);
                  if (s > 0) {
                    requestAnimationFrame(() => {
                      window.scrollTo({ top: s, behavior: 'instant' });
                    });
                  }
                }
              }
            });
          }
        };

        let badges = [];
        if (window.GamificationCore && typeof window.GamificationCore.getAchievementsList === 'function') {
          badges = window.GamificationCore.getAchievementsList();
        } else {
          let histCount = 0;
          try {
            histCount = JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]').length;
          } catch (e) { }
          badges = [
            { id: 'ach_profile', code: 'ACH-01', title: 'Tân Thủ Nhập Môn', desc: 'Đã hoàn tất thông tin cá nhân', xp: 30, xu: 5, badgeName: 'Tân Thủ', unlocked: true, progress: { current: 1, max: 1 }, icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="12" cy="10" r="3"/><path d="M7 21v-2a5 5 0 0 1 10 0v2"/></svg>` },
            { id: 'ach_watch_5', code: 'ACH-02', title: 'Người Xem Phim', desc: `Đã xem ${Math.min(histCount, 5)}/5 phim bất kỳ`, xp: 50, xu: 10, badgeName: 'Mọt Phim Tập Sự', unlocked: histCount >= 5, progress: { current: Math.min(histCount, 5), max: 5 }, icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="20" rx="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/></svg>` }
          ];
        }

        const unlockedBadges = badges.filter(b => b.unlocked);
        const unlockedCount = unlockedBadges.length;
        const totalCount = badges.length || 12;
        const completionPct = Math.round((unlockedCount / totalCount) * 100);

        let totalXP = (window.GamificationCore && typeof window.GamificationCore.getXP === 'function')
          ? window.GamificationCore.getXP()
          : unlockedBadges.reduce((sum, b) => sum + (b.xp || 0), 0);

        let lvlInfo = { level: 1, currentLvlXP: totalXP, nextLvlXP: 150, progressPct: 0, rankTitle: 'Tân Thủ APhim', rankTier: 'bronze' };
        if (window.GamificationCore && typeof window.GamificationCore.calculateLevel === 'function') {
          lvlInfo = window.GamificationCore.calculateLevel(totalXP);
        } else {
          const level = Math.floor(totalXP / 150) + 1;
          const currentLevelXP = totalXP % 150;
          lvlInfo = {
            level: level,
            currentLvlXP: currentLevelXP,
            nextLvlXP: 150,
            progressPct: Math.min(100, Math.round((currentLevelXP / 150) * 100)),
            rankTitle: level <= 5 ? 'Tân Thủ APhim' : (level <= 15 ? 'Người Khám Phá' : (level <= 30 ? 'Tín Đồ Điện Ảnh' : (level <= 50 ? 'Bậc Thầy Phim Ảnh' : 'Huyền Thoại VIP'))),
            rankTier: level >= 51 ? 'diamond' : (level >= 31 ? 'platinum' : (level >= 16 ? 'gold' : (level >= 6 ? 'silver' : 'bronze')))
          };
        }

        // Helper: 2026 live player name + flair + optional name color on leaderboard
        const renderLbIdentity = (entry, opts = {}) => {
          const safeName = _escHtml(entry && entry.name ? entry.name : 'Thành viên');
          const colorId = (entry && (entry.equippedColor || entry.equipped_color)) || '';
          const hasCustomColor = colorId && colorId !== 'color_default';
          const colorCls = hasCustomColor ? `ap-nc-${colorId} has-custom-name-color` : '';
          const flairHtml = (typeof window.renderUserFlairHtml === 'function')
            ? window.renderUserFlairHtml(entry && (entry.nameIcon || entry.name_icon), entry && entry.gender, { size: opts.flairSize || 'xs' })
            : '';
          return `<span class="hof26-name-wrap"><span class="hof26-name-txt ${colorCls}" title="${safeName}">${safeName}</span>${flairHtml}</span>`;
        };

        // ─── UNIFIED TOP CONTROL BAR (Zero Duplicate Headers!) ───
        const filter = window._achievementFilter || 'all';
        const segmentSwitcher = `
          <div class="ach26-segment" role="tablist">
            <button type="button" role="tab" aria-selected="${subView === 'badges'}" onclick="setAchieveSubView('badges')" class="ach26-seg-btn ${subView === 'badges' ? 'is-active' : ''}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="8.5" r="5.5"/>
                <path d="M8.2 13.8L7 21.5l5-2.5 5 2.5-1.2-7.7"/>
              </svg>
              <span>Danh hiệu thành tựu</span>
              <span class="ach26-seg-count">${unlockedCount}/${totalCount}</span>
            </button>
            <button type="button" role="tab" aria-selected="${subView === 'leaderboard'}" onclick="setAchieveSubView('leaderboard')" class="ach26-seg-btn ${subView === 'leaderboard' ? 'is-active is-lb' : ''}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
                <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
                <path d="M4 22h16"/>
                <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/>
                <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>
                <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
              </svg>
              <span>Bảng xếp hạng cao thủ</span>
            </button>
          </div>
        `;

        // ════════════════════════════════════════════════════════════
        // VIEW 1: BẢNG XẾP HẠNG CAO THỦ 2026 (HALL OF FAME)
        // ════════════════════════════════════════════════════════════
        if (subView === 'leaderboard') {
          let lbData = { top3: [], rest: [], myRank: 1, myEntry: null, all: [] };
          if (window.GamificationCore && typeof window.GamificationCore.getLeaderboardData === 'function') {
            lbData = window.GamificationCore.getLeaderboardData(lbTf);
          }

          const top1 = lbData.top3[0] || {};
          const top2 = lbData.top3[1] || {};
          const top3 = lbData.top3[2] || {};
          const maxXp = Math.max(1, Number(top1.xp) || 1);

          const isCurrentAdmin = u && (u.role === 'admin') && !lbData.myEntry;
          const nextAbove = (!isCurrentAdmin && lbData.myRank > 1 && Array.isArray(lbData.all))
            ? lbData.all[lbData.myRank - 2]
            : null;
          const xpGap = nextAbove ? Math.max(1, (Number(nextAbove.xp) || 0) - totalXP + 1) : 0;

          const tfLabelMap = { weekly: 'Tuần Này', monthly: 'Tháng Này', all: 'Mọi Thời Đại' };
          const prizeHtml = lbTf === 'weekly'
            ? `<span class="hof26-prize-chip is-coin">+100 Xu</span><span class="hof26-prize-chip is-vip">VIP 3 Ngày</span>`
            : (lbTf === 'monthly'
              ? `<span class="hof26-prize-chip is-coin">+300 Xu</span><span class="hof26-prize-chip is-vip">VIP 7 Ngày</span>`
              : `<span class="hof26-prize-chip is-legend">Vinh Danh Huyền Thoại</span>`);

          const renderPodiumCard = (player, rankNum) => {
            if (!player || !player.name) {
              return `
                <div class="hof26-podium-card is-rank-${rankNum} is-empty">
                  <div class="hof26-rank-pill is-r${rankNum}">#${rankNum}</div>
                  <div class="hof26-empty-slot">Đang chờ cao thủ</div>
                </div>
              `;
            }
            const roleTitle = rankNum === 1 ? 'QUÁN QUÂN' : (rankNum === 2 ? 'Á QUÂN' : 'QUÝ QUÂN');
            const avatarFallback = typeof getDefaultAnimeAvatar === 'function'
              ? getDefaultAnimeAvatar(player.id || player.name || ('Top' + rankNum), player.gender)
              : `/images/avatars/anime-boy-${rankNum}.webp`;
            const frameMap = {
              1: 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0e839cd79500e7b68e2bbbed54790c28.png',
              2: 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_98cf94e029ac79c5b377413d1a2bd82f.png',
              3: 'https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_fcb0de14da228879b455f1f1d3919749.png'
            };
            const pLevel = player.level || Math.floor((Number(player.xp) || 0) / 150) + 1;
            const rankIcon = rankNum === 1
              ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>`
              : `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="8" r="5.5"/><path d="M8.5 13.5 7 21l5-2.5L17 21l-1.5-7.5"/></svg>`;
            return `
              <div class="hof26-podium-card is-rank-${rankNum} ${player.isMe ? 'is-me' : ''}">
                <div class="hof26-card-topline"></div>
                <div class="hof26-rank-pill is-r${rankNum}">
                  ${rankIcon}
                  <span>#${rankNum} ${roleTitle}</span>
                </div>
                <div class="hof26-avatar-stage is-r${rankNum}">
                  <div class="hof26-avatar-ring is-r${rankNum}"></div>
                  <div class="hof26-avatar-core">
                    <img src="${_safeUrl(player.avatar, avatarFallback)}" alt="${_escHtml(player.name)}" loading="lazy" decoding="async" onerror="this.src='${avatarFallback}'">
                  </div>
                  <img class="hof26-avatar-frame" src="${frameMap[rankNum]}" alt="" loading="lazy" decoding="async">
                </div>
                <div class="hof26-podium-name">${renderLbIdentity(player, { flairSize: 'xs' })}</div>
                <div class="hof26-podium-lvl">Lv.${pLevel.toLocaleString()} · ${_escHtml(player.rank || 'Thành viên')}</div>
                <div class="hof26-podium-xp is-r${rankNum}">${(Number(player.xp) || 0).toLocaleString()} <small>XP</small></div>
                <div class="hof26-podium-stats">
                  <span class="hof26-mini-stat is-hours">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>
                    <span>${player.hours || 0}h</span>
                  </span>
                  <span class="hof26-stat-dot">·</span>
                  <span class="hof26-mini-stat is-streak">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c-.5 2.5-2.5 4.5-4 6-2 2-3 4.5-3 7.5a7 7 0 0014 0c0-3-1-5.5-3-7.5-1.5-1.5-3.5-3.5-4-6z"/></svg>
                    <span>${player.streak || 1}d</span>
                  </span>
                </div>
              </div>
            `;
          };

          return `
          <div class="panel-card achievements-panel-card ach26-shell">
            <div class="ach26-wrap">
              <!-- Unified Single Toolbar -->
              <div class="ach26-toolbar">
                ${segmentSwitcher}
                <div class="hof26-tf-group" role="tablist">
                  <button type="button" onclick="setLeaderboardTf('weekly')" class="hof26-tf-btn ${lbTf === 'weekly' ? 'is-active' : ''}">Tuần này</button>
                  <button type="button" onclick="setLeaderboardTf('monthly')" class="hof26-tf-btn ${lbTf === 'monthly' ? 'is-active' : ''}">Tháng này</button>
                  <button type="button" onclick="setLeaderboardTf('all')" class="hof26-tf-btn ${lbTf === 'all' ? 'is-active' : ''}">Mọi thời đại</button>
                </div>
              </div>

              <!-- Compact Season Reward Strip -->
              <div class="hof26-prize-bar">
                <div class="hof26-prize-left">
                  <span class="hof26-live-dot"></span>
                  <span class="hof26-prize-title">Bảng vàng ${tfLabelMap[lbTf] || 'Tuần Này'}</span>
                </div>
                <div class="hof26-prize-right">
                  <span class="hof26-prize-lbl">Thưởng Quán Quân:</span>
                  ${prizeHtml}
                </div>
              </div>

              <!-- Architectural 3-Column Olympic Podium (#2 | #1 | #3) -->
              <div class="hof26-podium">
                ${renderPodiumCard(top2, 2)}
                ${renderPodiumCard(top1, 1)}
                ${renderPodiumCard(top3, 3)}
              </div>

              <!-- Modern Hairline Contenders Table (#4 - #10) -->
              ${lbData.rest && lbData.rest.length ? `
                <div class="hof26-table">
                  <div class="hof26-table-head">
                    <span>Hạng &amp; Cao thủ</span>
                    <span class="hof26-th-bar">Tỷ lệ so với #1</span>
                    <span class="hof26-th-right">Điểm XP</span>
                  </div>
                  ${(function () {
                    const restAll = Array.isArray(lbData.rest) ? lbData.rest : [];
                    const isMobLb = _isMobileProfileView();
                    const lbPerPage = isMobLb ? 3 : Math.max(1, restAll.length);
                    const totalLbPages = Math.max(1, Math.ceil(restAll.length / lbPerPage));
                    window._movieTabPages = window._movieTabPages || {};
                    const curLbPage = Math.min(Math.max(1, window._movieTabPages.ach_lb || 1), totalLbPages);
                    window._movieTabPages.ach_lb = curLbPage;
                    const slicedRest = isMobLb ? restAll.slice((curLbPage - 1) * lbPerPage, curLbPage * lbPerPage) : restAll;
                    const rowsHtml = slicedRest.map(item => {
                      const relPct = Math.max(4, Math.min(100, Math.round(((Number(item.xp) || 0) / maxXp) * 100)));
                      const iLvl = item.level || Math.floor((Number(item.xp) || 0) / 150) + 1;
                      const fb = typeof getDefaultAnimeAvatar === 'function'
                        ? getDefaultAnimeAvatar(item.id || item.name || 'Member', item.gender)
                        : '/images/avatars/anime-girl-1.webp';
                      return `
                        <div class="hof26-row ${item.isMe ? 'is-me' : ''}">
                          <div class="hof26-row-left">
                            <span class="hof26-pos ${item.position <= 5 ? 'is-top5' : ''}">#${item.position}</span>
                            <img class="hof26-row-avatar" src="${_safeUrl(item.avatar, fb)}" alt="${_escHtml(item.name || '')}" loading="lazy" decoding="async" onerror="this.src='${fb}'">
                            <div class="hof26-row-info">
                              <div class="hof26-row-name-line">
                                ${renderLbIdentity(item, { flairSize: 'xs' })}
                                ${item.isMe ? '<span class="hof26-me-tag">BẠN</span>' : ''}
                              </div>
                              <div class="hof26-row-sub">
                                <span>Lv.${iLvl.toLocaleString()}</span>
                                <span class="hof26-dot">·</span>
                                <span class="hof26-row-rank-txt">${_escHtml(item.rank || 'Thành viên')}</span>
                                <span class="hof26-dot">·</span>
                                <span class="hof26-row-streak">🔥 ${item.streak || 1}d</span>
                              </div>
                            </div>
                          </div>
                          <div class="hof26-row-bar-col">
                            <div class="hof26-rel-track"><div class="hof26-rel-fill" style="width:${relPct}%;"></div></div>
                          </div>
                          <div class="hof26-row-right">
                            <div class="hof26-row-xp">${(Number(item.xp) || 0).toLocaleString()} <small>XP</small></div>
                            <div class="hof26-row-hours">${item.hours || 0} giờ xem</div>
                          </div>
                        </div>
                      `;
                    }).join('');
                    return rowsHtml + (isMobLb && totalLbPages > 1 ? renderMoviePagination('ach_lb', curLbPage, totalLbPages, restAll.length) : '');
                  })()}
                </div>
              ` : ''}

              <!-- Sticky User Position HUD -->
              <div class="hof26-my-hud">
                <div class="hof26-hud-left">
                  <div class="hof26-hud-badge ${isCurrentAdmin ? 'is-admin' : ''}">
                    ${isCurrentAdmin
                      ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>`
                      : `#${lbData.myRank}`}
                  </div>
                  <div class="hof26-hud-copy">
                    <div class="hof26-hud-title">
                      ${isCurrentAdmin
                        ? `Quản trị viên · <strong>${totalXP.toLocaleString()} XP</strong>`
                        : `Vị trí của bạn: <strong>Hạng #${lbData.myRank}</strong>`}
                    </div>
                    <div class="hof26-hud-sub">
                      ${isCurrentAdmin
                        ? `Bảng xếp hạng cộng đồng chỉ vinh danh thành viên thường.`
                        : (xpGap > 0
                          ? `Đang có <strong>${totalXP.toLocaleString()} XP</strong> · Cần thêm <strong>${xpGap.toLocaleString()} XP</strong> để vượt hạng #${lbData.myRank - 1}`
                          : `Đang có <strong>${totalXP.toLocaleString()} XP</strong> · Phong độ dẫn đầu bảng xếp hạng!`)}
                    </div>
                  </div>
                </div>
                <button type="button" onclick="openGamificationModal('missions')" class="hof26-hud-cta">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                  <span>Kiếm thêm XP</span>
                </button>
              </div>
            </div>
          </div>
          `;
        }

        // ════════════════════════════════════════════════════════════
        // VIEW 2: 12 DANH HIỆU THÀNH TỰU 2026 (TROPHY COLLECTIBLES)
        // ════════════════════════════════════════════════════════════
        let visibleBadges = badges.filter(b => {
          if (filter === 'unlocked') return b.unlocked;
          if (filter === 'locked') return !b.unlocked;
          return true;
        });

        if (filter === 'all') {
          visibleBadges = [...visibleBadges].sort((a, b) => (b.unlocked ? 1 : 0) - (a.unlocked ? 1 : 0));
        }

        window.setAchievementFilter = function (f) {
          if (window._achievementFilter === f) return;
          window._achievementFilter = f;
          if (window._movieTabPages) window._movieTabPages.ach_badges = 1;
          const panel = document.getElementById('tabPanel');
          const prevScroll = window.scrollY;
          if (panel) {
            panel.innerHTML = renderAchievements(currentUser);
            if (prevScroll > 0) {
              requestAnimationFrame(() => {
                window.scrollTo({ top: prevScroll, behavior: 'instant' });
              });
            }
          }
        };

        const ACH26_META = {
          ach_profile:     { accent: 'emerald', tier: 'Phổ thông' },
          ach_watch_5:     { accent: 'sky',     tier: 'Phổ thông' },
          ach_watch_30:    { accent: 'indigo',  tier: 'Hiếm' },
          ach_watch_100:   { accent: 'amber',   tier: 'Huyền thoại' },
          ach_fav_10:      { accent: 'rose',    tier: 'Phổ thông' },
          ach_fav_50:      { accent: 'fuchsia', tier: 'Sử thi' },
          ach_comment_10:  { accent: 'teal',    tier: 'Hiếm' },
          ach_night_owl:   { accent: 'violet',  tier: 'Hiếm' },
          ach_marathon:    { accent: 'orange',  tier: 'Sử thi' },
          ach_style_5:     { accent: 'cyan',    tier: 'Sử thi' },
          ach_vip:         { accent: 'gold',    tier: 'Huyền thoại' },
          ach_millionaire: { accent: 'jade',    tier: 'Huyền thoại' }
        };

        // SVG progress ring geometry (r = 26 -> circumference = 163.36)
        const ringCirc = 163.36;
        const ringOffset = ringCirc - (ringCirc * Math.max(4, Math.min(100, lvlInfo.progressPct || 0))) / 100;
        const compactLvl = lvlInfo.level >= 1000 ? `${lvlInfo.level.toLocaleString()}` : `${lvlInfo.level}`;

        return `
        <div class="panel-card achievements-panel-card ach26-shell">
          <div class="ach26-wrap">
            <!-- Unified Single Toolbar (Switcher + Inline Filter Chips) -->
            <div class="ach26-toolbar">
              ${segmentSwitcher}
              <div class="ach26-filter-group">
                <button type="button" onclick="setAchievementFilter('all')" class="ach26-filter-pill ${filter === 'all' ? 'is-active' : ''}">
                  <span>Tất cả</span><span class="ach26-fp-num">${totalCount}</span>
                </button>
                <button type="button" onclick="setAchievementFilter('unlocked')" class="ach26-filter-pill ${filter === 'unlocked' ? 'is-active' : ''}">
                  <span>Đã mở</span><span class="ach26-fp-num">${unlockedCount}</span>
                </button>
                <button type="button" onclick="setAchievementFilter('locked')" class="ach26-filter-pill ${filter === 'locked' ? 'is-active' : ''}">
                  <span>Chưa mở</span><span class="ach26-fp-num">${totalCount - unlockedCount}</span>
                </button>
              </div>
            </div>

            <!-- Unified Rank Mastery Banner (Replaces Old Hero + 3 Redundant Stat Cards) -->
            <div class="ach26-hero">
              <div class="ach26-hero-identity">
                <div class="ach26-ring-wrap">
                  <svg class="ach26-ring-svg" viewBox="0 0 60 60" aria-hidden="true">
                    <circle class="ach26-ring-bg" cx="30" cy="30" r="26" />
                    <circle class="ach26-ring-fg" cx="30" cy="30" r="26" stroke-dasharray="${ringCirc}" stroke-dashoffset="${ringOffset.toFixed(1)}" />
                  </svg>
                  <div class="ach26-ring-center">
                    <span class="ach26-ring-lbl">LV</span>
                    <span class="ach26-ring-num">${compactLvl}</span>
                  </div>
                </div>
                <div class="ach26-rank-meta">
                  <div class="ach26-rank-top">
                    <span class="ach26-rank-title">${_escHtml(lvlInfo.rankTitle || 'Thành viên APhim')}</span>
                    <span class="ach26-tier-pill is-${lvlInfo.rankTier || 'bronze'}">${lvlInfo.rankIcon || '★'} Bậc ${lvlInfo.level.toLocaleString()}</span>
                  </div>
                  <div class="ach26-rank-sub">Đã chinh phục <strong>${unlockedCount}/${totalCount}</strong> danh hiệu (${completionPct}%) · <strong>${totalXP.toLocaleString()} XP</strong> tích lũy</div>
                </div>
              </div>

              <div class="ach26-hero-telemetry">
                <div class="ach26-kpi-strip">
                  <div class="ach26-kpi-item">
                    <span class="ach26-kpi-lbl">Thành tựu</span>
                    <span class="ach26-kpi-val">${unlockedCount}<small>/${totalCount}</small></span>
                  </div>
                  <div class="ach26-kpi-div"></div>
                  <div class="ach26-kpi-item">
                    <span class="ach26-kpi-lbl">Cấp hiện tại</span>
                    <span class="ach26-kpi-val is-gold">Lv.${lvlInfo.level.toLocaleString()}</span>
                  </div>
                  <div class="ach26-kpi-div"></div>
                  <div class="ach26-kpi-item">
                    <span class="ach26-kpi-lbl">Tổng XP</span>
                    <span class="ach26-kpi-val is-emerald">${totalXP.toLocaleString()}</span>
                  </div>
                </div>
                <div class="ach26-xp-bar-wrap">
                  <div class="ach26-xp-bar-meta">
                    <span>Tiến độ lên Cấp ${(lvlInfo.level + 1).toLocaleString()}</span>
                    <span class="ach26-xp-bar-nums"><strong>${lvlInfo.currentLvlXP}</strong> / ${lvlInfo.nextLvlXP} XP (${lvlInfo.progressPct}%)</span>
                  </div>
                  <div class="ach26-xp-track">
                    <div class="ach26-xp-fill" style="width:${Math.max(3, lvlInfo.progressPct)}%;"></div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 12 Collectible Achievement Cards Grid (Mobile paginated 4/page for consistent height!) -->
            ${(function () {
              const isMobAch = _isMobileProfileView();
              const achPerPage = isMobAch ? 3 : Math.max(1, visibleBadges.length);
              const totalAchPages = Math.max(1, Math.ceil(visibleBadges.length / achPerPage));
              window._movieTabPages = window._movieTabPages || {};
              const curAchPage = Math.min(Math.max(1, window._movieTabPages.ach_badges || 1), totalAchPages);
              window._movieTabPages.ach_badges = curAchPage;
              const pagedBadges = isMobAch ? visibleBadges.slice((curAchPage - 1) * achPerPage, curAchPage * achPerPage) : visibleBadges;
              const gridBody = pagedBadges.length === 0 ? `
                <div class="ach26-empty">
                  <div class="ach26-empty-icon">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>
                  </div>
                  <div class="ach26-empty-title">Chưa có thành tựu nào trong mục này</div>
                  <div class="ach26-empty-sub">Xem phim, điểm danh hằng ngày và hoàn thành nhiệm vụ để mở khóa huy hiệu mới!</div>
                </div>
              ` : pagedBadges.map(b => {
                const meta = ACH26_META[b.id] || { accent: 'indigo', tier: 'Phổ thông' };
                const curP = b.progress ? Number(b.progress.current || 0) : (b.unlocked ? 1 : 0);
                const maxP = b.progress ? Math.max(1, Number(b.progress.max || 1)) : 1;
                const pct = b.unlocked ? 100 : Math.min(100, Math.round((curP / maxP) * 100));
                const progressLabel = b.unlocked
                  ? 'Đã hoàn thành'
                  : (maxP > 1 ? `${curP.toLocaleString()} / ${maxP.toLocaleString()}` : 'Chưa đạt mốc');

                return `
                  <article class="ach26-card ${b.unlocked ? 'is-unlocked' : 'is-locked'} accent-${meta.accent}">
                    <div class="ach26-card-head">
                      <div class="ach26-emblem accent-${meta.accent}">
                        ${b.icon}
                      </div>
                      <div class="ach26-card-title-wrap">
                        <div class="ach26-title-row">
                          <h4 class="ach26-card-title" title="${_escHtml(b.title)}">${_escHtml(b.title)}</h4>
                          <span class="ach26-status ${b.unlocked ? 'is-done' : 'is-pending'}">
                            ${b.unlocked ? '✓ Đã mở' : 'Chưa mở'}
                          </span>
                        </div>
                        <p class="ach26-card-desc">${_escHtml(b.desc)}</p>
                      </div>
                    </div>

                    <div class="ach26-card-prog">
                      <div class="ach26-prog-meta">
                        <span class="ach26-tier-tag">${meta.tier}</span>
                        <span class="ach26-prog-val ${b.unlocked ? 'is-done' : ''}">${progressLabel}</span>
                      </div>
                      <div class="ach26-prog-track">
                        <div class="ach26-prog-fill" style="width:${pct}%;"></div>
                      </div>
                    </div>

                    <div class="ach26-card-footer">
                      <div class="ach26-reward-chips">
                        <span class="ach26-chip-xp">+${b.xp} XP</span>
                        ${b.xu ? `<span class="ach26-chip-xu">+${b.xu} Xu</span>` : ''}
                      </div>
                      ${b.badgeName ? `<span class="ach26-chip-title" title="Danh hiệu: ${_escHtml(b.badgeName)}">${_escHtml(b.badgeName)}</span>` : ''}
                    </div>
                  </article>
                `;
              }).join('');
              const pagerHtml = (isMobAch && totalAchPages > 1)
                ? renderMoviePagination('ach_badges', curAchPage, totalAchPages, visibleBadges.length)
                : '';
              return `<div class="ach26-grid">${gridBody}</div>${pagerHtml}`;
            })()}
          </div>
        </div>
        `;
      }

      // ─── SETTINGS TAB RENDERER ───
      function renderSettings() {
        const isAutoplay = localStorage.getItem('ap_setting_autoplay') !== 'false';
        const isAutonext = localStorage.getItem('ap_setting_autonext') !== 'false';
        const isTheater = localStorage.getItem('ap_setting_theater') === 'true';
        const isNotif = localStorage.getItem('ap_setting_notif') !== 'false';
        const qual = localStorage.getItem('ap_setting_quality') || 'auto';

        const qualities = [
          { key: 'auto', label: 'Tự động' },
          { key: '360p', label: '360P' },
          { key: '480p', label: '480P' },
          { key: '720p', label: '720P' },
          { key: '1080p', label: '1080P' }
        ];

        return `
        <div class="panel-card settings-panel-wrap">
            <!-- Card 1: Main Toggles Group -->
            <div class="settings-card">
                <!-- Row 1: Tự động phát -->
                <div class="settings-row">
                    <div class="settings-row-text">
                        <div class="setting-item-title">Tự động phát</div>
                        <div class="setting-item-desc">Tự động phát phim khi mở trang xem.</div>
                    </div>
                    <label class="settings-switch-label">
                        <input type="checkbox" class="sr-only" ${isAutoplay ? 'checked' : ''} onchange="toggleSettingSwitch(this, 'ap_setting_autoplay')">
                        <div class="setting-toggle-track" style="width: 48px; height: 26px; border-radius: 13px; background: ${isAutoplay ? '#22c55e' : '#4b5563'}; position: relative; display: inline-block; transition: background .25s ease;">
                            <span class="setting-toggle-knob" style="width: 20px; height: 20px; border-radius: 50%; background: #ffffff; position: absolute; top: 3px; left: 3px; transform: ${isAutoplay ? 'translateX(22px)' : 'translateX(0)'}; box-shadow: 0 2px 6px rgba(0,0,0,0.35); display: block; transition: transform .25s ease;"></span>
                        </div>
                    </label>
                </div>

                <!-- Row 2: Tự động chuyển tập -->
                <div class="settings-row">
                    <div class="settings-row-text">
                        <div class="setting-item-title">Tự động chuyển tập</div>
                        <div class="setting-item-desc">Chuyển sang tập tiếp theo khi kết thúc.</div>
                    </div>
                    <label class="settings-switch-label">
                        <input type="checkbox" class="sr-only" ${isAutonext ? 'checked' : ''} onchange="toggleSettingSwitch(this, 'ap_setting_autonext')">
                        <div class="setting-toggle-track" style="width: 48px; height: 26px; border-radius: 13px; background: ${isAutonext ? '#22c55e' : '#4b5563'}; position: relative; display: inline-block; transition: background .25s ease;">
                            <span class="setting-toggle-knob" style="width: 20px; height: 20px; border-radius: 50%; background: #ffffff; position: absolute; top: 3px; left: 3px; transform: ${isAutonext ? 'translateX(22px)' : 'translateX(0)'}; box-shadow: 0 2px 6px rgba(0,0,0,0.35); display: block; transition: transform .25s ease;"></span>
                        </div>
                    </label>
                </div>

                <!-- Row 3: Chế độ rạp phim -->
                <div class="settings-row">
                    <div class="settings-row-text">
                        <div class="setting-item-title">Chế độ rạp phim</div>
                        <div class="setting-item-desc">Mặc định bật chế độ rạp khi xem phim.</div>
                    </div>
                    <label class="settings-switch-label">
                        <input type="checkbox" class="sr-only" ${isTheater ? 'checked' : ''} onchange="toggleSettingSwitch(this, 'ap_setting_theater')">
                        <div class="setting-toggle-track" style="width: 48px; height: 26px; border-radius: 13px; background: ${isTheater ? '#22c55e' : '#4b5563'}; position: relative; display: inline-block; transition: background .25s ease;">
                            <span class="setting-toggle-knob" style="width: 20px; height: 20px; border-radius: 50%; background: #ffffff; position: absolute; top: 3px; left: 3px; transform: ${isTheater ? 'translateX(22px)' : 'translateX(0)'}; box-shadow: 0 2px 6px rgba(0,0,0,0.35); display: block; transition: transform .25s ease;"></span>
                        </div>
                    </label>
                </div>

                <!-- Row 4: Thông báo phim mới -->
                <div class="settings-row is-last">
                    <div class="settings-row-text">
                        <div class="setting-item-title">Thông báo phim mới</div>
                        <div class="setting-item-desc">Nhận thông báo khi phim yêu thích có tập mới.</div>
                    </div>
                    <label class="settings-switch-label">
                        <input type="checkbox" class="sr-only" ${isNotif ? 'checked' : ''} onchange="toggleSettingSwitch(this, 'ap_setting_notif')">
                        <div class="setting-toggle-track" style="width: 48px; height: 26px; border-radius: 13px; background: ${isNotif ? '#22c55e' : '#4b5563'}; position: relative; display: inline-block; transition: background .25s ease;">
                            <span class="setting-toggle-knob" style="width: 20px; height: 20px; border-radius: 50%; background: #ffffff; position: absolute; top: 3px; left: 3px; transform: ${isNotif ? 'translateX(22px)' : 'translateX(0)'}; box-shadow: 0 2px 6px rgba(0,0,0,0.35); display: block; transition: transform .25s ease;"></span>
                        </div>
                    </label>
                </div>
            </div>

            <!-- Card 2: Quality Preference Group -->
            <div class="settings-card settings-quality-card">
                <div class="setting-item-title" style="font-size: 16.5px; font-weight: 800; letter-spacing: -0.01em;">Chất lượng mặc định</div>
                <div class="setting-item-desc" style="margin-bottom: 18px;">Chọn chất lượng video ưu tiên khi phát phim.</div>
                <div class="settings-quality-grid">
                    ${qualities.map(q => {
          const isActive = qual === q.key;
          return `
                            <button type="button" onclick="setQuality('${q.key}')"
                                    class="quality-option-btn ${isActive ? 'active' : ''}">
                                ${q.label}
                            </button>
                        `;
        }).join('')}
                </div>
            </div>

            <!-- Card 3: Mobile Account Logout (Visible on <= 1023px where sidebar is hidden) -->
            <div class="settings-card settings-mobile-logout-card">
                <div class="settings-row is-last">
                    <div class="settings-row-text">
                        <div class="setting-item-title">Phiên đăng nhập</div>
                        <div class="setting-item-desc">Đăng xuất tài khoản khỏi thiết bị này một cách an toàn.</div>
                    </div>
                    <button type="button" onclick="doLogout()" class="settings-logout-btn">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
                        <span>Đăng xuất</span>
                    </button>
                </div>
            </div>
        </div>
    `;
      }

      // ─── NOTIFICATIONS SUITE (LINEAR × STRIPE UNIFIED INBOX — ZERO-JITTER) ───
      let activeProfileNotifFilter = 'all';
      let profileNotifSearchQuery = '';
      let profileNotifCurrentPage = 1;
      const PROFILE_NOTIFS_PER_PAGE = 8;
      let _pncSelfDispatch = false;
      let _pncLastRenderSig = '';
      let _pncLastFetchTs = 0;
      let _pncLastVisSyncTs = 0;
      let _pncInitialFetchDone = false;
      let _pncAuthReadyWaited = false;
      let _pncPendingForceFetch = false;

      function _pncGetRecentReadOps() {
        const ops = (window._apRecentNotifReadOps = window._apRecentNotifReadOps || {});
        const nowTs = Date.now();
        Object.keys(ops).forEach(k => {
          if (!ops[k] || (nowTs - ops[k].ts) > 12000) delete ops[k];
        });
        return ops;
      }

      function _pncRecordReadOp(id, readBool) {
        const sid = String(id || '');
        if (!sid) return;
        const ops = _pncGetRecentReadOps();
        ops[sid] = { read: Boolean(readBool), ts: Date.now() };
      }

      function _pncGetCurrentUid() {
        const u = currentUser || getUser() || {};
        return u._id || u.id || '';
      }

      function _pncGetDeletedKey(uid) {
        return uid ? `ap_deleted_notifs_${uid}` : 'ap_deleted_notifs';
      }

      function _pncGetDeletedIdSet(uid) {
        const key = _pncGetDeletedKey(uid);
        try {
          let raw = localStorage.getItem(key);
          if (raw === null && uid) {
            raw = localStorage.getItem('ap_deleted_notifs');
          }
          const parsed = JSON.parse(raw || '[]');
          if (Array.isArray(parsed)) return new Set(parsed.map(String).filter(Boolean));
        } catch (e) { }
        return new Set();
      }

      async function _pncWaitAuthReady(timeoutMs = 2500) {
        if (_pncAuthReadyWaited) return;
        _pncAuthReadyWaited = true;
        try {
          if (window.authService && window.authService.whenReady && typeof window.authService.whenReady.then === 'function') {
            await Promise.race([
              window.authService.whenReady.catch(() => { }),
              new Promise(resolve => setTimeout(resolve, timeoutMs))
            ]);
          }
        } catch (e) { }
      }

      async function _pncResolveToken(allowRefresh = true) {
        let token = '';
        try {
          if (window.authService && typeof window.authService.getToken === 'function') {
            token = window.authService.getToken() || '';
          }
        } catch (e) { }
        if (!token) {
          try { token = localStorage.getItem('cinestream_token') || ''; } catch (e) { }
        }
        if (!token && allowRefresh) {
          let hasRefresh = false;
          try {
            hasRefresh = Boolean(
              (window.authService && typeof window.authService.getRefreshToken === 'function' && window.authService.getRefreshToken()) ||
              localStorage.getItem('cinestream_refresh_token')
            );
          } catch (e) { }
          if (hasRefresh && window.authService && typeof window.authService.refreshToken === 'function') {
            try {
              const refreshed = await window.authService.refreshToken('');
              if (refreshed) {
                token = (typeof window.authService.getToken === 'function' ? window.authService.getToken() : '') || localStorage.getItem('cinestream_token') || '';
              }
            } catch (e) { }
          }
        }
        return token;
      }

      function _sortProfileNotifs(list) {
        if (!Array.isArray(list)) return [];
        return list.slice().sort((a, b) => {
          const pinDiff = (b && b.is_pinned ? 1 : 0) - (a && a.is_pinned ? 1 : 0);
          if (pinDiff !== 0) return pinDiff;
          const ta = new Date((a && (a.createdAt || a.created_at || a.date)) || 0).getTime() || 0;
          const tb = new Date((b && (b.createdAt || b.created_at || b.date)) || 0).getTime() || 0;
          return tb - ta;
        });
      }

      function _pncComputeRenderSig(notifs, filter, search, page, isMobile, isInitialLoading) {
        const parts = [
          String(filter || 'all'),
          String(search || ''),
          String(page || 1),
          isMobile ? 'm' : 'd',
          isInitialLoading ? 'L' : 'R',
          String(notifs.length)
        ];
        for (let i = 0; i < notifs.length; i++) {
          const n = notifs[i];
          if (!n) continue;
          parts.push(
            `${n.id || n._id || ''}|${(n.read || n.isRead) ? 1 : 0}|${n.is_pinned ? 1 : 0}|${n.type || ''}|${n.title || ''}|${n.content || n.message || ''}|${n.detail || ''}|${n.amount != null ? n.amount : ''}|${n.badge_label || ''}|${n.cta_label || ''}|${n.link || ''}|${n.createdAt || n.created_at || n.date || ''}`
          );
        }
        return parts.join('\x1f');
      }

      function getStoredProfileNotifications() {
        let notifs = [];
        const u = currentUser || getUser() || {};
        const uid = u._id || u.id;

        try {
          const rawUserNotifs = uid ? localStorage.getItem(`ap_notifs_${uid}`) : null;
          if (rawUserNotifs !== null) {
            notifs = JSON.parse(rawUserNotifs || '[]');
          } else {
            notifs = JSON.parse(localStorage.getItem('cinestream_notifications') || '[]');
          }
          if ((!notifs || !notifs.length) && rawUserNotifs === null && u && Array.isArray(u.notifications) && u.notifications.length) {
            notifs = u.notifications;
          }
        } catch (e) { }

        if (Array.isArray(notifs)) {
          const cleanNotifs = notifs.filter(n => {
            if (!n) return false;
            const id = String(n.id || n._id || '');
            if (id === '1' || id === '2' || id === '3') return false;
            const text = `${n.title || ''} ${n.content || ''} ${n.message || ''}`;
            if (text.includes('Chào mừng bạn gia nhập APhim Super VIP') && !n.createdAt) return false;
            return true;
          });
          if (cleanNotifs.length !== notifs.length) {
            try {
              const cleanJson = JSON.stringify(cleanNotifs);
              localStorage.setItem('cinestream_notifications', cleanJson);
              if (uid) localStorage.setItem(`ap_notifs_${uid}`, cleanJson);
            } catch (e) { }
            return _sortProfileNotifs(cleanNotifs);
          }
          return _sortProfileNotifs(notifs);
        }
        return [];
      }

      let _profileNotifFetching = false;
      async function fetchProfileNotificationsFromServer(force = false) {
        if (_profileNotifFetching) {
          if (force) _pncPendingForceFetch = true;
          return;
        }
        const nowReq = Date.now();
        if (!force && _pncLastFetchTs > 0 && (nowReq - _pncLastFetchTs) < 4000) return;

        _profileNotifFetching = true;
        let fetchedOk = false;

        try {
          await _pncWaitAuthReady(2500);

          const u = currentUser || getUser() || {};
          const uid = u._id || u.id;
          let token = await _pncResolveToken(true);
          if (!token) {
            _pncLastFetchTs = 0;
            return;
          }

          const buildUrl = () => (force ? `/api/notifications?_t=${Date.now()}` : '/api/notifications');
          const doFetch = (bearer) => fetch(buildUrl(), {
            headers: {
              'Authorization': 'Bearer ' + bearer,
              'Content-Type': 'application/json'
            },
            cache: 'no-store'
          });

          let res = await doFetch(token);

          // On 401, refresh token via authService mutex and retry exactly once
          if (res.status === 401 && window.authService && typeof window.authService.refreshToken === 'function') {
            try {
              const refreshed = await window.authService.refreshToken(token);
              if (refreshed) {
                const freshToken = await _pncResolveToken(false);
                if (freshToken) {
                  token = freshToken;
                  res = await doFetch(freshToken);
                }
              }
            } catch (e) { }
          }

          if (!res.ok) {
            _pncLastFetchTs = 0;
            return;
          }

          const data = await res.json();
          if (data && data.success && Array.isArray(data.data)) {
            fetchedOk = true;
            _pncLastFetchTs = Date.now();

            const deletedIds = _pncGetDeletedIdSet(uid);
            const recentOps = _pncGetRecentReadOps();
            const existingCached = getStoredProfileNotifications();

            const mappedServer = data.data
              .filter(n => {
                const k = String((n && (n.id || n._id)) || '');
                return k && !deletedIds.has(k);
              })
              .map(n => {
                const copy = { ...n };
                const k = String(copy.id || copy._id || '');
                if (recentOps[k]) {
                  copy.read = Boolean(recentOps[k].read);
                  copy.isRead = Boolean(recentOps[k].read);
                } else {
                  const isReadBool = Boolean(copy.read || copy.isRead);
                  copy.read = isReadBool;
                  copy.isRead = isReadBool;
                }
                return copy;
              });

            // Preserve cached Admin broadcasts (ann_*) if server reports temporary MongoDB degradation
            let finalList = mappedServer;
            if (data.broadcastsDegraded === true && existingCached.length > 0) {
              const seenIds = new Set(mappedServer.map(n => String(n.id || n._id || '')));
              const preserved = existingCached.filter(n => {
                const k = String((n && (n.id || n._id)) || '');
                if (!k || seenIds.has(k) || deletedIds.has(k)) return false;
                return Boolean(n.is_broadcast || k.startsWith('ann_'));
              });
              if (preserved.length > 0) {
                finalList = mappedServer.concat(preserved);
              }
            }

            const serverNotifs = _sortProfileNotifs(finalList);
            const nextJson = JSON.stringify(serverNotifs);
            const prevUserJson = uid ? localStorage.getItem(`ap_notifs_${uid}`) : null;
            const prevGlobalJson = localStorage.getItem('cinestream_notifications');
            const storageChanged = (uid ? prevUserJson !== nextJson : false) || (prevGlobalJson !== nextJson);

            if (storageChanged) {
              try {
                if (uid) localStorage.setItem(`ap_notifs_${uid}`, nextJson);
                localStorage.setItem('cinestream_notifications', nextJson);
              } catch (e) { }
            }

            _pncInitialFetchDone = true;
            updateProfileNotifBadge();
            if (typeof currentTab !== 'undefined' && currentTab === 'notifications') {
              syncProfileNotifPanelIfNeeded(false);
            }
            if (storageChanged) {
              try {
                _pncSelfDispatch = true;
                window.dispatchEvent(new CustomEvent('ap:notifications-updated', { detail: { source: 'profile', items: serverNotifs } }));
              } catch (e) { } finally {
                _pncSelfDispatch = false;
              }
            }
          } else {
            _pncLastFetchTs = 0;
          }
        } catch (err) {
          _pncLastFetchTs = 0;
          console.warn('[Profile] Fetch notifications from server failed:', err);
        } finally {
          if (!fetchedOk) _pncLastFetchTs = 0;
          _pncInitialFetchDone = true;
          _profileNotifFetching = false;
          if (typeof currentTab !== 'undefined' && currentTab === 'notifications') {
            syncProfileNotifPanelIfNeeded(false);
          }
          if (_pncPendingForceFetch) {
            _pncPendingForceFetch = false;
            setTimeout(() => { fetchProfileNotificationsFromServer(true); }, 0);
          }
        }
      }
      window.fetchProfileNotificationsFromServer = fetchProfileNotificationsFromServer;

      function saveStoredProfileNotifications(notifs) {
        const u = currentUser || getUser() || {};
        const uid = u._id || u.id;
        try {
          const serialized = JSON.stringify(notifs);
          localStorage.setItem('cinestream_notifications', serialized);
          if (uid) localStorage.setItem(`ap_notifs_${uid}`, serialized);
        } catch (e) { }
        updateProfileNotifBadge();
        try {
          _pncSelfDispatch = true;
          window.dispatchEvent(new CustomEvent('ap:notifications-updated', { detail: { source: 'profile', items: notifs } }));
        } catch (e) { } finally {
          _pncSelfDispatch = false;
        }
      }

      function syncProfileNotifPanelIfNeeded(forceRender = false) {
        if (typeof currentTab === 'undefined' || currentTab !== 'notifications') return false;
        const panel = document.getElementById('tabPanel');
        if (!panel) return false;
        const activeEl = document.activeElement;
        if (!forceRender && activeEl && activeEl.id === 'notifSearchInput') return false;
        return mountProfileNotificationsPanel(panel, forceRender);
      }

      // Live re-render ONLY when underlying notification signature actually changes (0 jitter!)
      if (!window._pncListenerAttached) {
        window._pncListenerAttached = true;
        window.addEventListener('ap:notifications-updated', function () {
          if (_pncSelfDispatch) return;
          _pncInitialFetchDone = true;
          updateProfileNotifBadge();
          syncProfileNotifPanelIfNeeded(false);
        });
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState !== 'visible') return;
          if (typeof currentTab === 'undefined' || currentTab !== 'notifications') return;
          const nowVis = Date.now();
          if (nowVis - _pncLastVisSyncTs < 8000) return;
          _pncLastVisSyncTs = nowVis;
          fetchProfileNotificationsFromServer(true);
        });
        window.addEventListener('pageshow', function (e) {
          if (e && e.persisted && typeof currentTab !== 'undefined' && currentTab === 'notifications') {
            fetchProfileNotificationsFromServer(true);
          }
        });
      }

      function updateProfileNotifBadge() {
        const notifs = getStoredProfileNotifications();
        const totalCount = notifs.length;
        const unreadCount = notifs.filter(n => !n.read && !n.isRead).length;
        const badge = document.getElementById('sidebarNotifBadge');
        if (badge) {
          if (unreadCount > 0) {
            const nextTxt = unreadCount > 99 ? '99+' : String(unreadCount);
            if (badge.textContent !== nextTxt) badge.textContent = nextTxt;
            badge.style.display = 'inline-flex';
            badge.style.alignItems = 'center';
            badge.style.justifyContent = 'center';
          } else {
            badge.style.display = 'none';
          }
        }
        const headerBadge = document.getElementById('headerBadge');
        if (headerBadge && typeof currentTab !== 'undefined' && currentTab === 'notifications') {
          const nextHeaderTxt = unreadCount > 0 ? `${unreadCount} chưa đọc` : `${totalCount} thông báo`;
          if (headerBadge.textContent !== nextHeaderTxt) headerBadge.textContent = nextHeaderTxt;
        }
        if (typeof updateNotifBadge === 'function') {
          updateNotifBadge();
        }
        if (typeof renderNotifications === 'function') {
          renderNotifications();
        }
      }

      function formatNotifTime(dateVal) {
        if (!dateVal) return 'Vừa xong';
        const d = new Date(dateVal);
        if (isNaN(d.getTime())) return String(dateVal);
        const now = new Date();
        const diffSec = Math.floor((now.getTime() - d.getTime()) / 1000);
        if (diffSec < 60) return 'Vừa xong';
        if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút`;
        if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ`;
        if (diffSec < 172800) return 'Hôm qua';
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        if (d.getFullYear() === now.getFullYear()) return `${day}/${month}`;
        return `${day}/${month}/${String(d.getFullYear()).slice(-2)}`;
      }

      function formatNotifFullTime(dateVal) {
        if (!dateVal) return 'Vừa xong';
        const d = new Date(dateVal);
        if (isNaN(d.getTime())) return String(dateVal);
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        const hours = String(d.getHours()).padStart(2, '0');
        const mins = String(d.getMinutes()).padStart(2, '0');
        const secs = String(d.getSeconds()).padStart(2, '0');
        return `${hours}:${mins}:${secs} · ${day}/${month}/${year}`;
      }

      function _sanitizeNotifLink(rawLink) {
        if (!rawLink || typeof rawLink !== 'string') return '';
        const t = rawLink.trim();
        if (!t || t.length > 500) return '';
        if (/^\/(?!\/)/.test(t)) return t;
        if (/^https:\/\//i.test(t)) return t;
        return '';
      }

      function _formatNotifTextWithChips(rawText, preserveNewlines) {
        let escaped = _escHtml(rawText || '');
        // Highlight Xu & Level figures with crisp tabular-nums chips (post-escape = 100% XSS safe)
        escaped = escaped
          .replace(/(\(\s*\+[\d.,]+\s*Xu\s*\)|\+[\d.,]+\s*Xu)/gi, '<span class="pnc-num-chip is-pos">$1</span>')
          .replace(/(\(\s*-[\d.,]+\s*Xu\s*\)|-[\d.,]+\s*Xu)/gi, '<span class="pnc-num-chip is-neg">$1</span>')
          .replace(/\b((?:VIP\s+)?Level\s+\d+|Lv\.\s*\d+)\b/gi, '<span class="pnc-num-chip is-lvl">$1</span>');
        if (preserveNewlines) {
          escaped = escaped.replace(/\r?\n/g, '<br>');
        }
        return escaped;
      }

      function _getNotifBucket(n) {
        const t = String((n && n.type) || 'system').toLowerCase();
        if (t === 'coin' || t === 'reward' || t === 'success' || t === 'shop' || t === 'purchase') return 'coin';
        if (t === 'movie' || t === 'vip' || t === 'promotion') return 'movie';
        return 'system';
      }

      function getNotifMeta(type, customBadgeLabel) {
        const normType = String(type || 'system').toLowerCase();
        const customTag = (typeof customBadgeLabel === 'string' && customBadgeLabel.trim())
          ? customBadgeLabel.trim().slice(0, 24).toUpperCase()
          : '';

        let base;
        switch (normType) {
          case 'tv_app':
            base = {
              tone: 'tv_app',
              tag: 'APP SMART TV',
              defaultCta: 'Tải App TV Ngay',
              iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="14" rx="2.5"/><path d="M8 21h8"/><path d="M12 18v3"/></svg>`
            };
            break;
          case 'app_update':
            base = {
              tone: 'app_update',
              tag: 'BẢN CẬP NHẬT',
              defaultCta: 'Khám phá ngay',
              iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/></svg>`
            };
            break;
          case 'coin':
          case 'reward':
          case 'success':
            base = {
              tone: 'coin',
              tag: 'XU & QUÀ',
              defaultCta: 'Đến cửa hàng',
              iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v10"/><path d="M9.5 9.5h5"/></svg>`
            };
            break;
          case 'shop':
          case 'purchase':
            base = {
              tone: 'shop',
              tag: 'CỬA HÀNG',
              defaultCta: 'Xem tủ đồ',
              iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`
            };
            break;
          case 'vip':
          case 'promotion':
            base = {
              tone: 'vip',
              tag: 'ƯU ĐÃI VIP',
              defaultCta: 'Xem đặc quyền VIP',
              iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/></svg>`
            };
            break;
          case 'movie':
            base = {
              tone: 'movie',
              tag: 'PHIM MỚI',
              defaultCta: 'Xem phim ngay',
              iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="18" rx="2.5"/><path d="M7 3v18M17 3v18M2 12h20M2 7.5h5M2 16.5h5M17 7.5h5M17 16.5h5"/></svg>`
            };
            break;
          case 'telegram':
          case 'community':
            base = {
              tone: 'community',
              tag: 'CỘNG ĐỒNG',
              defaultCta: 'Vào nhóm Telegram',
              iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.665 3.717l-17.73 6.837c-1.21.486-1.203 1.161-.222 1.462l4.552 1.42 10.532-6.645c.498-.303.953-.14.579.192l-8.533 7.701h-.002l.002.001-.314 4.692c.46 0 .663-.211.921-.46l2.211-2.15 4.599 3.397c.848.467 1.457.227 1.668-.785l3.019-14.228c.309-1.239-.473-1.8-1.282-1.434z"/></svg>`
            };
            break;
          default:
            base = {
              tone: 'system',
              tag: 'HỆ THỐNG',
              defaultCta: 'Xem chi tiết',
              iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>`
            };
            break;
        }
        return {
          ...base,
          tag: customTag || base.tag
        };
      }

      function _markNotifReadSilent(id) {
        if (!id) return;
        const sid = String(id);
        const notifs = getStoredProfileNotifications();
        const item = notifs.find(n => String(n.id || n._id || '') === sid);
        if (item && !item.read && !item.isRead) {
          item.read = true;
          item.isRead = true;
          _pncRecordReadOp(sid, true);
          try { localStorage.setItem(`ap_toast_seen_${sid}`, 'true'); } catch (e) { }
          saveStoredProfileNotifications(notifs);
          const token = (window.authService && typeof window.authService.getToken === 'function' ? window.authService.getToken() : '') || localStorage.getItem('cinestream_token');
          if (token) {
            fetch(`/api/notifications/${encodeURIComponent(sid)}/read`, {
              method: 'PUT',
              headers: {
                'Authorization': 'Bearer ' + token,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({ read: true }),
              cache: 'no-store'
            }).catch(() => { });
          }
        }
      }
      window._markNotifReadSilent = _markNotifReadSilent;

      function _buildNotifCta(n, meta, safeIdJs, isModal) {
        const cls = isModal ? 'pnc-modal-cta' : `pnc-cta-link is-${meta.tone}`;
        const arrowRight = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>`;
        const arrowExt = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7"/><polyline points="8 7 17 7 17 16"/></svg>`;
        const customLabel = (typeof n.cta_label === 'string' && n.cta_label.trim()) ? n.cta_label.trim().slice(0, 40) : '';
        const safeLink = _sanitizeNotifLink(n.link);
        const closePrefix = isModal ? 'closeProfileNotifDetail(); ' : `event.stopPropagation(); _markNotifReadSilent('${safeIdJs}'); `;
        const normType = String(n.type || 'system').toLowerCase();
        const isGenericSelfLink = !safeLink || safeLink === '/profile?tab=notifications' || (safeLink === '/' && normType !== 'movie');

        // 1. Explicit actionable destination link (external or real feature route)
        if (safeLink && !isGenericSelfLink) {
          const label = _escHtml(customLabel || meta.defaultCta || 'Xem ngay');
          const tabMatch = safeLink.match(/^\/profile\?tab=(shop|achievements|favorites|history|watchlist|account|settings)$/i);
          if (tabMatch) {
            const targetTab = tabMatch[1].toLowerCase();
            return `<button type="button" onclick="${closePrefix}switchTab('${targetTab}');" class="${cls}"><span>${label}</span>${arrowRight}</button>`;
          }
          if (/^\/profile\?tab=quests$/i.test(safeLink)) {
            return `<button type="button" onclick="${closePrefix}openGamificationModal('streak');" class="${cls}"><span>${label}</span>${arrowRight}</button>`;
          }
          if (/^https:\/\//i.test(safeLink)) {
            const isTg = safeLink.includes('t.me/');
            const tgTrack = isTg
              ? `try { if (typeof gtag === 'function') gtag('event', 'telegram_notif_join', { source: '${isModal ? 'profile_modal' : 'profile_list'}' }); } catch (_) {} `
              : '';
            return `<a href="${_escHtml(safeLink)}" target="_blank" rel="noopener noreferrer" onclick="${closePrefix}${tgTrack}" class="${cls}"><span>${label}</span>${arrowExt}</a>`;
          }
          return `<a href="${_escHtml(safeLink)}" onclick="${closePrefix}" class="${cls}"><span>${label}</span>${arrowRight}</a>`;
        }

        // 2. Smart actionable fallbacks (NO redundant "Xem chi tiết" button on plain system/level rows!)
        const fallbackLabel = _escHtml(customLabel || meta.defaultCta);
        if (normType === 'coin' || normType === 'reward' || normType === 'shop' || normType === 'purchase') {
          return `<button type="button" onclick="${closePrefix}switchTab('shop');" class="${cls}"><span>${fallbackLabel}</span>${arrowRight}</button>`;
        }
        if (normType === 'movie') {
          return `<a href="/" onclick="${closePrefix}" class="${cls}"><span>${fallbackLabel}</span>${arrowRight}</a>`;
        }
        if (normType === 'tv_app' || normType === 'app_update') {
          return `<a href="/tai-app" onclick="${closePrefix}" class="${cls}"><span>${fallbackLabel}</span>${arrowRight}</a>`;
        }
        if (normType === 'telegram' || normType === 'community') {
          return `<a href="https://t.me/+VsCfrulXuXw1NTE9" target="_blank" rel="noopener noreferrer" onclick="${closePrefix}try { if (typeof gtag === 'function') gtag('event', 'telegram_notif_join', { source: '${isModal ? 'profile_modal' : 'profile_list'}' }); } catch (_) {}" class="${cls}"><span>${fallbackLabel}</span>${arrowExt}</a>`;
        }
        if (normType === 'vip' || normType === 'promotion') {
          return `<button type="button" onclick="${closePrefix}openGamificationModal('streak');" class="${cls}"><span>${fallbackLabel}</span>${arrowRight}</button>`;
        }
        return '';
      }

      function renderNotifCard(n) {
        const isUnread = !n.read && !n.isRead;
        const isPinned = Boolean(n.is_pinned);
        const meta = getNotifMeta(n.type, n.badge_label);
        const rawDate = n.createdAt || n.created_at || n.date;
        const timeCompact = formatNotifTime(rawDate);
        const timeFull = formatNotifFullTime(rawDate);
        const rawNotifId = String(n.id || n._id || '');
        const safeNotifIdHtml = _escHtml(rawNotifId);
        const safeNotifIdJs = rawNotifId.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const ctaButton = _buildNotifCta(n, meta, safeNotifIdJs, false);
        const bodyRaw = n.content || n.message || n.detail || '';
        const bodyHtml = _formatNotifTextWithChips(bodyRaw, false);

        const pinHtml = isPinned
          ? `<span class="pnc-pin-badge" title="Thông báo được ghim"><svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 3l5 5-3.5 3.5 1.5 5.5-2 2-4.5-4.5L7 20l-1-1 5.5-5.5L7 9l2-2 5.5 1.5L16 3z"/></svg>Ghim</span>`
          : '';

        const readToggleTitle = isUnread ? 'Đánh dấu đã đọc' : 'Đánh dấu chưa đọc';
        const readToggleIcon = isUnread
          ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`
          : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><polyline points="3 7 12 13 21 7"/></svg>`;

        return `
          <article class="pnc-card ${isUnread ? 'is-unread' : 'is-read'} ${isPinned ? 'is-pinned' : ''}" id="notif-card-${safeNotifIdHtml}" onclick="openProfileNotifDetail('${safeNotifIdJs}')" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openProfileNotifDetail('${safeNotifIdJs}');}">
            <div class="pnc-icon-box is-${meta.tone}" aria-hidden="true">
              ${meta.iconSvg}
              ${isUnread ? '<span class="pnc-unread-dot"></span>' : ''}
            </div>
            <div class="pnc-row-content">
              <div class="pnc-row-line1">
                <span class="pnc-badge is-${meta.tone}">${_escHtml(meta.tag)}</span>
                ${pinHtml}
                <h4 class="pnc-card-title">${_escHtml(n.title || 'Thông báo hệ thống')}</h4>
                <time class="pnc-time pnc-time-mobile" title="${_escHtml(timeFull)}">${_escHtml(timeCompact)}</time>
              </div>
              ${bodyHtml ? `<div class="pnc-card-msg">${bodyHtml}</div>` : ''}
            </div>
            <div class="pnc-row-right">
              <div class="pnc-cta-wrap">${ctaButton}</div>
              <time class="pnc-time pnc-time-desktop" title="${_escHtml(timeFull)}">${_escHtml(timeCompact)}</time>
              <div class="pnc-card-ops">
                <button type="button" onclick="event.stopPropagation(); toggleProfileNotifRead('${safeNotifIdJs}');" class="pnc-icon-btn ${isUnread ? 'is-mark-read' : ''}" title="${readToggleTitle}" aria-label="${readToggleTitle}">
                  ${readToggleIcon}
                </button>
                <button type="button" onclick="event.stopPropagation(); deleteProfileNotif('${safeNotifIdJs}');" class="pnc-icon-btn is-delete" title="Xóa thông báo" aria-label="Xóa thông báo">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>
            </div>
          </article>
        `;
      }

      function _renderProfileNotificationsInner(filter = activeProfileNotifFilter, search = profileNotifSearchQuery) {
        activeProfileNotifFilter = filter;
        profileNotifSearchQuery = search;

        const allNotifs = getStoredProfileNotifications();
        const hasToken = Boolean(localStorage.getItem('cinestream_token'));
        const isInitialLoading = allNotifs.length === 0 && hasToken && !_pncInitialFetchDone;
        const total = allNotifs.length;
        const unreadCount = allNotifs.filter(n => !n.read && !n.isRead).length;
        const readCount = total - unreadCount;
        const systemCount = allNotifs.filter(n => _getNotifBucket(n) === 'system').length;
        const movieCount = allNotifs.filter(n => _getNotifBucket(n) === 'movie').length;
        const coinCount = allNotifs.filter(n => _getNotifBucket(n) === 'coin').length;

        const headerBadge = document.getElementById('headerBadge');
        if (headerBadge && typeof currentTab !== 'undefined' && currentTab === 'notifications') {
          const nextHeaderTxt = unreadCount > 0 ? `${unreadCount} chưa đọc` : `${total} thông báo`;
          if (headerBadge.textContent !== nextHeaderTxt) headerBadge.textContent = nextHeaderTxt;
        }

        const filtered = allNotifs.filter(n => {
          const isUnread = !n.read && !n.isRead;
          if (filter === 'unread' && !isUnread) return false;
          if (filter === 'system' && _getNotifBucket(n) !== 'system') return false;
          if (filter === 'movie' && _getNotifBucket(n) !== 'movie') return false;
          if (filter === 'coin' && _getNotifBucket(n) !== 'coin') return false;

          if (search) {
            const q = search.toLowerCase();
            const haystack = `${n.title || ''} ${n.content || ''} ${n.message || ''} ${n.detail || ''} ${n.badge_label || ''}`.toLowerCase();
            return haystack.includes(q);
          }
          return true;
        });

        const notifsPerPage = _isMobileProfileView() ? 6 : PROFILE_NOTIFS_PER_PAGE;
        const totalPages = Math.max(1, Math.ceil(filtered.length / notifsPerPage));
        if (profileNotifCurrentPage > totalPages) profileNotifCurrentPage = totalPages;
        if (profileNotifCurrentPage < 1) profileNotifCurrentPage = 1;

        const startIndex = (profileNotifCurrentPage - 1) * notifsPerPage;
        const endIndex = Math.min(startIndex + notifsPerPage, filtered.length);
        const pagedNotifs = filtered.slice(startIndex, endIndex);

        let listBodyHtml = '';
        if (isInitialLoading) {
          listBodyHtml = `
            <div class="pnc-loading-rows" aria-busy="true">
              <div class="pnc-loading-row"><div class="pnc-loading-sq"></div><div class="pnc-loading-lines"><div class="pnc-loading-bar" style="width:42%;"></div><div class="pnc-loading-bar" style="width:68%;"></div></div></div>
              <div class="pnc-loading-row"><div class="pnc-loading-sq"></div><div class="pnc-loading-lines"><div class="pnc-loading-bar" style="width:36%;"></div><div class="pnc-loading-bar" style="width:60%;"></div></div></div>
              <div class="pnc-loading-row"><div class="pnc-loading-sq"></div><div class="pnc-loading-lines"><div class="pnc-loading-bar" style="width:48%;"></div><div class="pnc-loading-bar" style="width:55%;"></div></div></div>
              <div class="pnc-loading-row"><div class="pnc-loading-sq"></div><div class="pnc-loading-lines"><div class="pnc-loading-bar" style="width:40%;"></div><div class="pnc-loading-bar" style="width:64%;"></div></div></div>
            </div>
          `;
        } else if (pagedNotifs.length > 0) {
          listBodyHtml = pagedNotifs.map(n => renderNotifCard(n)).join('');
        } else {
          listBodyHtml = `
            <div class="pnc-empty">
              <div class="pnc-empty-icon" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                  <path d="M13.73 21a2 2 0 01-3.46 0"/>
                </svg>
              </div>
              <div class="pnc-empty-title">${search ? 'Không tìm thấy kết quả' : 'Hộp thư đang gọn gàng'}</div>
              <div class="pnc-empty-desc">
                ${search ? `Không có thông báo nào khớp với từ khóa "${_escHtml(search)}".` : 'Bạn đã cập nhật hết tất cả thông báo trong danh mục này.'}
              </div>
              <div class="pnc-empty-actions">
                ${(filter !== 'all' || search) ? `<button type="button" onclick="profileNotifSearchQuery=''; filterProfileNotifs('all')" class="pnc-action-btn is-primary">Xem tất cả</button>` : ''}
                <button type="button" onclick="switchTab('shop')" class="pnc-action-btn">Đến Cửa hàng VIP</button>
              </div>
            </div>
          `;
        }

        let pageBtnsHtml = '';
        if (totalPages > 1) {
          pageBtnsHtml += `
            <button type="button" class="pnc-page-btn" onclick="changeProfileNotifPage(1)" ${profileNotifCurrentPage === 1 ? 'disabled' : ''} title="Trang đầu" aria-label="Trang đầu">«</button>
            <button type="button" class="pnc-page-btn" onclick="changeProfileNotifPage(${profileNotifCurrentPage - 1})" ${profileNotifCurrentPage === 1 ? 'disabled' : ''} title="Trang trước" aria-label="Trang trước">‹</button>
          `;

          let startP = Math.max(1, profileNotifCurrentPage - 2);
          let endP = Math.min(totalPages, profileNotifCurrentPage + 2);
          if (endP - startP < 4) {
            if (startP === 1) endP = Math.min(totalPages, startP + 4);
            else if (endP === totalPages) startP = Math.max(1, endP - 4);
          }

          for (let p = startP; p <= endP; p++) {
            pageBtnsHtml += `
              <button type="button" class="pnc-page-btn ${p === profileNotifCurrentPage ? 'is-active' : ''}" onclick="changeProfileNotifPage(${p})">
                ${p}
              </button>
            `;
          }

          pageBtnsHtml += `
            <button type="button" class="pnc-page-btn" onclick="changeProfileNotifPage(${profileNotifCurrentPage + 1})" ${profileNotifCurrentPage === totalPages ? 'disabled' : ''} title="Trang sau" aria-label="Trang sau">›</button>
            <button type="button" class="pnc-page-btn" onclick="changeProfileNotifPage(${totalPages})" ${profileNotifCurrentPage === totalPages ? 'disabled' : ''} title="Trang cuối" aria-label="Trang cuối">»</button>
          `;
        }

        const paginationBarHtml = filtered.length > 0 ? `
          <div class="pnc-pagination">
            <div class="pnc-page-info">
              Hiển thị <strong>${startIndex + 1}–${endIndex}</strong> / <strong>${filtered.length}</strong> thông báo
            </div>
            ${totalPages > 1 ? `<div class="pnc-page-btns">${pageBtnsHtml}</div>` : ''}
          </div>
        ` : '';

        return `
          <!-- Slim Inline KPI Strip + Single Action Bar -->
          <div class="pnc-top-strip">
            <div class="pnc-kpi-strip">
              <button type="button" class="pnc-kpi-pill ${filter === 'all' ? 'is-active' : ''}" onclick="filterProfileNotifs('all')" title="Xem tất cả thông báo">
                <span class="pnc-kpi-dot-icon is-total" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z"/></svg>
                </span>
                <span class="pnc-kpi-text">
                  <span class="pnc-kpi-label">Tổng</span>
                  <span class="pnc-kpi-val" id="kpiTotalNotifs">${total}</span>
                </span>
              </button>

              <button type="button" class="pnc-kpi-pill ${filter === 'unread' ? 'is-active' : ''}" onclick="filterProfileNotifs('unread')" title="Lọc thông báo chưa đọc">
                <span class="pnc-kpi-dot-icon is-unread ${unreadCount === 0 ? 'is-zero' : ''}" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg>
                </span>
                <span class="pnc-kpi-text">
                  <span class="pnc-kpi-label">Chưa đọc</span>
                  <span class="pnc-kpi-val ${unreadCount > 0 ? 'is-unread-hot' : ''}" id="kpiUnreadNotifs">${unreadCount}</span>
                </span>
              </button>

              <button type="button" class="pnc-kpi-pill ${filter === 'coin' ? 'is-active' : ''}" onclick="filterProfileNotifs('coin')" title="Lọc thông báo Xu & Cửa hàng">
                <span class="pnc-kpi-dot-icon is-coin" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v10"/><path d="M9.5 9.5h5"/></svg>
                </span>
                <span class="pnc-kpi-text">
                  <span class="pnc-kpi-label">Xu & Quà</span>
                  <span class="pnc-kpi-val is-coin-val" id="kpiCoinNotifs">${coinCount}</span>
                </span>
              </button>
            </div>

            <div class="pnc-global-actions">
              <button type="button" onclick="markAllProfileNotifsRead()" class="pnc-action-btn ${unreadCount > 0 ? 'is-primary' : ''}" ${unreadCount === 0 ? 'disabled' : ''} title="${unreadCount > 0 ? 'Đánh dấu tất cả thông báo là đã đọc' : 'Tất cả thông báo đã được đọc'}">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
                <span>Đã đọc tất cả</span>
              </button>
              <button type="button" onclick="clearReadProfileNotifs()" class="pnc-action-btn is-danger" ${readCount === 0 ? 'disabled' : ''} title="Xóa các thông báo đã đọc">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
                <span>Dọn đã đọc</span>
              </button>
            </div>
          </div>

          <!-- Filter Pills + Compact Search -->
          <div class="pnc-toolbar">
            <div class="pnc-filter-tabs notif-filter-tabs" role="tablist" aria-label="Lọc thông báo">
              <button type="button" role="tab" aria-selected="${filter === 'all'}" class="pnc-filter-pill ${filter === 'all' ? 'is-active' : ''}" onclick="filterProfileNotifs('all', this)">
                <span>Tất cả</span>
                <span class="pnc-pill-count">${total}</span>
              </button>
              <button type="button" role="tab" aria-selected="${filter === 'unread'}" class="pnc-filter-pill ${filter === 'unread' ? 'is-active' : ''}" onclick="filterProfileNotifs('unread', this)">
                <span>Chưa đọc</span>
                <span class="pnc-pill-count ${unreadCount > 0 ? 'is-hot' : ''}">${unreadCount}</span>
              </button>
              <button type="button" role="tab" aria-selected="${filter === 'system'}" class="pnc-filter-pill ${filter === 'system' ? 'is-active' : ''}" onclick="filterProfileNotifs('system', this)">
                <span>Hệ thống & App</span>
                <span class="pnc-pill-count">${systemCount}</span>
              </button>
              <button type="button" role="tab" aria-selected="${filter === 'movie'}" class="pnc-filter-pill ${filter === 'movie' ? 'is-active' : ''}" onclick="filterProfileNotifs('movie', this)">
                <span>Phim & VIP</span>
                <span class="pnc-pill-count">${movieCount}</span>
              </button>
              <button type="button" role="tab" aria-selected="${filter === 'coin'}" class="pnc-filter-pill ${filter === 'coin' ? 'is-active' : ''}" onclick="filterProfileNotifs('coin', this)">
                <span>Xu & Cửa hàng</span>
                <span class="pnc-pill-count">${coinCount}</span>
              </button>
            </div>

            <div class="pnc-search-box">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" id="notifSearchInput" value="${_escHtml(search)}" placeholder="Tìm thông báo..." autocomplete="off" oninput="onSearchProfileNotifs(this.value)">
              ${search ? `<button type="button" class="pnc-search-clear" onclick="onSearchProfileNotifs('')" title="Xóa tìm kiếm" aria-label="Xóa tìm kiếm"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>` : ''}
            </div>
          </div>

          <!-- Unified Hairline-Divided Inbox Stage -->
          <div class="pnc-list-stage" id="pncListStage">
            <div class="pnc-list" id="profileNotifList">
              ${listBodyHtml}
            </div>
          </div>

          <!-- Pagination Bar -->
          ${paginationBarHtml}
        `;
      }

      function renderProfileNotifications(filter = activeProfileNotifFilter, search = profileNotifSearchQuery) {
        return `<div class="panel-card notif-panel-card pnc-shell">${_renderProfileNotificationsInner(filter, search)}</div>`;
      }

      function mountProfileNotificationsPanel(panelEl, forceRender = false) {
        const panel = panelEl || document.getElementById('tabPanel');
        if (!panel) return false;
        const allNotifs = getStoredProfileNotifications();
        const hasToken = Boolean(localStorage.getItem('cinestream_token'));
        const isInitialLoading = allNotifs.length === 0 && hasToken && !_pncInitialFetchDone;
        const sig = _pncComputeRenderSig(
          allNotifs,
          activeProfileNotifFilter,
          profileNotifSearchQuery,
          profileNotifCurrentPage,
          _isMobileProfileView(),
          isInitialLoading
        );
        const existingShell = panel.querySelector('.pnc-shell');
        if (!forceRender && existingShell && sig === _pncLastRenderSig) {
          return false;
        }
        _pncLastRenderSig = sig;

        if (existingShell) {
          const prevStage = existingShell.querySelector('#pncListStage');
          const prevStageScroll = prevStage ? prevStage.scrollTop : 0;
          const prevTabs = existingShell.querySelector('.pnc-filter-tabs');
          const prevTabsScroll = prevTabs ? prevTabs.scrollLeft : 0;
          existingShell.innerHTML = _renderProfileNotificationsInner(activeProfileNotifFilter, profileNotifSearchQuery);
          const nextStage = existingShell.querySelector('#pncListStage');
          if (nextStage && prevStageScroll > 0) nextStage.scrollTop = prevStageScroll;
          const nextTabs = existingShell.querySelector('.pnc-filter-tabs');
          if (nextTabs && prevTabsScroll > 0) nextTabs.scrollLeft = prevTabsScroll;
        } else {
          panel.innerHTML = `<div class="panel-card notif-panel-card pnc-shell">${_renderProfileNotificationsInner(activeProfileNotifFilter, profileNotifSearchQuery)}</div>`;
        }
        return true;
      }

      function changeProfileNotifPage(page) {
        profileNotifCurrentPage = page;
        const panel = document.getElementById('tabPanel');
        if (panel) {
          mountProfileNotificationsPanel(panel, true);
          const stage = document.getElementById('pncListStage');
          if (stage) stage.scrollTop = 0;
        }
      }

      function filterProfileNotifs(category, btn) {
        const tabsEl = document.querySelector('.pnc-filter-tabs');
        const prevScroll = tabsEl ? tabsEl.scrollLeft : 0;
        activeProfileNotifFilter = category;
        profileNotifCurrentPage = 1;
        const panel = document.getElementById('tabPanel');
        if (panel) {
          mountProfileNotificationsPanel(panel, true);
          const newTabsEl = document.querySelector('.pnc-filter-tabs');
          if (newTabsEl && prevScroll > 0) {
            newTabsEl.scrollLeft = prevScroll;
          }
        }
      }

      function onSearchProfileNotifs(query) {
        profileNotifSearchQuery = (query || '').trim();
        profileNotifCurrentPage = 1;
        const panel = document.getElementById('tabPanel');
        if (panel) {
          mountProfileNotificationsPanel(panel, true);
          const input = document.getElementById('notifSearchInput');
          if (input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
          }
        }
      }

      function rememberDeletedNotifIds(ids) {
        try {
          const uid = _pncGetCurrentUid();
          const key = _pncGetDeletedKey(uid);
          const existingSet = _pncGetDeletedIdSet(uid);
          const list = Array.from(existingSet);
          ids.forEach(id => {
            const s = String(id || '');
            if (s && !list.includes(s)) list.push(s);
            if (s) localStorage.setItem(`ap_toast_seen_${s}`, 'true');
          });
          localStorage.setItem(key, JSON.stringify(list.slice(-200)));
        } catch (e) { }
      }

      function toggleProfileNotifRead(id) {
        const sid = String(id || '');
        const notifs = getStoredProfileNotifications();
        const item = notifs.find(n => String(n.id || n._id || '') === sid);
        if (!item) return;

        const nextRead = !(item.read || item.isRead);
        item.read = nextRead;
        item.isRead = nextRead;
        _pncRecordReadOp(sid, nextRead);

        if (nextRead) {
          try { localStorage.setItem(`ap_toast_seen_${sid}`, 'true'); } catch (e) { }
        }
        saveStoredProfileNotifications(notifs);
        syncProfileNotifPanelIfNeeded(true);
        if (typeof showToast === 'function') {
          showToast(nextRead ? 'Đã đánh dấu đã đọc' : 'Đã đánh dấu chưa đọc', 'info');
        }
        const token = (window.authService && typeof window.authService.getToken === 'function' ? window.authService.getToken() : '') || localStorage.getItem('cinestream_token');
        if (token) {
          const endpoint = nextRead
            ? `/api/notifications/${encodeURIComponent(sid)}/read`
            : `/api/notifications/${encodeURIComponent(sid)}/unread`;
          fetch(endpoint, {
            method: 'PUT',
            headers: {
              'Authorization': 'Bearer ' + token,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ read: nextRead }),
            cache: 'no-store'
          }).catch(() => { });
        }
      }

      function deleteProfileNotif(id) {
        const sid = String(id || '');
        rememberDeletedNotifIds([sid]);
        let notifs = getStoredProfileNotifications();
        notifs = notifs.filter(n => String(n.id || n._id || '') !== sid);
        saveStoredProfileNotifications(notifs);
        syncProfileNotifPanelIfNeeded(true);
        if (typeof showToast === 'function') {
          showToast('Đã xóa thông báo', 'info');
        }
        const token = (window.authService && typeof window.authService.getToken === 'function' ? window.authService.getToken() : '') || localStorage.getItem('cinestream_token');
        if (token) {
          fetch(`/api/notifications/${encodeURIComponent(sid)}`, {
            method: 'DELETE',
            headers: { 'Authorization': 'Bearer ' + token },
            cache: 'no-store'
          }).catch(() => { });
        }
      }

      function markAllProfileNotifsRead() {
        const notifs = getStoredProfileNotifications();
        const hasUnread = notifs.some(n => !n.read && !n.isRead);
        if (!hasUnread) return;
        notifs.forEach(n => {
          n.read = true;
          n.isRead = true;
          const nid = String(n.id || n._id || '');
          if (nid) {
            _pncRecordReadOp(nid, true);
            try { localStorage.setItem(`ap_toast_seen_${nid}`, 'true'); } catch (e) { }
          }
        });
        saveStoredProfileNotifications(notifs);
        syncProfileNotifPanelIfNeeded(true);
        if (typeof showToast === 'function') {
          showToast('Đã đánh dấu tất cả thông báo là đã đọc', 'success');
        }
        const token = (window.authService && typeof window.authService.getToken === 'function' ? window.authService.getToken() : '') || localStorage.getItem('cinestream_token');
        if (token) {
          fetch('/api/notifications/read-all', {
            method: 'PUT',
            headers: { 'Authorization': 'Bearer ' + token },
            cache: 'no-store'
          }).catch(() => { });
        }
      }

      function clearReadProfileNotifs() {
        const notifs = getStoredProfileNotifications();
        const readNotifs = notifs.filter(n => n.read || n.isRead);
        const unreadOnly = notifs.filter(n => !n.read && !n.isRead);
        if (unreadOnly.length === notifs.length) {
          if (typeof showToast === 'function') showToast('Không có thông báo đã đọc nào để dọn', 'info');
          return;
        }
        rememberDeletedNotifIds(readNotifs.map(n => n.id || n._id));
        saveStoredProfileNotifications(unreadOnly);
        profileNotifCurrentPage = 1;
        syncProfileNotifPanelIfNeeded(true);
        if (typeof showToast === 'function') {
          showToast(`Đã dọn ${readNotifs.length} thông báo đã đọc`, 'success');
        }
        const token = (window.authService && typeof window.authService.getToken === 'function' ? window.authService.getToken() : '') || localStorage.getItem('cinestream_token');
        if (token && readNotifs.length) {
          readNotifs.forEach(n => {
            fetch(`/api/notifications/${encodeURIComponent(n.id || n._id)}`, {
              method: 'DELETE',
              headers: { 'Authorization': 'Bearer ' + token },
              cache: 'no-store'
            }).catch(() => { });
          });
        }
      }

      // ─── ENTERPRISE NOTIFICATION DETAIL MODAL ───
      function _onPncModalKeydown(e) {
        if (e.key === 'Escape') closeProfileNotifDetail();
      }

      function openProfileNotifDetail(id) {
        const sid = String(id || '');
        const notifs = getStoredProfileNotifications();
        const item = notifs.find(n => String(n.id || n._id || '') === sid);
        if (!item) return;

        // Auto mark as read & sync UI immediately
        if (!item.read && !item.isRead) {
          item.read = true;
          item.isRead = true;
          _pncRecordReadOp(sid, true);
          try { localStorage.setItem(`ap_toast_seen_${sid}`, 'true'); } catch (e) { }
          saveStoredProfileNotifications(notifs);
          syncProfileNotifPanelIfNeeded(true);
          const token = (window.authService && typeof window.authService.getToken === 'function' ? window.authService.getToken() : '') || localStorage.getItem('cinestream_token');
          if (token) {
            fetch(`/api/notifications/${encodeURIComponent(sid)}/read`, {
              method: 'PUT',
              headers: {
                'Authorization': 'Bearer ' + token,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({ read: true }),
              cache: 'no-store'
            }).catch(() => { });
          }
        }

        const meta = getNotifMeta(item.type, item.badge_label);
        const fullTime = formatNotifFullTime(item.createdAt || item.created_at || item.date);
        const notifCode = String(item.id || item._id || '').toUpperCase();
        const rawDetailId = String(item.id || item._id || '');
        const safeDetailIdJs = rawDetailId.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

        let amountCellHtml = '';
        if (item.amount !== undefined && item.amount !== null && item.amount !== '' && Number(item.amount) !== 0) {
          const isPositive = String(item.amount).startsWith('+') || Number(item.amount) > 0;
          const amtTxt = typeof item.amount === 'number'
            ? (item.amount > 0 ? `+${item.amount.toLocaleString()}` : item.amount.toLocaleString())
            : String(item.amount);
          amountCellHtml = `
            <div class="pnc-modal-meta-cell">
              <span class="pnc-modal-meta-k">Biến động số dư</span>
              <span class="pnc-modal-meta-v"><span class="pnc-num-chip ${isPositive ? 'is-pos' : 'is-neg'}">${_escHtml(amtTxt)} Xu</span></span>
            </div>
          `;
        }

        const ctaBtn = _buildNotifCta(item, meta, safeDetailIdJs, true);
        const summaryText = String(item.message || item.content || '').trim();
        const detailText = String(item.detail || '').trim();
        const hasDistinctDetail = Boolean(detailText && summaryText && detailText !== summaryText);
        const mainBodyHtml = _formatNotifTextWithChips(detailText || summaryText || 'Không có thông tin chi tiết.', true);
        const leadHtml = hasDistinctDetail
          ? `<div class="pnc-modal-lead">${_formatNotifTextWithChips(summaryText, false)}</div>`
          : '';
        const pinHtml = item.is_pinned
          ? `<span class="pnc-pin-badge"><svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 3l5 5-3.5 3.5 1.5 5.5-2 2-4.5-4.5L7 20l-1-1 5.5-5.5L7 9l2-2 5.5 1.5L16 3z"/></svg>Ghim</span>`
          : '';

        let modal = document.getElementById('apNotifDetailModal');
        if (!modal) {
          modal = document.createElement('div');
          modal.id = 'apNotifDetailModal';
          document.body.appendChild(modal);
        }
        modal.className = 'pnc-modal-overlay';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.onclick = (e) => {
          if (e.target === modal) closeProfileNotifDetail();
        };

        modal.innerHTML = `
          <div class="pnc-modal-box">
            <div class="pnc-modal-head">
              <div class="pnc-modal-head-left">
                <div class="pnc-icon-box is-${meta.tone}" aria-hidden="true">${meta.iconSvg}</div>
                <div class="pnc-modal-title-wrap">
                  <div class="pnc-card-badges">
                    <span class="pnc-badge is-${meta.tone}">${_escHtml(meta.tag)}</span>
                    ${pinHtml}
                  </div>
                  <h3 class="pnc-modal-title">${_escHtml(item.title || 'Chi tiết thông báo')}</h3>
                </div>
              </div>
              <button type="button" class="pnc-modal-close" onclick="closeProfileNotifDetail()" aria-label="Đóng">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>

            <div class="pnc-modal-body">
              ${leadHtml}
              <div class="pnc-modal-detail-card">
                <div class="pnc-modal-section-label">Nội dung chi tiết</div>
                <div class="pnc-modal-detail-text">${mainBodyHtml}</div>
              </div>

              <div class="pnc-modal-meta">
                <div class="pnc-modal-meta-cell">
                  <span class="pnc-modal-meta-k">Thời gian</span>
                  <span class="pnc-modal-meta-v">${_escHtml(fullTime)}</span>
                </div>
                <div class="pnc-modal-meta-cell">
                  <span class="pnc-modal-meta-k">Phân loại</span>
                  <span class="pnc-modal-meta-v">${_escHtml(meta.tag)}</span>
                </div>
                ${amountCellHtml}
                <div class="pnc-modal-meta-cell">
                  <span class="pnc-modal-meta-k">Mã thông báo</span>
                  <span class="pnc-modal-meta-v is-mono">#${_escHtml(notifCode.slice(-12))}</span>
                </div>
              </div>
            </div>

            <div class="pnc-modal-foot">
              <button type="button" onclick="toggleProfileNotifRead('${safeDetailIdJs}'); closeProfileNotifDetail();" class="pnc-modal-secondary">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><polyline points="3 7 12 13 21 7"/></svg>
                <span>Đánh dấu chưa đọc</span>
              </button>
              <div class="pnc-modal-foot-right">
                ${ctaBtn}
                <button type="button" onclick="closeProfileNotifDetail()" class="pnc-modal-secondary">Đóng</button>
              </div>
            </div>
          </div>
        `;
        modal.style.display = 'flex';
        document.addEventListener('keydown', _onPncModalKeydown);
      }

      function closeProfileNotifDetail() {
        const modal = document.getElementById('apNotifDetailModal');
        if (modal) modal.style.display = 'none';
        document.removeEventListener('keydown', _onPncModalKeydown);
      }

      window.openProfileNotifDetail = openProfileNotifDetail;
      window.closeProfileNotifDetail = closeProfileNotifDetail;
      window.changeProfileNotifPage = changeProfileNotifPage;

      // ─── ENTERPRISE EMPTY STATE RENDERER ───
      function renderEmpty(title, sub, type) {
        // Auto-detect type if not provided
        let emptyType = type;
        if (!emptyType) {
          const tLower = (title || '').toLowerCase();
          if (tLower.includes('lịch sử') || (typeof currentTab !== 'undefined' && currentTab === 'history')) emptyType = 'history';
          else if (tLower.includes('yêu thích') || (typeof currentTab !== 'undefined' && currentTab === 'favorites')) emptyType = 'favorites';
          else if (tLower.includes('playlist') || tLower.includes('phát') || (typeof currentTab !== 'undefined' && (currentTab === 'watchlist' || currentTab === 'playlists'))) emptyType = 'playlists';
          else if (tLower.includes('rạp') || tLower.includes('chiếu') || (typeof currentTab !== 'undefined' && currentTab === 'cinema')) emptyType = 'cinema';
          else if (tLower.includes('đăng nhập') || (typeof currentTab !== 'undefined' && currentTab === 'account')) emptyType = 'login';
          else emptyType = 'default';
        }

        let pillText = 'Thông báo';
        let themeColor = 'gold'; // gold, rose, blue, indigo, cyan
        let iconSvg = '';
        let primaryBtn = '';
        let secondaryBtn = '';

        if (emptyType === 'history') {
          pillText = 'Lịch sử xem phim';
          themeColor = 'gold';
          iconSvg = `
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
          `;
          primaryBtn = `
            <a href="/" class="profile-empty-btn-primary">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              Khám phá phim ngay
            </a>
          `;
          secondaryBtn = `
            <button onclick="switchTab('favorites')" class="profile-empty-btn-secondary">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
              Phim yêu thích
            </button>
          `;
        } else if (emptyType === 'favorites') {
          pillText = 'Bộ sưu tập cá nhân';
          themeColor = 'rose';
          iconSvg = `
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
            </svg>
          `;
          primaryBtn = `
            <a href="/" class="profile-empty-btn-primary" style="background:linear-gradient(135deg,#fb7185 0%,#e11d48 100%);color:#fff!important;box-shadow:0 4px 16px rgba(244,63,94,0.35);">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              Khám phá phim hay
            </a>
          `;
          secondaryBtn = `
            <button onclick="switchTab('history')" class="profile-empty-btn-secondary">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              Xem lịch sử
            </button>
          `;
        } else if (emptyType === 'playlists' || emptyType === 'watchlist') {
          pillText = 'Danh sách phát';
          themeColor = 'cyan';
          iconSvg = `
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <line x1="8" y1="6" x2="21" y2="6"/>
              <line x1="8" y1="12" x2="21" y2="12"/>
              <line x1="8" y1="18" x2="21" y2="18"/>
              <line x1="3" y1="6" x2="3.01" y2="6"/>
              <line x1="3" y1="12" x2="3.01" y2="12"/>
              <line x1="3" y1="18" x2="3.01" y2="18"/>
            </svg>
          `;
          primaryBtn = `
            <button onclick="window.openCreatePlaylistModalStandalone()" class="profile-empty-btn-primary" style="background:linear-gradient(135deg,#06b6d4 0%,#0891b2 100%);color:#fff!important;box-shadow:0 4px 16px rgba(6,182,212,0.35);">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Tạo playlist đầu tiên
            </button>
          `;
          secondaryBtn = `
            <a href="/" class="profile-empty-btn-secondary">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              Khám phá phim
            </a>
          `;
        } else if (emptyType === 'cinema') {
          pillText = 'Lịch chiếu rạp';
          themeColor = 'blue';
          iconSvg = `
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"/>
              <line x1="7" y1="2" x2="7" y2="22"/>
              <line x1="17" y1="2" x2="17" y2="22"/>
              <line x1="2" y1="12" x2="22" y2="12"/>
              <line x1="2" y1="7" x2="7" y2="7"/>
              <line x1="2" y1="17" x2="7" y2="17"/>
              <line x1="17" y1="17" x2="22" y2="17"/>
              <line x1="17" y1="7" x2="22" y2="7"/>
            </svg>
          `;
          primaryBtn = `
            <a href="/" class="profile-empty-btn-primary" style="background:linear-gradient(135deg,#38bdf8 0%,#0284c7 100%);color:#fff!important;box-shadow:0 4px 16px rgba(56,189,248,0.35);">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              Xem phim Online ngay
            </a>
          `;
          secondaryBtn = `
            <button onclick="switchTab('shop')" class="profile-empty-btn-secondary">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
              Cửa Hàng VIP
            </button>
          `;
        } else if (emptyType === 'login') {
          pillText = 'Xác thực tài khoản';
          themeColor = 'indigo';
          iconSvg = `
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
          `;
          primaryBtn = `
            <button onclick="if(window.showAuthModal)showAuthModal('login')" class="profile-empty-btn-primary" style="background:linear-gradient(135deg,#818cf8 0%,#4f46e5 100%);color:#fff!important;box-shadow:0 4px 16px rgba(99,102,241,0.35);">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
              Đăng nhập ngay
            </button>
          `;
          secondaryBtn = `
            <a href="/" class="profile-empty-btn-secondary">
              Khám phá phim
            </a>
          `;
        } else {
          pillText = 'Thông báo';
          themeColor = 'gold';
          iconSvg = `
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <line x1="12" y1="8" x2="12" y2="12"/>
              <line x1="12" y1="16" x2="12.01" y2="16"/>
            </svg>
          `;
          primaryBtn = `
            <a href="/" class="profile-empty-btn-primary">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              Khám phá phim ngay
            </a>
          `;
          secondaryBtn = `
            <button onclick="switchTab('shop')" class="profile-empty-btn-secondary">
              Cửa Hàng VIP
            </button>
          `;
        }

        return `
          <div class="panel-card profile-empty-card">
            <div class="profile-empty-glow ${themeColor}"></div>
            <div class="profile-empty-content">
              <div class="profile-empty-icon-wrap ${themeColor}">
                ${iconSvg}
              </div>
              <div class="profile-empty-pill ${themeColor}">
                ${pillText}
              </div>
              <h3 class="profile-empty-title">${title}</h3>
              <p class="profile-empty-sub">${sub}</p>
              <div class="profile-empty-actions">
                ${primaryBtn}
                ${secondaryBtn}
              </div>
            </div>
          </div>
        `;
      }

      // Helper: Gọi API cần xác thực với tự động refresh token khi gặp 401
      async function _profileAuthedFetch(url, options = {}) {
        let token = await _pncResolveToken(true);
        if (!token) return null;
        const doReq = (bearer) => fetch(url, {
          ...options,
          headers: {
            ...(options.headers || {}),
            'Authorization': 'Bearer ' + bearer
          },
          cache: 'no-store'
        });
        let res = await doReq(token);
        if (res.status === 401 && window.authService && typeof window.authService.refreshToken === 'function') {
          try {
            const refreshed = await window.authService.refreshToken(token);
            if (refreshed) {
              const nextToken = await _pncResolveToken(false);
              if (nextToken) {
                res = await doReq(nextToken);
              }
            }
          } catch (e) { }
        }
        return res;
      }

      // ─── ACTION HANDLERS ───
      function removeFav(slug) {
        let favs = [];
        if (typeof userService !== 'undefined' && typeof userService.removeFromFavorites === 'function') {
          userService.removeFromFavorites(slug);
          try {
            favs = typeof userService.getFavorites === 'function'
              ? userService.getFavorites()
              : JSON.parse(localStorage.getItem('cinestream_favorites') || '[]');
          } catch (e) { favs = []; }
        } else {
          try { favs = JSON.parse(localStorage.getItem('cinestream_favorites') || '[]'); } catch (e) { favs = []; }
          favs = favs.filter(f => (f.slug || f.id) !== slug);
          localStorage.setItem('cinestream_favorites', JSON.stringify(favs));
          if (typeof authService !== 'undefined' && authService.isLoggedIn()) {
            authService.updateProfile({ favorites: favs }).catch(() => { });
          }
        }
        try { window.dispatchEvent(new CustomEvent('favoritesUpdated', { detail: favs })); } catch (e) { }
        switchTab('favorites');
      }

      function removeHist(slug) {
        let hist = [];
        try { hist = JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]'); } catch (e) { }
        hist = hist.filter(h => (h.slug || h.id) !== slug);
        localStorage.setItem('cinestream_watch_history', JSON.stringify(hist));
        if (slug && typeof authService !== 'undefined' && authService.isLoggedIn()) {
          _profileAuthedFetch(`/api/history/${encodeURIComponent(slug)}`, {
            method: 'DELETE'
          }).catch(() => { });
        }
        try { window.dispatchEvent(new CustomEvent('watchHistoryUpdated', { detail: hist })); } catch (e) { }
        switchTab('history');
      }

      async function clearHistory() {
        const ok = (typeof window.APConfirm === 'function')
          ? await window.APConfirm({
              title: 'Xóa toàn bộ lịch sử xem?',
              message: 'Tất cả phim trong lịch sử xem gần đây sẽ bị xóa khỏi thiết bị và tài khoản của bạn.',
              confirmText: 'Xóa tất cả',
              cancelText: 'Hủy bỏ',
              danger: true
            })
          : false;
        if (ok) {
          localStorage.setItem('cinestream_watch_history', '[]');
          if (typeof authService !== 'undefined' && authService.isLoggedIn()) {
            _profileAuthedFetch('/api/history', {
              method: 'DELETE'
            }).catch(() => { });
          }
          try { window.dispatchEvent(new CustomEvent('watchHistoryUpdated', { detail: [] })); } catch (e) { }
          if (typeof showToast === 'function') showToast('Đã xóa toàn bộ lịch sử xem phim', 'info');
          switchTab('history');
        }
      }

      function removeWl(slug) {
        if (window._activePlaylistId) {
          try {
            if (typeof playlistService !== 'undefined') {
              playlistService.removeMovie(window._activePlaylistId, slug);
            } else {
              let playlists = JSON.parse(localStorage.getItem('cinestream_playlists') || '[]');
              const pl = playlists.find(p => p.id === window._activePlaylistId);
              if (pl) {
                pl.movies = (pl.movies || []).filter(m => (m.slug || m.id) !== slug);
                localStorage.setItem('cinestream_playlists', JSON.stringify(playlists));
              }
            }
            if (typeof showToast === 'function') showToast('Đã xóa phim khỏi danh sách phát', 'info');
            renderTab('watchlist');
            return;
          } catch (e) { }
        }
        let wl = [];
        try { wl = JSON.parse(localStorage.getItem('cinestream_watchlist') || '[]'); } catch (e) { }
        wl = wl.filter(w => (w.slug || w.id) !== slug);
        localStorage.setItem('cinestream_watchlist', JSON.stringify(wl));
        if (typeof authService !== 'undefined' && authService.isLoggedIn()) {
          authService.updateProfile({ watchlist: wl }).catch(() => { });
        }
        switchTab('watchlist');
      }

      function markAllRead() {
        const notifs = getStoredProfileNotifications();
        notifs.forEach(n => {
          n.read = true;
          n.isRead = true;
          const nid = String(n.id || n._id || '');
          if (nid) {
            _pncRecordReadOp(nid, true);
            try { localStorage.setItem(`ap_toast_seen_${nid}`, 'true'); } catch (e) { }
          }
        });
        saveStoredProfileNotifications(notifs);
        if (typeof authService !== 'undefined' && authService.isLoggedIn()) {
          _profileAuthedFetch('/api/notifications/read-all', {
            method: 'PUT'
          }).catch(() => { });
        }
        switchTab('notifications');
      }

      function previewDisplayName(val) {
        const cleanVal = (val || '').trim();
        const nameToDisplay = cleanVal || 'Người dùng';

        // Đồng bộ currentUser ngay lập tức để các tab khác (shop, etc.) nhận diện đúng tên
        if (!currentUser) currentUser = getUser() || {};
        currentUser.displayName = nameToDisplay;
        currentUser.name = nameToDisplay;
        currentUser.fullName = nameToDisplay;
        try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }
        if (typeof authService !== 'undefined') {
          if (authService.currentUser) {
            authService.currentUser.displayName = nameToDisplay;
            authService.currentUser.name = nameToDisplay;
            authService.currentUser.fullName = nameToDisplay;
          }
          if (typeof authService.saveUser === 'function') authService.saveUser(currentUser);
        }

        // 1. Panel bên phải
        const rightNameEl = document.querySelector('.avatar-panel .avatar-label');
        if (rightNameEl) {
          rightNameEl.textContent = nameToDisplay;
          if (typeof applyEquippedNameColor === 'function') applyEquippedNameColor(rightNameEl, currentUser);
        }
        const rightAvatarEl = document.querySelector('.avatar-panel .avatar-large');
        if (rightAvatarEl && (!currentUser || !currentUser.avatar)) {
          const letter = nameToDisplay.charAt(0).toUpperCase();
          const frameInfo = typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(currentUser) : { type: 'none', value: '' };
          rightAvatarEl.innerHTML = typeof renderAvatarWithFrame === 'function' ? renderAvatarWithFrame(letter, 68, frameInfo) : letter;
        }

        // 2. Sidebar bên trái
        const leftNameEl = document.getElementById('sidebarNameEl');
        if (leftNameEl) {
          leftNameEl.textContent = nameToDisplay;
          if (typeof applyEquippedNameColor === 'function') applyEquippedNameColor(leftNameEl, currentUser);
        }
        try { initSidebar(); } catch (e) { }

        // 3. Header bên trên (live sync)
        const headerNameText = document.querySelector('.ap-user-name-text');
        if (headerNameText) {
          headerNameText.textContent = nameToDisplay;
          headerNameText.title = nameToDisplay;
          if (typeof applyEquippedNameColor === 'function') applyEquippedNameColor(headerNameText, currentUser);
        }
        const dropdownNameText = document.querySelector('.ap-dropdown-user-name') || document.querySelector('.ap-user-dropdown-menu span[title]');
        if (dropdownNameText) {
          dropdownNameText.textContent = nameToDisplay;
          dropdownNameText.title = nameToDisplay;
          if (typeof applyEquippedNameColor === 'function') applyEquippedNameColor(dropdownNameText, currentUser);
        }
        const headerTrigger = document.querySelector('.ap-user-bar-trigger');
        if (headerTrigger) {
          headerTrigger.title = nameToDisplay;
        }
        const headerInitialSpan = document.querySelector('.ap-user-avatar-badge span, .user-avatar-frame-wrap span, .shop-frame-wrap span');
        if (headerInitialSpan && (!currentUser || !currentUser.avatar)) {
          headerInitialSpan.textContent = nameToDisplay.charAt(0).toUpperCase();
        }
      }

      function getPresetAvatarCategories() {
        if (typeof window.AP_AVATAR_GALLERY !== 'undefined' && Array.isArray(window.AP_AVATAR_GALLERY) && window.AP_AVATAR_GALLERY.length) {
          return window.AP_AVATAR_GALLERY;
        }
        return [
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
          }
        ];
      }

      let activePresetCategory = 'anime';

      function compressAndResizeAvatar(file, maxDimension = 320, quality = 0.85) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = reject;
          reader.onload = function (e) {
            const img = new Image();
            img.onerror = reject;
            img.onload = function () {
              let width = img.width;
              let height = img.height;
              if (width > height) {
                if (width > maxDimension) {
                  height = Math.round((height * maxDimension) / width);
                  width = maxDimension;
                }
              } else {
                if (height > maxDimension) {
                  width = Math.round((width * maxDimension) / height);
                  height = maxDimension;
                }
              }
              const canvas = document.createElement('canvas');
              canvas.width = width;
              canvas.height = height;
              const ctx = canvas.getContext('2d');
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(img, 0, 0, width, height);

              let resultDataUrl = '';
              try {
                resultDataUrl = canvas.toDataURL('image/webp', quality);
                if (!resultDataUrl || !resultDataUrl.startsWith('data:image/webp')) {
                  resultDataUrl = canvas.toDataURL('image/jpeg', quality);
                }
              } catch (err) {
                resultDataUrl = canvas.toDataURL('image/jpeg', quality);
              }
              resolve(resultDataUrl);
            };
            img.src = e.target.result;
          };
          reader.readAsDataURL(file);
        });
      }

      async function updateAllAvatarUIs(avatarUrl) {
        if (!currentUser) currentUser = getUser() || {};
        currentUser.avatar = avatarUrl;
        currentUser.avatar_url = avatarUrl;
        const uid = currentUser.id || currentUser._id || currentUser.email;
        if (uid) {
          localStorage.setItem(`avatar_${uid}`, avatarUrl);
          localStorage.setItem(`ap_avatar_${uid}`, avatarUrl);
        }
        localStorage.setItem('user_avatar', avatarUrl);
        localStorage.setItem('ap_chosen_avatar', avatarUrl);
        try {
          localStorage.setItem('cinestream_user', JSON.stringify(currentUser));
        } catch (e) { }
        if (typeof authService !== 'undefined') {
          if (authService.currentUser) {
            authService.currentUser.avatar = avatarUrl;
            authService.currentUser.avatar_url = avatarUrl;
          }
          if (typeof authService.saveUser === 'function') {
            authService.saveUser(currentUser);
          }
        }

        // 1. Cập nhật tức thì tất cả các thẻ hình avatar trên toàn bộ Header, Top Nav, Mobile Drawer & Dock
        document.querySelectorAll('.ap-user-bar-trigger img, .nav-profile-dropdown img, #authContainer img, #sofa-header img.user-avatar, .bottom-nav-dock img, .mm-avatar-wrap img, .current-user-avatar img, #sidebarAvatarWrap img').forEach(img => {
          img.src = avatarUrl;
          img.style.display = 'block';
        });

        // 2. Cập nhật Sidebar bên trái
        if (typeof initSidebar === 'function') initSidebar();

        // 3. Cập nhật Panel bên phải
        const rightAvatarEl = document.querySelector('.avatar-panel .avatar-large');
        if (rightAvatarEl) {
          const letter = (currentUser.displayName || currentUser.name || currentUser.email || 'U').charAt(0).toUpperCase();
          const frameInfo = typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(currentUser) : { type: 'none', value: '' };
          const innerContent = `<img src="${avatarUrl}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.outerHTML='<span style=\\'font-size:28px;font-weight:900;color:#1a1000;\\'>${letter}</span>'">`;
          rightAvatarEl.innerHTML = typeof renderAvatarWithFrame === 'function' ? renderAvatarWithFrame(innerContent, 68, frameInfo) : innerContent;
        }

        // 4. Header, Mobile drawer & Bottom Dock UI
        if (typeof updateUserUI === 'function') updateUserUI();
        if (typeof updateMobileMenuUser === 'function') updateMobileMenuUser();
        if (typeof rebuildMobileMenu === 'function') rebuildMobileMenu();
        if (typeof rebuildBottomNav === 'function') rebuildBottomNav();

        // 5. Đồng bộ vĩnh viễn vào Database Backend & Cloud R2 CDN (CHỜ KẾT QUẢ trước khi broadcast & báo thành công!)
        let cloudRes = null;
        if (typeof authService !== 'undefined' && typeof authService.updateProfile === 'function') {
          try {
            cloudRes = await authService.updateProfile({ avatar: avatarUrl, avatar_url: avatarUrl });
          } catch (e) {
            console.warn('[AuthService] Avatar update error:', e);
            cloudRes = { success: false, savedLocalOnly: true, message: 'Không thể kết nối máy chủ khi cập nhật ảnh đại diện.' };
          }
        } else {
          cloudRes = { success: false, savedLocalOnly: true, message: 'Dịch vụ xác thực chưa sẵn sàng.' };
        }

        if (!_isProfileCloudSynced(cloudRes)) {
          console.warn('[AvatarSync] ⚠️ Avatar failed to sync to server:', cloudRes);
          if (typeof showToast === 'function') {
            showToast(_getProfileSyncWarning(cloudRes, 'ảnh đại diện'), 'warning', 4500);
          }
          return { success: false, res: cloudRes };
        }

        const cloudUrl = (cloudRes.user && (cloudRes.user.avatar_url || cloudRes.user.avatar))
          || (cloudRes.data && (cloudRes.data.avatar_url || cloudRes.data.avatar))
          || avatarUrl;

        if (cloudRes.user) {
          currentUser = Object.assign({}, currentUser, cloudRes.user, { avatar: cloudUrl, avatar_url: cloudUrl });
        } else {
          currentUser.avatar = cloudUrl;
          currentUser.avatar_url = cloudUrl;
        }

        if (cloudUrl && cloudUrl !== avatarUrl && /^https?:\/\//i.test(cloudUrl)) {
          try {
            if (uid) {
              localStorage.setItem('avatar_' + uid, cloudUrl);
              localStorage.setItem('ap_avatar_' + uid, cloudUrl);
            }
            localStorage.setItem('user_avatar', cloudUrl);
            localStorage.setItem('ap_chosen_avatar', cloudUrl);
            localStorage.setItem('cinestream_user', JSON.stringify(currentUser));
            if (typeof authService !== 'undefined' && typeof authService.saveUser === 'function') {
              authService.saveUser(currentUser);
            }
          } catch (_) { }
        }
        if (typeof avatarService !== 'undefined' && uid) {
          avatarService.saveAvatar(uid, cloudUrl).catch(e => console.warn('[AvatarService] save error:', e));
        }
        console.log('[AvatarSync] ✅ Avatar synced to cloud profile:', cloudUrl);

        // 6. Phát tín hiệu realtime toàn hệ thống và các tab CHỈ SAU KHI server đã lưu xong (kèm senderId)
        try {
          window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: currentUser }));
          window.dispatchEvent(new CustomEvent('auth:profileUpdated', { detail: currentUser }));
          _broadcastCrossTab('ap_user_sync', { type: 'avatar_updated', userId: uid, avatar: cloudUrl });
          _broadcastCrossTab('aphim_cloud_sync_bus', { type: 'cloud_data_synced', userId: uid, timestamp: Date.now() });
        } catch (e) { }

        return { success: true, cloudUrl, res: cloudRes };
      }
      window.updateAllAvatarUIs = updateAllAvatarUIs;

      async function handleAvatarFileSelected(input) {
        if (!input.files || !input.files[0]) return;
        const file = input.files[0];
        if (/svg/i.test(file.type || '') || /\.svg$/i.test(file.name || '')) {
          if (typeof showToast === 'function') showToast('Định dạng SVG không được hỗ trợ cho ảnh đại diện vì lý do bảo mật. Vui lòng chọn JPG, PNG hoặc WebP.', 'warning');
          else if (typeof showCustomAlert === 'function') showCustomAlert('Định dạng SVG không được hỗ trợ cho ảnh đại diện.', 'warning');
          return;
        }
        const isImage = (file.type && /^image\/(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.type)) || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name || '');
        if (!isImage) {
          if (typeof showToast === 'function') showToast('Vui lòng chọn file hình ảnh hợp lệ (jpg, png, webp, heic...)', 'warning');
          else if (typeof showCustomAlert === 'function') showCustomAlert('Vui lòng chọn file hình ảnh hợp lệ!', 'warning');
          return;
        }
        if (file.size && file.size > 10 * 1024 * 1024) {
          if (typeof showToast === 'function') showToast('Ảnh đại diện vượt quá 10MB. Vui lòng chọn ảnh nhẹ hơn.', 'warning');
          return;
        }

        if (typeof showToast === 'function') {
          showToast('Đang tối ưu & tải ảnh lên máy chủ...', 'info');
        }

        try {
          // Nén ảnh siêu nhẹ (< 30KB) trước khi lưu vào Data & Cloud
          const compressedDataUrl = await compressAndResizeAvatar(file, 320, 0.85);
          const syncResult = await updateAllAvatarUIs(compressedDataUrl);
          if (syncResult && syncResult.success) {
            if (typeof showToast === 'function') {
              showToast('Đã tải ảnh lên & đồng bộ thành công!', 'success');
            } else if (typeof showCustomAlert === 'function') {
              showCustomAlert('Đã tải ảnh lên & đồng bộ thành công!', 'success');
            }
          }
        } catch (err) {
          console.error('[AvatarUpload] Error:', err);
          const reader = new FileReader();
          reader.onload = async function (e) {
            const rawDataUrl = String((e.target && e.target.result) || '');
            if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(rawDataUrl)) {
              if (typeof showToast === 'function') showToast('Không thể xử lý định dạng ảnh này.', 'error');
              return;
            }
            const syncResult = await updateAllAvatarUIs(rawDataUrl);
            if (syncResult && syncResult.success) {
              if (typeof showToast === 'function') showToast('Đã cập nhật & đồng bộ ảnh đại diện!', 'success');
            }
          };
          reader.readAsDataURL(file);
        }
      }

      async function handleModalAvatarUpload(input) {
        if (!input.files || !input.files[0]) return;
        const file = input.files[0];
        closePresetAvatarModal();
        await handleAvatarFileSelected({ files: [file] });
        try { input.value = ''; } catch (e) { }
      }

      function _normalizeAvatarPath(rawUrl) {
        const s = String(rawUrl || '').trim();
        if (!s) return '';
        if (/^data:/i.test(s)) return s;
        try {
          if (/^https?:\/\//i.test(s)) {
            const parsed = new URL(s);
            if (parsed.origin === window.location.origin || /^\/(images\/avatars\/|android-chrome-)/i.test(parsed.pathname)) {
              return parsed.pathname.replace(/\/+/g, '/').toLowerCase();
            }
            return (parsed.origin + parsed.pathname).toLowerCase();
          }
        } catch (_) { }
        return ('/' + s.replace(/[?#].*$/, '').replace(/^\/+/, '')).toLowerCase();
      }

      function openPresetAvatarModal(opts) {
        const keepTab = Boolean(opts && opts.keepTab);
        let modal = document.getElementById('presetAvatarModal');
        if (!modal) {
          modal = document.createElement('div');
          modal.id = 'presetAvatarModal';
          modal.className = 'av26-backdrop';
          modal.onclick = function (e) {
            if (e.target === modal) closePresetAvatarModal();
          };
          document.body.appendChild(modal);
        }

        const categories = getPresetAvatarCategories();
        const totalAvatars = categories.reduce((sum, c) => sum + (c.avatars ? c.avatars.length : 0), 0);
        const u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : (typeof getUser === 'function' ? getUser() : {});
        const defaultAvatarUrl = (typeof window.AP_DEFAULT_AVATAR === 'string' && window.AP_DEFAULT_AVATAR)
          ? window.AP_DEFAULT_AVATAR
          : '/images/avatars/anime-girl-1.webp';
        const defaultNorm = _normalizeAvatarPath(defaultAvatarUrl);

        const rawCurrentAvatar = (u && (u.avatar || u.avatar_url))
          || localStorage.getItem('user_avatar')
          || localStorage.getItem('ap_chosen_avatar')
          || '';
        const isImplicitDefault = !rawCurrentAvatar || /api\.dicebear\.com/i.test(rawCurrentAvatar);
        const currentAvatar = !isImplicitDefault
          ? rawCurrentAvatar
          : (typeof getDefaultAnimeAvatar === 'function' ? getDefaultAnimeAvatar(u.id || u.name || 'user', u.gender) : defaultAvatarUrl);
        const currentNorm = _normalizeAvatarPath(currentAvatar);

        // Locate which category & preset matches user's currently equipped avatar
        let equippedMatch = null;
        for (let ci = 0; ci < categories.length; ci++) {
          const cat = categories[ci];
          const found = (cat.avatars || []).find(av => _normalizeAvatarPath(av.url) === currentNorm);
          if (found) {
            equippedMatch = { catId: cat.id, catName: cat.name, avatar: found, isDefault: _normalizeAvatarPath(found.url) === defaultNorm };
            break;
          }
        }
        const isCustomUploaded = !equippedMatch;

        // Auto-focus the tab holding user's active avatar on fresh modal open
        if (!keepTab && equippedMatch) {
          activePresetCategory = equippedMatch.catId;
        }

        const currentCat = categories.find(c => c.id === activePresetCategory) || categories[0];
        const isFiveCol = currentCat.avatars.length === 5;
        const checkSvg = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

        const tabsHtml = categories.map(cat => {
          const hasEquippedInTab = Boolean(equippedMatch && equippedMatch.catId === cat.id);
          return `
          <button type="button" class="av26-tab ${cat.id === currentCat.id ? 'is-active' : ''} ${hasEquippedInTab ? 'has-equipped' : ''}" onclick="switchPresetCategory('${cat.id}')" title="${hasEquippedInTab ? 'Chứa ảnh bạn đang dùng' : _escHtml(cat.name)}">
            <span class="av26-tab-ico">${cat.icon || ''}</span>
            <span>${_escHtml(cat.name)}</span>
            ${hasEquippedInTab ? '<span class="av26-tab-dot" aria-label="Đang dùng"></span>' : ''}
            <span class="av26-tab-cnt">${cat.avatars.length}</span>
          </button>
        `;
        }).join('');

        // Header status chip identifying currently equipped / default / custom avatar
        let curChipHtml = '';
        if (equippedMatch) {
          const onOtherTab = equippedMatch.catId !== currentCat.id;
          const defLabel = equippedMatch.isDefault ? '<span class="av26-chip-sub">Mặc định</span>' : '';
          const jumpHint = onOtherTab ? `<span class="av26-chip-jump">Xem →</span>` : '';
          if (onOtherTab) {
            curChipHtml = `<button type="button" class="av26-cur-chip is-preset is-clickable" onclick="switchPresetCategory('${equippedMatch.catId}')" title="Chuyển tới mục ${_escHtml(equippedMatch.catName)} để xem ảnh đang dùng"><span class="av26-chip-dot"></span><span>Đang dùng: <strong>${_escHtml(equippedMatch.avatar.name)}</strong></span>${defLabel}${jumpHint}</button>`;
          } else {
            curChipHtml = `<span class="av26-cur-chip is-preset"><span class="av26-chip-dot"></span><span>Đang dùng: <strong>${_escHtml(equippedMatch.avatar.name)}</strong></span>${defLabel}</span>`;
          }
        } else {
          curChipHtml = `<span class="av26-cur-chip is-custom"><span class="av26-chip-dot"></span><span>Đang dùng: <strong>Ảnh tải lên</strong></span></span>`;
        }

        const itemsHtml = currentCat.avatars.map(av => {
          const avNorm = _normalizeAvatarPath(av.url);
          const isEquipped = (currentNorm && avNorm === currentNorm);
          const isDefaultAv = (avNorm === defaultNorm);
          const safeName = _escHtml(av.name);
          const safeTag = av.tag ? _escHtml(av.tag) : '';
          return `
            <button type="button" class="av26-card ${isEquipped ? 'is-active' : ''} ${isDefaultAv ? 'is-default-av' : ''}" aria-pressed="${isEquipped ? 'true' : 'false'}" onclick="selectPresetAvatar('${av.url}', '${av.name.replace(/'/g, "\\'")}')">
              ${isDefaultAv
                ? `<span class="av26-corner-badge is-default" title="Ảnh đại diện mặc định cho thành viên mới">Mặc định</span>`
                : ''}
              ${isEquipped
                ? `<span class="av26-status-pill is-used">${checkSvg}<span>Đang dùng</span></span>`
                : (safeTag ? `<span class="av26-status-pill is-tag">${safeTag}</span>` : '')}
              <div class="av26-thumb-wrap">
                <div class="av26-thumb-ring">
                  <img src="${av.url}" alt="${safeName}" loading="lazy" decoding="async">
                </div>
                ${isEquipped ? `<span class="av26-thumb-check" aria-hidden="true">${checkSvg}</span>` : ''}
              </div>
              <span class="av26-card-name" title="${safeName}">${safeName}</span>
            </button>
          `;
        }).join('');

        modal.innerHTML = `
          <div class="av26-dialog" role="dialog" aria-modal="true" aria-label="Kho Ảnh Đại Diện APhim">
            <div class="av26-header">
              <div class="av26-head-left">
                <div class="av26-cur-preview-wrap">
                  <div class="av26-cur-preview ${isCustomUploaded ? 'is-custom' : ''}">
                    <img src="${_safeUrl(equippedMatch ? equippedMatch.avatar.url : currentAvatar, defaultAvatarUrl)}" alt="Avatar hiện tại">
                  </div>
                  <span class="av26-cur-badge-dot" title="Đang mang" aria-hidden="true">${checkSvg}</span>
                </div>
                <div class="av26-head-copy">
                  <div class="av26-title-row">
                    <div class="av26-title">Kho Ảnh Đại Diện APhim</div>
                    ${curChipHtml}
                  </div>
                  <div class="av26-sub">${totalAvatars} ảnh Anime, Chibi, Cyber &amp; VIP độ nét cao · Chọn 1 chạm</div>
                </div>
              </div>
              <button type="button" class="av26-close" onclick="closePresetAvatarModal()" aria-label="Đóng">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            </div>

            <div class="av26-tabs" role="tablist">
              ${tabsHtml}
            </div>

            <div class="av26-grid ${isFiveCol ? 'is-five' : ''}">
              ${itemsHtml}
            </div>

            <div class="av26-footer">
              <div class="av26-sync-note">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>
                <span>Đồng bộ Realtime đa thiết bị</span>
              </div>
              <div class="av26-footer-actions">
                <button type="button" class="av26-btn-random" onclick="pickRandomPresetAvatar()">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>
                  <span>Ngẫu nhiên</span>
                </button>
                <label class="av26-btn-upload">
                  <input type="file" id="presetAvatarFileInput" accept="image/*" class="sr-only" onchange="handleModalAvatarUpload(this)">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                  <span>Tải ảnh từ máy</span>
                </label>
              </div>
            </div>
          </div>
        `;
        modal.style.display = 'flex';
        requestAnimationFrame(() => {
          const act = modal.querySelector('.av26-tab.is-active');
          if (act && typeof act.scrollIntoView === 'function') {
            act.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          }
        });
      }

      function pickRandomPresetAvatar() {
        const categories = getPresetAvatarCategories();
        const allAvatars = categories.flatMap(c => c.avatars || []);
        if (!allAvatars.length) return;
        const u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : (typeof getUser === 'function' ? getUser() : {});
        const cur = (u && u.avatar) || '';
        const candidates = allAvatars.filter(a => a.url !== cur && a.url !== '/android-chrome-512x512.png');
        const chosen = candidates[Math.floor(Math.random() * candidates.length)] || allAvatars[0];
        if (chosen) selectPresetAvatar(chosen.url, chosen.name);
      }
      window.pickRandomPresetAvatar = pickRandomPresetAvatar;

      function closePresetAvatarModal() {
        const modal = document.getElementById('presetAvatarModal');
        if (modal) modal.style.display = 'none';
      }

      function switchPresetCategory(catId) {
        activePresetCategory = catId;
        openPresetAvatarModal({ keepTab: true });
      }

      async function selectPresetAvatar(url, name) {
        closePresetAvatarModal();
        const syncResult = await updateAllAvatarUIs(url);
        if (syncResult && syncResult.success) {
          if (typeof showToast === 'function') {
            showToast(`✨ Đã chọn & đồng bộ ảnh đại diện: ${name}!`, 'success');
          } else if (typeof showCustomAlert === 'function') {
            showCustomAlert(`Đã chọn ảnh đại diện: ${name}!`, 'success');
          }
        }
      }

      function useTestLogoAvatar() {
        openPresetAvatarModal();
      }

      function isReservedAdminName(name) {
        if (!name || typeof name !== 'string') return false;
        const normalized = name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/đ/g, 'd')
          .replace(/[^a-z0-9]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

        const reservedTerms = [
          'admin', 'administrator', 'superadmin', 'super admin', 'quan tri',
          'quan tri vien', 'ban quan tri', 'bqt', 'moderator', 'mod aphim',
          'aphim mod', 'he thong', 'system', 'support aphim', 'aphim support',
          'aphim official', 'developer', 'dev aphim'
        ];

        for (const term of reservedTerms) {
          const regex = new RegExp(`(^|\\s)${term.replace(/\\s+/g, '\\s+')}(\\s|$)`, 'i');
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

      function previewIdentityFlair() {
        const u = currentUser || (typeof getUser === 'function' ? getUser() : null) || {};
        const nameInput = document.getElementById('accDisplayName');
        const displayName = (nameInput && nameInput.value.trim()) || u.displayName || u.name || 'Người dùng';
        const genderInput = document.querySelector('input[name="accGender"]:checked');
        const gender = genderInput ? genderInput.value : (u.gender || 'other');
        const iconInput = document.getElementById('accNameIcon');
        const icon = iconInput ? iconInput.value : (u.nameIcon || '');
        const flairHtml = typeof renderUserFlairHtml === 'function' ? renderUserFlairHtml(icon, gender, { size: 'sm' }) : '';
        const liveEl = document.getElementById('accIdentityLivePreview');
        if (liveEl) {
          const ncCls = typeof getEquippedNameColorClass === 'function' ? getEquippedNameColorClass(u) : '';
          liveEl.innerHTML = `<span class="${ncCls}">${_escHtml(displayName)}</span>${flairHtml}`;
        }
        const sidebarFlair = document.getElementById('sidebarFlairEl');
        if (sidebarFlair && typeof renderUserFlairHtml === 'function') {
          sidebarFlair.innerHTML = renderUserFlairHtml(icon, gender, { size: 'md' });
        }
        const rightFlair = document.getElementById('rightFlairEl');
        if (rightFlair && typeof renderUserFlairHtml === 'function') {
          rightFlair.innerHTML = renderUserFlairHtml(icon, gender, { size: 'md' });
        }
      }
      window.previewIdentityFlair = previewIdentityFlair;

      function syncAccountGenderUI() {
        document.querySelectorAll('.ap26-gender-pill').forEach(pill => {
          const inp = pill.querySelector('input[name="accGender"]');
          pill.classList.toggle('is-selected', Boolean(inp && inp.checked));
        });
      }
      window.syncAccountGenderUI = syncAccountGenderUI;

      function updateAccountBioCounter(el) {
        const counter = document.getElementById('accBioCounter');
        if (!counter || !el) return;
        const len = (el.value || '').length;
        counter.textContent = `${len} / 240`;
        counter.classList.toggle('is-near-limit', len >= 210);
      }
      window.updateAccountBioCounter = updateAccountBioCounter;

      function applyAccountBioPreset(text) {
        const ta = document.getElementById('accBio');
        if (!ta) return;
        ta.value = String(text || '').slice(0, 240);
        updateAccountBioCounter(ta);
        ta.focus();
      }
      window.applyAccountBioPreset = applyAccountBioPreset;

      let _apFlairSaveTimer = null;
      window._apFlairSaveSeq = window._apFlairSaveSeq || 0;
      window._apFlairInFlightCount = window._apFlairInFlightCount || 0;
      window._apInlineFlairSyncing = window._apFlairInFlightCount > 0;

      function _applyAccountNameIconGridUI(iconVal) {
        const clean = (typeof normalizeNameIconKey === 'function')
          ? normalizeNameIconKey(iconVal)
          : String(iconVal || '').trim();
        const hidden = document.getElementById('accNameIcon');
        if (hidden) hidden.value = clean;
        const grid = document.getElementById('accNameIconGrid');
        if (grid) {
          const allBtns = Array.from(grid.querySelectorAll('.ap26-flair-btn, .ap-flair-btn'));
          const iconBtns = allBtns.filter(b => !b.classList.contains('is-none'));
          const activeIdx = clean ? iconBtns.findIndex(b => (b.getAttribute('data-icon') || '') === clean) : -1;
          const mobFirstLimit = activeIdx >= 5 ? 4 : 5;
          allBtns.forEach(btn => {
            const isAct = (btn.getAttribute('data-icon') || '') === clean;
            btn.classList.toggle('active', isAct);
            btn.classList.remove('is-mob-pinned');
            if (!btn.classList.contains('is-none')) {
              const idx = iconBtns.indexOf(btn);
              if (isAct && idx >= 5) {
                btn.classList.add('is-mob-pinned');
                btn.removeAttribute('data-mob-extra');
              } else if (!isAct && idx >= mobFirstLimit) {
                btn.setAttribute('data-mob-extra', '1');
              } else {
                btn.removeAttribute('data-mob-extra');
              }
            }
          });
        }
        return clean;
      }

      function selectAccountNameIcon(icon) {
        const storedUser = (typeof getUser === 'function' ? getUser() : null) || currentUser || {};
        const fallbackConfirmedIcon = window._apAccountFormSnapshot
          ? window._apAccountFormSnapshot.nameIcon
          : (typeof getUserNameIcon === 'function'
            ? getUserNameIcon(storedUser)
            : String(storedUser.nameIcon || storedUser.name_icon || '').trim());
        const rollbackIcon = (typeof normalizeNameIconKey === 'function')
          ? normalizeNameIconKey(fallbackConfirmedIcon)
          : String(fallbackConfirmedIcon || '').trim();

        const pickedIcon = _applyAccountNameIconGridUI(icon);

        // Chỉ preview trực quan trong form (chưa ghi đè localStorage/Header trước khi server xác nhận)
        previewIdentityFlair();

        // Tự động đồng bộ Cloud (debounce 280ms + in-flight counter chống kẹt _apInlineFlairSyncing)
        clearTimeout(_apFlairSaveTimer);
        const mySeq = ++window._apFlairSaveSeq;
        _apFlairSaveTimer = setTimeout(async () => {
          if (typeof authService === 'undefined' || typeof authService.updateProfile !== 'function') {
            _applyAccountNameIconGridUI(rollbackIcon);
            previewIdentityFlair();
            if (typeof showToast === 'function') {
              showToast(_getProfileSyncWarning(null, 'icon hiển thị'), 'error', 3600);
            }
            return;
          }
          const activeUser = typeof authService.getCurrentUser === 'function' ? authService.getCurrentUser() : storedUser;
          if (!activeUser) return;

          window._apFlairInFlightCount = Math.max(0, (window._apFlairInFlightCount || 0) + 1);
          window._apInlineFlairSyncing = window._apFlairInFlightCount > 0;
          try {
            const res = await authService.updateProfile({
              nameIcon: pickedIcon,
              name_icon: pickedIcon
            });
            if (mySeq !== window._apFlairSaveSeq) return;
            if (_isProfileCloudSynced(res)) {
              _syncProfileSessionBanner(false);
              try { localStorage.removeItem('ap_name_icon_pending'); } catch (e) { }
              const confirmedIcon = (res.user && res.user.nameIcon !== undefined)
                ? res.user.nameIcon
                : ((res.user && res.user.name_icon !== undefined) ? res.user.name_icon : pickedIcon);
              if (!currentUser) currentUser = Object.assign({}, activeUser);
              currentUser = Object.assign({}, currentUser, res.user || {}, {
                nameIcon: confirmedIcon,
                name_icon: confirmedIcon
              });
              _applyAccountNameIconGridUI(confirmedIcon);
              if (window._apAccountFormSnapshot) {
                window._apAccountFormSnapshot.nameIcon = confirmedIcon;
              }
              previewIdentityFlair();
              if (typeof updateUserUI === 'function') {
                try { updateUserUI(); } catch (e) { }
              }
              if (typeof rebuildMobileMenu === 'function') {
                try { rebuildMobileMenu(); } catch (e) { }
              }
              const uid = currentUser && (currentUser.id || currentUser._id || currentUser.email);
              _broadcastCrossTab('aphim_cloud_sync_bus', { type: 'cloud_data_synced', userId: uid, timestamp: Date.now() });
              if (typeof showToast === 'function') {
                showToast(confirmedIcon ? '✅ Đã lưu & đồng bộ icon hiển thị!' : '✅ Đã gỡ icon hiển thị!', 'success', 1600);
              }
            } else {
              // Rollback UI form về đúng icon đang được server xác nhận (không để lệch Header vs Bình luận)
              try { localStorage.removeItem('ap_name_icon_pending'); } catch (e) { }
              _applyAccountNameIconGridUI(rollbackIcon);
              previewIdentityFlair();
              if (typeof updateUserUI === 'function') {
                try { updateUserUI(); } catch (e) { }
              }
              if (typeof showToast === 'function') {
                showToast(_getProfileSyncWarning(res, 'icon hiển thị'), 'error', 4200);
              }
            }
          } catch (err) {
            console.warn('[Profile] Auto-save nameIcon warning:', err);
            if (mySeq === window._apFlairSaveSeq) {
              try { localStorage.removeItem('ap_name_icon_pending'); } catch (e) { }
              _applyAccountNameIconGridUI(rollbackIcon);
              previewIdentityFlair();
              if (typeof showToast === 'function') {
                showToast(_getProfileSyncWarning(null, 'icon hiển thị'), 'error', 4200);
              }
            }
          } finally {
            window._apFlairInFlightCount = Math.max(0, (window._apFlairInFlightCount || 0) - 1);
            window._apInlineFlairSyncing = window._apFlairInFlightCount > 0;
          }
        }, 280);
      }
      window.selectAccountNameIcon = selectAccountNameIcon;

      function toggleAccountFlairExpand() {
        window._flairPickerExpanded = !window._flairPickerExpanded;
        const expanded = Boolean(window._flairPickerExpanded);
        const grid = document.getElementById('accNameIconGrid');
        const btn = document.getElementById('accFlairMoreBtn');
        if (grid) {
          grid.classList.toggle('is-expanded', expanded);
          grid.classList.toggle('is-collapsed-mobile', !expanded);
        }
        if (btn) {
          const extra = btn.getAttribute('data-extra-count') || '18';
          btn.classList.toggle('is-expanded', expanded);
          btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
          const lbl = btn.querySelector('span');
          if (lbl) lbl.textContent = expanded ? 'Thu gọn' : `Xem thêm ${extra} icon`;
        }
      }
      window.toggleAccountFlairExpand = toggleAccountFlairExpand;

      async function saveAccount() {
        const nameInput = document.getElementById('accDisplayName');
        const bioInput = document.getElementById('accBio');
        const phoneInput = document.getElementById('accPhone');
        const bdayInput = document.getElementById('accBirthday');
        const saveBtn = document.querySelector('.btn-save-profile');
        const genderInput = document.querySelector('input[name="accGender"]:checked') || document.querySelector('input[name="gender"]:checked');
        const iconInput = document.getElementById('accNameIcon');
        const privacyEl = document.getElementById('privacyToggle');

        // Đọc user mới nhất từ storage để không ghi đè các thay đổi đồng thời từ thiết bị khác
        const storedUser = getUser() || currentUser || {};
        currentUser = Object.assign({}, storedUser);
        const snap = window._apAccountFormSnapshot || null;

        const newName = (nameInput ? nameInput.value.trim() : '') || 'Người dùng';
        const prevName = snap ? snap.displayName : String(storedUser.displayName || storedUser.name || '').trim();
        const nameChanged = Boolean(nameInput) && newName !== prevName;

        // Chặn người dùng thường đặt tên có chứa danh xưng đặc quyền của Admin/BQT
        const isAdmin = currentUser.role === 'admin' || currentUser.email === 'admin@aphim.io.vn';
        if (nameChanged && !isAdmin && isReservedAdminName(newName)) {
          if (typeof showToast === 'function') {
            showToast('⚠️ Tên hiển thị chứa danh xưng đặc quyền của Admin (Admin, Quản trị viên, BQT...). Vui lòng chọn tên khác!', 'error');
          } else if (typeof showCustomAlert === 'function') {
            showCustomAlert('Tên hiển thị chứa danh xưng đặc quyền của Admin (Admin, Quản trị viên, BQT...). Vui lòng chọn tên khác!', 'error');
          }
          if (nameInput) {
            nameInput.value = storedUser.displayName || storedUser.name || '';
            nameInput.focus();
          }
          return;
        }

        clearTimeout(_apFlairSaveTimer);
        window._apFlairSaveSeq = (window._apFlairSaveSeq || 0) + 1;

        // Tính diff chỉ những trường người dùng thực sự sửa trong form
        const diffPayload = {};

        if (nameChanged) {
          diffPayload.displayName = newName;
          diffPayload.name = newName;
          diffPayload.fullName = newName;
        }

        if (bioInput) {
          const cleanBio = bioInput.value.trim().slice(0, 240);
          const prevBio = snap ? snap.bio : String(storedUser.bio || '').trim().slice(0, 240);
          if (cleanBio !== prevBio) {
            diffPayload.bio = cleanBio;
          }
        }

        if (phoneInput) {
          const cleanPhone = phoneInput.value.trim();
          const prevPhone = snap ? snap.phone : String(storedUser.phone || '').trim();
          if (cleanPhone !== prevPhone) {
            diffPayload.phone = cleanPhone;
          }
        }

        if (bdayInput) {
          const cleanBday = bdayInput.value;
          const prevBday = snap ? snap.birthday : String(storedUser.birthday || '2000-01-01');
          if (cleanBday !== prevBday) {
            diffPayload.birthday = cleanBday;
          }
        }

        if (genderInput) {
          const cleanGender = genderInput.value;
          const prevGender = snap
            ? snap.gender
            : (typeof normalizeUserGender === 'function' ? (normalizeUserGender(storedUser.gender) || 'other') : (storedUser.gender || 'other'));
          if (cleanGender !== prevGender) {
            diffPayload.gender = cleanGender;
          }
        }

        if (iconInput) {
          const pickedIcon = (typeof normalizeNameIconKey === 'function')
            ? normalizeNameIconKey(iconInput.value)
            : String(iconInput.value || '').trim();
          const prevIcon = snap ? snap.nameIcon : String(storedUser.nameIcon || storedUser.name_icon || '').trim();
          let iconPending = false;
          try { iconPending = localStorage.getItem('ap_name_icon_pending') === '1'; } catch (e) { }
          if (pickedIcon !== prevIcon || iconPending) {
            diffPayload.nameIcon = pickedIcon;
            diffPayload.name_icon = pickedIcon;
          }
        }

        if (privacyEl) {
          const cleanPublic = Boolean(privacyEl.checked);
          const prevPublic = snap ? snap.isPublic : (storedUser.isPublic !== false);
          if (cleanPublic !== prevPublic) {
            diffPayload.isPublic = cleanPublic;
          }
        }

        // Nếu không có trường nào thay đổi so với dữ liệu hiện tại, không bắn PUT ghi đè
        if (Object.keys(diffPayload).length === 0) {
          if (typeof authService !== 'undefined' && authService._tokenExpired) {
            const expMsg = _getProfileSyncWarning({ tokenExpired: true }, 'thông tin tài khoản');
            if (typeof showToast === 'function') showToast(expMsg, 'error', 4000);
            else if (typeof showCustomAlert === 'function') showCustomAlert(expMsg, 'error');
            return;
          }
          if (typeof showToast === 'function') {
            showToast('✅ Thông tin tài khoản đã được cập nhật và đồng bộ!', 'success', 2000);
          }
          return;
        }

        // Đồng bộ Cloud thực sự TRƯỚC khi ghi đè localStorage & Header (chống trạng thái giả khi 401/503)
        const prevUserSnapshot = Object.assign({}, storedUser);
        const origBtnHtml = saveBtn ? saveBtn.innerHTML : '';
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.innerHTML = 'Đang lưu...';
        }

        let cloudRes = null;
        try {
          if (typeof authService !== 'undefined' && typeof authService.updateProfile === 'function') {
            cloudRes = await authService.updateProfile(diffPayload);
          } else {
            cloudRes = { success: false, savedLocalOnly: false, message: 'Dịch vụ xác thực chưa sẵn sàng.' };
          }
        } catch (err) {
          cloudRes = { success: false, savedLocalOnly: false, message: 'Lỗi kết nối máy chủ khi lưu thông tin.' };
        } finally {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = origBtnHtml || 'Lưu thay đổi';
          }
        }

        if (!_isProfileCloudSynced(cloudRes)) {
          // Giữ nguyên dữ liệu đã xác nhận từ server cho currentUser, localStorage và Header
          currentUser = Object.assign({}, prevUserSnapshot);
          try { localStorage.removeItem('ap_name_icon_pending'); } catch (e) { }
          initSidebar();
          if (typeof updateSidebarBio === 'function') updateSidebarBio(currentUser);
          if (typeof updateUserUI === 'function') updateUserUI();
          if (typeof rebuildMobileMenu === 'function') rebuildMobileMenu();
          const warnMsg = _getProfileSyncWarning(cloudRes, 'thông tin tài khoản');
          if (typeof showToast === 'function') showToast(warnMsg, 'error', 4500);
          else if (typeof showCustomAlert === 'function') showCustomAlert(warnMsg, 'error');
          return;
        }

        _syncProfileSessionBanner(false);
        currentUser = Object.assign(
          {},
          prevUserSnapshot,
          diffPayload,
          (cloudRes && cloudRes.user) ? cloudRes.user : {}
        );
        if (cloudRes && cloudRes.user) {
          if (cloudRes.user.bio !== undefined) currentUser.bio = cloudRes.user.bio;
          if (cloudRes.user.nameIcon !== undefined) {
            currentUser.nameIcon = cloudRes.user.nameIcon;
            currentUser.name_icon = cloudRes.user.nameIcon;
          } else if (cloudRes.user.name_icon !== undefined) {
            currentUser.nameIcon = cloudRes.user.name_icon;
            currentUser.name_icon = cloudRes.user.name_icon;
          }
        }

        try {
          if (diffPayload.isPublic !== undefined) localStorage.setItem('ap_privacy', diffPayload.isPublic ? 'true' : 'false');
          if (diffPayload.nameIcon !== undefined) localStorage.removeItem('ap_name_icon_pending');
        } catch (e) { }

        // Cập nhật UI sau khi Server xác nhận thành công (Sidebar, Bio, Right Card, Header)
        initSidebar();
        if (typeof updateSidebarBio === 'function') updateSidebarBio(currentUser);

        const activeDisplayName = currentUser.displayName || currentUser.name || 'Người dùng';
        const rightNameEl = document.querySelector('.avatar-panel .avatar-label');
        if (rightNameEl) {
          rightNameEl.textContent = activeDisplayName;
          if (typeof applyEquippedNameColor === 'function') applyEquippedNameColor(rightNameEl, currentUser);
        }
        const rightFlairEl = document.getElementById('rightFlairEl');
        if (rightFlairEl && typeof renderUserFlairHtml === 'function') {
          rightFlairEl.innerHTML = renderUserFlairHtml(currentUser.nameIcon || '', currentUser.gender || '', { size: 'md' });
        }
        const rightAvatarEl = document.querySelector('.avatar-panel .avatar-large');
        if (rightAvatarEl && !currentUser.avatar) {
          const letter = activeDisplayName.charAt(0).toUpperCase();
          const frameInfo = typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(currentUser) : { type: 'none', value: '' };
          rightAvatarEl.innerHTML = typeof renderAvatarWithFrame === 'function' ? renderAvatarWithFrame(letter, 68, frameInfo) : letter;
        }
        if (typeof updateUserUI === 'function') updateUserUI();
        if (typeof rebuildMobileMenu === 'function') rebuildMobileMenu();

        // Cập nhật snapshot để lần bấm Lưu tiếp theo chỉ gửi phần mới chỉnh
        window._apAccountFormSnapshot = Object.assign({}, window._apAccountFormSnapshot || {}, {
          displayName: diffPayload.displayName !== undefined ? diffPayload.displayName : (snap ? snap.displayName : String(currentUser.displayName || currentUser.name || '').trim()),
          bio: diffPayload.bio !== undefined ? diffPayload.bio : (snap ? snap.bio : String(currentUser.bio || '').trim().slice(0, 240)),
          phone: diffPayload.phone !== undefined ? diffPayload.phone : (snap ? snap.phone : String(currentUser.phone || '').trim()),
          birthday: diffPayload.birthday !== undefined ? diffPayload.birthday : (snap ? snap.birthday : String(currentUser.birthday || '2000-01-01')),
          gender: diffPayload.gender !== undefined ? diffPayload.gender : (snap ? snap.gender : (currentUser.gender || 'other')),
          nameIcon: diffPayload.nameIcon !== undefined ? diffPayload.nameIcon : (snap ? snap.nameIcon : String(currentUser.nameIcon || currentUser.name_icon || '').trim()),
          isPublic: diffPayload.isPublic !== undefined ? diffPayload.isPublic : (snap ? snap.isPublic : (currentUser.isPublic !== false))
        });

        const uid = currentUser && (currentUser.id || currentUser._id || currentUser.email);
        _broadcastCrossTab('aphim_cloud_sync_bus', { type: 'cloud_data_synced', userId: uid, timestamp: Date.now() });

        if (typeof showToast === 'function') {
          showToast('✅ Đã lưu & đồng bộ thông tin tài khoản thành công!', 'success');
        } else if (typeof showCustomAlert === 'function') {
          showCustomAlert('Đã lưu & đồng bộ thông tin tài khoản thành công!', 'success');
        }
      }

      // ─── ACCOUNT SUB-VIEWS (INFO vs PASSWORD) ───
      let currentAccountView = 'info';

      function toggleAccountView(view) {
        currentAccountView = view;
        const infoEl = document.getElementById('accountInfoView');
        const passEl = document.getElementById('accountPasswordView');
        if (!infoEl || !passEl) return;

        if (view === 'password') {
          infoEl.style.display = 'none';
          passEl.style.display = 'flex';

          // Reset fields & error message
          const oldInput = document.getElementById('pwCurrent');
          const newInput = document.getElementById('pwNew');
          const cfmInput = document.getElementById('pwConfirm');
          const errEl = document.getElementById('pwErrorMsg');
          if (oldInput) oldInput.value = '';
          if (newInput) newInput.value = '';
          if (cfmInput) cfmInput.value = '';
          if (errEl) { errEl.style.display = 'none'; errEl.textContent = ''; }
        } else {
          passEl.style.display = 'none';
          infoEl.style.display = 'flex';
        }
        setTimeout(alignAvatarPanel, 20);
        setTimeout(alignAvatarPanel, 100);
      }

      function togglePwVisibility(inputId, btn) {
        const input = document.getElementById(inputId);
        if (!input) return;
        const isPass = input.type === 'password';
        input.type = isPass ? 'text' : 'password';
        btn.innerHTML = isPass
          ? `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`
          : `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
      }

      async function submitChangePassword() {
        const oldInput = document.getElementById('pwCurrent');
        const newInput = document.getElementById('pwNew');
        const cfmInput = document.getElementById('pwConfirm');
        const errEl = document.getElementById('pwErrorMsg');
        const btn = document.getElementById('btnDoSetPassword');

        const oldPw = oldInput ? oldInput.value.trim() : '';
        const newPw = newInput ? newInput.value.trim() : '';
        const cfmPw = cfmInput ? cfmInput.value.trim() : '';

        const showErr = (msg) => {
          if (errEl) {
            errEl.textContent = msg;
            errEl.style.display = 'block';
          }
          if (typeof showToast === 'function') showToast(msg, 'error');
          else if (typeof showMessage === 'function') showMessage(msg, 'error');
          else if (typeof showCustomAlert === 'function') showCustomAlert(msg, 'error');
        };

        if (!oldPw || !newPw || !cfmPw) {
          return showErr('Vui lòng điền đầy đủ các trường mật khẩu!');
        }
        if (newPw.length < 6) {
          return showErr('Mật khẩu mới phải có ít nhất 6 ký tự!');
        }
        if (newPw !== cfmPw) {
          return showErr('Xác nhận mật khẩu mới không trùng khớp!');
        }
        if (oldPw === newPw) {
          return showErr('Mật khẩu mới không được trùng với mật khẩu hiện tại!');
        }

        if (btn) {
          btn.disabled = true;
          btn.innerHTML = '<span class="spin-loader" style="display:inline-block;width:12px;height:12px;border:2px solid #1a1000;border-top-color:transparent;border-radius:50%;animation:spin 0.6s linear infinite;margin-right:6px;vertical-align:middle;"></span>Đang xử lý...';
        }

        try {
          let result = { success: false, message: 'Vui lòng đăng nhập lại để đổi mật khẩu an toàn.' };
          if (typeof authService !== 'undefined' && typeof authService.changePassword === 'function') {
            result = await authService.changePassword(oldPw, newPw);
          }

          if (result.success) {
            if (errEl) errEl.style.display = 'none';
            if (typeof showToast === 'function') showToast('✅ Đổi mật khẩu thành công!', 'success');
            else if (typeof showMessage === 'function') showMessage('✅ Đổi mật khẩu thành công!', 'success');
            else if (typeof showCustomAlert === 'function') showCustomAlert('Đổi mật khẩu thành công!', 'success');

            if (oldInput) oldInput.value = '';
            if (newInput) newInput.value = '';
            if (cfmInput) cfmInput.value = '';

            setTimeout(() => {
              toggleAccountView('info');
            }, 1000);
          } else {
            showErr(result.message || 'Mật khẩu hiện tại không đúng!');
          }
        } catch (e) {
          showErr('Lỗi khi đổi mật khẩu: ' + (e.message || e));
        } finally {
          if (btn) {
            btn.disabled = false;
            btn.textContent = 'Đặt mật khẩu';
          }
        }
      }

      // ─── RIGHT AVATAR PANEL ALIGNMENT (CSS Grid stretch handles flush alignment) ───
      function alignAvatarPanel() {
        const avatarPanel = document.querySelector('.avatar-panel');
        if (!avatarPanel) return;
        avatarPanel.style.marginTop = '';
        avatarPanel.style.height = '';
        avatarPanel.style.minHeight = '';
      }

      window.addEventListener('resize', alignAvatarPanel);

      function setQuality(key) {
        localStorage.setItem('ap_setting_quality', key);
        switchTab('settings');
      }

      function toggleSettingSwitch(checkbox, storageKey) {
        const isChecked = checkbox.checked;
        try { localStorage.setItem(storageKey, isChecked ? 'true' : 'false'); } catch (e) { }
        const track = checkbox.nextElementSibling;
        if (track) {
          const knob = track.querySelector('.setting-toggle-knob');
          const trackW = track.clientWidth || parseFloat(track.style.width) || 48;
          const knobW = knob ? (knob.offsetWidth || parseFloat(knob.style.width) || 20) : 20;
          const slideX = Math.max(14, trackW - knobW - 6);
          if (isChecked) {
            track.style.backgroundColor = '#22c55e';
            if (knob) knob.style.transform = `translateX(${slideX}px)`;
          } else {
            track.style.backgroundColor = '#4b5563';
            if (knob) knob.style.transform = 'translateX(0px)';
          }
        }
        if (storageKey === 'ap_privacy') {
          if (!currentUser) currentUser = getUser() || {};
          currentUser.isPublic = isChecked;
          try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }
          if (typeof authService !== 'undefined' && typeof authService.updateProfile === 'function') {
            authService.updateProfile({ isPublic: isChecked }).then(res => {
              if (!_isProfileCloudSynced(res)) {
                if (typeof showToast === 'function') showToast(_getProfileSyncWarning(res, 'cài đặt riêng tư'), 'warning', 3600);
                return;
              }
              if (window._apAccountFormSnapshot) window._apAccountFormSnapshot.isPublic = isChecked;
              const uid = currentUser && (currentUser.id || currentUser._id || currentUser.email);
              _broadcastCrossTab('aphim_cloud_sync_bus', { type: 'cloud_data_synced', userId: uid, timestamp: Date.now() });
            }).catch(() => {
              if (typeof showToast === 'function') showToast(_getProfileSyncWarning(null, 'cài đặt riêng tư'), 'warning', 3600);
            });
          }
        }
      }

      function initToggles() { }

      function doLogout() {
        try { sessionStorage.setItem('ap_explicit_logout', '1'); } catch (e) { }
        if (typeof authService !== 'undefined' && typeof authService.logout === 'function') {
          authService.logout();
          return;
        }
        try {
          localStorage.removeItem('cinestream_user');
          localStorage.removeItem('cinestream_token');
          localStorage.removeItem('user');
          localStorage.removeItem('token');
        } catch (e) { }
        window.location.href = '/';
      }

      // ─── INITIALIZATION ───
      function initProfilePage() {
        try {
          currentUser = getUser();
          if (currentUser && typeof updateUserUI === 'function') {
            // updateUserUI() đã bao gồm gọi initSidebar() bên trong
            updateUserUI();
          } else {
            initSidebar();
          }
        } catch (e) {
          try { initSidebar(); } catch (err) { }
        }
        try {
          if (window.GamificationCore && typeof window.GamificationCore.updateHeaderChips === 'function') {
            window.GamificationCore.updateHeaderChips();
          }
        } catch (e) { }
        try {
          const oldLb = localStorage.getItem('ap_real_leaderboard') || '';
          if (oldLb.includes('Trần Gia Bảo') || oldLb.includes('Ngọc Mai Cinema')) {
            localStorage.removeItem('ap_real_leaderboard');
          }
        } catch (e) { }

        try {
          const urlParams = new URLSearchParams(window.location.search);
          const isMobile = window.innerWidth < 1024;
          let savedTab = null;
          try { savedTab = sessionStorage.getItem('aphim_active_profile_tab'); } catch (e) { }

          let tab = urlParams.get('tab');
          const notifId = urlParams.get('notifId');
          if (notifId) {
            tab = 'notifications';
            setTimeout(() => {
              if (typeof openProfileNotifDetail === 'function') {
                openProfileNotifDetail(notifId);
              }
            }, 200);
          }
          const path = window.location.pathname.toLowerCase();
          if (!tab) {
            if (path.includes('lich-su')) tab = 'history';
            else if (path.includes('yeu-thich')) tab = 'favorites';
            else if (path.includes('watchlist') || path.includes('xem-sau')) tab = 'watchlist';
            else if (path.includes('cinema') || path.includes('rap-phim')) tab = 'cinema';
            else if (path.includes('thanh-tuu')) tab = 'achievements';
            else if (path.includes('cua-hang') || path.includes('shop')) tab = 'shop';
            else if (path.includes('cai-dat')) tab = 'settings';
            else if (path.includes('thong-bao')) tab = 'notifications';
            else if (isMobile) {
              tab = 'account';
            }
            else if (savedTab) tab = savedTab;
            else tab = window.__PROFILE_INITIAL_TAB__ || 'account';
          }

          const layout = document.querySelector('.profile-layout');
          if (isMobile && layout) {
            layout.classList.remove('mobile-view-hub');
            layout.classList.add('mobile-view-detail');
          }

          if (tab === 'password' || tab === 'matkhau') {
            switchTab('account', { replace: true });
            toggleAccountView('password');
          } else {
            switchTab(tab, { replace: true });
            if (urlParams.get('sub') === 'password') {
              toggleAccountView('password');
            }
          }
        } catch (err) {
          console.error('[Profile] Init switchTab error:', err);
          try { switchTab('account', { replace: true }); } catch (e) { }
        }
        requestAnimationFrame(alignAvatarPanel);
        try { _syncProfileSessionBanner(); } catch (e) { }
        try { updateProfileNotifBadge(); } catch (e) { }
        try {
          if (typeof fetchProfileNotificationsFromServer === 'function') {
            fetchProfileNotificationsFromServer();
          }
        } catch (e) { }
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initProfilePage, { once: true });
      } else {
        initProfilePage();
      }

      // Safety fallback chỉ chạy khi #tabPanel chưa có nội dung hoặc vẫn còn SSR skeleton
      window.addEventListener('load', function () {
        const panel = document.getElementById('tabPanel');
        if (!panel || !panel.innerHTML.trim() || panel.querySelector('.profile-panel-skeleton')) {
          initProfilePage();
        }
      }, { once: true });

      // ─── LEGACY & GLOBAL EXPORTS ───
      window.switchTab = switchTab;
      window.renderTab = renderTab;
      window.initProfilePage = initProfilePage;
      window.switchProfileTab = (tab) => switchTab(tab);
      window.selectQualitySetting = setQuality;
      window.toggleSettingSwitch = toggleSettingSwitch;
      window.toggleAccountView = toggleAccountView;
      window.submitChangePassword = submitChangePassword;
      window.togglePwVisibility = togglePwVisibility;
      window.alignAvatarPanel = alignAvatarPanel;
      window.renderProfileNotifications = renderProfileNotifications;
      window.filterProfileNotifs = filterProfileNotifs;
      window.onSearchProfileNotifs = onSearchProfileNotifs;
      window.toggleProfileNotifRead = toggleProfileNotifRead;
      window.deleteProfileNotif = deleteProfileNotif;
      window.markAllProfileNotifsRead = markAllProfileNotifsRead;
      window.clearReadProfileNotifs = clearReadProfileNotifs;
      window.updateProfileNotifBadge = updateProfileNotifBadge;
      window.openProfileNotifDetail = openProfileNotifDetail;
      window.closeProfileNotifDetail = closeProfileNotifDetail;
      window.changeProfileNotifPage = changeProfileNotifPage;

      // Tự động làm mới khi danh sách yêu thích được cập nhật từ bất kỳ đâu
      window.addEventListener('favoritesUpdated', function (e) {
        if (typeof currentTab !== 'undefined' && currentTab === 'favorites') {
          renderTab('favorites');
        }
        try {
          const count = (e.detail && Array.isArray(e.detail)) ? e.detail.length : (JSON.parse(localStorage.getItem('cinestream_favorites') || '[]').length);
          const favEl = document.getElementById('sidebarFavCount');
          if (favEl) favEl.textContent = count;
          const badgeEl = document.getElementById('headerBadge');
          if (badgeEl && currentTab === 'favorites') badgeEl.textContent = `${count} phim đã lưu`;
        } catch (err) { }
      });

      // Tự động làm mới khi lịch sử xem được cập nhật từ bất kỳ đâu
      window.addEventListener('watchHistoryUpdated', function (e) {
        if (typeof currentTab !== 'undefined' && currentTab === 'history') {
          renderTab('history');
        }
        try {
          const count = (e.detail && Array.isArray(e.detail)) ? e.detail.length : (JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]').length);
          const histEl = document.getElementById('sidebarHistCount');
          if (histEl) histEl.textContent = count;
          const badgeEl = document.getElementById('headerBadge');
          if (badgeEl && currentTab === 'history') badgeEl.textContent = `${count} bộ phim`;
        } catch (err) { }
      });

      // Tự động làm mới khi danh sách phát được tạo / cập nhật / thêm phim từ bất kỳ đâu
      window.addEventListener('ap:playlists-updated', function (e) {
        if (typeof currentTab !== 'undefined' && (currentTab === 'watchlist' || currentTab === 'playlists')) {
          renderTab('watchlist');
        }
        try {
          const playlists = (e.detail && Array.isArray(e.detail)) ? e.detail : (typeof playlistService !== 'undefined' ? playlistService.getAll() : JSON.parse(localStorage.getItem('cinestream_playlists') || '[]'));
          const count = (playlists && Array.isArray(playlists)) ? playlists.length : 0;
          const badgeEl = document.getElementById('headerBadge');
          if (badgeEl && (currentTab === 'watchlist' || currentTab === 'playlists')) badgeEl.textContent = `${count} danh sách`;
        } catch (err) { }
      });

      window.addEventListener('storage', function (e) {
        if (e.key === 'cinestream_playlists' || e.key === 'ap_playlists') {
          if (typeof currentTab !== 'undefined' && (currentTab === 'watchlist' || currentTab === 'playlists')) {
            renderTab('watchlist');
          }
        } else if (
          e.key === 'cinestream_notifications' ||
          (e.key && (e.key.startsWith('ap_notifs_') || e.key.startsWith('ap_deleted_notifs')))
        ) {
          try { updateProfileNotifBadge(); } catch (err) { }
          if (typeof syncProfileNotifPanelIfNeeded === 'function') {
            syncProfileNotifPanelIfNeeded(false);
          }
        }
      });

      // Lắng nghe Cloud Sync để tự động render lại tab hiện tại & sidebar
      const onCloudStateChanged = function (e) {
        currentUser = getUser();
        initSidebar();

        // Cập nhật số dư Xu trên toàn bộ header và card
        if (window.GamificationCore && typeof window.GamificationCore.updateHeaderChips === 'function') {
          window.GamificationCore.updateHeaderChips();
        }

        if (typeof currentTab !== 'undefined') {
          if (currentTab === 'shop') {
            // Cập nhật số dư Xu + đồng bộ lại trạng thái thẻ đang trang bị / đã sở hữu từ cloud
            const shopCoinEl = document.querySelector('.shop-coin-amount');
            if (shopCoinEl) {
              const currentXu = getProfileCoins(currentUser);
              shopCoinEl.innerHTML = `${currentXu.toLocaleString()} <span style="font-size: 11px; font-weight: 700; color: #94a3b8;">Xu</span>`;
            }
            if (window.AP_PROFILE_SHOP_DATA && window.AP_PROFILE_SHOP_DATA.allShopData) {
              if (typeof _shopFastRefresh === 'function') {
                _shopFastRefresh(null);
              } else {
                renderTab('shop');
              }
            } else {
              renderTab('shop');
            }
          } else if (currentTab === 'achievements') {
            // Khi đang ở tab bảng vinh danh / thành tựu, cập nhật level badge mà không phá hủy DOM gây giật cuộn trang
            const userLvl = document.getElementById('userLevelBadge');
            if (userLvl && window.GamificationCore) {
              const curXP = window.GamificationCore.getXP();
              const lvlInfo = window.GamificationCore.calculateLevel(curXP);
              userLvl.textContent = `Lv.${lvlInfo.level}`;
            }
          } else if (currentTab === 'account') {
            if (window._apInlineFlairSyncing || (window._apFlairInFlightCount || 0) > 0) return;
            const active = document.activeElement;
            const panelEl = document.getElementById('tabPanel');
            // CHỈ bỏ qua re-render nếu người dùng đang gõ/chọn trong INPUT, TEXTAREA hoặc SELECT (KHÔNG chặn BUTTON!)
            const isInteractingInForm = active && panelEl && panelEl.contains(active)
              && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');
            const isPasswordViewOpen = (typeof currentAccountView !== 'undefined' && currentAccountView === 'password');
            if (!isInteractingInForm && !isPasswordViewOpen) {
              const prevScroll = window.scrollY;
              renderTab('account');
              if (prevScroll > 0) {
                requestAnimationFrame(() => window.scrollTo({ top: prevScroll, behavior: 'instant' }));
              }
            }
          } else if (currentTab === 'notifications') {
            // Signature-gated sync: avoids wiping #tabPanel or causing load bounce on cloud profile sync
            if (typeof syncProfileNotifPanelIfNeeded === 'function') {
              syncProfileNotifPanelIfNeeded(false);
            }
          } else {
            const prevScroll = window.scrollY;
            renderTab(currentTab);
            if (prevScroll > 0) {
              requestAnimationFrame(() => {
                window.scrollTo({ top: prevScroll, behavior: 'instant' });
              });
            }
          }
        }
      };
      window.addEventListener('auth:profileSynced', function (e) {
        _syncProfileSessionBanner(false);
        onCloudStateChanged(e);
      });
      window.addEventListener('auth:profileUpdated', function (e) {
        _syncProfileSessionBanner(false);
        onCloudStateChanged(e);
      });
      window.addEventListener('ap:user-updated', onCloudStateChanged);
      window.addEventListener('auth:sessionExpired', function () {
        _syncProfileSessionBanner(true);
      });
      window.addEventListener('auth:login', function () {
        _syncProfileSessionBanner(false);
        if (typeof fetchProfileNotificationsFromServer === 'function') {
          fetchProfileNotificationsFromServer(true);
        }
      });
      window.addEventListener('auth:tokenRefreshed', function () {
        _syncProfileSessionBanner(false);
        if (typeof fetchProfileNotificationsFromServer === 'function') {
          fetchProfileNotificationsFromServer(true);
        }
      });
      // ═══════════════════════════════════════════════════════
      // 📱 MOBILE SMOOTH HORIZONTAL SCROLL & GHOST-CLICK GUARD
      // Chống giật, mượt mà 60fps & chống click nhầm khi vuốt ngang
      // ═══════════════════════════════════════════════════════
      (function initMobileHorizontalScrollGuard() {
        const SELECTORS = [
          '.shop-tabs-bar',
          '.shop-rarity-pills',
          '.notif-filter-tabs',
          '.ap-gamify-tabs',
          '.profile-quick-actions',
          '.lb-filter-bar .lb-tf-group',
          '.lb-tf-group',
          '.profile-segmented-nav'
        ];

        function attachGuard(container) {
          if (!container || container._mobileGuardAttached) return;
          container._mobileGuardAttached = true;

          let startX = 0;
          let startY = 0;
          let isSwiping = false;
          let swipeTimer = null;

          // Bắt đầu chạm
          container.addEventListener('touchstart', function (e) {
            if (e.touches && e.touches.length > 0) {
              startX = e.touches[0].clientX;
              startY = e.touches[0].clientY;
            }
            isSwiping = false;
            if (swipeTimer) clearTimeout(swipeTimer);
          }, { passive: true });

          // Khi vuốt ngang
          container.addEventListener('touchmove', function (e) {
            if (e.touches && e.touches.length > 0) {
              const dx = Math.abs(e.touches[0].clientX - startX);
              const dy = Math.abs(e.touches[0].clientY - startY);
              // Nếu di chuyển quá 6px -> đánh dấu là đang swipe, không phải tap
              if (dx > 6 || dy > 6) {
                isSwiping = true;
              }
            }
          }, { passive: true });

          // Khi nhấc tay
          container.addEventListener('touchend', function () {
            if (isSwiping) {
              // Giữ cờ isSwiping trong 80ms để chặn triệt để sự kiện click trễ của mobile browser
              if (swipeTimer) clearTimeout(swipeTimer);
              swipeTimer = setTimeout(() => {
                isSwiping = false;
              }, 80);
            }
          }, { passive: true });

          container.addEventListener('touchcancel', function () {
            isSwiping = false;
          }, { passive: true });

          // Chặn triệt để ghost-click ở capture phase
          container.addEventListener('click', function (e) {
            if (isSwiping) {
              e.preventDefault();
              e.stopPropagation();
              e.stopImmediatePropagation();
              isSwiping = false;
              return false;
            }
          }, true);
        }

        function scanAndAttach() {
          if (window.innerWidth > 1024) return;
          SELECTORS.forEach(sel => {
            document.querySelectorAll(sel).forEach(attachGuard);
          });
        }

        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', scanAndAttach);
        } else {
          scanAndAttach();
        }

        // Tự động gắn guard cho các tab/container mới render (có rAF throttle chống giật trên mobile)
        let _mobileGuardRaf = false;
        const observer = new MutationObserver(() => {
          if (window.innerWidth > 1024 || _mobileGuardRaf) return;
          _mobileGuardRaf = true;
          requestAnimationFrame(() => {
            _mobileGuardRaf = false;
            scanAndAttach();
          });
        });
        const observeTarget = document.getElementById('tabPanel') || document.body;
        observer.observe(observeTarget, { childList: true, subtree: true });
      })();

      // 🚫 Proactive Clean-up of any Banner Ads on Profile
      (function removeProfileAds() {
        ['aphimAdTop', 'aphimAdCatfish'].forEach(id => {
          const el = document.getElementById(id);
          if (el) { el.style.setProperty('display', 'none', 'important'); el.remove(); }
        });
        document.querySelectorAll('.aphim-ad-top-wrapper, .aphim-catfish-wrapper, .aphim-ads-container').forEach(el => {
          el.style.setProperty('display', 'none', 'important');
          el.remove();
        });
      })();
      document.addEventListener('DOMContentLoaded', function () {
        ['aphimAdTop', 'aphimAdCatfish'].forEach(id => {
          const el = document.getElementById(id);
          if (el) { el.style.setProperty('display', 'none', 'important'); el.remove(); }
        });
      });

        (function removeProfileFloatingDocks() {
          ['floatingDockContainer', 'themeToggleFab'].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) { el.style.setProperty('display', 'none', 'important'); el.remove(); }
          });
        })();
        document.addEventListener('DOMContentLoaded', function () {
          ['floatingDockContainer', 'themeToggleFab'].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) { el.style.setProperty('display', 'none', 'important'); el.remove(); }
          });
        });

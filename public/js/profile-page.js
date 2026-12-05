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

      function applyEquippedBanner(coverEl, u) {
        const targets = coverEl ? [coverEl] : Array.from(document.querySelectorAll('#sidebarCoverEl, .sidebar-cover, #rightCoverEl, .avatar-panel-cover'));
        if (!targets || targets.length === 0) return;
        const bannerId = (u && u.equippedBanner) || localStorage.getItem('ap_equipped_banner') || 'banner_default';
        const banner = BANNERS_MAP[bannerId] || BANNERS_MAP['banner_default'];
        const isLight = typeof document !== 'undefined' && document.documentElement && document.documentElement.classList.contains('light-mode');

        let activeBgStyle = (banner && banner.bgStyle) || '';
        if (bannerId === 'banner_default' || bannerId === 'none') {
          activeBgStyle = isLight
            ? 'background: linear-gradient(180deg, #f1f5f9 0%, #ffffff 100%) !important;'
            : 'background: linear-gradient(180deg, #1e293b 0%, #0b0f19 100%) !important;';
        }

        targets.forEach(el => {
          if (!el) return;
          Array.from(el.classList).forEach(c => {
            if (c.startsWith('ap-banner-')) el.classList.remove(c);
          });
          el.classList.add(`ap-banner-${bannerId}`);
          if (bannerId !== 'banner_default' && bannerId !== 'none') {
            el.classList.add('has-custom-banner');
          } else {
            el.classList.remove('has-custom-banner');
          }

          const isSidebar = el.id === 'sidebarCoverEl' || el.classList.contains('sidebar-cover');
          const isRight = el.classList.contains('avatar-panel-cover') || el.id === 'rightCoverEl';
          if (activeBgStyle) {
            if (isSidebar) {
              el.setAttribute('style', `${activeBgStyle} position: absolute; top: 0; left: 0; right: 0; bottom: 0; width: 100%; height: 100%; min-height: 100%; border-radius: inherit; z-index: 1; overflow: hidden; transition: all 0.3s ease;`);
            } else {
              const h = isRight ? '105px' : '120px';
              el.setAttribute('style', `${activeBgStyle} height: ${h}; min-height: ${h}; position: relative; overflow: hidden; flex-shrink: 0; transition: all 0.3s ease;`);
            }
          }
        });

        // Tự động đồng bộ ánh xạ hào quang ở mép dưới header
        if (typeof window.applyProfileBannerAura === 'function') {
          window.applyProfileBannerAura(bannerId);
        }
        window.dispatchEvent(new CustomEvent('aphim:banner-equipped', { detail: { bannerId } }));
      }
      window.applyEquippedBanner = applyEquippedBanner;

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
          if (emailEl) {
            if (u.email) {
              emailEl.textContent = u.email;
              emailEl.style.display = 'block';
            } else {
              emailEl.style.display = 'none';
            }
          }

          const letter = displayName.charAt(0).toUpperCase();
          const frameInfo = typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(u) : { type: 'none', value: '' };

          const uid = (u && (u.id || u._id || u.email)) || '';
          const savedAvatar = (u && (u.avatar || u.avatar_url))
            || (uid ? localStorage.getItem(`avatar_${uid}`) : null)
            || localStorage.getItem('user_avatar')
            || '';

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

        // ── Hàm cập nhật danh hiệu đang trang bị (Thay thế ô Thành viên VIP) ──
        function updateSidebarEquippedTitle(u) {
          if (!u) u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : (typeof getUser === 'function' ? getUser() : {});
          const vipBadge = document.getElementById('sidebarVipBadge');
          const titleEl = document.getElementById('sidebarEquippedTitle');
          const titleText = document.getElementById('sidebarEquippedTitleText');

          // Ưu tiên: user object > localStorage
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

          // Lọc bỏ badge mặc định (LV.15 là badge mặc định khi chưa trang bị)
          const isDefault = !equipped || equipped === 'LV.15' || equipped === '' || equipped === 'Thành viên VIP';

          if (!isDefault && titleEl) {
            // Đã có danh hiệu -> Ẩn ô "Thành viên VIP" và hiển thị danh hiệu thay thế
            if (vipBadge) {
              vipBadge.style.display = 'none';
            }
            titleEl.classList.add('show');
            titleEl.style.display = 'inline-flex';
            titleEl.title = 'Danh hiệu đang trang bị: ' + equipped;

            const textLower = equipped.toLowerCase();
            if (textLower.includes('admin')) {
              titleEl.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;"><path d="M2 19h20v2H2v-2zm1-3l2.5-9 4.5 4 4-7 4 7 4.5-4L21 16H3z" fill="#ffffff"/><circle cx="12" cy="5" r="1.5" fill="#fde047"/></svg><span id="sidebarEquippedTitleText">${equipped}</span>`;
              titleEl.style.cssText = 'display:inline-flex; align-items:center; gap:5px; padding:3px 10px; border-radius:999px; font-size:10.5px; font-weight:900; background:linear-gradient(135deg, #ef4444 0%, #b91c1c 100%); color:#ffffff; border:1px solid rgba(255,255,255,0.4); box-shadow:0 0 12px rgba(239,68,68,0.5); cursor:default;';
            } else if (textLower.includes('vvip')) {
              titleEl.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;"><path d="M12 2L2 9l10 13L22 9L12 2zm0 3.2L18.4 9H5.6L12 5.2z" fill="#60a5fa"/></svg><span id="sidebarEquippedTitleText">${equipped}</span>`;
              titleEl.style.cssText = 'display:inline-flex; align-items:center; gap:5px; padding:3px 10px; border-radius:999px; font-size:10.5px; font-weight:900; background:linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 100%); color:#93c5fd; border:1px solid rgba(96,165,250,0.5); box-shadow:0 0 12px rgba(37,99,235,0.5); cursor:default;';
            } else if (textLower.includes('vip')) {
              titleEl.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;"><path d="M2 19h20v2H2v-2zm1-3l2.5-9 4.5 4 4-7 4 7 4.5-4L21 16H3z" fill="#1a1000"/></svg><span id="sidebarEquippedTitleText">${equipped}</span>`;
              titleEl.style.cssText = 'display:inline-flex; align-items:center; gap:5px; padding:3px 10px; border-radius:999px; font-size:10.5px; font-weight:900; background:linear-gradient(135deg, #fcd576 0%, #d97706 100%); color:#1a1000; border:1px solid rgba(252,213,118,0.7); box-shadow:0 0 12px rgba(252,213,118,0.45); cursor:default;';
            } else if (textLower.includes('mọt phim') || textLower.includes('pink') || textLower.includes('sakura')) {
              titleEl.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;"><path d="M12 2a4 4 0 0 1 4 4c0 3-4 7-4 7s-4-4-4-7a4 4 0 0 1 4-4zm-7 7a4 4 0 0 1 4 4c0 3-4 7-4 7s-4-4-4-7a4 4 0 0 1 4-4zm14 0a4 4 0 0 1 4 4c0 3-4 7-4 7s-4-4-4-7a4 4 0 0 1 4-4z" fill="#f472b6"/></svg><span id="sidebarEquippedTitleText">${equipped}</span>`;
              titleEl.style.cssText = 'display:inline-flex; align-items:center; gap:5px; padding:3px 10px; border-radius:999px; font-size:10.5px; font-weight:800; background:linear-gradient(135deg, rgba(244,114,182,0.25), rgba(219,39,119,0.25)); color:#f472b6; border:1px solid rgba(244,114,182,0.5); box-shadow:0 0 10px rgba(244,114,182,0.35); cursor:default;';
            } else if (textLower.includes('cinephile') || textLower.includes('cyber') || textLower.includes('lôi')) {
              titleEl.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;"><path d="M11 21l1-7H7l7-12-1 7h5l-7 12z" fill="#38bdf8"/></svg><span id="sidebarEquippedTitleText">${equipped}</span>`;
              titleEl.style.cssText = 'display:inline-flex; align-items:center; gap:5px; padding:3px 10px; border-radius:999px; font-size:10.5px; font-weight:800; background:linear-gradient(135deg, rgba(56,189,248,0.25), rgba(2,132,199,0.25)); color:#38bdf8; border:1px solid rgba(56,189,248,0.5); box-shadow:0 0 10px rgba(56,189,248,0.35); cursor:default;';
            } else {
              titleEl.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;"><path d="M12 2l2.4 7.4H22l-6 4.5 2.3 7.1-6.3-4.6-6.3 4.6 2.3-7.1-6-4.5h7.6z" fill="#fcd576"/></svg><span id="sidebarEquippedTitleText">${equipped}</span>`;
              titleEl.style.cssText = 'display:inline-flex; align-items:center; gap:5px; padding:3px 10px; border-radius:999px; font-size:10.5px; font-weight:800; background:linear-gradient(135deg, rgba(139,92,246,0.22), rgba(99,102,241,0.12)); border:1px solid rgba(139,92,246,0.35); color:#a78bfa; cursor:default;';
            }
          } else {
            // Không có danh hiệu -> Hiển thị lại "Thành viên VIP"
            if (vipBadge) {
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
                <textarea id="bioModalInput" maxlength="160" placeholder="Ví dụ: Mê phim hoạt hình Ghibli & anime phép thuật ✨" style="width:100%;border:none !important;outline:none !important;box-shadow:none !important;-webkit-appearance:none;appearance:none;background:transparent !important;color:${isLight ? '#0f172a' : '#ffffff'};font-size:14px;font-family:inherit;line-height:1.5;resize:none;min-height:90px;box-sizing:border-box;display:block;padding:0;margin:0;" oninput="handleBioInput(this)">${currentBio}</textarea>
                
                <!-- Bottom Toolbar inside input (Char Count) -->
                <div style="display:flex;align-items:center;justify-content:flex-end;margin-top:8px;padding-top:6px;border-top:1px solid ${isLight ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)'};">
                  <span id="bioModalCharCount" style="font-size:11.5px;color:${isLight ? '#94a3b8' : '#64748b'};font-weight:700;letter-spacing:0.3px;">${currentBio.length}/160</span>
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
            input.value = (current + ' • ' + text).slice(0, 160);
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
          if (countEl) countEl.textContent = `${el.value.length}/160`;
          const saveBtn = document.getElementById('bioModalSaveBtn');
          if (saveBtn) {
            saveBtn.style.opacity = '1';
          }
        }
        window.handleBioInput = handleBioInput;
        window.handleBioInput = handleBioInput;

        function saveBioFromModal() {
          const input = document.getElementById('bioModalInput');
          const newBio = input ? input.value.trim() : '';

          if (!currentUser) currentUser = (typeof getUser === 'function' ? getUser() : {}) || {};
          currentUser.bio = newBio;

          try {
            localStorage.setItem('cinestream_user', JSON.stringify(currentUser));
            localStorage.setItem('user_bio', newBio);
          } catch (e) { }

          if (typeof authService !== 'undefined') {
            if (authService.currentUser) authService.currentUser.bio = newBio;
            if (typeof authService.updateProfile === 'function') {
              authService.updateProfile({ bio: newBio });
            }
          }

          // Đồng bộ với textarea Giới thiệu bản thân ở mục Sửa hồ sơ
          const accBio = document.getElementById('accBio');
          if (accBio) accBio.value = newBio;

          // Cập nhật giao diện thanh Bio ngay lập tức
          updateSidebarBio(currentUser);
          closeBioModal();

          if (typeof showToast === 'function') {
            showToast('✨ Đã cập nhật tiểu sử thành công!', 'success');
          } else {
            alert('✨ Đã cập nhật tiểu sử thành công!');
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

      function setTabMoviePage(tabKey, p) {
        window._movieTabPages = window._movieTabPages || {};
        window._movieTabPages[tabKey] = Math.max(1, p);
        if (tabKey === 'favorites' || tabKey === 'history' || tabKey === 'cinema') {
          renderTab(tabKey);
        } else if (tabKey === 'watchlist' || tabKey === 'playlists' || tabKey === 'playlist_movies' || tabKey === 'playlists_list') {
          renderTab('watchlist');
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

      function renderMoviePagination(tabKey, curPage, totalPages, totalItems) {
        if (totalPages <= 1) return '';

        let pagePills = '';
        for (let p = 1; p <= totalPages; p++) {
          if (p === 1 || p === totalPages || (p >= curPage - 2 && p <= curPage + 2)) {
            const isCur = p === curPage;
            pagePills += `
                <button onclick="setTabMoviePage('${tabKey}', ${p})" class="shop-pill-btn ${isCur ? 'active' : ''}" style="
                    min-width: 32px; height: 32px; padding: 0 8px; border-radius: 9px; font-size: 12px; font-weight: ${isCur ? '900' : '700'}; cursor: pointer; transition: all 0.2s ease;
                    background: ${isCur ? 'linear-gradient(135deg, #fcd576 0%, #f59e0b 50%, #d97706 100%)' : 'rgba(255,255,255,0.05)'};
                    border: ${isCur ? 'none' : '1px solid rgba(255,255,255,0.09)'};
                    color: ${isCur ? '#1a1000' : '#94a3b8'};
                    box-shadow: ${isCur ? '0 4px 12px rgba(245, 158, 11, 0.35)' : 'none'};
                    display: inline-flex; align-items: center; justify-content: center;
                ">
                    ${p}
                </button>
            `;
          } else if (p === curPage - 3 || p === curPage + 3) {
            pagePills += `<span style="color: #64748b; font-weight: 800; padding: 0 4px; font-size: 12px;">...</span>`;
          }
        }

        return `
            <div class="shop-pagination-bar tab-movies-pagination-bar" style="display: flex; align-items: center; justify-content: center; gap: 5px; margin-top: auto; padding: 14px 6px 10px; flex-wrap: nowrap; width: 100%; box-sizing: border-box; border-top: none;">
                <button onclick="setTabMoviePage('${tabKey}', ${curPage - 1})" class="shop-page-nav-btn shop-page-prev-btn" ${curPage <= 1 ? 'disabled' : ''} style="
                    display: inline-flex; align-items: center; gap: 4px; padding: 6px 10px; border-radius: 9px;
                    font-size: 11.5px; font-weight: 700; cursor: ${curPage <= 1 ? 'not-allowed' : 'pointer'}; transition: all 0.2s ease; flex-shrink: 0; white-space: nowrap;
                ">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="M15 18l-6-6 6-6"/></svg>
                    <span>Trang trước</span>
                </button>
                
                <div style="display: flex; align-items: center; gap: 4px; flex-wrap: nowrap; flex-shrink: 0;">
                    ${pagePills}
                </div>

                <button onclick="setTabMoviePage('${tabKey}', ${curPage + 1})" class="shop-page-nav-btn shop-page-next-btn" ${curPage >= totalPages ? 'disabled' : ''} style="
                    display: inline-flex; align-items: center; gap: 4px; padding: 6px 10px; border-radius: 9px;
                    font-size: 11.5px; font-weight: 700; cursor: ${curPage >= totalPages ? 'not-allowed' : 'pointer'}; transition: all 0.2s ease; flex-shrink: 0; white-space: nowrap;
                ">
                    <span>Trang sau</span>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="M9 18l6-6-6-6"/></svg>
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

            const ITEMS_PER_PAGE = 12;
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

            const ITEMS_PER_PAGE = 12;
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

            const ITEMS_PER_PAGE = 12;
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
            panel.innerHTML = renderProfileNotifications();
            if (typeof fetchProfileNotificationsFromServer === 'function') {
              fetchProfileNotificationsFromServer();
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
        const savedAvatar = (u && (u.avatar || u.avatar_url)) || (uid ? localStorage.getItem(`avatar_${uid}`) : null) || localStorage.getItem('user_avatar') || '';
        const innerContent = savedAvatar
          ? `<img src="${_safeUrl(savedAvatar, '')}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.outerHTML='<span style=\\'width:100%;height:100%;border-radius:50%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#fde68a,#f59e0b);font-size:26px;font-weight:900;color:#1a1000;\\'>${_escHtml(letter)}</span>'">`
          : `<span style="width:100%;height:100%;border-radius:50%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#fde68a 0%,#f59e0b 100%);font-size:26px;font-weight:900;color:#1a1000;box-shadow:0 4px 14px rgba(245,158,11,0.32),inset 0 1px 2px rgba(255,255,255,0.55);">${_escHtml(letter)}</span>`;
        const avatarHtml = typeof renderAvatarWithFrame === 'function' ? renderAvatarWithFrame(innerContent, 68, frameInfo) : innerContent;
        const coins = getProfileCoins(u);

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
                                <input type="text" id="accDisplayName" class="form-input" value="${_escHtml(u.displayName || u.name || '')}" placeholder="Nhập tên của bạn" oninput="previewDisplayName(this.value)" style="padding:9px 13px;width:100%;box-sizing:border-box;">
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
                                <label class="form-label" style="font-size:11px; margin-bottom:5px;">Giới tính</label>
                                <div class="gender-group" style="display:flex; gap:6px;">
                                    <label class="gender-option" style="flex:1; padding:8px 4px;">
                                        <input type="radio" name="accGender" value="male" ${u.gender === 'male' || !u.gender ? 'checked' : ''}>
                                        <span class="gender-badge">Nam</span>
                                    </label>
                                    <label class="gender-option" style="flex:1; padding:8px 4px;">
                                        <input type="radio" name="accGender" value="female" ${u.gender === 'female' ? 'checked' : ''}>
                                        <span class="gender-badge">Nữ</span>
                                    </label>
                                    <label class="gender-option" style="flex:1; padding:8px 4px;">
                                        <input type="radio" name="accGender" value="other" ${u.gender === 'other' ? 'checked' : ''}>
                                        <span class="gender-badge">Khác</span>
                                    </label>
                                </div>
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
                                <label class="form-label" style="font-size:11px; margin-bottom:5px;">Giới thiệu bản thân</label>
                                <textarea id="accBio" class="form-input form-textarea" style="resize:none; padding:10px 13px; width:100%; box-sizing:border-box;" placeholder="Giới thiệu ngắn về thể loại phim yêu thích...">${_escHtml(u.bio || '')}</textarea>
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
                        <div class="avatar-label ${typeof getEquippedNameColorClass === 'function' ? getEquippedNameColorClass(u) : ''}" style="${typeof getEquippedNameColorStyle === 'function' ? getEquippedNameColorStyle(u) : ''}">${_escHtml(u.displayName || u.name || 'Người dùng')}</div>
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

        if (!newGrid) { renderTab('shop'); return; }

        // Update coin balance if changed
        if (newCoin && coinEl) coinEl.innerHTML = newCoin.innerHTML;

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

        // ── Animate the grid out then swap ──
        const slideOut = direction === 'next' ? 'translateX(-28px)' :
          direction === 'prev' ? 'translateX(28px)' : 'translateX(0)';
        const slideIn = direction === 'next' ? 'translateX(28px)' :
          direction === 'prev' ? 'translateX(-28px)' : 'translateX(0)';

        gridEl.style.transition = 'opacity 0.12s ease, transform 0.12s ease';
        gridEl.style.opacity = '0';
        gridEl.style.transform = slideOut;

        requestAnimationFrame(function () {
          setTimeout(function () {
            // Swap the grid
            newGrid.style.opacity = '0';
            newGrid.style.transform = slideIn;
            gridEl.replaceWith(newGrid);

            // Swap page info bar (Hiển thị X / Y)
            if (newInfo && infoEl) infoEl.replaceWith(newInfo);
            if (newCount && countEl) countEl.replaceWith(newCount);

            // Swap pagination bar
            if (newBar && pageBar) pageBar.replaceWith(newBar);
            else if (newBar && !pageBar) {
              const shopBody = panel.querySelector('.shop-body-scroll') || panel;
              if (shopBody) shopBody.appendChild(newBar);
            } else if (!newBar && pageBar) {
              pageBar.remove();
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
        s.src = '/js/profile-shop-data.js?v=20261130a';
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

        // User inventory & equipped items
        let userItems = [];
        try { userItems = JSON.parse(localStorage.getItem('ap_user_items') || '["frame_none","color_default","banner_default","frame_single"]'); } catch (e) { userItems = ["frame_none", "color_default", "banner_default"]; }

        const equippedFrame = localStorage.getItem('ap_equipped_frame') || 'frame_none';
        const equippedColor = localStorage.getItem('ap_equipped_color') || 'color_default';
        const equippedBanner = localStorage.getItem('ap_equipped_banner') || 'banner_default';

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

        let catItems = allShopData[curCat] || allShopData.frame;

        // 1. Filter by Rarity / Owned status
        if (curRarity === 'owned') {
          catItems = catItems.filter(it => userItems.includes(it.id) || it.price === 0 || equippedFrame === it.id || equippedColor === it.id || equippedBanner === it.id);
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
          const isEquippedA = (curCat === 'frame' && equippedFrame === a.id) || (curCat === 'name_color' && equippedColor === a.id) || (curCat === 'banner' && equippedBanner === a.id);
          const isEquippedB = (curCat === 'frame' && equippedFrame === b.id) || (curCat === 'name_color' && equippedColor === b.id) || (curCat === 'banner' && equippedBanner === b.id);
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

        // 3. Ultra Fast Pagination (24 items for name_color, 20 for frames/banners = 4 rows × 5 cols exactly, no empty cells)
        const ITEMS_PER_PAGE = curCat === 'name_color' ? 24 : 20;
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

        // Render Page Number Pills
        let pagePills = '';
        for (let p = 1; p <= totalPages; p++) {
          if (p === 1 || p === totalPages || (p >= curPage - 2 && p <= curPage + 2)) {
            const isCur = p === curPage;
            pagePills += `
                <button onclick="setShopPage(${p})" class="shop-pill-btn ${isCur ? 'active' : ''}" style="
                    min-width: 34px; height: 34px; padding: 0 10px; border-radius: 10px; font-size: 13px; font-weight: ${isCur ? '900' : '700'}; cursor: pointer; transition: all 0.2s ease;
                    background: ${isCur ? 'linear-gradient(135deg, #fcd576 0%, #f59e0b 50%, #d97706 100%)' : 'rgba(255,255,255,0.04)'};
                    border: ${isCur ? 'none' : '1px solid rgba(255,255,255,0.08)'};
                    color: ${isCur ? '#1a1000' : '#94a3b8'};
                    box-shadow: ${isCur ? '0 4px 14px rgba(245, 158, 11, 0.4)' : 'none'};
                    display: inline-flex; align-items: center; justify-content: center;
                ">
                    ${p}
                </button>
            `;
          } else if (p === curPage - 3 || p === curPage + 3) {
            pagePills += `<span style="color: #64748b; font-weight: 800; padding: 0 4px;">...</span>`;
          }
        }

        const shopRenderOutput = `
        <style>
            @keyframes nameGradientWave {
                0%   { background-position: 0% 50%; }
                50%  { background-position: 100% 50%; }
                100% { background-position: 0% 50%; }
            }
            @keyframes nameShimmerGlint {
                0%   { background-position: -250% 0; }
                100% { background-position: 250% 0; }
            }
            @keyframes nameHueShift {
                0%   { filter: hue-rotate(0deg) saturate(1.8); }
                100% { filter: hue-rotate(360deg) saturate(1.8); }
            }
            @keyframes nameGlitchCut {
                0%, 85%, 100% { transform: translate(0,0) skewX(0deg); filter: saturate(1.4) brightness(1); }
                87% { transform: translate(-2px, 0.5px) skewX(-5deg); filter: saturate(2) brightness(1.5) contrast(1.3); }
                91% { transform: translate(2px, -0.5px) skewX(5deg);  filter: saturate(2) brightness(1.6) contrast(1.3); }
                95% { transform: translate(0,0) skewX(0deg); filter: saturate(1.4) brightness(1); }
            }
            @keyframes nameFlameFlicker {
                0%,100% { background-position: 0% 50%;   filter: saturate(1.6) brightness(1.05); }
                25%  { background-position: 35% 50%;  filter: saturate(2)   brightness(1.3) contrast(1.2); }
                50%  { background-position: 70% 50%;  filter: saturate(1.7) brightness(1.1); }
                75%  { background-position: 100% 50%; filter: saturate(2.1) brightness(1.4) contrast(1.25); }
            }
            @keyframes nameLightningFlash {
                0%, 80%, 100% { background-position: 0% 50%;   filter: saturate(1.7) brightness(1.05); }
                83%  { background-position: 50% 50%;  filter: saturate(2.5) brightness(1.8) contrast(1.4); }
                86%  { background-position: 20% 50%;  filter: saturate(1.7) brightness(1.1); }
                90%  { background-position: 100% 50%; filter: saturate(2.5) brightness(2.0) contrast(1.5); }
                95%  { background-position: 100% 50%; filter: saturate(1.7) brightness(1.1); }
            }
            @keyframes nameDivineGlow {
                0%,100% { filter: saturate(2)   brightness(1.05) drop-shadow(0 0 8px rgba(253,211,77,0.8)); }
                50%  { filter: saturate(2.2) brightness(1.4)  drop-shadow(0 0 18px rgba(253,211,77,1)); }
            }
            @keyframes nameFrostSparkle {
                0%,100% { filter: saturate(1.5) brightness(1.05); }
                50%  { filter: saturate(1.9) brightness(1.35) contrast(1.2); }
            }
            @keyframes nameNeonPulse {
                0%,100% { filter: saturate(1.5) brightness(1.05) drop-shadow(0 0 6px rgba(236,72,153,0.7)); }
                50%  { filter: saturate(2)   brightness(1.4)  drop-shadow(0 0 14px rgba(236,72,153,1)); }
            }
            @keyframes nameVoidPulse {
                0%,100% { filter: saturate(1.7) brightness(1.05) drop-shadow(0 0 8px rgba(139,92,246,0.8)); }
                50%  { filter: saturate(2.2) brightness(1.45) drop-shadow(0 0 18px rgba(139,92,246,1)); }
            }
            @keyframes nameMatrixPulse {
                0%,100% { filter: saturate(1.9) brightness(1.05) drop-shadow(0 0 8px rgba(74,222,128,0.85)); }
                50%  { filter: saturate(2.4) brightness(1.5)  drop-shadow(0 0 20px rgba(74,222,128,1)); }
            }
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
            .shop-name-text-render {
                font-family: 'Montserrat', 'Oswald', 'Be Vietnam Pro', system-ui, sans-serif !important;
                font-weight: 900 !important;
                letter-spacing: 0.04em !important;
                text-transform: none !important;
                line-height: 1.2 !important;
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

            <!-- Level 1 Segmented Tabs (Khung avatar / Màu tên / Banner / Danh hiệu) -->
            <div class="shop-tabs-bar">
                <button type="button" onclick="setShopCategory('frame')" class="shop-cat-tab ${curCat === 'frame' ? 'active' : ''}">
                    <span class="shop-tab-icon">🖼️</span>
                    <span class="shop-tab-title">Khung avatar</span>
                    <span class="shop-tab-badge">${allShopData.frame.length}</span>
                </button>
                <button type="button" onclick="setShopCategory('name_color')" class="shop-cat-tab ${curCat === 'name_color' ? 'active' : ''}">
                    <span class="shop-tab-icon">🎨</span>
                    <span class="shop-tab-title">Màu tên</span>
                    <span class="shop-tab-badge">${allShopData.name_color.length}</span>
                </button>
                <button type="button" onclick="setShopCategory('banner')" class="shop-cat-tab ${curCat === 'banner' ? 'active' : ''}">
                    <span class="shop-tab-icon">🚩</span>
                    <span class="shop-tab-title">Banner</span>
                    <span class="shop-tab-badge">${allShopData.banner.length}</span>
                </button>
                <button type="button" onclick="setShopCategory('badge')" class="shop-cat-tab ${curCat === 'badge' ? 'active' : ''}">
                    <span class="shop-tab-icon">🏅</span>
                    <span class="shop-tab-title">Danh hiệu</span>
                    <span class="shop-tab-badge">${(allShopData.badge || []).length}</span>
                </button>
            </div>

            <!-- Level 2 Sub-filter Pills & Search Bar -->
            <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
                <div class="shop-rarity-pills" style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    ${['all', 'owned', 'common', 'rare', 'epic', 'legendary'].map(rar => {
          const isActive = curRarity === rar;
          const isOwnedBtn = rar === 'owned';
          const labels = { all: 'Tất cả', owned: 'Đã sở hữu', common: 'Phổ thông', rare: 'Hiếm', epic: 'Sử thi', legendary: 'Huyền thoại' };
          return `
                            <button onclick="setShopRarity('${rar}')" class="shop-pill-btn ${isActive ? 'active' : ''} ${isOwnedBtn ? 'pill-owned' : ''}">
                                ${labels[rar]}
                            </button>
                        `;
        }).join('')}
                </div>

                <!-- Instant Search Box -->
                <div style="position: relative; width: 220px;">
                    <svg style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none;" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
                    <input id="shop-search-input" class="shop-search-input" type="text" value="${_escHtml(rawSearchQuery)}" oninput="onShopSearch(this)" placeholder="Tìm vật phẩm..." style="width: 100%; padding: 4px 10px 4px 30px; border-radius: 16px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09); color: #ffffff; font-size: 11.5px; outline: none; box-sizing: border-box;">
                </div>
            </div>

            <!-- Page Counter Info -->
            <div class="shop-page-info-bar" style="display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #94a3b8; font-weight: 600;">
                <div class="shop-count-label">Hiển thị <span style="color: #fcd576; font-weight: 800;">${pagedItems.length}</span> / ${catItems.length} vật phẩm</div>
                <div>Trang <span style="color: #ffffff; font-weight: 800;">${curPage}</span> / ${totalPages}</div>
            </div>

            <!-- Product Grid (Responsive Desktop/Tablet/Mobile) -->
            <div class="shop-items-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(156px, 1fr)); gap: 10px;">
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
            const currentBadge = typeof getEquippedBadge === 'function' ? getEquippedBadge(freshUser) : (localStorage.getItem('ap_equipped_badge') || 'LV.15');
            isEquipped = (currentBadge === item.badgeText) || (currentBadge.includes(item.badgeText));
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
            const isLight = typeof document !== 'undefined' && document.documentElement && document.documentElement.classList.contains('light-mode');
            let nameStyle = (item.textStyle || '').replace(/animation\s*:([^;]+)!\s*important/gi, 'animation:$1');
            if (item.id === 'color_default') {
              nameStyle = isLight ? 'color: #1c1917 !important; -webkit-text-fill-color: #1c1917 !important;' : 'color: #ffffff !important; -webkit-text-fill-color: #ffffff !important;';
            }
            previewContent = `
              <div class="shop-name-preview-chip" style="display:inline-flex; align-items:center; justify-content:center; padding:10px 14px; min-height:48px; max-width:98%; overflow:visible;">
                  <span class="shop-name-text-render ap-nc-${item.id} ${item.id === 'color_default' ? '' : 'has-custom-name-color'}" style="font-family:'Montserrat', 'Oswald', 'Be Vietnam Pro', system-ui, sans-serif !important; font-size:18px; font-weight:900 !important; letter-spacing:0.04em !important; text-transform:none !important; text-align:center; display:inline-block; white-space:nowrap; text-overflow:ellipsis; max-width:150px; ${nameStyle}">${_escHtml(previewName)}</span>
              </div>
            `;
          } else if (curCat === 'banner') {
            const isLight = typeof document !== 'undefined' && document.documentElement && document.documentElement.classList.contains('light-mode');
            let bannerBg = item.bgStyle || '';
            if (item.id === 'banner_default') {
              bannerBg = isLight
                ? 'background: linear-gradient(135deg, #f8fafc 0%, #f1f5f9 50%, #e2e8f0 100%); border: 1px solid rgba(0,0,0,0.08);'
                : 'background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%); border: 1px solid rgba(255,255,255,0.08);';
            }
            previewContent = `
              <div style="width: 100%; height: 60px; border-radius: 8px; ${bannerBg}"></div>
            `;
          } else if (curCat === 'badge') {
            previewContent = typeof renderUserBadgeHtml === 'function'
              ? renderUserBadgeHtml(item.badgeText, item.badgeClass)
              : `<span class="user-badge ${item.badgeClass}">${item.badgeText}</span>`;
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
                <div class="shop-preview-box">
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
                <div class="shop-pagination-bar" style="display: flex; align-items: center; justify-content: center; gap: 6px; margin-top: 8px; flex-wrap: wrap;">
                    <button onclick="setShopPage(${curPage - 1})" class="shop-page-nav-btn shop-page-prev-btn" ${curPage <= 1 ? 'disabled' : ''} style="
                        display: inline-flex; align-items: center; gap: 5px; padding: 7px 14px; border-radius: 10px;
                        font-size: 12.5px; font-weight: 700; transition: all 0.2s ease;
                    ">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="M15 18l-6-6 6-6"/></svg>
                        Trang trước
                    </button>
                    
                    <div style="display: flex; align-items: center; gap: 6px;">
                        ${pagePills}
                    </div>

                    <button onclick="setShopPage(${curPage + 1})" class="shop-page-nav-btn shop-page-next-btn" ${curPage >= totalPages ? 'disabled' : ''} style="
                        display: inline-flex; align-items: center; gap: 5px; padding: 7px 14px; border-radius: 10px;
                        font-size: 12.5px; font-weight: 700; transition: all 0.2s ease;
                    ">
                        Trang sau
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="M9 18l6-6-6-6"/></svg>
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
        }
      }
      window.previewShopItem = previewShopItem;

      function equipShopItem(cat, id) {
        if (cat === 'frame') {
          localStorage.setItem('ap_equipped_frame', id);
          localStorage.setItem('ap_frame_id', id);
          if (id === 'frame_none' || id === 'none') {
            localStorage.removeItem('ap_frame_url');
            localStorage.removeItem('ap_equipped_frame_url');
            localStorage.removeItem('ap_frame_class');
            if (currentUser) {
              currentUser.equippedFrame = 'frame_none';
              currentUser.equippedFrameUrl = '';
              currentUser.equippedFrameClass = '';
              try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }
            }
            if (typeof authService !== 'undefined') {
              if (authService.currentUser) {
                authService.currentUser.equippedFrame = 'frame_none';
                authService.currentUser.equippedFrameUrl = '';
                authService.currentUser.equippedFrameClass = '';
              }
              if (typeof authService.saveUser === 'function' && currentUser) authService.saveUser(currentUser);
              if (typeof authService.updateProfile === 'function') {
                authService.updateProfile({ equippedFrame: 'frame_none', equippedFrameUrl: '', equippedFrameClass: '' });
              }
            }
          } else {
            const item = (window._shopFramesMap && window._shopFramesMap[id]) || (window.DISCORD_FRAMES_MAP && window.DISCORD_FRAMES_MAP[id]);
            if (item) {
              const frameUrl = typeof item === 'string' ? item : (item.frameImg || '');
              const frameClass = typeof item === 'object' ? (item.class || '') : '';
              localStorage.setItem('ap_frame_url', frameUrl);
              localStorage.setItem('ap_equipped_frame_url', frameUrl);
              localStorage.setItem('ap_frame_class', frameClass);
              if (currentUser) {
                currentUser.equippedFrame = id;
                currentUser.equippedFrameUrl = frameUrl;
                currentUser.equippedFrameClass = frameClass;
                try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }
              }
              if (typeof authService !== 'undefined') {
                if (authService.currentUser) {
                  authService.currentUser.equippedFrame = id;
                  authService.currentUser.equippedFrameUrl = frameUrl;
                  authService.currentUser.equippedFrameClass = frameClass;
                }
                if (typeof authService.saveUser === 'function' && currentUser) authService.saveUser(currentUser);
                if (typeof authService.updateProfile === 'function') {
                  authService.updateProfile({ equippedFrame: id, equippedFrameUrl: frameUrl, equippedFrameClass: frameClass });
                }
              }
            }
          }
        }
        if (cat === 'name_color') {
          localStorage.setItem('ap_equipped_color', id);
          if (currentUser) {
            currentUser.equippedColor = id;
            try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }
          }
          if (typeof authService !== 'undefined') {
            if (authService.currentUser) authService.currentUser.equippedColor = id;
            if (typeof authService.saveUser === 'function' && currentUser) authService.saveUser(currentUser);
            if (typeof authService.updateProfile === 'function') authService.updateProfile({ equippedColor: id });
          }
        }
        if (cat === 'banner') {
          localStorage.setItem('ap_equipped_banner', id);
          if (currentUser) {
            currentUser.equippedBanner = id;
            try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }
          }
          if (typeof authService !== 'undefined') {
            if (authService.currentUser) authService.currentUser.equippedBanner = id;
            if (typeof authService.saveUser === 'function' && currentUser) authService.saveUser(currentUser);
            if (typeof authService.updateProfile === 'function') authService.updateProfile({ equippedBanner: id });
          }
          applyEquippedBanner(document.getElementById('sidebarCoverEl') || null, currentUser);
        }
        if (cat === 'badge') {
          const item = (window._apShopBadges || []).find(b => b.id === id);
          const badgeText = item ? item.badgeText : id;
          localStorage.setItem('ap_equipped_badge', badgeText);
          localStorage.setItem('ap_equipped_title', badgeText);
          if (currentUser) {
            currentUser.equippedBadge = badgeText;
            currentUser.badge = badgeText;
            try {
              localStorage.setItem('A Phim_user', JSON.stringify(currentUser));
              localStorage.setItem('user', JSON.stringify(currentUser));
              localStorage.setItem('cinestream_user', JSON.stringify(currentUser));
            } catch (e) { }
          }
          if (typeof authService !== 'undefined') {
            if (authService.currentUser) {
              authService.currentUser.equippedBadge = badgeText;
              authService.currentUser.badge = badgeText;
            }
            if (typeof authService.saveUser === 'function' && currentUser) authService.saveUser(currentUser);
            if (typeof authService.updateProfile === 'function') authService.updateProfile({ equippedBadge: badgeText, badge: badgeText });
          }
        }

        if (typeof showToast === 'function') showToast('Đã trang bị vật phẩm thành công!', 'success');
        else alert('🎉 Đã trang bị vật phẩm!');

        // Đồng bộ Header, Mobile Drawer, Bottom Nav & Sidebar ngay tức thì (0ms)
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

        // Đồng bộ ô input Tên hiển thị nếu đang ở tab account
        const accNameInput = document.getElementById('accDisplayName');
        if (accNameInput && currentUser) {
          accNameInput.value = currentUser.displayName || currentUser.name || '';
        }

        // Đồng bộ header dropdown name
        const headerNameText = document.querySelector('.ap-user-name-text');
        if (headerNameText && typeof applyEquippedNameColor === 'function') {
          applyEquippedNameColor(headerNameText, currentUser);
        }
        const dropdownNameText = document.querySelector('.ap-dropdown-user-name');
        if (dropdownNameText && typeof applyEquippedNameColor === 'function') {
          applyEquippedNameColor(dropdownNameText, currentUser);
        }

        // Phát sự kiện realtime toàn hệ thống và các tab
        try {
          window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: currentUser }));
          window.dispatchEvent(new CustomEvent('auth:profileUpdated', { detail: currentUser }));
          if (typeof BroadcastChannel !== 'undefined') {
            const bc = new BroadcastChannel('ap_user_sync');
            bc.postMessage({ type: 'item_equipped', category: cat, id: id, user: currentUser });
            bc.close();
            const bc2 = new BroadcastChannel('aphim_cloud_sync_bus');
            bc2.postMessage({ type: 'cloud_data_synced', userId: currentUser.id || currentUser._id, timestamp: Date.now() });
            bc2.close();
          }
        } catch (e) { }

        _shopFastRefresh(null);
      }

      function buyAndEquipItem(cat, id, price, name) {
        let currentXu = getProfileCoins(currentUser);
        const vnName = (typeof getShopItemName === 'function' ? getShopItemName(name || id) : name) || name;

        if (currentXu < price) {
          const diff = (price - currentXu).toLocaleString();
          const alertMsg = `Bạn cần thêm <b>${diff} Xu</b> để mua <b>"${vnName}"</b>. Vui lòng kiếm thêm hoặc nạp thêm Xu!`;
          if (typeof showCustomAlert === 'function') {
            showCustomAlert(alertMsg, 'warning');
          } else if (typeof showToast === 'function') {
            showToast(`Bạn cần thêm ${diff} Xu để mua "${vnName}". Vui lòng nạp thêm Xu!`, 'warning');
          } else {
            alert(`Bạn cần thêm ${diff} Xu để mua "${vnName}". Vui lòng nạp thêm Xu!`);
          }
          return;
        }

        currentXu -= price;
        localStorage.setItem('cinestream_xu', currentXu);
        if (currentUser) {
          currentUser.xu = currentXu;
          currentUser.coins = currentXu;
          try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }
        }

        let userItems = [];
        try { userItems = JSON.parse(localStorage.getItem('ap_user_items') || '[]'); } catch (e) { }
        if (!userItems.includes(id)) userItems.push(id);
        localStorage.setItem('ap_user_items', JSON.stringify(userItems));

        if (currentUser) {
          currentUser.ownedItems = userItems;
        }

        // Cập nhật Gamification Engine
        if (window.GamificationCore && typeof window.GamificationCore.setXu === 'function') {
          window.GamificationCore.setXu(currentXu);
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

        // ĐỒNG BỘ SUPABASE CLOUD & AUTH SERVICE NGAY LẬP TỨC
        if (typeof authService !== 'undefined') {
          if (authService.currentUser) {
            authService.currentUser.xu = currentXu;
            authService.currentUser.coins = currentXu;
            authService.currentUser.ownedItems = userItems;
          }
          if (typeof authService.saveUser === 'function' && currentUser) {
            authService.saveUser(currentUser);
          }
          if (typeof authService.updateProfile === 'function') {
            authService.updateProfile({ xu: currentXu, ownedItems: userItems });
          }
        }

        // Broadcast sang các tab khác
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            const bc = new BroadcastChannel('aphim_cloud_sync_bus');
            bc.postMessage({ type: 'xu_updated', xu: currentXu, timestamp: Date.now() });
            bc.close();
          }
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

        // Auto equip after buy
        equipShopItem(cat, id);
      }

      function buyShopItem(title, price) {
        let currentXu = getProfileCoins(currentUser);
        const vnTitle = (typeof getShopItemName === 'function' ? getShopItemName(title) : title) || title;
        if (currentXu < price) {
          const diff = (price - currentXu).toLocaleString();
          const alertMsg = `Bạn cần thêm <b>${diff} Xu</b> để đổi <b>"${vnTitle}"</b>. Vui lòng kiếm thêm hoặc nạp thêm Xu!`;
          if (typeof showCustomAlert === 'function') {
            showCustomAlert(alertMsg, 'warning');
          } else if (typeof showToast === 'function') {
            showToast(`Bạn cần thêm ${diff} Xu để đổi "${vnTitle}". Vui lòng nạp thêm Xu!`, 'warning');
          } else {
            alert(`Bạn cần thêm ${diff} Xu để đổi "${vnTitle}". Vui lòng nạp thêm Xu!`);
          }
          return;
        }
        currentXu -= price;
        localStorage.setItem('cinestream_xu', currentXu);
        if (currentUser) {
          currentUser.xu = currentXu;
          currentUser.coins = currentXu;
          try { localStorage.setItem('cinestream_user', JSON.stringify(currentUser)); } catch (e) { }
        }
        if (window.GamificationCore && typeof window.GamificationCore.setXu === 'function') {
          window.GamificationCore.setXu(currentXu);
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

        // ĐỒNG BỘ SUPABASE
        if (typeof authService !== 'undefined') {
          if (authService.currentUser) {
            authService.currentUser.xu = currentXu;
            authService.currentUser.coins = currentXu;
          }
          if (typeof authService.saveUser === 'function' && currentUser) {
            authService.saveUser(currentUser);
          }
          if (typeof authService.updateProfile === 'function') {
            authService.updateProfile({ xu: currentXu });
          }
        }

        // Broadcast
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            const bc = new BroadcastChannel('aphim_cloud_sync_bus');
            bc.postMessage({ type: 'xu_updated', xu: currentXu, timestamp: Date.now() });
            bc.close();
          }
        } catch (e) { }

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
        } else {
          alert(`🎉 Chúc mừng! Bạn đã đổi thành công "${vnTitle}". Số dư Xu còn lại: ${currentXu.toLocaleString()} Xu.`);
        }
        _shopFastRefresh(null);
        initSidebar();
      }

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
        document.body.style.overflow = '';
        document.documentElement.style.overflow = '';
        document.body.style.paddingRight = '';
        if (window._gamifyEscListener) {
          document.removeEventListener('keydown', window._gamifyEscListener);
          window._gamifyEscListener = null;
        }
      };

      function openGamificationModal(activeSubTab = 'streak') {
        let modal = document.getElementById('ap-gamify-modal');
        if (modal) modal.remove();

        // Lock background scroll without layout shift
        const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
        if (scrollbarWidth > 0) {
          document.body.style.paddingRight = `${scrollbarWidth}px`;
        }
        document.body.style.overflow = 'hidden';
        document.documentElement.style.overflow = 'hidden';

        const streakData = (window.GamificationCore && typeof window.GamificationCore.getDailyStreakData === 'function')
          ? window.GamificationCore.getDailyStreakData()
          : { streak: 1, isClaimedToday: false, todayDayIndex: 1, streakRewards: [] };

        const missionsData = (window.GamificationCore && typeof window.GamificationCore.getDailyMissionsData === 'function')
          ? window.GamificationCore.getDailyMissionsData()
          : [];

        const curXu = (window.GamificationCore ? window.GamificationCore.getXu() : Number(localStorage.getItem('cinestream_xu') || 150));
        const curXP = (window.GamificationCore ? window.GamificationCore.getXP() : 0);

        const missionSvgIcons = {
          'm_watch_15': '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/></svg>',
          'm_watch_45': '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fcd576" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
          'm_comment_1': '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
          'm_fav_1': '<svg width="18" height="18" viewBox="0 0 24 24" fill="#f43f5e" stroke="#f43f5e" stroke-width="1"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
          'm_share_1': '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#34d399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>'
        };

        const coinSvg = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" style="filter:drop-shadow(0 2px 5px rgba(245,158,11,0.45));">
            <circle cx="12" cy="12" r="10" fill="url(#gCoinBg)" stroke="#fcd576" stroke-width="1.2"/>
            <circle cx="12" cy="12" r="7.5" fill="url(#gCoinIn)" stroke="#f59e0b" stroke-width="0.8"/>
            <polygon points="12 6.5 13.5 10 17 10.5 14.5 13 15.2 16.5 12 14.7 8.8 16.5 9.5 13 7 10.5 10.5 10" fill="#ffffff" opacity="0.95"/>
          </svg>
        `;

        const chestSvg = `
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" style="filter:drop-shadow(0 0 8px rgba(245,158,11,0.6));">
            <rect x="3" y="10" width="18" height="11" rx="2.5" fill="url(#gChestBody)" stroke="#fcd576" stroke-width="1.2"/>
            <path d="M2 9.5C2 7 5 5 12 5C19 5 22 7 22 9.5V10.5H2V9.5Z" fill="url(#gChestLid)" stroke="#fcd576" stroke-width="1.2"/>
            <rect x="10.5" y="9" width="3" height="4.5" rx="1" fill="#fef08a" stroke="#78350f" stroke-width="0.8"/>
            <circle cx="12" cy="11" r="0.8" fill="#78350f"/>
            <path d="M7 5V21M17 5V21" stroke="#fcd576" stroke-width="1" stroke-dasharray="1.5 1.5"/>
          </svg>
        `;

        const checkSvg = `
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="filter:drop-shadow(0 2px 6px rgba(16,185,129,0.4));">
            <circle cx="12" cy="12" r="10" fill="url(#gCheckBg)" stroke="#4ade80" stroke-width="1.2"/>
            <polyline points="7.5 12 10.5 15 16.5 9" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        `;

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

          <style>
            #ap-gamify-modal {
              position: fixed;
              inset: 0;
              background: rgba(4, 7, 15, 0.88);
              z-index: 999999;
              display: flex;
              align-items: center;
              justify-content: center;
              padding: 12px;
              backdrop-filter: blur(16px);
              -webkit-backdrop-filter: blur(16px);
              animation: apGamifyFadeIn .22s ease-out;
              box-sizing: border-box;
            }
            #ap-gamify-modal * {
              box-sizing: border-box;
            }
            #ap-gamify-modal .ap-gamify-content::-webkit-scrollbar { width: 5px; }
            #ap-gamify-modal .ap-gamify-content::-webkit-scrollbar-track { background: rgba(0,0,0,0.25); border-radius: 8px; margin: 8px 0; }
            #ap-gamify-modal .ap-gamify-content::-webkit-scrollbar-thumb { background: linear-gradient(180deg, #fcd576 0%, #f59e0b 100%); border-radius: 8px; }
            #ap-gamify-modal .ap-gamify-content::-webkit-scrollbar-thumb:hover { background: #d97706; }
            @keyframes apGamifyFadeIn {
              from { opacity: 0; transform: scale(0.96) translateY(6px); }
              to { opacity: 1; transform: scale(1) translateY(0); }
            }

            .ap-gamify-box {
              background: #0d111d;
              background-image: radial-gradient(circle at 50% -10%, rgba(245,158,11,0.18) 0%, transparent 60%), radial-gradient(circle at 100% 100%, rgba(99,102,241,0.08) 0%, transparent 50%);
              border: 1px solid rgba(245,158,11,0.35);
              border-radius: 22px;
              width: 100%;
              max-width: 580px;
              max-height: 88vh;
              overflow: hidden !important;
              box-shadow: 0 25px 65px rgba(0,0,0,0.9), 0 0 40px rgba(245,158,11,0.15), inset 0 1px 0 rgba(255,255,255,0.1);
              display: flex;
              flex-direction: column;
              position: relative;
            }

            .ap-gamify-header {
              display: flex;
              align-items: center;
              justify-content: space-between;
              padding: 18px 22px 14px;
              border-bottom: 1px solid rgba(255,255,255,0.08);
              position: relative;
              gap: 10px;
            }
            .ap-gamify-header-left {
              display: flex;
              align-items: center;
              gap: 12px;
              flex: 1;
              min-width: 0;
            }
            .ap-gamify-icon {
              width: 42px;
              height: 42px;
              border-radius: 12px;
              background: linear-gradient(135deg, #fcd576 0%, #f59e0b 60%, #b45309 100%);
              display: flex;
              align-items: center;
              justify-content: center;
              box-shadow: 0 6px 18px rgba(245,158,11,0.35);
              flex-shrink: 0;
              border: 1px solid rgba(255,255,255,0.4);
            }
            .ap-gamify-title-wrap {
              flex: 1;
              min-width: 0;
            }
            .ap-gamify-title-row {
              display: flex;
              align-items: center;
              gap: 6px;
              flex-wrap: wrap;
            }
            .ap-gamify-title {
              font-size: 17.5px;
              font-weight: 900;
              color: #ffffff !important;
              -webkit-text-fill-color: #ffffff !important;
              margin: 0;
              letter-spacing: -0.01em;
              text-shadow: 0 2px 10px rgba(0,0,0,0.8);
              line-height: 1.25;
            }
            .ap-gamify-badge {
              font-size: 9.5px;
              font-weight: 800;
              padding: 2px 7px;
              border-radius: 6px;
              background: rgba(245,158,11,0.2) !important;
              color: #fcd576 !important;
              -webkit-text-fill-color: #fcd576 !important;
              border: 1px solid rgba(245,158,11,0.4);
              text-transform: uppercase;
              letter-spacing: 0.5px;
              white-space: nowrap;
            }
            .ap-gamify-sub {
              font-size: 12px;
              color: #cbd5e1 !important;
              -webkit-text-fill-color: #cbd5e1 !important;
              margin-top: 3px;
              font-weight: 500;
              line-height: 1.3;
            }
            .ap-gamify-close {
              background: rgba(255,255,255,0.06);
              border: 1px solid rgba(255,255,255,0.1);
              width: 32px;
              height: 32px;
              border-radius: 9px;
              color: #cbd5e1;
              font-size: 13px;
              cursor: pointer;
              display: flex;
              align-items: center;
              justify-content: center;
              transition: all .2s ease;
              flex-shrink: 0;
            }
            .ap-gamify-close:hover {
              background: rgba(239,68,68,0.2);
              color: #ef4444;
              border-color: rgba(239,68,68,0.4);
            }

            .ap-gamify-statusbar {
              display: flex;
              align-items: center;
              justify-content: space-between;
              padding: 10px 22px;
              background: rgba(255,255,255,0.02);
              border-bottom: 1px solid rgba(255,255,255,0.05);
              gap: 8px;
            }
            .ap-gamify-chip {
              display: flex;
              align-items: center;
              gap: 6px;
              padding: 5px 12px;
              border-radius: 999px;
              font-size: 12.5px;
              flex: 1;
              min-width: 0;
              white-space: nowrap;
            }
            .ap-gamify-chip-xu {
              background: rgba(245,158,11,0.08);
              border: 1px solid rgba(245,158,11,0.22);
            }
            .ap-gamify-chip-xp {
              background: rgba(56,189,248,0.08);
              border: 1px solid rgba(56,189,248,0.22);
            }

            .ap-gamify-tabs-wrap {
              padding: 14px 22px 6px;
            }
            .ap-gamify-tabs {
              display: grid;
              grid-template-columns: repeat(3, 1fr);
              background: rgba(0,0,0,0.35);
              border: 1px solid rgba(255,255,255,0.08);
              border-radius: 13px;
              padding: 3.5px;
              gap: 5px;
              width: 100%;
              box-sizing: border-box;
            }
            .ap-gamify-tab-btn {
              min-width: 0;
              padding: 8px 6px;
              border-radius: 10px;
              font-size: 12px;
              font-weight: 700;
              cursor: pointer;
              border: 1px solid transparent;
              background: transparent;
              color: #94a3b8;
              transition: all .2s ease;
              display: flex;
              align-items: center;
              justify-content: center;
              gap: 5px;
              white-space: nowrap;
              overflow: hidden;
            }
            .ap-gamify-tab-btn .tab-text-label {
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
            }
            .ap-gamify-tab-btn.active {
              border-color: #f59e0b;
              background: linear-gradient(135deg, rgba(245,158,11,0.25), rgba(217,119,6,0.12));
              color: #fcd576;
            }
            .ap-gamify-tab-pill {
              font-size: 10px;
              font-weight: 800;
              padding: 1px 5px;
              border-radius: 999px;
              background: rgba(255,255,255,0.06);
              color: #94a3b8;
              flex-shrink: 0;
            }
            .ap-gamify-tab-btn.active .ap-gamify-tab-pill {
              background: rgba(245,158,11,0.3);
              color: #ffffff;
            }

            .ap-gamify-content {
              padding: 16px 22px 22px;
              overflow-y: auto !important;
              max-height: calc(88vh - 175px) !important;
              box-sizing: border-box !important;
            }

            .ap-gamify-streak-grid {
              display: grid;
              grid-template-columns: repeat(7, 1fr);
              gap: 8px;
              margin-bottom: 18px;
            }
            .ap-streak-card {
              display: flex;
              flex-direction: column;
              align-items: center;
              padding: 9px 4px;
              border-radius: 13px;
              position: relative;
              transition: all .2s ease;
            }

            .ap-gamify-cta {
              width: 100%;
              padding: 14px;
              border-radius: 13px;
              font-size: 14px;
              font-weight: 900;
              border: none;
              display: flex;
              align-items: center;
              justify-content: center;
              gap: 7px;
              transition: all .2s ease;
            }

            /* ─── MOBILE RESPONSIVE TWEAKS (<= 520px) ─── */
            @media (max-width: 520px) {
              #ap-gamify-modal {
                padding: 8px;
              }
              .ap-gamify-box {
                border-radius: 18px;
                max-height: 92vh;
              }
              .ap-gamify-header {
                padding: 12px 14px 10px;
                gap: 8px;
              }
              .ap-gamify-icon {
                width: 34px;
                height: 34px;
                border-radius: 10px;
              }
              .ap-gamify-title {
                font-size: 14.5px;
              }
              .ap-gamify-sub {
                font-size: 11px;
                margin-top: 1px;
              }
              .ap-gamify-close {
                width: 28px;
                height: 28px;
                font-size: 12px;
              }
              .ap-gamify-statusbar {
                padding: 8px 12px;
                gap: 6px;
              }
              .ap-gamify-chip {
                padding: 5px 8px;
                font-size: 11px;
                gap: 4px;
              }
              .ap-gamify-tabs-wrap {
                padding: 8px 10px 4px !important;
              }
              .ap-gamify-tabs {
                display: grid !important;
                grid-template-columns: repeat(3, 1fr) !important;
                gap: 4px !important;
                padding: 3px !important;
                border-radius: 11px !important;
                width: 100% !important;
                box-sizing: border-box !important;
              }
              .ap-gamify-tab-btn {
                padding: 7px 3px !important;
                font-size: 11px !important;
                gap: 3px !important;
                min-width: 0 !important;
              }
              .ap-gamify-tab-btn svg {
                width: 12px !important;
                height: 12px !important;
                flex-shrink: 0 !important;
              }
              .ap-gamify-tab-pill {
                font-size: 9px !important;
                padding: 1px 4px !important;
                flex-shrink: 0 !important;
              }
              
              /* 4 Columns for Mobile: Row 1 = D1, D2, D3, D4 | Row 2 = D5, D6, D7 (span 2) */
              .ap-gamify-streak-grid {
                grid-template-columns: repeat(4, 1fr) !important;
                gap: 6px !important;
                margin-bottom: 14px !important;
              }
              .ap-streak-card-day7 {
                grid-column: span 2 !important;
                flex-direction: row !important;
                justify-content: space-around !important;
                padding: 8px 10px !important;
              }
              .ap-streak-card-day7 .ap-streak-card-info {
                display: flex;
                flex-direction: column;
                align-items: flex-start;
              }

              .ap-gamify-content {
                padding: 12px 12px 18px !important;
              }
              .ap-gamify-cta {
                padding: 12px 10px !important;
                font-size: 13px !important;
              }

              /* Missions item compact */
              .ap-mission-card {
                padding: 10px 12px !important;
                gap: 10px !important;
                border-radius: 12px !important;
              }
              .ap-mission-icon-wrap {
                width: 32px !important;
                height: 32px !important;
              }
              .ap-mission-title {
                font-size: 12.5px !important;
              }
              .ap-mission-desc {
                font-size: 10.5px !important;
                margin: 2px 0 6px !important;
              }
              .ap-perfect-chest-banner {
                padding: 10px 12px !important;
                gap: 8px !important;
              }
            }
          </style>

          <div class="ap-gamify-box">
            
            <!-- Modal Header -->
            <div class="ap-gamify-header">
              <div class="ap-gamify-header-left">
                <div class="ap-gamify-icon">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1a1000" stroke-width="2.3">
                    <path d="M20 12v10H4V12"/>
                    <path d="M22 7H2v5h20V7z"/>
                    <path d="M12 22V7"/>
                    <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/>
                    <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>
                  </svg>
                </div>
                <div class="ap-gamify-title-wrap">
                  <div class="ap-gamify-title-row">
                    <h3 class="ap-gamify-title">Điểm Danh & Nhiệm Vụ</h3>
                    <span class="ap-gamify-badge">Super VIP</span>
                  </div>
                  <div class="ap-gamify-sub">Tích lũy XP thăng hạng & nhận Xu đổi VIP</div>
                </div>
              </div>
              <button onclick="closeGamifyModal()" class="ap-gamify-close">✕</button>
            </div>

            <!-- Balance Quick Status Bar -->
            <div class="ap-gamify-statusbar">
              <div class="ap-gamify-chip ap-gamify-chip-xu">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fcd576" stroke-width="2.3"><circle cx="12" cy="12" r="9"/><path d="M12 6v12M15 9.5a3 3 0 0 0-6 0c0 3 6 2 6 5a3 3 0 0 1-6 0"/></svg>
                <span style="color:#cbd5e1; font-weight:600;">Ví:</span>
                <span id="modalChipXuVal" style="font-weight:800; color:#fcd576;">${curXu.toLocaleString()} Xu</span>
              </div>
              <div class="ap-gamify-chip ap-gamify-chip-xp">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2.3"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                <span style="color:#cbd5e1; font-weight:600;">XP:</span>
                <span id="modalChipXpVal" style="font-weight:800; color:#38bdf8;">${curXP.toLocaleString()} XP</span>
              </div>
            </div>

            <!-- Tab Switcher -->
            <div class="ap-gamify-tabs-wrap">
              <div class="ap-gamify-tabs">
                <button onclick="switchGamifySubTab('streak')" id="gamifyTabStreak" class="ap-gamify-tab-btn ${activeSubTab === 'streak' ? 'active' : ''}">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>
                  <span class="tab-text-label">Chuỗi 7N</span>
                  <span id="gamifyStreakTabPill" class="ap-gamify-tab-pill">${streakData.streak}N</span>
                </button>
                <button onclick="switchGamifySubTab('missions')" id="gamifyTabMissions" class="ap-gamify-tab-btn ${activeSubTab === 'missions' ? 'active' : ''}">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>
                  <span class="tab-text-label">Nhiệm Vụ</span>
                  <span class="ap-gamify-tab-pill">${missionsData.filter(m => m.isCompleted).length}/${missionsData.length}</span>
                </button>
                <button onclick="switchGamifySubTab('vip')" id="gamifyTabVip" class="ap-gamify-tab-btn ${activeSubTab === 'vip' ? 'active' : ''}">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  <span class="tab-text-label">Đổi VIP</span>
                  <span class="ap-gamify-tab-pill" style="background:rgba(245,158,11,0.25); color:#fcd576;">HOT</span>
                </button>
              </div>
            </div>

            <!-- Content Tab 1: Streak -->
            <div id="gamifyContentStreak" class="ap-gamify-content" style="display:${activeSubTab === 'streak' ? 'block' : 'none'};">
              <div class="ap-gamify-streak-grid" id="gamifyStreakGrid">
                ${(streakData.streakRewards || []).map((r, idx) => {
          const dayNum = idx + 1;
          const isClaimed = streakData.isClaimedToday ? (dayNum <= streakData.todayDayIndex) : (dayNum < streakData.todayDayIndex);
          const isCurrent = !streakData.isClaimedToday && (dayNum === streakData.todayDayIndex);
          const isDay7 = dayNum === 7;

          let cardBg = 'rgba(255,255,255,0.03)';
          let cardBorder = '1px solid rgba(255,255,255,0.08)';
          let cardShadow = 'none';
          let iconElement = isDay7 ? chestSvg : coinSvg;

          if (isClaimed) {
            cardBg = 'linear-gradient(180deg, rgba(16,185,129,0.16) 0%, rgba(5,150,105,0.06) 100%)';
            cardBorder = '1px solid rgba(16,185,129,0.4)';
            iconElement = checkSvg;
          } else if (isCurrent) {
            cardBg = 'linear-gradient(180deg, rgba(245,158,11,0.3) 0%, rgba(217,119,6,0.15) 100%)';
            cardBorder = '1.5px solid #f59e0b';
            cardShadow = '0 0 16px rgba(245,158,11,0.4), inset 0 0 10px rgba(245,158,11,0.2)';
          } else if (isDay7) {
            cardBg = 'linear-gradient(180deg, rgba(245,158,11,0.14) 0%, rgba(180,83,9,0.06) 100%)';
            cardBorder = '1px dashed rgba(245,158,11,0.45)';
          }

          return `
                    <div class="ap-streak-card ${isDay7 ? 'ap-streak-card-day7' : ''} ${isCurrent ? 'ap-streak-card-active' : ''}" data-day="${dayNum}" data-current="${isCurrent ? 'true' : 'false'}" style="background:${cardBg}; border:${cardBorder}; box-shadow:${cardShadow};">
                      <span class="ap-streak-day-num" style="font-size:10px; font-weight:800; color:${isClaimed ? '#4ade80' : (isCurrent ? '#fcd576' : '#94a3b8')}; text-transform:uppercase;">${isDay7 ? '👑 N.7' : 'N.' + dayNum}</span>
                      
                      <div class="ap-streak-icon-wrap" style="width:28px; height:28px; border-radius:50%; margin:4px 0; display:flex; align-items:center; justify-content:center;">
                        ${iconElement}
                      </div>
                      
                      <div class="ap-streak-card-info" style="text-align:center;">
                        <div class="ap-streak-reward-xu" style="font-size:11px; font-weight:800; color:${isClaimed ? '#4ade80' : '#fcd576'}; line-height:1.2;">+${r.xu} Xu</div>
                        <div class="ap-streak-reward-xp" style="font-size:9.5px; color:#38bdf8; font-weight:700; line-height:1.2; margin-top:2px;">+${r.xp} XP</div>
                      </div>
                    </div>
                  `;
        }).join('')}
              </div>

              <!-- Streak Claim Button -->
              <button id="btnModalClaimStreak" onclick="handleModalClaimStreak(event)" class="ap-gamify-cta" style="cursor:${streakData.isClaimedToday ? 'not-allowed' : 'pointer'}; background:${streakData.isClaimedToday ? 'rgba(255,255,255,0.06)' : 'linear-gradient(135deg, #fcd576 0%, #f59e0b 50%, #d97706 100%)'}; color:${streakData.isClaimedToday ? '#64748b' : '#111827'}; border:${streakData.isClaimedToday ? '1px solid rgba(255,255,255,0.08)' : 'none'}; box-shadow:${streakData.isClaimedToday ? 'none' : '0 8px 24px rgba(245,158,11,0.35)'};" ${streakData.isClaimedToday ? 'disabled' : ''}>
                ${streakData.isClaimedToday ? `
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                  <span>Hôm nay bạn đã điểm danh rồi</span>
                ` : `
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#111827" stroke-width="2.3"><path d="M20 12v10H4V12"/><path d="M22 7H2v5h20V7z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>
                  <span>Điểm Danh Ngay (+Xu, +XP)</span>
                `}
              </button>
            </div>

            <!-- Content Tab 2: Missions -->
            <div id="gamifyContentMissions" class="ap-gamify-content" style="display:${activeSubTab === 'missions' ? 'flex' : 'none'}; flex-direction:column; gap:10px;">
              ${missionsData.map(m => {
          const iconSvg = missionSvgIcons[m.id] || '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/></svg>';
          const progressPct = Math.min(100, Math.round((m.current / m.target) * 100));

          return `
                  <div class="ap-mission-card" style="display:flex; align-items:center; justify-content:space-between; padding:12px 14px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.07); border-radius:14px; gap:12px; transition:all .2s ease;">
                    <div class="ap-mission-icon-wrap" style="width:36px; height:36px; border-radius:11px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.08); display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                      ${iconSvg}
                    </div>

                    <div style="flex:1; min-width:0;">
                      <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap;">
                        <span class="ap-mission-title" style="font-size:13.5px; font-weight:700; color:#ffffff !important; -webkit-text-fill-color:#ffffff !important;">${m.title}</span>
                        <div style="display:flex; gap:5px;">
                          <span style="font-size:10px; font-weight:800; color:#38bdf8 !important; -webkit-text-fill-color:#38bdf8 !important; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.25); padding:1px 5px; border-radius:5px;">+${m.xp} XP</span>
                          <span style="font-size:10px; font-weight:800; color:#fcd576 !important; -webkit-text-fill-color:#fcd576 !important; background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.25); padding:1px 5px; border-radius:5px;">+${m.xu} Xu</span>
                        </div>
                      </div>
                      <div class="ap-mission-desc" style="font-size:11.5px; color:#cbd5e1 !important; -webkit-text-fill-color:#cbd5e1 !important; margin:2px 0 7px;">${m.desc}</div>
                      
                      <!-- Progress Bar -->
                      <div style="display:flex; align-items:center; gap:8px;">
                        <div style="flex:1; height:5px; background:rgba(255,255,255,0.08); border-radius:999px; overflow:hidden;">
                          <div style="width:${progressPct}%; height:100%; background:${m.isCompleted ? 'linear-gradient(90deg, #22c55e, #10b981)' : 'linear-gradient(90deg, #38bdf8, #6366f1)'}; border-radius:999px; box-shadow:0 0 8px ${m.isCompleted ? 'rgba(34,197,94,0.5)' : 'rgba(56,189,248,0.4)'};"></div>
                        </div>
                        <span style="font-size:11px; font-weight:700; color:#cbd5e1; flex-shrink:0;">${m.current}/${m.target} ${m.unit}</span>
                      </div>
                    </div>

                    <div style="display:flex; flex-direction:column; align-items:flex-end; flex-shrink:0; margin-left:2px;">
                      ${m.isClaimed ? `
                        <div style="font-size:11px; font-weight:800; color:#4ade80 !important; -webkit-text-fill-color:#4ade80 !important; background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.3); padding:5px 10px; border-radius:8px; display:flex; align-items:center; gap:4px; white-space:nowrap;">
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>
                          <span>Đã Nhận</span>
                        </div>
                      ` : (m.isCompleted ? `
                        <button onclick="handleClaimMission('${m.id}')" style="padding:6px 12px; font-size:11.5px; font-weight:800; border-radius:8px; border:none; cursor:pointer; background:linear-gradient(135deg, #22c55e, #16a34a); color:#ffffff; box-shadow:0 4px 14px rgba(34,197,94,0.4); display:flex; align-items:center; gap:4px; white-space:nowrap;">
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                          <span>Nhận Quà</span>
                        </button>
                      ` : `
                        <div style="padding:5px 10px; font-size:11px; font-weight:700; border-radius:8px; background:rgba(255,255,255,0.06); color:#64748b; border:1px solid rgba(255,255,255,0.08); white-space:nowrap;">
                          Đang Làm
                        </div>
                      `)}
                    </div>
                  </div>
                `;
        }).join('')}

              <div class="ap-perfect-chest-banner" style="margin-top:4px; padding:10px 14px; border-radius:12px; background:linear-gradient(135deg, rgba(245,158,11,0.1) 0%, rgba(99,102,241,0.08) 100%); border:1px dashed rgba(245,158,11,0.35); display:flex; align-items:center; justify-content:space-between;">
                <div style="display:flex; align-items:center; gap:10px;">
                  <div style="width:32px; height:32px; border-radius:8px; background:rgba(245,158,11,0.15); display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                    ${chestSvg}
                  </div>
                  <div>
                    <div style="font-size:12px; font-weight:800; color:#fcd576 !important; -webkit-text-fill-color:#fcd576 !important;">Rương Hoàn Hảo Ngày</div>
                    <div style="font-size:10.5px; color:#cbd5e1 !important; -webkit-text-fill-color:#cbd5e1 !important;">Hoàn thành 5/5 nhiệm vụ ngày để nhận thêm quà!</div>
                  </div>
                </div>
                <div style="font-size:11px; font-weight:800; color:#38bdf8 !important; -webkit-text-fill-color:#38bdf8 !important; background:rgba(56,189,248,0.12); padding:3px 8px; border-radius:7px; border:1px solid rgba(56,189,248,0.25); white-space:nowrap;">
                  +50 XP | +15 Xu
                </div>
              </div>
            </div>

            <!-- Content Tab 3: VIP Exchange (4 Luxury Tier Packages) -->
            <div id="gamifyContentVip" class="ap-gamify-content" style="display:${activeSubTab === 'vip' ? 'flex' : 'none'}; flex-direction:column; gap:14px;">
              <!-- VIP Status Card -->
              <div style="background: linear-gradient(135deg, rgba(245,158,11,0.12) 0%, rgba(168,85,247,0.08) 100%); border: 1px solid rgba(245,158,11,0.3); border-radius: 16px; padding: 14px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px;">
                <div style="display:flex; align-items:center; gap:12px;">
                  <div style="width:40px; height:40px; border-radius:12px; background:linear-gradient(135deg, #fcd576, #f59e0b); display:flex; align-items:center; justify-content:center; flex-shrink:0; box-shadow:0 4px 14px rgba(245,158,11,0.4);">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1a1000" stroke-width="2.3"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  </div>
                  <div>
                    <div style="font-size:14px; font-weight:800; color:#ffffff;">Đặc Quyền Thành Viên VIP</div>
                    <div id="vipStatusText" style="font-size:12px; color:#cbd5e1; margin-top:2px;">
                      ${(() => {
            const localVipExp = localStorage.getItem('ap_vip_expires');
            if (localVipExp) {
              const expDate = new Date(localVipExp);
              if (expDate > new Date()) {
                const daysLeft = Math.ceil((expDate - new Date()) / (1000 * 60 * 60 * 24));
                return `<span style="color:#4ade80; font-weight:700;">👑 Đang kích hoạt VIP PRO</span> · Hết hạn: ${expDate.toLocaleDateString('vi-VN')} (Còn ${daysLeft} ngày)`;
              }
            }
            return '🛡️ Chưa kích hoạt VIP · Đổi Xu để thưởng thức phim không quảng cáo & Full HD 1080p!';
          })()}
                    </div>
                  </div>
                </div>
              </div>

              <!-- 4 VIP Packages Grid (2x2) -->
              <div style="display:grid; grid-template-columns: repeat(2, 1fr); gap:12px;">
                
                <!-- Gói 1: 1 Ngày -->
                <div class="ap-vip-pkg-card" style="background: rgba(255,255,255,0.03); border: 1px solid rgba(56,189,248,0.3); border-radius: 16px; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; position: relative; overflow: hidden; transition: all .2s ease;">
                  <div style="position:absolute; top:8px; right:8px; font-size:9.5px; font-weight:800; background:rgba(56,189,248,0.15); border:1px solid rgba(56,189,248,0.3); color:#38bdf8; padding:2px 6px; border-radius:6px; text-transform:uppercase;">Trải Nghiệm</div>
                  <div>
                    <div style="width:36px; height:36px; border-radius:10px; background:rgba(56,189,248,0.1); display:flex; align-items:center; justify-content:center; margin-bottom:10px; border:1px solid rgba(56,189,248,0.25);">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2.2"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
                    </div>
                    <div style="font-size:15px; font-weight:900; color:#ffffff;">VIP 1 Ngày</div>
                    <div style="font-size:11.5px; color:#94a3b8; margin:3px 0 10px; line-height:1.3;">Không quảng cáo 24h & mở khóa Full HD 1080p.</div>
                  </div>
                  <button onclick="handleModalRedeemVip(1, 100, 'Gói VIP 1 Ngày')" style="width:100%; padding:10px; border-radius:10px; border:none; cursor:pointer; font-size:12.5px; font-weight:800; background:${curXu >= 100 ? 'linear-gradient(135deg, #38bdf8, #0284c7)' : 'rgba(255,255,255,0.06)'}; color:${curXu >= 100 ? '#ffffff' : '#64748b'}; box-shadow:${curXu >= 100 ? '0 4px 14px rgba(56,189,248,0.35)' : 'none'}; transition:all .2s ease;">
                    💎 Đổi 100 Xu
                  </button>
                </div>

                <!-- Gói 2: 3 Ngày (Tiết kiệm 50 Xu) -->
                <div class="ap-vip-pkg-card" style="background: rgba(255,255,255,0.03); border: 1px solid rgba(168,85,247,0.35); border-radius: 16px; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; position: relative; overflow: hidden; transition: all .2s ease;">
                  <div style="position:absolute; top:8px; right:8px; font-size:9.5px; font-weight:800; background:rgba(168,85,247,0.18); border:1px solid rgba(168,85,247,0.35); color:#c084fc; padding:2px 6px; border-radius:6px; text-transform:uppercase;">-50 Xu</div>
                  <div>
                    <div style="width:36px; height:36px; border-radius:10px; background:rgba(168,85,247,0.12); display:flex; align-items:center; justify-content:center; margin-bottom:10px; border:1px solid rgba(168,85,247,0.3);">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#c084fc" stroke-width="2.2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                    </div>
                    <div style="font-size:15px; font-weight:900; color:#ffffff;">VIP 3 Ngày</div>
                    <div style="font-size:11.5px; color:#94a3b8; margin:3px 0 10px; line-height:1.3;">Cuối tuần cày phim trọn vẹn, máy chủ Fast CDN.</div>
                  </div>
                  <button onclick="handleModalRedeemVip(3, 250, 'Gói VIP 3 Ngày')" style="width:100%; padding:10px; border-radius:10px; border:none; cursor:pointer; font-size:12.5px; font-weight:800; background:${curXu >= 250 ? 'linear-gradient(135deg, #a855f7, #7e22ce)' : 'rgba(255,255,255,0.06)'}; color:${curXu >= 250 ? '#ffffff' : '#64748b'}; box-shadow:${curXu >= 250 ? '0 4px 14px rgba(168,85,247,0.35)' : 'none'}; transition:all .2s ease;">
                    💎 Đổi 250 Xu
                  </button>
                </div>

                <!-- Gói 3: 7 Ngày (Tiết kiệm 200 Xu) -->
                <div class="ap-vip-pkg-card" style="background: rgba(255,255,255,0.03); border: 1.5px solid rgba(245,158,11,0.45); border-radius: 16px; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; position: relative; overflow: hidden; transition: all .2s ease; box-shadow: 0 0 16px rgba(245,158,11,0.12);">
                  <div style="position:absolute; top:8px; right:8px; font-size:9.5px; font-weight:800; background:rgba(245,158,11,0.22); border:1px solid rgba(245,158,11,0.45); color:#fcd576; padding:2px 6px; border-radius:6px; text-transform:uppercase;">🔥 Bán Chạy</div>
                  <div>
                    <div style="width:36px; height:36px; border-radius:10px; background:rgba(245,158,11,0.15); display:flex; align-items:center; justify-content:center; margin-bottom:10px; border:1px solid rgba(245,158,11,0.35);">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fcd576" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
                    </div>
                    <div style="font-size:15px; font-weight:900; color:#fcd576;">VIP 7 Ngày</div>
                    <div style="font-size:11.5px; color:#cbd5e1; margin:3px 0 10px; line-height:1.3;">Trọn tuần giải trí cao cấp, xem trước phim mới.</div>
                  </div>
                  <button onclick="handleModalRedeemVip(7, 500, 'Gói VIP 7 Ngày')" style="width:100%; padding:10px; border-radius:10px; border:none; cursor:pointer; font-size:12.5px; font-weight:800; background:${curXu >= 500 ? 'linear-gradient(135deg, #fcd576, #f59e0b)' : 'rgba(255,255,255,0.06)'}; color:${curXu >= 500 ? '#111827' : '#64748b'}; box-shadow:${curXu >= 500 ? '0 4px 14px rgba(245,158,11,0.4)' : 'none'}; transition:all .2s ease;">
                    💎 Đổi 500 Xu
                  </button>
                </div>

                <!-- Gói 4: 30 Ngày (Tiết kiệm 1.200 Xu) -->
                <div class="ap-vip-pkg-card" style="background: linear-gradient(135deg, rgba(236,72,153,0.1) 0%, rgba(245,158,11,0.08) 100%); border: 1.5px solid rgba(236,72,153,0.5); border-radius: 16px; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; position: relative; overflow: hidden; transition: all .2s ease; box-shadow: 0 0 20px rgba(236,72,153,0.18);">
                  <div style="position:absolute; top:8px; right:8px; font-size:9.5px; font-weight:800; background:linear-gradient(135deg, rgba(236,72,153,0.3), rgba(245,158,11,0.3)); border:1px solid rgba(236,72,153,0.5); color:#f472b6; padding:2px 6px; border-radius:6px; text-transform:uppercase;">👑 Hoàng Gia</div>
                  <div>
                    <div style="width:36px; height:36px; border-radius:10px; background:linear-gradient(135deg, #ec4899, #f59e0b); display:flex; align-items:center; justify-content:center; margin-bottom:10px; box-shadow:0 4px 12px rgba(236,72,153,0.4);">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.3"><path d="M6 9v3a6 6 0 0012 0V9M6 9H4a2 2 0 01-2-2V5a2 2 0 012-2h2m12 6h2a2 2 0 002-2V5a2 2 0 00-2-2h-2M12 18v3m-4 0h8"/></svg>
                    </div>
                    <div style="font-size:15px; font-weight:900; color:#ffffff;">VIP 30 Ngày</div>
                    <div style="font-size:11.5px; color:#cbd5e1; margin:3px 0 10px; line-height:1.3;">Trọn tháng thả ga + Tặng Huy hiệu VIP Vàng.</div>
                  </div>
                  <button onclick="handleModalRedeemVip(30, 1800, 'Gói VIP 30 Ngày')" style="width:100%; padding:10px; border-radius:10px; border:none; cursor:pointer; font-size:12.5px; font-weight:800; background:${curXu >= 1800 ? 'linear-gradient(135deg, #ec4899 0%, #f59e0b 100%)' : 'rgba(255,255,255,0.06)'}; color:${curXu >= 1800 ? '#ffffff' : '#64748b'}; box-shadow:${curXu >= 1800 ? '0 4px 16px rgba(236,72,153,0.45)' : 'none'}; transition:all .2s ease;">
                    💎 Đổi 1.800 Xu
                  </button>
                </div>

              </div>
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
        };

        window.handleModalClaimStreak = function (e) {
          if (e && e.preventDefault) e.preventDefault();
          if (e && e.stopPropagation) e.stopPropagation();

          // 1. Chống spam click liên tục (in-flight debounce lock)
          if (window._isClaimingCheckinLock) return;

          const btn = document.getElementById('btnModalClaimStreak') || (e && e.currentTarget) || document.querySelector('.ap-gamify-cta');

          // Kiểm tra xem đã điểm danh hôm nay chưa
          if (window.GamificationCore && typeof window.GamificationCore.getDailyStreakData === 'function') {
            const dataNow = window.GamificationCore.getDailyStreakData();
            if (dataNow.isClaimedToday) {
              if (btn) {
                btn.disabled = true;
                btn.style.pointerEvents = 'none';
                btn.style.cursor = 'not-allowed';
                btn.style.background = 'rgba(255,255,255,0.06)';
                btn.style.color = '#64748b';
                btn.style.border = '1px solid rgba(255,255,255,0.08)';
                btn.style.boxShadow = 'none';
                btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg><span>Hôm nay bạn đã điểm danh rồi</span>`;
              }
              if (typeof showGamificationToast === 'function') {
                showGamificationToast('⚠️ Bạn đã điểm danh hôm nay rồi! Hãy quay lại vào ngày mai nhé.', 'info');
              }
              return;
            }
          }

          // 2. KHÓA TỨC THÌ (OPTIMISTIC LOCK 0ms) - Ngay lập tức vô hiệu hóa nút, đổi chữ & icon để user không thể bấm tiếp
          window._isClaimingCheckinLock = true;
          if (btn) {
            btn.disabled = true;
            btn.style.pointerEvents = 'none';
            btn.style.cursor = 'not-allowed';
            btn.style.background = 'rgba(255,255,255,0.06)';
            btn.style.color = '#64748b';
            btn.style.border = '1px solid rgba(255,255,255,0.08)';
            btn.style.boxShadow = 'none';
            btn.innerHTML = `
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
              <span style="color:#cbd5e1; font-weight:700;">Hôm nay bạn đã điểm danh rồi</span>
            `;
          }

          // 3. CẬP NHẬT Ô NGÀY ĐANG ĐIỂM DANH THÀNH ĐÃ HOÀN THÀNH REALTIME (không cần reload/F5)
          const activeCard = document.querySelector('.ap-streak-card[data-current="true"]') || document.querySelector('.ap-streak-card-active');
          if (activeCard) {
            activeCard.setAttribute('data-current', 'false');
            activeCard.classList.remove('ap-streak-card-active');
            activeCard.style.background = 'linear-gradient(180deg, rgba(16,185,129,0.16) 0%, rgba(5,150,105,0.06) 100%)';
            activeCard.style.border = '1px solid rgba(16,185,129,0.4)';
            activeCard.style.boxShadow = 'none';

            const dayTag = activeCard.querySelector('.ap-streak-day-num');
            if (dayTag) dayTag.style.color = '#4ade80';

            const iconWrap = activeCard.querySelector('.ap-streak-icon-wrap');
            if (iconWrap) {
              iconWrap.innerHTML = `
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="filter:drop-shadow(0 2px 6px rgba(16,185,129,0.4));">
                  <defs><linearGradient id="gCK_dyn" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop stop-color="#34d399"/><stop offset="1" stop-color="#059669"/></linearGradient></defs>
                  <circle cx="12" cy="12" r="10" fill="url(#gCK_dyn)" stroke="#4ade80" stroke-width="1.2"/>
                  <polyline points="7.5 12 10.5 15 16.5 9" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
              `;
            }

            const rewardXu = activeCard.querySelector('.ap-streak-reward-xu');
            if (rewardXu) rewardXu.style.color = '#4ade80';
          }

          // 4. TIẾN HÀNH ĐIỂM DANH HỆ THỐNG
          if (window.GamificationCore && typeof window.GamificationCore.claimDailyCheckin === 'function') {
            const ok = window.GamificationCore.claimDailyCheckin();
            if (ok) {
              // Cập nhật số dư Xu và XP trên thanh tiêu đề Modal realtime
              const xuEl = document.getElementById('modalChipXuVal');
              const xpEl = document.getElementById('modalChipXpVal');
              if (xuEl && window.GamificationCore.getXu) {
                const newXuVal = window.GamificationCore.getXu();
                xuEl.textContent = `${newXuVal.toLocaleString()} Xu`;
                xuEl.style.transition = 'color 0.3s, transform 0.3s';
                xuEl.style.color = '#4ade80';
                setTimeout(() => { xuEl.style.color = '#fcd576'; }, 1000);
              }
              if (xpEl && window.GamificationCore.getXP) {
                const newXpVal = window.GamificationCore.getXP();
                xpEl.textContent = `${newXpVal.toLocaleString()} XP`;
              }

              // Cập nhật nhãn pill chuỗi ngày
              const streakPill = document.getElementById('gamifyStreakTabPill');
              const sData = window.GamificationCore.getDailyStreakData();
              if (streakPill && sData) {
                streakPill.textContent = `${sData.streak}N`;
              }

              if (typeof currentTab !== 'undefined' && currentTab === 'achievements' && typeof renderTab === 'function') {
                renderTab('achievements');
              }
              if (typeof initSidebar === 'function') initSidebar();
            }
          }

          // Khóa nút tối thiểu 3 giây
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
                const ok = window.GamificationCore.redeemVipDays(days, cost);
                if (ok) {
                  openGamificationModal('vip');
                  if (typeof currentTab !== 'undefined' && typeof renderTab === 'function') {
                    renderTab(currentTab);
                  }
                  if (typeof initSidebar === 'function') initSidebar();
                }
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
      // CUSTOM CONFIRM / ALERT — thay thế hoàn toàn dialog browser
      // ════════════════════════════════════════════════════════════
      window.showCustomConfirm = function (opts) {
        var ex = document.getElementById('ap-custom-confirm');
        if (ex) ex.remove();

        var overlay = document.createElement('div');
        overlay.id = 'ap-custom-confirm';
        overlay.setAttribute('style',
          'position:fixed;inset:0;z-index:99999999;display:flex;align-items:center;justify-content:center;' +
          'padding:16px;background:rgba(4,7,15,0.85);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);' +
          'animation:apCfIn .18s ease-out;box-sizing:border-box;'
        );

        overlay.innerHTML = [
          '<style>',
          '@keyframes apCfIn{from{opacity:0;transform:scale(.93) translateY(8px)}to{opacity:1;transform:scale(1) translateY(0)}}',
          '@keyframes apCfOut{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(.93) translateY(8px)}}',
          '#ap-custom-confirm *{box-sizing:border-box}',
          '#ap-cf-box{',
          '  background:#0d111d;',
          '  background-image:radial-gradient(circle at 50% 0%,rgba(245,158,11,.18) 0%,transparent 55%),radial-gradient(circle at 100% 100%,rgba(99,102,241,.07) 0%,transparent 50%);',
          '  border:1px solid rgba(245,158,11,.32);border-radius:20px;padding:28px 28px 24px;',
          '  width:100%;max-width:400px;',
          '  box-shadow:0 24px 60px rgba(0,0,0,.9),0 0 32px rgba(245,158,11,.12),inset 0 1px 0 rgba(255,255,255,.08);',
          '  display:flex;flex-direction:column;align-items:center;',
          '}',
          '#ap-cf-icon{width:56px;height:56px;border-radius:16px;background:linear-gradient(135deg,rgba(245,158,11,.25),rgba(217,119,6,.12));',
          '  border:1px solid rgba(245,158,11,.35);display:flex;align-items:center;justify-content:center;',
          '  font-size:26px;margin-bottom:16px;box-shadow:0 6px 20px rgba(245,158,11,.25);}',
          '#ap-cf-title{font-size:17px;font-weight:900;color:#fff;margin:0 0 10px;text-align:center;line-height:1.3;}',
          '#ap-cf-msg{font-size:13.5px;color:#cbd5e1;text-align:center;line-height:1.65;margin-bottom:24px;}',
          '#ap-cf-btns{display:flex;gap:10px;width:100%;}',
          '.ap-cf-btn{flex:1;padding:12px 14px;border-radius:12px;border:none;font-size:13px;font-weight:800;cursor:pointer;transition:all .18s ease;display:flex;align-items:center;justify-content:center;gap:6px;}',
          '#ap-cf-cancel{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1)!important;color:#94a3b8;}',
          '#ap-cf-cancel:hover{background:rgba(239,68,68,.12);color:#f87171;border-color:rgba(239,68,68,.3)!important;}',
          '#ap-cf-ok{background:linear-gradient(135deg,#fcd576 0%,#f59e0b 55%,#d97706 100%);color:#111827;box-shadow:0 6px 20px rgba(245,158,11,.4);}',
          '#ap-cf-ok:hover{transform:translateY(-1px);box-shadow:0 10px 28px rgba(245,158,11,.55);}',
          '#ap-cf-ok:active{transform:translateY(0);}',
          '</style>',
          '<div id="ap-cf-box" onclick="event.stopPropagation()">',
          '  <div id="ap-cf-icon">' + (opts.icon || '💎') + '</div>',
          '  <div id="ap-cf-title">' + (opts.title || 'Xác nhận') + '</div>',
          '  <div id="ap-cf-msg">' + (opts.message || '') + '</div>',
          '  <div id="ap-cf-btns">',
          opts.cancelText !== null
            ? '    <button class="ap-cf-btn" id="ap-cf-cancel">' + (opts.cancelText || 'Hủy') + '</button>'
            : '',
          '    <button class="ap-cf-btn" id="ap-cf-ok">' + (opts.confirmText || 'Xác nhận') + '</button>',
          '  </div>',
          '</div>'
        ].join('');

        var close = function (confirmed) {
          overlay.style.animation = 'apCfOut .14s ease-in forwards';
          setTimeout(function () { if (overlay.parentNode) overlay.remove(); }, 140);
          if (confirmed && typeof opts.onConfirm === 'function') opts.onConfirm();
          else if (!confirmed && typeof opts.onCancel === 'function') opts.onCancel();
        };

        overlay.addEventListener('click', function (e) { if (e.target === overlay) close(false); });
        document.body.appendChild(overlay);

        var okBtn = document.getElementById('ap-cf-ok');
        var cancelBtn = document.getElementById('ap-cf-cancel');
        if (okBtn) okBtn.addEventListener('click', function () { close(true); });
        if (cancelBtn) cancelBtn.addEventListener('click', function () { close(false); });

        var escFn = function (e) { if (e.key === 'Escape') { close(false); document.removeEventListener('keydown', escFn); } };
        document.addEventListener('keydown', escFn);
      };

      window.showCustomAlert = function (message, type) {
        var colorMap = {
          error: { btn: 'linear-gradient(135deg,#ef4444,#b91c1c)', shadow: 'rgba(239,68,68,.45)', icon: '❌', title: 'Lỗi' },
          success: { btn: 'linear-gradient(135deg,#22c55e,#16a34a)', shadow: 'rgba(34,197,94,.4)', icon: '✅', title: 'Thành công!' },
          warning: { btn: 'linear-gradient(135deg,#fcd576,#f59e0b)', shadow: 'rgba(245,158,11,.4)', icon: '⚠️', title: 'Cảnh báo' },
          info: { btn: 'linear-gradient(135deg,#38bdf8,#0284c7)', shadow: 'rgba(56,189,248,.4)', icon: 'ℹ️', title: 'Thông báo' }
        };
        var c = colorMap[type] || colorMap.info;
        showCustomConfirm({
          icon: c.icon,
          title: c.title,
          message: message,
          confirmText: 'Đã hiểu',
          cancelText: null,
          onConfirm: function () { }
        });
        setTimeout(function () {
          var okBtn = document.getElementById('ap-cf-ok');
          if (okBtn) {
            okBtn.style.background = c.btn;
            okBtn.style.boxShadow = '0 6px 20px ' + c.shadow;
            okBtn.style.color = type === 'warning' ? '#111827' : '#fff';
          }
        }, 10);
      };

      function redeemVipInProfile(days, xuCost) {
        if (window.GamificationCore && typeof window.GamificationCore.redeemVipDays === 'function') {
          const success = window.GamificationCore.redeemVipDays(days, xuCost);
          if (success) {
            renderTab(currentTab || 'shop');
            initSidebar();
          }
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
            const ITEMS_PER_PAGE = 12;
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

        const PL_PER_PAGE = 6;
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
        const pl = typeof playlistService !== 'undefined' ? playlistService.getById(id) : null;
        if (!pl) return;
        const newName = prompt('Nhập tên mới cho danh sách phát:', pl.name);
        if (newName && newName.trim()) {
          const newDesc = prompt('Nhập mô tả mới (không bắt buộc):', pl.description || pl.desc || '');
          if (typeof playlistService !== 'undefined') {
            playlistService.update(id, newName.trim(), newDesc !== null ? newDesc.trim() : '');
          }
          if (typeof showToast === 'function') showToast('Đã cập nhật danh sách phát', 'success');
          renderTab(currentTab || 'playlists');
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
          let histCount = 0, favCount = 0;
          try {
            histCount = JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]').length;
            favCount = JSON.parse(localStorage.getItem('cinestream_favorites') || '[]').length;
          } catch (e) { }
          badges = [
            { id: 'ach_profile', code: 'ACH-01', title: 'Tân Thủ Nhập Môn', desc: 'Đã hoàn tất thông tin cá nhân', xp: 30, xu: 5, unlocked: true, icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="12" cy="10" r="3"/><path d="M7 21v-2a5 5 0 0 1 10 0v2"/></svg>` },
            { id: 'ach_watch_5', code: 'ACH-02', title: 'Người Xem Phim', desc: `Đã xem ${Math.min(histCount, 5)}/5 phim`, xp: 50, xu: 10, unlocked: histCount >= 5, progress: { current: Math.min(histCount, 5), max: 5 }, icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="20" rx="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/></svg>` }
          ];
        }

        const unlockedBadges = badges.filter(b => b.unlocked);
        const unlockedCount = unlockedBadges.length;
        const totalCount = badges.length;

        let totalXP = (window.GamificationCore && typeof window.GamificationCore.getXP === 'function')
          ? window.GamificationCore.getXP()
          : unlockedBadges.reduce((sum, b) => sum + (b.xp || 0), 0);

        let lvlInfo = { level: 1, currentLvlXP: totalXP, nextLvlXP: 150, progressPct: 0, rankTitle: 'Tân Thủ APhim' };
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
            rankTitle: level <= 5 ? 'Tân Thủ APhim' : (level <= 15 ? 'Người Khám Phá' : (level <= 30 ? 'Tín Đồ Điện Ảnh' : 'Bậc Thầy Phim Ảnh'))
          };
        }

        // ─── NAV SWITCHER (BADGES vs LEADERBOARD) ───
        const navSwitchHtml = `
          <div class="lb-nav-switcher">
            <button onclick="setAchieveSubView('badges')" class="lb-switch-btn ${subView === 'badges' ? 'active-badges' : 'inactive'}">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="8.5" r="5.5"/>
                <path d="M12 5.8l.8 1.6 1.8.3-1.3 1.3.3 1.8-1.6-.8-1.6.8.3-1.8-1.3-1.3 1.8-.3.8-1.6z" fill="currentColor"/>
                <path d="M8.2 13.8L7 21.5l5-2.5 5 2.5-1.2-7.7"/>
              </svg>
              <span style="white-space:nowrap;">12 Danh Hiệu Thành Tựu</span>
            </button>
            <button onclick="setAchieveSubView('leaderboard')" class="lb-switch-btn ${subView === 'leaderboard' ? 'active-lb' : 'inactive'}">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 20h20M5 20v-7a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v7M10 20V8a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v12M15 20v-5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v5"/>
                <polygon points="12 2 13.5 5 17 5.5 14.5 8 15 11.5 12 10 9 11.5 9.5 8 7 5.5 10.5 5 12 2" fill="currentColor"/>
              </svg>
              <span style="white-space:nowrap;">Bảng Xếp Hạng Cao Thủ</span>
            </button>
          </div>
        `;

        // ════════════════════════════════════════════════════════════
        // VIEW 1: BẢNG XẾP HẠNG (LEADERBOARD)
        // ════════════════════════════════════════════════════════════
        if (subView === 'leaderboard') {
          let lbData = { top3: [], rest: [], myRank: 1, myEntry: {} };
          if (window.GamificationCore && typeof window.GamificationCore.getLeaderboardData === 'function') {
            lbData = window.GamificationCore.getLeaderboardData(lbTf);
          }

          const top1 = lbData.top3[0] || {};
          const top2 = lbData.top3[1] || {};
          const top3 = lbData.top3[2] || {};

          return `
          <div class="panel-card achievements-panel-card" style="min-height: 520px; display: flex; flex-direction: column;">
            <div class="achievements-container lb-wrapper">
              
              <!-- Header Sub-Header -->
              <div class="achievements-sub-header">
                <div class="achievements-sub-header-left">
                  <h3 class="achievements-sub-title">Thành tựu tài khoản</h3>
                  <span class="achievements-sub-badge">${unlockedCount}/${totalCount} đã mở khóa</span>
                </div>
                <button onclick="openGamificationModal()" class="achieve-bonus-btn">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 12v10H4V12"/><path d="M22 7H2v5h20V7z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>
                  <span>Điểm Danh & Nhiệm Vụ</span>
                </button>
              </div>

              ${navSwitchHtml}

              <!-- Timeframe Filters & Top 1 Reward -->
              <div class="lb-filter-bar">
                <div class="lb-tf-group">
                  <button onclick="setLeaderboardTf('weekly')" class="lb-tf-btn ${lbTf === 'weekly' ? 'active' : ''}">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                      <defs>
                        <linearGradient id="lbTfFireGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                          <stop offset="0%" stop-color="#ef4444"/>
                          <stop offset="55%" stop-color="#f97316"/>
                          <stop offset="100%" stop-color="#fde047"/>
                        </linearGradient>
                      </defs>
                      <path d="M12 2c-.5 2.5-2.5 4.5-4 6-2 2-3 4.5-3 7.5a7 7 0 0014 0c0-3-1-5.5-3-7.5-1.5-1.5-3.5-3.5-4-6z" fill="url(#lbTfFireGrad)"/>
                      <path d="M12 11c-.5 1-1.5 2-2 3-.5 1-.5 2 0 3a2.5 2.5 0 004 0c.5-1 .5-2 0-3-.5-1-1.5-2-2-3z" fill="#ffffff" opacity="0.9"/>
                    </svg>
                    <span>Tuần Này</span>
                  </button>
                  <button onclick="setLeaderboardTf('monthly')" class="lb-tf-btn ${lbTf === 'monthly' ? 'active' : ''}">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                      <defs>
                        <linearGradient id="lbTfCalGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#38bdf8"/>
                          <stop offset="100%" stop-color="#818cf8"/>
                        </linearGradient>
                      </defs>
                      <rect x="3" y="4" width="18" height="17" rx="3.5" stroke="url(#lbTfCalGrad)" stroke-width="2" fill="rgba(56,189,248,0.15)"/>
                      <path d="M3 9.5h18" stroke="url(#lbTfCalGrad)" stroke-width="1.8"/>
                      <path d="M8 2.2v3.6M16 2.2v3.6" stroke="url(#lbTfCalGrad)" stroke-width="2" stroke-linecap="round"/>
                      <circle cx="8" cy="13.5" r="1.3" fill="#38bdf8"/>
                      <circle cx="12" cy="13.5" r="1.3" fill="#38bdf8"/>
                      <circle cx="16" cy="13.5" r="1.3" fill="#38bdf8"/>
                      <circle cx="8" cy="17" r="1.3" fill="#818cf8"/>
                      <circle cx="12" cy="17" r="1.3" fill="#818cf8"/>
                    </svg>
                    <span>Tháng Này</span>
                  </button>
                  <button onclick="setLeaderboardTf('all')" class="lb-tf-btn ${lbTf === 'all' ? 'active' : ''}">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                      <defs>
                        <linearGradient id="lbTfStarGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#fffbeb"/>
                          <stop offset="40%" stop-color="#facc15"/>
                          <stop offset="100%" stop-color="#d97706"/>
                        </linearGradient>
                      </defs>
                      <path d="M12 2l2.6 6.8 6.9 1.5-5.2 4.6 1.6 7-5.9-3.5-5.9 3.5 1.6-7-5.2-4.6 6.9-1.5L12 2z" fill="url(#lbTfStarGrad)" stroke="#b45309" stroke-width="0.8"/>
                      <circle cx="12" cy="12" r="2.2" fill="#ffffff" opacity="0.9"/>
                    </svg>
                    <span>Mọi Thời Đại</span>
                  </button>
                </div>
                <div class="lb-reward-tag">
                  <span style="font-weight:800; font-size:11.5px; color:#fcd576; display:flex; align-items:center; gap:4px;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                      <path d="M6 9V4h12v5c0 3.3-2.7 6-6 6s-6-2.7-6-6z" fill="#f59e0b"/>
                      <path d="M6 5H3.5C2.7 5 2 5.7 2 6.5V7c0 2.2 1.8 4 4 4h.5M18 5h2.5c.8 0 1.5.7 1.5 1.5V7c0 2.2-1.8 4-4 4h-.5" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round"/>
                      <path d="M12 15v4m-4 3h8" stroke="#f59e0b" stroke-width="2.2" stroke-linecap="round"/>
                    </svg>
                    Thưởng Quán Quân:
                  </span>
                  <span class="lb-reward-chip">
                    ${lbTf === 'weekly' ? `
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;">
                        <circle cx="12" cy="12" r="10" fill="#f59e0b" stroke="#d97706" stroke-width="1"/>
                        <text x="12" y="16" font-size="11" font-weight="900" text-anchor="middle" fill="#78350f">C</text>
                      </svg>
                      <span>+100 Xu</span>
                      <span style="opacity:0.35;">•</span>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="#a855f7" style="flex-shrink:0;">
                        <path d="M3 18h18v2.5H3zM4 16l2.5-9 4.5 4.5 2-6 2 6 4.5-4.5 2.5 9H4z"/>
                      </svg>
                      <span>VIP 3 Ngày</span>
                    ` : (lbTf === 'monthly' ? `
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;">
                        <circle cx="12" cy="12" r="10" fill="#f59e0b" stroke="#d97706" stroke-width="1"/>
                        <text x="12" y="16" font-size="11" font-weight="900" text-anchor="middle" fill="#78350f">C</text>
                      </svg>
                      <span>+300 Xu</span>
                      <span style="opacity:0.35;">•</span>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="#a855f7" style="flex-shrink:0;">
                        <path d="M3 18h18v2.5H3zM4 16l2.5-9 4.5 4.5 2-6 2 6 4.5-4.5 2.5 9H4z"/>
                      </svg>
                      <span>VIP 7 Ngày</span>
                    ` : `
                      <span>Vinh Danh Hoàng Gia</span>
                    `)}
                  </span>
                </div>
              </div>

              <!-- 🏆 THE GRAND 3D PODIUM BLOCK -->
              <div class="lb-podium-grid">
                
                <!-- TOP 2 (SILVER MASTER - Á QUÂN) -->
                <div class="lb-card-top2">
                  <div class="lb-podium-medal top2-medal" style="position:absolute; top:-18px; width:36px; height:36px; filter:drop-shadow(0 4px 14px rgba(148,163,184,0.85)); z-index:4;">
                    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <defs>
                        <linearGradient id="silverRim3D_v" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#FFFFFF"/>
                          <stop offset="25%" stop-color="#E2E8F0"/>
                          <stop offset="50%" stop-color="#94A3B8"/>
                          <stop offset="75%" stop-color="#64748B"/>
                          <stop offset="100%" stop-color="#334155"/>
                        </linearGradient>
                        <linearGradient id="silverCore3D_v" x1="0%" y1="0%" x2="0%" y2="100%">
                          <stop offset="0%" stop-color="#FFFFFF"/>
                          <stop offset="40%" stop-color="#CBD5E1"/>
                          <stop offset="80%" stop-color="#94A3B8"/>
                          <stop offset="100%" stop-color="#64748B"/>
                        </linearGradient>
                        <linearGradient id="silverNum3D_v" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#0F172A"/>
                          <stop offset="100%" stop-color="#1E293B"/>
                        </linearGradient>
                        <linearGradient id="silverSheen_v" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.8"/>
                          <stop offset="60%" stop-color="#FFFFFF" stop-opacity="0"/>
                        </linearGradient>
                      </defs>
                      <circle cx="18" cy="18" r="16.5" fill="url(#silverRim3D_v)" stroke="#1E293B" stroke-width="1"/>
                      <circle cx="18" cy="18" r="14.5" fill="none" stroke="#FFFFFF" stroke-width="1.2" opacity="0.9"/>
                      <circle cx="18" cy="18" r="12.5" fill="url(#silverCore3D_v)" stroke="#475569" stroke-width="0.8"/>
                      <circle cx="18" cy="18" r="11" fill="none" stroke="#FFFFFF" stroke-width="0.75" stroke-dasharray="2 1.5" opacity="0.7"/>
                      <path d="M7 14C9 8 27 8 29 14C24 16 12 16 7 14Z" fill="url(#silverSheen_v)"/>
                      <text x="18" y="23.5" font-size="16" font-weight="900" font-family="'Outfit', system-ui, -apple-system, sans-serif" text-anchor="middle" fill="url(#silverNum3D_v)" style="filter:drop-shadow(0 1px 0 rgba(255,255,255,0.85)); letter-spacing:-0.5px;">2</text>
                      <path d="M12 7L13 9L15 10L13 11L12 13L11 11L9 10L11 9L12 7Z" fill="#FFFFFF" opacity="0.9"/>
                    </svg>
                  </div>
                  <!-- Khung Á Quân with Aura -->
                  <div class="lb-podium-avatar-wrap top2-avatar-wrap" style="position:relative; margin:2px auto 6px; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                    <div class="lb-aura-ring aura-silver"></div>
                    <div class="lb-podium-avatar-inner" style="width:50px; height:50px; border-radius:50%; overflow:hidden; box-shadow:0 0 16px rgba(203,213,225,0.45); z-index:1;">
                      <img src="${_safeUrl(top2.avatar, 'https://api.dicebear.com/7.x/bottts/svg?seed=Top2')}" style="width:100%; height:100%; border-radius:50%; object-fit:cover; display:block;" loading="lazy" decoding="async">
                    </div>
                    <img src="https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_98cf94e029ac79c5b377413d1a2bd82f.png" alt="Khung Á Quân - Magic Portal Blue" style="position:absolute; inset:0; width:100%; height:100%; object-fit:contain; pointer-events:none; z-index:2; filter:drop-shadow(0 3px 12px rgba(56,189,248,0.7));" loading="lazy" decoding="async">
                  </div>
                  <div class="lb-player-name">${_escHtml(top2.name || 'Thành viên')}</div>
                  <div class="lb-rank-badge lb-rank-badge-top2">
                    <span style="display:inline-flex;align-items:center;gap:4px;"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>Á Quân</span>
                  </div>
                  <div class="lb-xp-txt">${(top2.xp || 0).toLocaleString()} XP</div>
                  <div class="lb-sub-meta" style="display:flex; align-items:center; justify-content:center; gap:5px; flex-wrap:wrap; margin-top:5px;">
                    <span class="lb-chip-hours">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><circle cx="12" cy="13" r="8"></circle><polyline points="12 9 12 13 15 14"></polyline><path d="M10 2h4"></path><path d="M12 2v2"></path></svg>
                      <span class="hours-txt-full">${top2.hours || 0}h xem</span>
                      <span class="hours-txt-short">${top2.hours || 0}h</span>
                    </span>
                    <span class="lb-chip-streak">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" style="flex-shrink:0;"><path d="M12 2c-.5 2.5-2.5 4.5-4 6-2 2-3 4.5-3 7.5a7 7 0 0014 0c0-3-1-5.5-3-7.5-1.5-1.5-3.5-3.5-4-6z"/></svg>
                      <span>${top2.streak || 1}d</span>
                    </span>
                  </div>
                  <div class="lb-pedestal-base top2-pedestal">#2 Á QUÂN</div>
                </div>

                <!-- TOP 1 (GOLD CHAMPION - QUÁN QUÂN) -->
                <div class="lb-card-top1">
                  <div class="lb-podium-crown top1-crown" style="position:absolute; top:-22px; width:46px; height:38px; filter:drop-shadow(0 6px 18px rgba(245,158,11,0.95)); z-index:4;">
                    <svg width="46" height="38" viewBox="0 0 46 38" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <defs>
                        <linearGradient id="crownBody3D_v" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#FFFBEB"/>
                          <stop offset="25%" stop-color="#FDE68A"/>
                          <stop offset="50%" stop-color="#F59E0B"/>
                          <stop offset="80%" stop-color="#D97706"/>
                          <stop offset="100%" stop-color="#78350F"/>
                        </linearGradient>
                        <linearGradient id="crownRim3D_v" x1="0%" y1="0%" x2="100%" y2="0%">
                          <stop offset="0%" stop-color="#B45309"/>
                          <stop offset="30%" stop-color="#FDE68A"/>
                          <stop offset="60%" stop-color="#F59E0B"/>
                          <stop offset="100%" stop-color="#78350F"/>
                        </linearGradient>
                        <linearGradient id="rubyGemGrad_v" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#FCA5A5"/>
                          <stop offset="35%" stop-color="#EF4444"/>
                          <stop offset="70%" stop-color="#DC2626"/>
                          <stop offset="100%" stop-color="#7F1D1D"/>
                        </linearGradient>
                        <linearGradient id="sapphireGemGrad_v" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#BAE6FD"/>
                          <stop offset="35%" stop-color="#38BDF8"/>
                          <stop offset="70%" stop-color="#0284C7"/>
                          <stop offset="100%" stop-color="#075985"/>
                        </linearGradient>
                        <linearGradient id="goldSpecular_v" x1="20%" y1="0%" x2="80%" y2="100%">
                          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.85"/>
                          <stop offset="50%" stop-color="#FFFBEB" stop-opacity="0.3"/>
                          <stop offset="100%" stop-color="#F59E0B" stop-opacity="0"/>
                        </linearGradient>
                      </defs>
                      <path d="M7 29C15 31.5 31 31.5 39 29V32C31 34.5 15 34.5 7 32V29Z" fill="url(#crownRim3D_v)" stroke="#5A2E05" stroke-width="0.8"/>
                      <path d="M5 29L9 11L16 20L23 5L30 20L37 11L41 29C33 32 13 32 5 29Z" fill="url(#crownBody3D_v)" stroke="#78350F" stroke-width="1.2" stroke-linejoin="round"/>
                      <path d="M23 5L16 20L23 27L30 20L23 5Z" fill="url(#goldSpecular_v)"/>
                      <path d="M9 11L16 20L11 28L5 29L9 11Z" fill="#B45309" fill-opacity="0.4"/>
                      <path d="M37 11L30 20L35 28L41 29L37 11Z" fill="#B45309" fill-opacity="0.4"/>
                      <rect x="8" y="27" width="30" height="4" rx="2" fill="url(#crownRim3D_v)" stroke="#78350F" stroke-width="0.8"/>
                      <circle cx="14" cy="29" r="1.3" fill="url(#sapphireGemGrad_v)"/>
                      <circle cx="23" cy="29" r="1.8" fill="url(#rubyGemGrad_v)"/>
                      <circle cx="32" cy="29" r="1.3" fill="url(#sapphireGemGrad_v)"/>
                      <polygon points="23,1.5 25.5,5 23,8.5 20.5,5" fill="url(#rubyGemGrad_v)" stroke="#FFF" stroke-width="0.7"/>
                      <circle cx="22.2" cy="4" r="0.8" fill="#FFF" opacity="0.9"/>
                      <polygon points="9,8 10.8,11 9,14 7.2,11" fill="url(#sapphireGemGrad_v)" stroke="#FFF" stroke-width="0.6"/>
                      <polygon points="37,8 38.8,11 37,14 35.2,11" fill="url(#sapphireGemGrad_v)" stroke="#FFF" stroke-width="0.6"/>
                      <circle cx="16" cy="19.5" r="1.3" fill="#FFFBEB" stroke="#D97706" stroke-width="0.7"/>
                      <circle cx="30" cy="19.5" r="1.3" fill="#FFFBEB" stroke="#D97706" stroke-width="0.7"/>
                      <path d="M28 2L29 4.5L31.5 5.5L29 6.5L28 9L27 6.5L24.5 5.5L27 4.5L28 2Z" fill="#FFF" opacity="0.85"/>
                    </svg>
                  </div>
                  <!-- Khung Quán Quân with Rotating Halo -->
                  <div class="lb-podium-avatar-wrap top1-avatar-wrap" style="position:relative; margin:0 auto 6px; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                    <div class="lb-aura-ring aura-gold"></div>
                    <div class="lb-podium-avatar-inner" style="width:60px; height:60px; border-radius:50%; overflow:hidden; box-shadow:0 0 24px rgba(245,158,11,0.65); z-index:1;">
                      <img src="${_safeUrl(top1.avatar, 'https://api.dicebear.com/7.x/bottts/svg?seed=Top1')}" style="width:100%; height:100%; border-radius:50%; object-fit:cover; display:block;" loading="lazy" decoding="async">
                    </div>
                    <img src="https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_0e839cd79500e7b68e2bbbed54790c28.png" alt="Khung Quán Quân - Phoenix Wings" style="position:absolute; inset:0; width:100%; height:100%; object-fit:contain; pointer-events:none; z-index:2; filter:drop-shadow(0 4px 18px rgba(245,158,11,0.95));" loading="lazy" decoding="async">
                  </div>
                  <div class="lb-player-name top1-name">${_escHtml(top1.name || 'Quán Quân')}</div>
                  <div class="lb-rank-badge lb-rank-badge-top1">
                    <span style="display:inline-flex;align-items:center;gap:4px;"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>Quán Quân</span>
                  </div>
                  <div class="lb-xp-txt top1-xp">${(top1.xp || 0).toLocaleString()} XP</div>
                  <div class="lb-sub-meta" style="display:flex; align-items:center; justify-content:center; gap:6px; flex-wrap:wrap; margin-top:5px;">
                    <span class="lb-chip-streak">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" style="flex-shrink:0;"><path d="M12 2c-.5 2.5-2.5 4.5-4 6-2 2-3 4.5-3 7.5a7 7 0 0014 0c0-3-1-5.5-3-7.5-1.5-1.5-3.5-3.5-4-6z"/></svg>
                      <span class="streak-txt-full">${top1.streak || 1} ngày streak</span>
                      <span class="streak-txt-short">${top1.streak || 1}d</span>
                    </span>
                    <span class="lb-chip-hours">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><circle cx="12" cy="13" r="8"></circle><polyline points="12 9 12 13 15 14"></polyline><path d="M10 2h4"></path><path d="M12 2v2"></path></svg>
                      <span class="hours-txt-full">${top1.hours || 0}h xem</span>
                      <span class="hours-txt-short">${top1.hours || 0}h</span>
                    </span>
                  </div>
                  <div class="lb-pedestal-base top1-pedestal">#1 QUÁN QUÂN</div>
                </div>

                <!-- TOP 3 (BRONZE MASTER - QUÝ QUÂN) -->
                <div class="lb-card-top3">
                  <div class="lb-podium-medal top3-medal" style="position:absolute; top:-18px; width:36px; height:36px; filter:drop-shadow(0 4px 14px rgba(217,119,6,0.75)); z-index:4;">
                    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <defs>
                        <linearGradient id="bronzeRim3D_v" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#FFEDD5"/>
                          <stop offset="25%" stop-color="#FB923C"/>
                          <stop offset="50%" stop-color="#EA580C"/>
                          <stop offset="75%" stop-color="#9A3412"/>
                          <stop offset="100%" stop-color="#431407"/>
                        </linearGradient>
                        <linearGradient id="bronzeCore3D_v" x1="0%" y1="0%" x2="0%" y2="100%">
                          <stop offset="0%" stop-color="#FED7AA"/>
                          <stop offset="40%" stop-color="#FDBA74"/>
                          <stop offset="80%" stop-color="#C2410C"/>
                          <stop offset="100%" stop-color="#7C2D12"/>
                        </linearGradient>
                        <linearGradient id="bronzeNum3D_v" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#270901"/>
                          <stop offset="100%" stop-color="#431407"/>
                        </linearGradient>
                        <linearGradient id="bronzeSheen_v" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stop-color="#FFF" stop-opacity="0.75"/>
                          <stop offset="60%" stop-color="#FFF" stop-opacity="0"/>
                        </linearGradient>
                      </defs>
                      <circle cx="18" cy="18" r="16.5" fill="url(#bronzeRim3D_v)" stroke="#270901" stroke-width="1"/>
                      <circle cx="18" cy="18" r="14.5" fill="none" stroke="#FFEDD5" stroke-width="1.2" opacity="0.9"/>
                      <circle cx="18" cy="18" r="12.5" fill="url(#bronzeCore3D_v)" stroke="#7C2D12" stroke-width="0.8"/>
                      <circle cx="18" cy="18" r="11" fill="none" stroke="#FFEDD5" stroke-width="0.75" stroke-dasharray="2 1.5" opacity="0.7"/>
                      <path d="M7 14C9 8 27 8 29 14C24 16 12 16 7 14Z" fill="url(#bronzeSheen_v)"/>
                      <text x="18" y="23.5" font-size="16" font-weight="900" font-family="'Outfit', system-ui, -apple-system, sans-serif" text-anchor="middle" fill="url(#bronzeNum3D_v)" style="filter:drop-shadow(0 1px 0 rgba(254,215,170,0.85)); letter-spacing:-0.5px;">3</text>
                      <path d="M12 7L13 9L15 10L13 11L12 13L11 11L9 10L11 9L12 7Z" fill="#FFF" opacity="0.85"/>
                    </svg>
                  </div>
                  <!-- Khung Quý Quân with Aura -->
                  <div class="lb-podium-avatar-wrap top3-avatar-wrap" style="position:relative; margin:2px auto 6px; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                    <div class="lb-aura-ring aura-bronze"></div>
                    <div class="lb-podium-avatar-inner" style="width:50px; height:50px; border-radius:50%; overflow:hidden; box-shadow:0 0 16px rgba(205,127,50,0.45); z-index:1;">
                      <img src="${_safeUrl(top3.avatar, 'https://api.dicebear.com/7.x/bottts/svg?seed=Top3')}" style="width:100%; height:100%; border-radius:50%; object-fit:cover; display:block;" loading="lazy" decoding="async">
                    </div>
                    <img src="https://cdn.jsdelivr.net/gh/AlanTran-IT/static-assets@main/frames/a_fcb0de14da228879b455f1f1d3919749.png" alt="Khung Quý Quân - Gold Laurel Wreath" style="position:absolute; inset:0; width:100%; height:100%; object-fit:contain; pointer-events:none; z-index:2; filter:drop-shadow(0 3px 12px rgba(217,119,6,0.75));" loading="lazy" decoding="async">
                  </div>
                  <div class="lb-player-name">${_escHtml(top3.name || 'Thành viên')}</div>
                  <div class="lb-rank-badge lb-rank-badge-top3">
                    <span style="display:inline-flex;align-items:center;gap:4px;"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>Quý Quân</span>
                  </div>
                  <div class="lb-xp-txt top3-xp">${(top3.xp || 0).toLocaleString()} XP</div>
                  <div class="lb-sub-meta" style="display:flex; align-items:center; justify-content:center; gap:5px; flex-wrap:wrap; margin-top:5px;">
                    <span class="lb-chip-hours">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><circle cx="12" cy="13" r="8"></circle><polyline points="12 9 12 13 15 14"></polyline><path d="M10 2h4"></path><path d="M12 2v2"></path></svg>
                      <span class="hours-txt-full">${top3.hours || 0}h xem</span>
                      <span class="hours-txt-short">${top3.hours || 0}h</span>
                    </span>
                    <span class="lb-chip-streak">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" style="flex-shrink:0;"><path d="M12 2c-.5 2.5-2.5 4.5-4 6-2 2-3 4.5-3 7.5a7 7 0 0014 0c0-3-1-5.5-3-7.5-1.5-1.5-3.5-3.5-4-6z"/></svg>
                      <span>${top3.streak || 1}d</span>
                    </span>
                  </div>
                  <div class="lb-pedestal-base top3-pedestal">#3 QUÝ QUÂN</div>
                </div>

              </div>

              <!-- 📋 CONTENDERS ROWS (#4 - #10) -->
              <div style="display:flex; flex-direction:column; gap:10px; margin-bottom:22px;">
                ${lbData.rest.map(item => `
                  <div class="lb-row-item ${item.isMe ? 'is-me' : ''}">
                    <div style="display:flex; align-items:center; gap:12px; min-width:0; flex:1;">
                      <div class="lb-row-pos ${item.position <= 5 ? 'top5' : ''}">
                        #${item.position}
                      </div>
                      <div style="position:relative; width:40px; height:40px; flex-shrink:0;">
                        <img src="${_safeUrl(item.avatar, 'https://api.dicebear.com/7.x/bottts/svg?seed=Member')}" style="width:100%; height:100%; border-radius:50%; object-fit:cover; border:1.5px solid rgba(255,255,255,0.18); display:block;" loading="lazy" decoding="async">
                      </div>
                      <div style="min-width:0; flex:1;">
                        <div class="lb-row-name ${item.isMe ? 'is-me' : ''}">
                          <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${_escHtml(item.name || 'Thành viên')}</span>
                          ${item.isMe ? '<span style="font-size:9.5px; background:linear-gradient(135deg,#fcd576,#f59e0b); color:#111827; padding:1px 6px; border-radius:5px; font-weight:900; letter-spacing:0.3px; flex-shrink:0;">BẠN</span>' : ''}
                        </div>
                        <div style="font-size:11.5px; color:#94a3b8; display:flex; align-items:center; gap:6px; margin-top:3px;">
                          <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#cbd5e1;">${_escHtml(item.rank || '')}</span>
                          <span style="opacity:0.4;">•</span>
                          <span style="flex-shrink:0; display:inline-flex; align-items:center; gap:3px; color:#f97316; font-weight:700;">
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="#f97316"><path d="M12 2c-.5 2.5-2.5 4.5-4 6-2 2-3 4.5-3 7.5a7 7 0 0014 0c0-3-1-5.5-3-7.5-1.5-1.5-3.5-3.5-4-6z"/></svg>
                            ${item.streak || 1}d
                          </span>
                        </div>
                      </div>
                    </div>
                    <div style="text-align:right; flex-shrink:0; margin-left:12px;">
                      <div class="lb-xp-txt" style="display:flex; align-items:center; justify-content:flex-end; gap:5px;">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="#fcd576" stroke="#f59e0b" stroke-width="1"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                        <span>${(item.xp || 0).toLocaleString()} XP</span>
                      </div>
                      <div class="lb-sub-meta" style="margin-top:3px;display:inline-flex;align-items:center;justify-content:flex-end;gap:4px;"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>${item.hours || 0} giờ xem</div>
                    </div>
                  </div>
                `).join('')}
              </div>

              <!-- 🎯 STICKY USER POSITION HUD BAR -->
              <div class="lb-my-rank-bar">
                <div style="display:flex; align-items:center; gap:12px;">
                  <div style="width:42px; height:42px; border-radius:14px; background:linear-gradient(135deg,#fcd576 0%,#f59e0b 100%); display:flex; align-items:center; justify-content:center; color:#111827; font-size:15px; font-weight:900; box-shadow:0 4px 16px rgba(245,158,11,0.45); flex-shrink:0; border:1px solid rgba(255,255,255,0.4);">
                    #${lbData.myRank}
                  </div>
                  <div>
                    <div class="lb-my-rank-title">Vị trí của bạn: <strong>Hạng #${lbData.myRank}</strong></div>
                    <div class="lb-my-rank-sub">Đang có <strong>${totalXP.toLocaleString()} XP</strong> · Cày thêm phim để bứt phá Top 3!</div>
                  </div>
                </div>
                <button onclick="openGamificationModal('missions')" style="padding:9px 18px; border-radius:12px; background:linear-gradient(135deg,#fcd576 0%,#f59e0b 100%); color:#111827; border:none; font-size:12.5px; font-weight:900; letter-spacing:-0.2px; cursor:pointer; display:flex; align-items:center; gap:6px; box-shadow:0 4px 16px rgba(245,158,11,0.4); flex-shrink:0; transition:transform 0.2s ease;" onmouseover="this.style.transform='scale(1.04)'" onmouseout="this.style.transform='scale(1)'">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                  <span>Kiếm Thêm XP</span>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
                </button>
              </div>

            </div>
          </div>
          `;
        }

        // ════════════════════════════════════════════════════════════
        // VIEW 2: 12 DANH HIỆU THÀNH TỰU (DEFAULT)
        // ════════════════════════════════════════════════════════════
        const filter = window._achievementFilter || 'all';
        let visibleBadges = badges.filter(b => {
          if (filter === 'unlocked') return b.unlocked;
          if (filter === 'locked') return !b.unlocked;
          return true;
        });

        // Sắp xếp Đã mở lên đầu như hình mẫu
        if (filter === 'all') {
          visibleBadges = [...visibleBadges].sort((a, b) => (b.unlocked ? 1 : 0) - (a.unlocked ? 1 : 0));
        }

        window.setAchievementFilter = function (f) {
          if (window._achievementFilter === f) return;
          window._achievementFilter = f;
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

        return `
        <div class="panel-card achievements-panel-card" style="min-height: 520px; display: flex; flex-direction: column;">
            <div class="achievements-container">
                <!-- Header Sub-Header (Clean 1-line title & badge on Desktop, stack cleanly on Mobile) -->
                <div class="achievements-sub-header">
                    <div class="achievements-sub-header-left">
                        <h3 class="achievements-sub-title">Thành tựu tài khoản</h3>
                        <span class="achievements-sub-badge">${unlockedCount}/${totalCount} đã mở khóa</span>
                    </div>
                    <button onclick="openGamificationModal()" class="achieve-bonus-btn">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 12v10H4V12"/><path d="M22 7H2v5h20V7z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>
                        <span>Điểm Danh & Nhiệm Vụ</span>
                    </button>
                </div>

                ${navSwitchHtml}

                <!-- 🏆 Hero Trophy & Level Progress Banner -->
                <div class="achievements-hero-card">
                    <div class="hero-card-left">
                        <div class="hero-level-emblem">
                            <svg class="hero-crown-icon" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                            <span class="hero-level-txt">Lv.${lvlInfo.level}</span>
                        </div>
                        <div class="hero-user-rank">
                            <div class="hero-rank-name">${lvlInfo.rankTitle}</div>
                            <div class="hero-xp-counter">${totalXP} XP tích lũy</div>
                        </div>
                    </div>
                    <div class="hero-card-right">
                        <div class="hero-progress-meta">
                            <span>Tiến độ lên Cấp ${lvlInfo.level + 1}</span>
                            <span class="hero-progress-nums"><strong>${lvlInfo.currentLvlXP}</strong> / ${lvlInfo.nextLvlXP} XP</span>
                        </div>
                        <div class="hero-progress-track">
                            <div class="hero-progress-fill" style="width: ${lvlInfo.progressPct}%;"></div>
                        </div>
                    </div>
                </div>

                <!-- 📊 3 Summary Stat Cards in Horizontal Row -->
                <div class="achievements-stats-row">
                    <!-- Stat Card 1: THÀNH TỰU -->
                    <div class="achievement-stat-card">
                        <div class="stat-card-icon purple">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>
                        </div>
                        <div class="stat-card-content">
                            <div class="stat-card-label">THÀNH TỰU</div>
                            <div class="stat-card-val"><span class="achievement-val-text">${unlockedCount}</span><span class="achievement-total-text">/${totalCount}</span></div>
                        </div>
                    </div>

                    <!-- Stat Card 2: CẤP ĐỘ -->
                    <div class="achievement-stat-card">
                        <div class="stat-card-icon gold">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                        </div>
                        <div class="stat-card-content">
                            <div class="stat-card-label">BẬC RANK</div>
                            <div class="stat-card-val" style="color:#fcd576; font-size:14px; font-weight:800;">Lv.${lvlInfo.level}</div>
                        </div>
                    </div>

                    <!-- Stat Card 3: TÍCH LŨY -->
                    <div class="achievement-stat-card">
                        <div class="stat-card-icon green">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><path d="M12 6v12M15 9.5H10.5a2.5 2.5 0 0 1 0-5H14M9.5 14.5H14a2.5 2.5 0 0 1 0 5H10"/></svg>
                        </div>
                        <div class="stat-card-content">
                            <div class="stat-card-label">TỔNG XP</div>
                            <div class="stat-card-val" style="color:#22c55e;">${totalXP} XP</div>
                        </div>
                    </div>
                </div>

                <!-- 🎛️ Filter Pills Row -->
                <div class="achievements-filter-row">
                    <button onclick="setAchievementFilter('all')" class="achieve-filter-pill ${filter === 'all' ? 'active' : ''}">
                        Tất cả <span class="achieve-pill-count">${totalCount}</span>
                    </button>
                    <button onclick="setAchievementFilter('unlocked')" class="achieve-filter-pill ${filter === 'unlocked' ? 'active' : ''}">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>
                        Đã mở <span class="achieve-pill-count">${unlockedCount}</span>
                    </button>
                    <button onclick="setAchievementFilter('locked')" class="achieve-filter-pill ${filter === 'locked' ? 'active' : ''}">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                        Chưa mở <span class="achieve-pill-count">${totalCount - unlockedCount}</span>
                    </button>
                </div>

                <!-- 🏅 Responsive Achievement Cards Grid -->
                <div class="achievement-grid">
                    ${visibleBadges.length === 0 ? `
                        <div class="achievement-empty-filter" style="grid-column:1 / -1; text-align:center; padding:38px 20px; border-radius:16px; border:1px dashed rgba(148,163,184,0.28);">
                            <div style="width:48px;height:48px;border-radius:14px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.28);color:#f59e0b;display:flex;align-items:center;justify-content:center;margin:0 auto 12px;">
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>
                            </div>
                            <div class="achievement-empty-title" style="font-size:15px;font-weight:800;margin-bottom:4px;">Chưa có thành tựu nào trong bộ lọc này</div>
                            <div class="achievement-empty-sub" style="font-size:12.5px;color:#94a3b8;">Hãy tiếp tục xem phim, điểm danh và hoàn thành nhiệm vụ để mở khóa danh hiệu mới!</div>
                        </div>
                    ` : visibleBadges.map(b => `
                        <div class="achievement-card ${b.unlocked ? 'unlocked' : 'locked'}">
                            <div class="achievement-icon-box ${b.unlocked ? 'unlocked' : 'locked'}">
                                ${b.icon}
                            </div>
                            <div class="achievement-content-col">
                                <div class="achievement-top-row">
                                    <h4 class="achievement-title" title="${_escHtml(b.title)}">${_escHtml(b.title)}</h4>
                                    <span class="badge-status-tag ${b.unlocked ? 'unlocked' : 'locked'}">
                                        ${b.unlocked ? 'Đã mở' : 'Chưa mở'}
                                    </span>
                                </div>
                                <div class="achievement-desc">${_escHtml(b.desc)}</div>
                                ${!b.unlocked && b.progress && b.progress.max > 1 ? `
                                  <div class="achievement-progress-box">
                                    <div class="achievement-progress-track">
                                      <div class="achievement-progress-fill" style="width: ${Math.round((b.progress.current / b.progress.max) * 100)}%;"></div>
                                    </div>
                                    <div class="achievement-progress-meta">
                                      <span>Tiến độ</span>
                                      <span style="font-weight: 700; color: #f59e0b;">${b.progress.current}/${b.progress.max}</span>
                                    </div>
                                  </div>
                                ` : ''}
                                <div class="achievement-reward-row">
                                    <span class="reward-label">Phần thưởng:</span>
                                    <span class="reward-xp">+${b.xp} XP</span>
                                    ${b.xu ? `<span class="reward-xu">+${b.xu} Xu</span>` : ''}
                                    ${b.badgeName ? `<span class="reward-badge-name">• ${_escHtml(b.badgeName)}</span>` : ''}
                                </div>
                            </div>
                        </div>
                    `).join('')}
                </div>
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

      // ─── NOTIFICATIONS SUITE (ENTERPRISE DESIGN & PAGINATION) ───
      let activeProfileNotifFilter = 'all';
      let profileNotifSearchQuery = '';
      let profileNotifCurrentPage = 1;
      const PROFILE_NOTIFS_PER_PAGE = 8;

      function getStoredProfileNotifications() {
        let notifs = [];
        const u = currentUser || getUser() || {};
        const uid = u._id || u.id;

        // Load real notifications from storage or user object
        try {
          if (uid) notifs = JSON.parse(localStorage.getItem(`ap_notifs_${uid}`) || '[]');
          if (!notifs || !notifs.length) {
            notifs = JSON.parse(localStorage.getItem('cinestream_notifications') || '[]');
          }
          if ((!notifs || !notifs.length) && u && Array.isArray(u.notifications) && u.notifications.length) {
            notifs = u.notifications;
          }
        } catch (e) { }

        // Clean & validate notifications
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
              localStorage.setItem('cinestream_notifications', JSON.stringify(cleanNotifs));
              if (uid) localStorage.setItem(`ap_notifs_${uid}`, JSON.stringify(cleanNotifs));
            } catch (e) { }
            return cleanNotifs;
          }
          return notifs;
        }
        return [];
      }

      let _profileNotifFetching = false;
      async function fetchProfileNotificationsFromServer(force = false) {
        if (_profileNotifFetching && !force) return;
        _profileNotifFetching = true;

        const u = currentUser || getUser() || {};
        const uid = u._id || u.id;
        const token = localStorage.getItem('cinestream_token');
        if (!token) {
          _profileNotifFetching = false;
          return;
        }

        try {
          const res = await fetch('/api/notifications', {
            headers: {
              'Authorization': 'Bearer ' + token,
              'Content-Type': 'application/json'
            }
          });

          if (res.ok) {
            const data = await res.json();
            if (data && data.success && Array.isArray(data.data)) {
              let deletedIds = new Set();
              try {
                const rawDel = JSON.parse(localStorage.getItem('ap_deleted_notifs') || '[]');
                if (Array.isArray(rawDel)) deletedIds = new Set(rawDel.map(String));
              } catch (e) { }

              const localNotifs = getStoredProfileNotifications();
              const localReadSet = new Set();
              localNotifs.forEach(n => {
                const k = String(n.id || n._id || '');
                if (k && (n.read || n.isRead)) localReadSet.add(k);
              });

              const serverNotifs = data.data
                .filter(n => {
                  const k = String(n.id || n._id || '');
                  return k && !deletedIds.has(k);
                })
                .map(n => {
                  const k = String(n.id || n._id || '');
                  if (localReadSet.has(k)) {
                    n.read = true;
                    n.isRead = true;
                  }
                  return n;
                });

              if (uid) {
                localStorage.setItem(`ap_notifs_${uid}`, JSON.stringify(serverNotifs));
              }
              localStorage.setItem('cinestream_notifications', JSON.stringify(serverNotifs));

              updateProfileNotifBadge();
              if (typeof currentTab !== 'undefined' && currentTab === 'notifications') {
                const panel = document.getElementById('tabPanel');
                if (panel) {
                  panel.innerHTML = renderProfileNotifications(activeProfileNotifFilter, profileNotifSearchQuery);
                }
              }
              if (typeof renderNotifications === 'function') {
                try { renderNotifications(); } catch (e) { }
              }
            }
          }
        } catch (err) {
          console.warn('[Profile] Fetch notifications from server failed:', err);
        } finally {
          _profileNotifFetching = false;
        }
      }
      window.fetchProfileNotificationsFromServer = fetchProfileNotificationsFromServer;

      function saveStoredProfileNotifications(notifs) {
        const u = currentUser || getUser() || {};
        const uid = u._id || u.id;
        try {
          localStorage.setItem('cinestream_notifications', JSON.stringify(notifs));
          if (uid) localStorage.setItem(`ap_notifs_${uid}`, JSON.stringify(notifs));
        } catch (e) { }
        updateProfileNotifBadge();
        try {
          window.dispatchEvent(new CustomEvent('ap:notifications-updated', { detail: notifs }));
        } catch (e) { }
      }

      function updateProfileNotifBadge() {
        const notifs = getStoredProfileNotifications();
        const unreadCount = notifs.filter(n => !n.read && !n.isRead).length;
        const badge = document.getElementById('sidebarNotifBadge');
        if (badge) {
          if (unreadCount > 0) {
            badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
            badge.style.display = 'inline-flex';
            badge.style.alignItems = 'center';
            badge.style.justifyContent = 'center';
          } else {
            badge.style.display = 'none';
          }
        }
        const headerBadge = document.getElementById('headerBadge');
        if (headerBadge && typeof currentTab !== 'undefined' && currentTab === 'notifications') {
          headerBadge.textContent = unreadCount > 0 ? `${unreadCount} thông báo mới` : 'Đã đọc tất cả';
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
        let d = new Date(dateVal);
        if (isNaN(d.getTime())) return dateVal;
        const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
        if (diffSec < 60) return 'Vừa xong';
        if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
        if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
        if (diffSec < 172800) return 'Hôm qua';
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        const hours = String(d.getHours()).padStart(2, '0');
        const mins = String(d.getMinutes()).padStart(2, '0');
        return `${hours}:${mins} ${day}/${month}/${year}`;
      }

      function formatNotifFullTime(dateVal) {
        if (!dateVal) return 'Vừa xong';
        let d = new Date(dateVal);
        if (isNaN(d.getTime())) return dateVal;
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        const hours = String(d.getHours()).padStart(2, '0');
        const mins = String(d.getMinutes()).padStart(2, '0');
        const secs = String(d.getSeconds()).padStart(2, '0');
        return `${hours}:${mins}:${secs} - Ngày ${day}/${month}/${year}`;
      }

      function getNotifMeta(type) {
        switch (type) {
          case 'coin':
          case 'reward':
          case 'success':
            return {
              tag: 'PHẦN THƯỞNG XU',
              tagClass: 'coin',
              cardClass: 'type-coin',
              iconBg: 'rgba(245, 158, 11, 0.15)',
              iconBorder: 'rgba(245, 158, 11, 0.35)',
              iconColor: '#f59e0b',
              iconSvg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 7v10"/><path d="M9.5 9.5h5"/></svg>`
            };
          case 'shop':
          case 'purchase':
            return {
              tag: 'MUA SẮM VẬT PHẨM',
              tagClass: 'coin',
              cardClass: 'type-coin',
              iconBg: 'rgba(251, 191, 36, 0.15)',
              iconBorder: 'rgba(251, 191, 36, 0.35)',
              iconColor: '#fbbf24',
              iconSvg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>`
            };
          case 'vip':
          case 'promotion':
            return {
              tag: 'ĐẶC QUYỀN VIP',
              tagClass: 'vip',
              cardClass: 'type-vip',
              iconBg: 'rgba(236, 72, 153, 0.15)',
              iconBorder: 'rgba(236, 72, 153, 0.35)',
              iconColor: '#ec4899',
              iconSvg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/></svg>`
            };
          case 'movie':
            return {
              tag: 'PHIM MỚI 4K',
              tagClass: 'movie',
              cardClass: 'type-movie',
              iconBg: 'rgba(56, 189, 248, 0.15)',
              iconBorder: 'rgba(56, 189, 248, 0.35)',
              iconColor: '#38bdf8',
              iconSvg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/></svg>`
            };
          default:
            return {
              tag: 'HỆ THỐNG',
              tagClass: 'system',
              cardClass: 'type-system',
              iconBg: 'rgba(99, 102, 241, 0.15)',
              iconBorder: 'rgba(99, 102, 241, 0.35)',
              iconColor: '#818cf8',
              iconSvg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`
            };
        }
      }

      function renderNotifCard(n) {
        const isUnread = !n.read && !n.isRead;
        const meta = getNotifMeta(n.type);
        const timeFormatted = formatNotifTime(n.createdAt || n.date);
        const rawNotifId = String(n.id || n._id || '');
        const safeNotifIdHtml = _escHtml(rawNotifId);
        const safeNotifIdJs = rawNotifId.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

        let ctaButton = '';
        if (n.type === 'coin' || n.type === 'reward') {
          ctaButton = `<button onclick="event.stopPropagation(); switchTab('shop');" class="notif-btn-cta coin">Đến Cửa Hàng VIP</button>`;
        } else if (n.type === 'shop' || n.type === 'purchase') {
          ctaButton = `<button onclick="event.stopPropagation(); switchTab('shop');" class="notif-btn-cta coin">Xem Tủ Đồ</button>`;
        } else if (n.type === 'movie') {
          ctaButton = `<a href="/" onclick="event.stopPropagation();" class="notif-btn-cta movie">Khám Phá Phim Ngay</a>`;
        } else if (n.type === 'vip') {
          ctaButton = `<button onclick="event.stopPropagation(); openGamificationModal('streak');" class="notif-btn-cta vip">Nhận Đặc Quyền</button>`;
        }

        return `
          <div class="notif-card ${meta.cardClass} ${isUnread ? 'unread' : 'read'}" id="notif-card-${safeNotifIdHtml}" onclick="openProfileNotifDetail('${safeNotifIdJs}')" style="cursor: pointer;" title="Bấm vào để xem chi tiết thông báo">
            <div class="notif-card-icon" style="background:${meta.iconBg}; border:1px solid ${meta.iconBorder}; color:${meta.iconColor};">
              ${meta.iconSvg}
              ${isUnread ? '<div class="notif-card-pulse"></div>' : ''}
            </div>
            <div class="notif-card-body">
              <div class="notif-card-header">
                <div class="notif-card-title">
                  <span class="notif-tag ${meta.tagClass}">${meta.tag}</span>
                  <span class="notif-title-text">${_escHtml(n.title || 'Thông báo hệ thống')}</span>
                </div>
                <span class="notif-time">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                  ${_escHtml(timeFormatted)}
                </span>
              </div>
              <div class="notif-card-msg">${_escHtml(n.content || n.message || '')}</div>
              <div class="notif-card-footer">
                <div>${ctaButton}</div>
                <div class="notif-card-ops">
                  <button onclick="event.stopPropagation(); toggleProfileNotifRead('${safeNotifIdJs}');" class="notif-btn-op" title="${isUnread ? 'Đánh dấu đã đọc' : 'Đánh dấu chưa đọc'}">
                    ${isUnread ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" style="vertical-align:-1px;margin-right:3px;"><polyline points="20 6 9 17 4 12"/></svg>Đã đọc' : 'Chưa đọc'}
                  </button>
                  <button onclick="event.stopPropagation(); deleteProfileNotif('${safeNotifIdJs}');" class="notif-btn-op delete" title="Xóa thông báo" aria-label="Xóa thông báo">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                  </button>
                </div>
              </div>
            </div>
          </div>
        `;
      }

      function renderProfileNotifications(filter = activeProfileNotifFilter, search = profileNotifSearchQuery) {
        activeProfileNotifFilter = filter;
        profileNotifSearchQuery = search;

        const allNotifs = getStoredProfileNotifications();
        const total = allNotifs.length;
        const unreadCount = allNotifs.filter(n => !n.read && !n.isRead).length;
        const coinCount = allNotifs.filter(n => n.type === 'coin' || n.type === 'reward' || n.type === 'success' || n.type === 'shop' || n.type === 'purchase').length;
        const movieCount = allNotifs.filter(n => n.type === 'movie').length;
        const systemCount = allNotifs.filter(n => n.type === 'vip' || n.type === 'system' || n.type === 'admin').length;

        // Filter list
        let filtered = allNotifs.filter(n => {
          const isUnread = !n.read && !n.isRead;
          if (filter === 'unread' && !isUnread) return false;
          if (filter === 'coin' && !(n.type === 'coin' || n.type === 'reward' || n.type === 'success' || n.type === 'shop' || n.type === 'purchase')) return false;
          if (filter === 'movie' && n.type !== 'movie') return false;
          if (filter === 'system' && !(n.type === 'vip' || n.type === 'system' || n.type === 'admin')) return false;

          if (search) {
            const q = search.toLowerCase();
            const titleMatch = (n.title || '').toLowerCase().includes(q);
            const contentMatch = (n.content || n.message || n.detail || '').toLowerCase().includes(q);
            return titleMatch || contentMatch;
          }
          return true;
        });

        // Calculate pagination
        const totalPages = Math.max(1, Math.ceil(filtered.length / PROFILE_NOTIFS_PER_PAGE));
        if (profileNotifCurrentPage > totalPages) profileNotifCurrentPage = totalPages;
        if (profileNotifCurrentPage < 1) profileNotifCurrentPage = 1;

        const startIndex = (profileNotifCurrentPage - 1) * PROFILE_NOTIFS_PER_PAGE;
        const endIndex = Math.min(startIndex + PROFILE_NOTIFS_PER_PAGE, filtered.length);
        const pagedNotifs = filtered.slice(startIndex, endIndex);

        const listHtml = pagedNotifs.length > 0
          ? pagedNotifs.map(n => renderNotifCard(n)).join('')
          : `
            <div class="empty-state" style="min-height:300px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px 20px;text-align:center;">
              <div style="width:68px;height:68px;border-radius:20px;background:rgba(99,102,241,0.1);border:1px solid rgba(99,102,241,0.25);display:flex;align-items:center;justify-content:center;margin-bottom:14px;color:#818cf8;">
                <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/>
                  <line x1="2" y1="2" x2="22" y2="22"/>
                </svg>
              </div>
              <div class="empty-notif-title" style="font-size:16px;font-weight:750;margin-bottom:6px;">Không có thông báo nào</div>
              <div style="font-size:13px;color:#64748b;max-width:320px;margin-bottom:20px;">
                ${search ? `Không tìm thấy thông báo phù hợp với từ khóa "${_escHtml(search)}".` : 'Bạn đã xem hết thông báo mới trong mục này.'}
              </div>
              <div style="display:flex;gap:10px;">
                <button onclick="filterProfileNotifs('all')" class="notif-btn-action">Xem tất cả</button>
                <button onclick="switchTab('shop')" class="notif-btn-action notif-btn-action-gold">Đến Cửa Hàng</button>
              </div>
            </div>
          `;

        // Generate pagination buttons
        let pageBtnsHtml = '';
        if (totalPages > 1) {
          pageBtnsHtml += `
            <button class="notif-page-btn" onclick="changeProfileNotifPage(1)" ${profileNotifCurrentPage === 1 ? 'disabled' : ''} title="Trang đầu">«</button>
            <button class="notif-page-btn" onclick="changeProfileNotifPage(${profileNotifCurrentPage - 1})" ${profileNotifCurrentPage === 1 ? 'disabled' : ''} title="Trang trước">‹</button>
          `;

          let startP = Math.max(1, profileNotifCurrentPage - 2);
          let endP = Math.min(totalPages, profileNotifCurrentPage + 2);
          if (endP - startP < 4) {
            if (startP === 1) endP = Math.min(totalPages, startP + 4);
            else if (endP === totalPages) startP = Math.max(1, endP - 4);
          }

          for (let p = startP; p <= endP; p++) {
            pageBtnsHtml += `
              <button class="notif-page-btn ${p === profileNotifCurrentPage ? 'active' : ''}" onclick="changeProfileNotifPage(${p})">
                ${p}
              </button>
            `;
          }

          pageBtnsHtml += `
            <button class="notif-page-btn" onclick="changeProfileNotifPage(${profileNotifCurrentPage + 1})" ${profileNotifCurrentPage === totalPages ? 'disabled' : ''} title="Trang sau">›</button>
            <button class="notif-page-btn" onclick="changeProfileNotifPage(${totalPages})" ${profileNotifCurrentPage === totalPages ? 'disabled' : ''} title="Trang cuối">»</button>
          `;
        }

        const paginationBarHtml = filtered.length > 0 ? `
          <div class="notif-pagination-bar">
            <div class="notif-page-info">
              Hiển thị <strong>${filtered.length > 0 ? startIndex + 1 : 0}</strong> - <strong>${endIndex}</strong> trên <strong>${filtered.length}</strong> thông báo
            </div>
            ${totalPages > 1 ? `<div class="notif-page-btns">${pageBtnsHtml}</div>` : ''}
          </div>
        ` : '';

        return `
          <div class="panel-card notif-panel-card" style="display:flex; flex-direction:column; min-height:520px;">
            <!-- KPI Summary Header -->
            <div class="notif-kpi-bar">
              <div class="notif-kpi-item">
                <div class="notif-kpi-icon total">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/>
                    <path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z"/>
                  </svg>
                </div>
                <div class="notif-kpi-info">
                  <span class="notif-kpi-label">Tổng thông báo</span>
                  <div class="notif-kpi-val" id="kpiTotalNotifs">${total}</div>
                </div>
              </div>

              <div class="notif-kpi-item">
                <div class="notif-kpi-icon unread">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/>
                  </svg>
                </div>
                <div class="notif-kpi-info">
                  <span class="notif-kpi-label">Chưa đọc</span>
                  <div class="notif-kpi-val highlight" id="kpiUnreadNotifs">${unreadCount}</div>
                </div>
              </div>

              <div class="notif-kpi-item">
                <div class="notif-kpi-icon coin">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="9"/>
                    <circle cx="12" cy="12" r="5"/>
                    <path d="M12 7v10"/>
                  </svg>
                </div>
                <div class="notif-kpi-info">
                  <span class="notif-kpi-label">Xu & Giao dịch</span>
                  <div class="notif-kpi-val gold" id="kpiCoinNotifs">${coinCount}</div>
                </div>
              </div>
            </div>

            <!-- Toolbar: Tabs + Search + Actions -->
            <div class="notif-toolbar">
              <div class="notif-filter-tabs">
                <button class="notif-filter-tab ${filter === 'all' ? 'active' : ''}" onclick="filterProfileNotifs('all', this)">
                  Tất cả <span class="notif-tab-badge">${total}</span>
                </button>
                <button class="notif-filter-tab ${filter === 'unread' ? 'active' : ''}" onclick="filterProfileNotifs('unread', this)">
                  Chưa đọc <span class="notif-tab-badge unread-badge">${unreadCount}</span>
                </button>
                <button class="notif-filter-tab ${filter === 'coin' ? 'active' : ''}" onclick="filterProfileNotifs('coin', this)">
                  Xu & Giao dịch <span class="notif-tab-badge">${coinCount}</span>
                </button>
                <button class="notif-filter-tab ${filter === 'movie' ? 'active' : ''}" onclick="filterProfileNotifs('movie', this)">
                  Phim mới <span class="notif-tab-badge">${movieCount}</span>
                </button>
                <button class="notif-filter-tab ${filter === 'system' ? 'active' : ''}" onclick="filterProfileNotifs('system', this)">
                  Hệ thống & VIP <span class="notif-tab-badge">${systemCount}</span>
                </button>
              </div>

              <div class="notif-actions">
                <div class="notif-search-wrap">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                  <input type="text" id="notifSearchInput" value="${_escHtml(search)}" placeholder="Tìm thông báo..." oninput="onSearchProfileNotifs(this.value)">
                </div>

                <div class="notif-action-btns">
                  <button onclick="markAllProfileNotifsRead()" class="notif-btn-action" title="Đánh dấu tất cả thông báo là đã đọc">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                    <span>Đã đọc tất cả</span>
                  </button>
                  <button onclick="clearReadProfileNotifs()" class="notif-btn-action danger" title="Dọn dẹp các thông báo đã đọc">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
                    <span>Dọn dẹp</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- List Container -->
            <div class="notif-list-container" id="profileNotifList" style="flex:1;">
              ${listHtml}
            </div>

            <!-- Pagination Bar -->
            ${paginationBarHtml}
          </div>
        `;
      }

      function changeProfileNotifPage(page) {
        profileNotifCurrentPage = page;
        const panel = document.getElementById('tabPanel');
        if (panel) {
          panel.innerHTML = renderProfileNotifications(activeProfileNotifFilter, profileNotifSearchQuery);
          const list = document.getElementById('profileNotifList');
          if (list) list.scrollTop = 0;
        }
      }

      function filterProfileNotifs(category, btn) {
        const tabsEl = document.querySelector('.notif-filter-tabs');
        const prevScroll = tabsEl ? tabsEl.scrollLeft : 0;
        activeProfileNotifFilter = category;
        profileNotifCurrentPage = 1;
        const panel = document.getElementById('tabPanel');
        if (panel) {
          panel.innerHTML = renderProfileNotifications(activeProfileNotifFilter, profileNotifSearchQuery);
          const newTabsEl = document.querySelector('.notif-filter-tabs');
          if (newTabsEl && prevScroll > 0) {
            newTabsEl.scrollLeft = prevScroll;
            requestAnimationFrame(() => { newTabsEl.scrollLeft = prevScroll; });
          }
        }
      }

      function onSearchProfileNotifs(query) {
        profileNotifSearchQuery = (query || '').trim();
        profileNotifCurrentPage = 1;
        const panel = document.getElementById('tabPanel');
        if (panel) {
          panel.innerHTML = renderProfileNotifications(activeProfileNotifFilter, profileNotifSearchQuery);
          const input = document.getElementById('notifSearchInput');
          if (input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
          }
        }
      }

      function rememberDeletedNotifIds(ids) {
        try {
          const raw = JSON.parse(localStorage.getItem('ap_deleted_notifs') || '[]');
          const list = Array.isArray(raw) ? raw.map(String) : [];
          ids.forEach(id => {
            const s = String(id || '');
            if (s && !list.includes(s)) list.push(s);
            if (s) localStorage.setItem(`ap_toast_seen_${s}`, 'true');
          });
          localStorage.setItem('ap_deleted_notifs', JSON.stringify(list.slice(-200)));
        } catch (e) { }
      }

      function toggleProfileNotifRead(id) {
        let notifs = getStoredProfileNotifications();
        const item = notifs.find(n => (n.id == id || n._id == id));
        if (item) {
          item.read = !item.read;
          item.isRead = item.read;
          if (item.read) {
            try { localStorage.setItem(`ap_toast_seen_${id}`, 'true'); } catch (e) { }
          }
          saveStoredProfileNotifications(notifs);
          const panel = document.getElementById('tabPanel');
          if (panel) {
            panel.innerHTML = renderProfileNotifications(activeProfileNotifFilter, profileNotifSearchQuery);
          }
          const token = localStorage.getItem('cinestream_token');
          if (token) {
            fetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
              method: 'PUT',
              headers: {
                'Authorization': 'Bearer ' + token,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({ read: item.read })
            }).catch(() => { });
          }
        }
      }

      function deleteProfileNotif(id) {
        rememberDeletedNotifIds([id]);
        let notifs = getStoredProfileNotifications();
        notifs = notifs.filter(n => (n.id != id && n._id != id));
        saveStoredProfileNotifications(notifs);
        const panel = document.getElementById('tabPanel');
        if (panel) {
          panel.innerHTML = renderProfileNotifications(activeProfileNotifFilter, profileNotifSearchQuery);
        }
        if (typeof showToast === 'function') {
          showToast('Đã xóa thông báo thành công', 'info');
        }
        const token = localStorage.getItem('cinestream_token');
        if (token) {
          fetch(`/api/notifications/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: { 'Authorization': 'Bearer ' + token }
          }).catch(() => { });
        }
      }

      function markAllProfileNotifsRead() {
        let notifs = getStoredProfileNotifications();
        notifs.forEach(n => {
          n.read = true;
          n.isRead = true;
          const nid = n.id || n._id;
          if (nid) {
            try { localStorage.setItem(`ap_toast_seen_${nid}`, 'true'); } catch (e) { }
          }
        });
        saveStoredProfileNotifications(notifs);
        const panel = document.getElementById('tabPanel');
        if (panel) {
          panel.innerHTML = renderProfileNotifications(activeProfileNotifFilter, profileNotifSearchQuery);
        }
        if (typeof showToast === 'function') {
          showToast('Đã đánh dấu tất cả thông báo là đã đọc', 'success');
        }
        const token = localStorage.getItem('cinestream_token');
        if (token) {
          fetch('/api/notifications/read-all', {
            method: 'PUT',
            headers: { 'Authorization': 'Bearer ' + token }
          }).catch(() => { });
        }
      }

      function clearReadProfileNotifs() {
        let notifs = getStoredProfileNotifications();
        const readNotifs = notifs.filter(n => n.read || n.isRead);
        const unreadOnly = notifs.filter(n => !n.read && !n.isRead);
        if (unreadOnly.length === notifs.length) {
          if (typeof showToast === 'function') showToast('Không có thông báo đã đọc nào để xóa', 'info');
          return;
        }
        rememberDeletedNotifIds(readNotifs.map(n => n.id || n._id));
        saveStoredProfileNotifications(unreadOnly);
        profileNotifCurrentPage = 1;
        const panel = document.getElementById('tabPanel');
        if (panel) {
          panel.innerHTML = renderProfileNotifications(activeProfileNotifFilter, profileNotifSearchQuery);
        }
        if (typeof showToast === 'function') {
          showToast('Đã dọn dẹp các thông báo đã đọc', 'success');
        }
        const token = localStorage.getItem('cinestream_token');
        if (token && readNotifs.length) {
          readNotifs.forEach(n => {
            fetch(`/api/notifications/${encodeURIComponent(n.id || n._id)}`, {
              method: 'DELETE',
              headers: { 'Authorization': 'Bearer ' + token }
            }).catch(() => { });
          });
        }
      }

      // ─── ENTERPRISE NOTIFICATION DETAIL MODAL ───
      function openProfileNotifDetail(id) {
        let notifs = getStoredProfileNotifications();
        const item = notifs.find(n => (n.id == id || n._id == id));
        if (!item) return;

        // Auto mark as read
        if (!item.read) {
          item.read = true;
          item.isRead = true;
          try { localStorage.setItem(`ap_toast_seen_${id}`, 'true'); } catch (e) { }
          saveStoredProfileNotifications(notifs);
          updateProfileNotifBadge();
          const cardEl = document.getElementById(`notif-card-${id}`);
          if (cardEl) {
            cardEl.classList.remove('unread');
            cardEl.classList.add('read');
            const pulse = cardEl.querySelector('.notif-card-pulse');
            if (pulse) pulse.remove();
          }
          const token = localStorage.getItem('cinestream_token');
          if (token) {
            fetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
              method: 'PUT',
              headers: { 'Authorization': 'Bearer ' + token }
            }).catch(() => { });
          }
        }

        const meta = getNotifMeta(item.type);
        const fullTime = formatNotifFullTime(item.createdAt || item.date);
        const notifCode = String(item.id || item._id || '').toUpperCase();

        let amountHtml = '';
        if (item.amount) {
          const isPositive = String(item.amount).startsWith('+') || Number(item.amount) > 0;
          const amtTxt = typeof item.amount === 'number' ? (item.amount > 0 ? `+${item.amount}` : item.amount) : item.amount;
          amountHtml = `
            <div class="notif-meta-item">
              <span class="notif-meta-label">Biến động số dư</span>
              <span class="notif-meta-val" style="color:${isPositive ? '#22c55e' : '#f59e0b'}; font-size:14px;">${amtTxt} Xu</span>
            </div>
          `;
        }

        let ctaBtn = '';
        if (item.type === 'coin' || item.type === 'reward') {
          ctaBtn = `<button onclick="closeProfileNotifDetail(); switchTab('shop');" class="btn-primary" style="padding:8px 16px; font-size:12px;">Đến Cửa Hàng VIP</button>`;
        } else if (item.type === 'shop' || item.type === 'purchase') {
          ctaBtn = `<button onclick="closeProfileNotifDetail(); switchTab('shop');" class="btn-primary" style="padding:8px 16px; font-size:12px;">Xem Tủ Đồ</button>`;
        } else if (item.type === 'movie') {
          ctaBtn = `<a href="/" onclick="closeProfileNotifDetail();" class="btn-primary" style="padding:8px 16px; font-size:12px; text-decoration:none;">Khám Phá Phim Ngay</a>`;
        } else if (item.type === 'vip') {
          ctaBtn = `<button onclick="closeProfileNotifDetail(); openGamificationModal('streak');" class="btn-primary" style="padding:8px 16px; font-size:12px;">Xem Gói VIP</button>`;
        }

        let modal = document.getElementById('apNotifDetailModal');
        if (!modal) {
          modal = document.createElement('div');
          modal.id = 'apNotifDetailModal';
          document.body.appendChild(modal);
        }

        modal.onclick = (e) => {
          if (e.target === modal) closeProfileNotifDetail();
        };

        const rawDetailId = String(item.id || item._id || '');
        const safeDetailIdJs = rawDetailId.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const safeDetailTitle = _escHtml(item.title || 'Chi tiết thông báo');
        const safeDetailContent = _escHtml(item.detail || item.content || item.message || 'Không có thông tin chi tiết.');
        const safeNotifCode = _escHtml(notifCode.slice(-10));

        modal.innerHTML = `
          <div class="notif-modal-box">
            <!-- Modal Header -->
            <div class="notif-modal-header">
              <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                <div class="notif-card-icon" style="background:${meta.iconBg}; border:1px solid ${meta.iconBorder}; color:${meta.iconColor}; width:38px; height:38px;">
                  ${meta.iconSvg}
                </div>
                <div style="min-width:0;">
                  <span class="notif-tag ${meta.tagClass}">${meta.tag}</span>
                  <div class="notif-modal-title" style="font-size:15.5px; font-weight:800; color:#ffffff; margin-top:3px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                    ${safeDetailTitle}
                  </div>
                </div>
              </div>
              <button class="notif-modal-close" onclick="closeProfileNotifDetail()" aria-label="Đóng" style="background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.1); width:32px; height:32px; border-radius:9px; color:#cbd5e1; cursor:pointer; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>

            <!-- Modal Body -->
            <div class="notif-modal-body">
              <!-- Message Details -->
              <div class="notif-modal-detail-box" style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); border-radius:14px; padding:16px;">
                <div class="notif-modal-detail-label" style="font-size:12px; font-weight:700; color:#94a3b8; text-transform:uppercase; margin-bottom:8px; letter-spacing:0.5px;">Nội dung chi tiết</div>
                <div class="notif-modal-detail-text" style="font-size:14px; color:#f1f5f9; line-height:1.6; word-break:break-word;">
                  ${safeDetailContent}
                </div>
              </div>

              <!-- Metadata Grid -->
              <div class="notif-meta-grid">
                <div class="notif-meta-item">
                  <span class="notif-meta-label">Thời gian giao dịch</span>
                  <span class="notif-meta-val">${_escHtml(fullTime)}</span>
                </div>
                <div class="notif-meta-item">
                  <span class="notif-meta-label">Loại hoạt động</span>
                  <span class="notif-meta-val" style="color:${meta.iconColor};">${meta.tag}</span>
                </div>
                ${amountHtml}
                <div class="notif-meta-item">
                  <span class="notif-meta-label">Mã giao dịch</span>
                  <span class="notif-meta-val" style="font-family:monospace; color:#94a3b8;">#${safeNotifCode}</span>
                </div>
                <div class="notif-meta-item">
                  <span class="notif-meta-label">Trạng thái</span>
                  <span class="notif-meta-val" style="color:#22c55e;">Đã ghi nhận hệ thống</span>
                </div>
              </div>
            </div>

            <!-- Modal Footer -->
            <div class="notif-modal-footer">
              <div style="display:flex; align-items:center; gap:8px;">
                <button onclick="toggleProfileNotifRead('${safeDetailIdJs}'); closeProfileNotifDetail();" class="notif-btn-op" style="padding:7px 12px; font-size:12px;">
                  Đánh dấu chưa đọc
                </button>
              </div>
              <div style="display:flex; align-items:center; gap:8px;">
                ${ctaBtn}
                <button onclick="closeProfileNotifDetail()" class="btn-secondary" style="padding:8px 16px; font-size:12px;">Đóng</button>
              </div>
            </div>
          </div>
        `;
        modal.style.display = 'flex';
      }

      function closeProfileNotifDetail() {
        const modal = document.getElementById('apNotifDetailModal');
        if (modal) modal.style.display = 'none';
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
        }
        if (typeof authService !== 'undefined' && authService.isLoggedIn()) {
          authService.updateProfile({ favorites: favs }).catch(() => { });
        }
        try { window.dispatchEvent(new CustomEvent('favoritesUpdated', { detail: favs })); } catch (e) { }
        switchTab('favorites');
      }

      function removeHist(slug) {
        let hist = [];
        try { hist = JSON.parse(localStorage.getItem('cinestream_watch_history') || '[]'); } catch (e) { }
        hist = hist.filter(h => (h.slug || h.id) !== slug);
        localStorage.setItem('cinestream_watch_history', JSON.stringify(hist));
        if (typeof authService !== 'undefined' && authService.isLoggedIn()) {
          authService.updateProfile({ watchHistory: hist }).catch(() => { });
        }
        try { window.dispatchEvent(new CustomEvent('watchHistoryUpdated', { detail: hist })); } catch (e) { }
        switchTab('history');
      }

      function clearHistory() {
        if (confirm('Xóa toàn bộ lịch sử xem phim?')) {
          localStorage.setItem('cinestream_watch_history', '[]');
          if (typeof authService !== 'undefined' && authService.isLoggedIn()) {
            authService.updateProfile({ watchHistory: [] }).catch(() => { });
          }
          try { window.dispatchEvent(new CustomEvent('watchHistoryUpdated', { detail: [] })); } catch (e) { }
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
        let notifs = [];
        try { notifs = JSON.parse(localStorage.getItem('cinestream_notifications') || '[]'); } catch (e) { }
        notifs.forEach(n => n.read = true);
        localStorage.setItem('cinestream_notifications', JSON.stringify(notifs));
        if (typeof authService !== 'undefined' && authService.isLoggedIn()) {
          authService.updateProfile({ notifications: notifs }).catch(() => { });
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

      const PRESET_AVATAR_CATEGORIES = [
        {
          id: 'official',
          name: '🌟 APhim VIP',
          avatars: [
            { name: 'APhim Official', url: '/android-chrome-512x512.png' },
            { name: 'VIP Gold Trophy', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=APhimVIPGold&backgroundColor=ffd700' },
            { name: 'Cyber Neon Shield', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=APhimCyber&backgroundColor=06b6d4' },
            { name: 'Crown Master', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=CrownMaster&backgroundColor=f59e0b' },
            { name: 'Star Prime', url: 'https://api.dicebear.com/7.x/shapes/svg?seed=StarPrime&backgroundColor=d97706' },
            { name: 'Galaxy Core', url: 'https://api.dicebear.com/7.x/shapes/svg?seed=GalaxyCore&backgroundColor=8b5cf6' }
          ]
        },
        {
          id: 'anime',
          name: '🎬 Anime & Manga',
          avatars: [
            { name: 'Luffy Vua Hải Tặc', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Luffy&backgroundColor=b6e3f4' },
            { name: 'Zoro Kiếm Sĩ', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Zoro&backgroundColor=c0aede' },
            { name: 'Naruto Hokage', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Naruto&backgroundColor=ffd5dc' },
            { name: 'Goku Siêu Xayda', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Goku&backgroundColor=ffdfbf' },
            { name: 'Anya Điệp Viên', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=AnyaForger&backgroundColor=ffd5dc' },
            { name: 'Gojo Satoru', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=GojoSatoru&backgroundColor=b6e3f4' },
            { name: 'Tanjiro Sát Quỷ', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Tanjiro&backgroundColor=d1d4f9' },
            { name: 'Nezuko Dễ Thương', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Nezuko&backgroundColor=ffd5dc' }
          ]
        },
        {
          id: 'movies',
          name: '🍿 Điện Ảnh & Heroes',
          avatars: [
            { name: 'Iron Man', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=IronManTony&backgroundColor=ef4444' },
            { name: 'Batman Bóng Đêm', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=BatmanKnight&backgroundColor=1f2937' },
            { name: 'Spider-Man Nhện', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=SpiderManPeter&backgroundColor=dc2626' },
            { name: 'Deadpool Hài Hước', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=DeadpoolWade&backgroundColor=b91c1c' },
            { name: 'John Wick Sát Thủ', url: 'https://api.dicebear.com/7.x/micah/svg?seed=JohnWick&backgroundColor=1e293b' },
            { name: 'Wednesday Bí Ẩn', url: 'https://api.dicebear.com/7.x/micah/svg?seed=WednesdayAddams&backgroundColor=0f172a' },
            { name: 'Doctor Strange', url: 'https://api.dicebear.com/7.x/micah/svg?seed=DoctorStrange&backgroundColor=4338ca' },
            { name: 'Joker Gã Hề', url: 'https://api.dicebear.com/7.x/micah/svg?seed=JokerChaos&backgroundColor=7e22ce' }
          ]
        },
        {
          id: 'gaming',
          name: '🎮 Gaming & Cyber',
          avatars: [
            { name: 'Cyber Samurai', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=CyberSamurai99&backgroundColor=06b6d4' },
            { name: 'Neon Hacker', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=NeonHacker404&backgroundColor=10b981' },
            { name: 'Mecha Knight', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=MechaTitan&backgroundColor=8b5cf6' },
            { name: 'Pixel Pro', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=PixelGamer&backgroundColor=ec4899' },
            { name: 'Ghost Rider X', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=GhostRiderX&backgroundColor=f97316' },
            { name: 'Vortex Bot', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=VortexBot7&backgroundColor=3b82f6' }
          ]
        },
        {
          id: 'modern',
          name: '👤 3D & Chibi',
          avatars: [
            { name: 'Chàng Trai Năng Động', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=FelixCool&backgroundColor=b6e3f4' },
            { name: 'Cô Nàng Ngọt Ngào', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=AnekaSweet&backgroundColor=ffd5dc' },
            { name: 'Leo Thông Thái', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=LeoSmart&backgroundColor=d1d4f9' },
            { name: 'Mia Cá Tính', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=MiaArtist&backgroundColor=c0aede' },
            { name: 'Max Gamer', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=MaxPlayer&backgroundColor=ffdfbf' },
            { name: 'Luna Xinh Đẹp', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=LunaStar&backgroundColor=ffd5dc' }
          ]
        }
      ];

      let activePresetCategory = 'official';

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

      function updateAllAvatarUIs(avatarUrl) {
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

        // 5. Phát tín hiệu realtime toàn hệ thống và các tab
        try {
          window.dispatchEvent(new CustomEvent('ap:user-updated', { detail: currentUser }));
          window.dispatchEvent(new CustomEvent('auth:profileUpdated', { detail: currentUser }));
          if (typeof BroadcastChannel !== 'undefined') {
            const bc = new BroadcastChannel('ap_user_sync');
            bc.postMessage({ type: 'avatar_updated', userId: uid, avatar: avatarUrl });
            bc.close();
            const bc2 = new BroadcastChannel('aphim_cloud_sync_bus');
            bc2.postMessage({ type: 'cloud_data_synced', userId: uid, timestamp: Date.now() });
            bc2.close();
          }
        } catch (e) { }

        // 6. Đồng bộ vĩnh viễn vào Database Backend & Cloud R2 CDN (trả về URL CDN ngắn thay cho Base64)
        try {
          if (typeof authService !== 'undefined' && typeof authService.updateProfile === 'function') {
            authService.updateProfile({ avatar: avatarUrl, avatar_url: avatarUrl }).then(res => {
              const cloudUrl = (res && res.user && (res.user.avatar_url || res.user.avatar))
                || (res && res.data && (res.data.avatar_url || res.data.avatar))
                || avatarUrl;
              if (cloudUrl && cloudUrl !== avatarUrl && /^https?:\/\//i.test(cloudUrl)) {
                try {
                  if (uid) localStorage.setItem('ap_avatar_' + uid, cloudUrl);
                  localStorage.setItem('ap_chosen_avatar', cloudUrl);
                } catch (_) { }
              }
              if (typeof avatarService !== 'undefined' && uid) {
                avatarService.saveAvatar(uid, cloudUrl).catch(e => console.warn('[AvatarService] save error:', e));
              }
              console.log('[AvatarSync] ✅ Avatar synced to cloud profile:', cloudUrl);
            }).catch(e => {
              console.warn('[AuthService] update error:', e);
              if (typeof avatarService !== 'undefined' && uid) {
                avatarService.saveAvatar(uid, avatarUrl).catch(err => console.warn('[AvatarService] save error:', err));
              }
            });
          } else if (typeof avatarService !== 'undefined' && uid) {
            avatarService.saveAvatar(uid, avatarUrl).catch(e => console.warn('[AvatarService] save error:', e));
          }
        } catch (e) { }
      }

      async function handleAvatarFileSelected(input) {
        if (!input.files || !input.files[0]) return;
        const file = input.files[0];
        if (/svg/i.test(file.type || '') || /\.svg$/i.test(file.name || '')) {
          if (typeof showToast === 'function') showToast('Định dạng SVG không được hỗ trợ cho ảnh đại diện vì lý do bảo mật. Vui lòng chọn JPG, PNG hoặc WebP.', 'warning');
          else alert('Định dạng SVG không được hỗ trợ cho ảnh đại diện.');
          return;
        }
        const isImage = (file.type && /^image\/(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.type)) || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name || '');
        if (!isImage) {
          if (typeof showToast === 'function') showToast('Vui lòng chọn file hình ảnh hợp lệ (jpg, png, webp, heic...)', 'warning');
          else alert('Vui lòng chọn file hình ảnh hợp lệ!');
          return;
        }
        if (file.size && file.size > 10 * 1024 * 1024) {
          if (typeof showToast === 'function') showToast('Ảnh đại diện vượt quá 10MB. Vui lòng chọn ảnh nhẹ hơn.', 'warning');
          return;
        }

        if (typeof showToast === 'function') {
          showToast('Đang tối ưu & xử lý hình ảnh...', 'info');
        }

        try {
          // Nén ảnh siêu nhẹ (< 30KB) trước khi lưu vào Data & Cloud
          const compressedDataUrl = await compressAndResizeAvatar(file, 320, 0.85);
          updateAllAvatarUIs(compressedDataUrl);
          if (typeof showToast === 'function') {
            showToast('Đã tải ảnh lên & đồng bộ thành công!', 'success');
          } else {
            alert('Đã tải ảnh lên & đồng bộ thành công!');
          }
        } catch (err) {
          console.error('[AvatarUpload] Error:', err);
          const reader = new FileReader();
          reader.onload = function (e) {
            const rawDataUrl = String((e.target && e.target.result) || '');
            if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(rawDataUrl)) {
              if (typeof showToast === 'function') showToast('Không thể xử lý định dạng ảnh này.', 'error');
              return;
            }
            updateAllAvatarUIs(rawDataUrl);
            if (typeof showToast === 'function') showToast('Đã cập nhật ảnh đại diện!', 'success');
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

      function openPresetAvatarModal() {
        let modal = document.getElementById('presetAvatarModal');
        if (!modal) {
          modal = document.createElement('div');
          modal.id = 'presetAvatarModal';
          modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.75);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);z-index:999999;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;';
          modal.onclick = function (e) {
            if (e.target === modal) closePresetAvatarModal();
          };
          document.body.appendChild(modal);
        }

        const u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : (typeof getUser === 'function' ? getUser() : {});
        const currentAvatar = u.avatar || localStorage.getItem('user_avatar') || '';

        let tabsHtml = PRESET_AVATAR_CATEGORIES.map(cat => `
          <button class="preset-tab-btn ${cat.id === activePresetCategory ? 'active' : ''}" onclick="switchPresetCategory('${cat.id}')" style="padding:6px 12px;border-radius:12px;font-size:12px;font-weight:700;border:1px solid ${cat.id === activePresetCategory ? '#f59e0b' : 'rgba(255,255,255,0.1)'};background:${cat.id === activePresetCategory ? 'linear-gradient(135deg, rgba(245,158,11,0.25), rgba(245,158,11,0.08))' : 'rgba(255,255,255,0.04)'};color:${cat.id === activePresetCategory ? '#fcd576' : '#94a3b8'};cursor:pointer;white-space:nowrap;transition:all 0.2s ease;flex-shrink:0;">
            ${cat.name}
          </button>
        `).join('');

        const currentCat = PRESET_AVATAR_CATEGORIES.find(c => c.id === activePresetCategory) || PRESET_AVATAR_CATEGORIES[0];
        let itemsHtml = currentCat.avatars.map(av => {
          const isEquipped = (currentAvatar === av.url);
          return `
            <div class="preset-avatar-card" onclick="selectPresetAvatar('${av.url}', '${av.name.replace(/'/g, "\\'")}')" style="position:relative;display:flex;flex-direction:column;align-items:center;padding:10px 6px;border-radius:14px;background:rgba(255,255,255,0.03);border:1.5px solid ${isEquipped ? '#22c55e' : 'rgba(255,255,255,0.08)'};cursor:pointer;transition:all 0.2s ease;text-align:center;">
              <div style="position:relative;width:56px;height:56px;border-radius:50%;overflow:hidden;background:#1e293b;box-shadow:0 4px 12px rgba(0,0,0,0.3);margin-bottom:6px;border:2px solid ${isEquipped ? '#22c55e' : 'rgba(255,255,255,0.15)'};">
                <img src="${av.url}" alt="${av.name}" style="width:100%;height:100%;object-fit:cover;display:block;" loading="lazy">
              </div>
              <div class="preset-avatar-name" style="font-size:11px;font-weight:700;color:${isEquipped ? '#4ade80' : '#e2e8f0'};max-width:85px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${av.name}">${av.name}</div>
              ${isEquipped ? '<div style="position:absolute;top:4px;right:4px;background:#22c55e;color:#0b1d11;font-size:8.5px;font-weight:900;padding:2px 4px;border-radius:5px;">✓ Đang dùng</div>' : ''}
            </div>
          `;
        }).join('');

        modal.innerHTML = `
          <div class="preset-modal-content" style="background:#0f172a;border:1px solid rgba(255,255,255,0.12);border-radius:20px;width:100%;max-width:540px;max-height:85vh;display:flex;flex-direction:column;box-shadow:0 25px 60px rgba(0,0,0,0.7);overflow:hidden;position:relative;box-sizing:border-box;">
            <div style="padding:14px 18px;border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:space-between;background:rgba(255,255,255,0.02);box-sizing:border-box;">
              <div style="display:flex;align-items:center;gap:10px;">
                <div style="width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg, #f59e0b, #d97706);display:flex;align-items:center;justify-content:center;color:#111;flex-shrink:0;">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                </div>
                <div>
                  <div class="preset-modal-title" style="font-size:15px;font-weight:900;color:#f8fafc;letter-spacing:-0.02em;">Kho Ảnh Đại Diện APhim</div>
                  <div class="preset-modal-sub" style="font-size:11.5px;color:#94a3b8;">Chọn ảnh đại diện có sẵn độc quyền trên hệ thống</div>
                </div>
              </div>
              <button class="preset-modal-close-btn" onclick="closePresetAvatarModal()" style="background:rgba(255,255,255,0.06);border:none;color:#94a3b8;width:32px;height:32px;border-radius:8px;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:all 0.2s;flex-shrink:0;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            </div>

            <!-- Categories Tab bar -->
            <div class="preset-modal-tabs-bar" style="padding:10px 18px;display:flex;flex-wrap:wrap;gap:8px;border-bottom:1px solid rgba(255,255,255,0.06);box-sizing:border-box;align-items:center;">
              ${tabsHtml}
            </div>

            <!-- Avatars Grid -->
            <div class="preset-modal-grid" style="padding:14px 18px;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill, minmax(88px, 1fr));gap:10px;max-height:48vh;-webkit-overflow-scrolling:touch;box-sizing:border-box;">
              ${itemsHtml}
            </div>

            <!-- Footer -->
            <div class="preset-modal-footer" style="padding:12px 16px;border-top:1px solid rgba(255,255,255,0.08);background:rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:nowrap;">
              <div class="preset-footer-sync" style="font-size:11px;color:#94a3b8;display:flex;align-items:center;gap:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2" style="flex-shrink:0;"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                <span style="font-weight:600;">Đồng bộ Realtime</span>
              </div>
              <label class="preset-btn-upload-custom" style="position:relative;overflow:hidden;background:linear-gradient(135deg, #2563eb, #1d4ed8);border:none;color:#ffffff;padding:7px 13px;border-radius:9px;font-size:11.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;flex-shrink:0;box-shadow:0 2px 8px rgba(37,99,235,0.35);">
                <input type="file" id="presetAvatarFileInput" accept="image/*" style="position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer;z-index:5;" onchange="handleModalAvatarUpload(this)">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <span>Tải ảnh từ máy</span>
              </label>
            </div>
          </div>
        `;
        modal.style.display = 'flex';
      }

      function closePresetAvatarModal() {
        const modal = document.getElementById('presetAvatarModal');
        if (modal) modal.style.display = 'none';
      }

      function switchPresetCategory(catId) {
        activePresetCategory = catId;
        openPresetAvatarModal();
      }

      async function selectPresetAvatar(url, name) {
        closePresetAvatarModal();
        updateAllAvatarUIs(url);
        if (typeof showToast === 'function') {
          showToast(`✨ Đã chọn ảnh đại diện: ${name}!`, 'success');
        } else {
          alert(`Đã chọn ảnh đại diện: ${name}!`);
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

      function saveAccount() {
        const nameInput = document.getElementById('accDisplayName');
        const bioInput = document.getElementById('accBio');
        const phoneInput = document.getElementById('accPhone');
        const bdayInput = document.getElementById('accBirthday');
        const newName = (nameInput ? nameInput.value.trim() : '') || 'Người dùng';

        if (!currentUser) currentUser = getUser() || {};

        // Chặn người dùng thường đặt tên có chứa danh xưng đặc quyền của Admin/BQT
        const isAdmin = currentUser.role === 'admin' || currentUser.email === 'admin@aphim.io.vn';
        if (!isAdmin && isReservedAdminName(newName)) {
          if (typeof showToast === 'function') {
            showToast('⚠️ Tên hiển thị chứa danh xưng đặc quyền của Admin (Admin, Quản trị viên, BQT...). Vui lòng chọn tên khác!', 'error');
          } else {
            alert('Tên hiển thị chứa danh xưng đặc quyền của Admin (Admin, Quản trị viên, BQT...). Vui lòng chọn tên khác!');
          }
          if (nameInput) {
            nameInput.value = currentUser.displayName || currentUser.name || '';
            nameInput.focus();
          }
          return;
        }

        currentUser.displayName = newName;
        currentUser.name = newName;
        currentUser.fullName = newName;
        if (bioInput) currentUser.bio = bioInput.value;
        if (phoneInput) currentUser.phone = phoneInput.value.trim();
        if (bdayInput) currentUser.birthday = bdayInput.value;

        const genderInput = document.querySelector('input[name="gender"]:checked') || document.querySelector('input[name="accGender"]:checked');
        if (genderInput) currentUser.gender = genderInput.value;
        const privacyEl = document.getElementById('privacyToggle');
        if (privacyEl) {
          currentUser.isPublic = Boolean(privacyEl.checked);
          try { localStorage.setItem('ap_privacy', currentUser.isPublic ? 'true' : 'false'); } catch (e) { }
        }

        try {
          localStorage.setItem('cinestream_user', JSON.stringify(currentUser));
        } catch (e) { }

        // Đồng bộ AuthService và persistent cookies
        if (typeof authService !== 'undefined') {
          if (authService.currentUser) {
            authService.currentUser.displayName = newName;
            authService.currentUser.name = newName;
            authService.currentUser.fullName = newName;
            authService.currentUser.bio = currentUser.bio || '';
            if (currentUser.gender) authService.currentUser.gender = currentUser.gender;
            authService.currentUser.phone = currentUser.phone || '';
            if (currentUser.birthday) authService.currentUser.birthday = currentUser.birthday;
            if (typeof currentUser.isPublic === 'boolean') authService.currentUser.isPublic = currentUser.isPublic;
          }
          if (typeof authService.saveUser === 'function') {
            authService.saveUser(currentUser);
          } else {
            authService.currentUser = currentUser;
          }
          const currentAva = currentUser.avatar || currentUser.avatar_url || localStorage.getItem('user_avatar') || '';
          if (typeof authService.updateProfile === 'function') {
            authService.updateProfile({
              displayName: newName,
              name: newName,
              fullName: newName,
              bio: currentUser.bio || '',
              gender: currentUser.gender,
              phone: currentUser.phone || '',
              birthday: currentUser.birthday,
              isPublic: typeof currentUser.isPublic === 'boolean' ? currentUser.isPublic : true,
              avatar: currentAva,
              avatar_url: currentAva
            });
          }
        }

        // 1. Cập nhật Sidebar bên trái
        initSidebar();

        // 2. Cập nhật Panel bên phải
        const rightNameEl = document.querySelector('.avatar-panel .avatar-label');
        if (rightNameEl) {
          rightNameEl.textContent = newName;
          if (typeof applyEquippedNameColor === 'function') applyEquippedNameColor(rightNameEl, currentUser);
        }
        const rightAvatarEl = document.querySelector('.avatar-panel .avatar-large');
        if (rightAvatarEl && !currentUser.avatar) {
          const letter = newName.charAt(0).toUpperCase();
          const frameInfo = typeof getEquippedFrameInfo === 'function' ? getEquippedFrameInfo(currentUser) : { type: 'none', value: '' };
          rightAvatarEl.innerHTML = typeof renderAvatarWithFrame === 'function' ? renderAvatarWithFrame(letter, 68, frameInfo) : letter;
        }

        // 3. Cập nhật Header trên cùng (vẽ lại toàn bộ đầy đủ)
        if (typeof updateUserUI === 'function') {
          updateUserUI();
        }

        // 4. Cập nhật Mobile menu drawer
        if (typeof rebuildMobileMenu === 'function') {
          rebuildMobileMenu();
        }

        if (typeof showToast === 'function') {
          showToast('🎉 Thông tin cá nhân đã được lưu thành công!', 'success');
        } else {
          alert('🎉 Thông tin cá nhân đã được lưu thành công!');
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
          else alert(msg);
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
            else alert('✅ Đổi mật khẩu thành công!');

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
            authService.updateProfile({ isPublic: isChecked }).catch(() => { });
          }
        }
      }

      function initToggles() { }

      function doLogout() {
        if (typeof authService !== 'undefined') authService.logout();
        else { localStorage.removeItem('cinestream_user'); localStorage.removeItem('cinestream_token'); }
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

      // Safety fallback chỉ chạy khi #tabPanel chưa có nội dung
      window.addEventListener('load', function () {
        const panel = document.getElementById('tabPanel');
        if (!panel || !panel.innerHTML.trim()) {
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
            // Khi đang ở tab shop, chỉ cập nhật số dư Xu mà KHÔNG xóa DOM shop gây chớp giật
            const shopCoinEl = document.querySelector('.shop-coin-amount');
            if (shopCoinEl) {
              const currentXu = getProfileCoins(currentUser);
              shopCoinEl.innerHTML = `${currentXu.toLocaleString()} <span style="font-size: 11px; font-weight: 700; color: #94a3b8;">Xu</span>`;
            }
          } else if (currentTab === 'achievements') {
            // Khi đang ở tab bảng vinh danh / thành tựu, cập nhật level badge mà không phá hủy DOM gây giật cuộn trang
            const userLvl = document.getElementById('userLevelBadge');
            if (userLvl && window.GamificationCore) {
              const curXP = window.GamificationCore.getXP();
              const lvlInfo = window.GamificationCore.calculateLevel(curXP);
              userLvl.textContent = `Lv.${lvlInfo.level}`;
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
      window.addEventListener('auth:profileSynced', onCloudStateChanged);
      window.addEventListener('auth:profileUpdated', onCloudStateChanged);
      window.addEventListener('ap:user-updated', onCloudStateChanged);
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

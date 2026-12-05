/* APhim Header Shell — Auth Hydration, Mobile Drawer/Search, Scroll Sync & Nav Progress */
                // ⚡ ZERO-FLICKER INSTANT AUTH HYDRATION
                // Runs synchronously before the browser paints this section of the DOM
                (function () {
                    try {
                        var rawUser = localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user');
                        var token = localStorage.getItem('cinestream_token');
                        if (rawUser && token) {
                            var u = JSON.parse(rawUser);
                            if (u && (u._id || u.id || u.name || u.displayName || u.email)) {
                                document.documentElement.classList.add('user-logged-in');
                                document.documentElement.classList.remove('user-guest');
                                var container = document.getElementById('authContainer');
                                if (container) {
                                    var userId = u._id || u.id || u.email;
                                    var displayName = u.displayName || u.name || u.fullName || 'Người dùng';
                                    var safeDisplayName = String(displayName).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
                                    var initial = displayName.charAt(0).toUpperCase();
                                    var avatarKey = userId ? ('avatar_' + userId) : 'user_avatar';
                                    var savedAvatar = (u.avatar || u.avatar_url) || localStorage.getItem(avatarKey) || localStorage.getItem('user_avatar') || '';

                                    // Unread notifications count
                                    var unreadCount = 0;
                                    var notifList = [];
                                    try {
                                        var rawNotifs = localStorage.getItem('ap_notifs_' + userId) || localStorage.getItem('cinestream_notifications');
                                        if (rawNotifs) {
                                            notifList = JSON.parse(rawNotifs);
                                            if (Array.isArray(notifList)) {
                                                unreadCount = notifList.filter(function (n) { return n && !n.isRead && !n.read; }).length;
                                            }
                                        }
                                    } catch (e) { }

                                    var frameId = (u.equippedFrame) || (u.equipped_frame) || localStorage.getItem('ap_frame_id') || localStorage.getItem('ap_equipped_frame') || '';
                                    var frameUrl = (u.equippedFrameUrl) || (u.equipped_frame_url) || localStorage.getItem('ap_frame_url') || localStorage.getItem('ap_equipped_frame_url') || '';
                                    var frameClass = (u.equippedFrameClass) || (u.equipped_frame_class) || localStorage.getItem('ap_frame_class') || '';

                                    if (!frameUrl && frameId) {
                                        if (typeof window.resolveFrameUrl === 'function') {
                                            frameUrl = window.resolveFrameUrl(frameId);
                                        } else if (window.DISCORD_FRAMES_MAP && window.DISCORD_FRAMES_MAP[frameId]) {
                                            frameUrl = window.DISCORD_FRAMES_MAP[frameId];
                                        }
                                        if (frameUrl) {
                                            try {
                                                localStorage.setItem('ap_frame_url', frameUrl);
                                                localStorage.setItem('ap_equipped_frame_url', frameUrl);
                                                u.equippedFrameUrl = frameUrl;
                                            } catch (e) { }
                                        }
                                    }

                                    var innerAvatar = savedAvatar
                                        ? '<img src="' + savedAvatar + '" alt="' + safeDisplayName + '" style="width:100%; height:100%; object-fit:cover; border-radius:50%; display:block;" onerror="this.outerHTML=\'<span style=\\\'color:#1a1100; font-weight:800; font-size:16px;\\\'>' + initial + '</span>\'"/>'
                                        : '<span style="color:#1a1100; font-weight:800; font-size:16px;">' + initial + '</span>';

                                    var avatarHtml = '';
                                    if (frameUrl) {
                                        avatarHtml = '<div class="user-avatar-frame-wrap" style="position:relative; display:inline-flex; align-items:center; justify-content:center; width:38px; height:38px; flex-shrink:0;">' +
                                            '<div class="user-avatar-inner" style="width:100%; height:100%; border-radius:50%; overflow:hidden; display:flex; align-items:center; justify-content:center; background:linear-gradient(135deg, #fcd576 0%, #f59e0b 100%) !important; position:relative; z-index:1; font-size:16px; font-weight:900; color:#1a1000 !important; box-shadow:0 4px 14px rgba(245,158,11,0.45);">' + innerAvatar + '</div>' +
                                            '<img src="' + frameUrl + '" style="position:absolute; top:50%; left:50%; transform:translate(-50%, -50%); width:120%; height:120%; max-width:none; max-height:none; object-fit:contain; pointer-events:none; z-index:5;" alt="frame">' +
                                            '</div>';
                                    } else if (frameClass && frameClass !== 'none') {
                                        avatarHtml = '<div class="shop-frame-wrap size-xs ' + frameClass + '" style="width:38px; height:38px; flex-shrink:0; position:relative; z-index:2;">' + innerAvatar + '</div>';
                                    } else {
                                        avatarHtml = '<div class="ap-user-avatar-badge ap-avatar-no-frame" style="width:38px; height:38px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:16px; font-weight:900; overflow:hidden; flex-shrink:0; position:relative; z-index:2; background:transparent !important; border:none !important; box-shadow:none !important;">' + innerAvatar + '</div>';
                                    }

                                    // Universal Navigation Handler for Profile Tabs (Keeps within Standalone PWA & handles in-page tabs)
                                    window.navigateToProfileTab = function (tabName, event) {
                                        if (event) {
                                            if (typeof event.preventDefault === 'function') event.preventDefault();
                                            if (typeof event.stopPropagation === 'function') event.stopPropagation();
                                        }
                                        if (typeof window.toggleUserNavDropdown === 'function') {
                                            window.toggleUserNavDropdown(null, false);
                                        } else {
                                            var dropdowns = document.querySelectorAll('.nav-profile-dropdown');
                                            dropdowns.forEach(function (d) { d.classList.remove('is-open'); });
                                            document.querySelectorAll('.ap-user-dropdown-menu').forEach(function (m) {
                                                m.style.opacity = '0';
                                                m.style.visibility = 'hidden';
                                            });
                                        }
                                        var targetTab = tabName || 'account';
                                        var targetUrl = '/profile?tab=' + encodeURIComponent(targetTab);
                                        if (window.location.pathname.startsWith('/profile')) {
                                            if (typeof window.switchTab === 'function') {
                                                window.switchTab(targetTab);
                                                try { history.replaceState(null, '', targetUrl); } catch (e) { }
                                                return;
                                            } else if (typeof window.switchProfileTab === 'function') {
                                                window.switchProfileTab(targetTab);
                                                try { history.replaceState(null, '', targetUrl); } catch (e) { }
                                                return;
                                            }
                                        }
                                        window.location.href = targetUrl;
                                    };

                                    var notifBadgeHtml = unreadCount > 0
                                        ? '<span id="navNotifBadge" class="nav-bell-badge" style="display:inline-flex;">' + (unreadCount > 99 ? '99+' : unreadCount) + '</span>'
                                        : '<span id="navNotifBadge" class="nav-bell-badge hidden" style="display:none;"></span>';

                                    var notifItemsHtml = '';
                                    if (Array.isArray(notifList) && notifList.length > 0) {
                                        notifItemsHtml = notifList.slice(0, 6).map(function(n) {
                                            if (!n || (!n.title && !n.message && !n.content)) return '';
                                            var isUnread = !n.isRead && !n.read;
                                            var notifId = n._id || n.id || '';
                                            var iconClass = 'system';
                                            var badgeText = 'Hệ thống';
                                            var iconSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';
                                            
                                            if (n.type === 'coin' || n.type === 'reward' || n.type === 'success') {
                                                iconClass = 'coin';
                                                badgeText = 'Xu & Quà';
                                                iconSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><path d="M12 6.5v11"/></svg>';
                                            } else if (n.type === 'shop' || n.type === 'purchase') {
                                                iconClass = 'coin';
                                                badgeText = 'Cửa Hàng';
                                                iconSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';
                                            } else if (n.type === 'vip' || n.type === 'promotion') {
                                                iconClass = 'vip';
                                                badgeText = 'Ưu đãi VIP';
                                                iconSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/></svg>';
                                            } else if (n.type === 'movie') {
                                                iconClass = 'movie';
                                                badgeText = 'Phim mới';
                                                iconSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="2.5"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/></svg>';
                                            }
                                            var msgText = n.message || n.content || '';
                                            return '<div class="nav-notif-item ' + (isUnread ? 'unread' : 'read') + ' type-' + iconClass + '" onclick="event.stopPropagation(); if(window.handleNavNotifClick) window.handleNavNotifClick(\'' + notifId + '\');">' +
                                                '<div class="nav-notif-item-icon">' + iconSvg + '</div>' +
                                                '<div class="nav-notif-item-content">' +
                                                '<div class="nav-notif-item-top">' +
                                                '<span class="nav-notif-item-badge badge-' + iconClass + '">' + badgeText + '</span>' +
                                                '</div>' +
                                                '<div class="nav-notif-item-title">' + (n.title || 'Thông báo') + '</div>' +
                                                '<div class="nav-notif-item-msg">' + msgText + '</div>' +
                                                '</div>' +
                                                '</div>';
                                        }).join('');
                                    } else {
                                        notifItemsHtml = '<div class="nav-notif-empty">' +
                                            '<div class="nav-notif-empty-icon">' +
                                            '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/><line x1="2" y1="2" x2="22" y2="22"/></svg>' +
                                            '</div>' +
                                            '<div class="nav-notif-empty-title">Hộp thư thông báo trống</div>' +
                                            '<div class="nav-notif-empty-desc">Bạn đã xem hết các thông báo mới</div>' +
                                            '</div>';
                                    }

                                    var notifBell = '<div class="relative flex items-center" id="navNotificationBtn" onclick="if(window.toggleNavNotifPanel){window.toggleNavNotifPanel(event);}" style="cursor:pointer; z-index: 60; margin-right: 0px; flex-shrink:0;">' +
                                        '<button type="button" class="nav-bell-trigger relative" aria-label="Thông báo" title="Thông báo">' +
                                        '<svg class="nav-bell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
                                        '<path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"></path>' +
                                        '</svg>' +
                                        notifBadgeHtml +
                                        '</button>' +
                                        '<div id="navNotifPanel" class="nav-notif-dropdown invisible opacity-0 translate-y-3 scale-95 transition-all duration-200">' +
                                        '<div id="notifArrow" class="nav-notif-arrow"></div>' +
                                        '<div class="nav-notif-header">' +
                                        '<div class="nav-notif-header-title">' +
                                        '<div class="nav-notif-title-row">' +
                                        '<span class="nav-notif-title-text">Thông Báo</span>' +
                                        '<span id="notifCountBadge" class="nav-notif-count-pill ' + (unreadCount > 0 ? '' : 'hidden') + '">' + unreadCount + ' Mới</span>' +
                                        '</div>' +
                                        '<span class="nav-notif-sub-text">Cập nhật tin tức &amp; ưu đãi VIP</span>' +
                                        '</div>' +
                                        '<button type="button" onclick="event.stopPropagation(); if(window.markAllNotifsRead) markAllNotifsRead();" class="nav-notif-mark-read-btn" title="Đánh dấu tất cả là đã đọc">' +
                                        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>' +
                                        '<span>Đã đọc</span>' +
                                        '</button>' +
                                        '</div>' +
                                        '<div id="notifListContainer" class="nav-notif-list custom-scrollbar">' + notifItemsHtml + '</div>' +
                                        '<div class="nav-notif-footer">' +
                                        '<a href="/profile?tab=notifications" class="nav-notif-view-all-btn">' +
                                        '<span>Xem tất cả thông báo</span>' +
                                        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
                                        '<path d="M5 12h14M12 5l7 7-7 7"/>' +
                                        '</svg>' +
                                        '</a>' +
                                        '</div>' +
                                        '</div>' +
                                        '</div>';

                                    var profileLink = '<div id="userNavProfile" class="flex items-center" style="position: relative; z-index: 50; gap: 8px;" data-user-id="' + userId + '">' +
                                        notifBell +
                                        '<div class="relative group nav-profile-dropdown" style="padding: 0; overflow: visible !important;">' +
                                        '<div class="ap-user-bar-trigger flex items-center gap-2.5 px-2 py-1 rounded-full cursor-pointer transition-all duration-200" style="user-select: none;" title="' + safeDisplayName + '" onclick="window.toggleUserNavDropdown(event)">' +
                                        avatarHtml +
                                        '<span class="ap-user-name-text" title="' + safeDisplayName + '" style="font-size: 14.5px !important; font-weight: 900 !important; font-family: \'Montserrat\', \'Oswald\', \'Be Vietnam Pro\', system-ui, sans-serif !important; letter-spacing: 0.03em !important; text-transform: none !important; white-space: nowrap !important; max-width: 130px !important; overflow: hidden !important; text-overflow: ellipsis !important; vertical-align: middle !important;">' +
                                        safeDisplayName +
                                        '</span>' +
                                        '<svg class="ap-user-chevron-icon" style="width:14px; height:14px; flex-shrink:0; transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), color 0.2s ease; display:block;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">' +
                                        '<path d="m6 9 6 6 6-6"/>' +
                                        '</svg>' +
                                        '</div>' +
                                        '<div class="ap-user-dropdown-menu" style="position:absolute; right:0; top:calc(100% + 12px); opacity:0; visibility:hidden; transition: opacity 0.25s ease, transform 0.25s ease, visibility 0.25s; z-index:999999; transform: scale(0.95) translateY(-6px); transform-origin: top right; width:280px; background:#1e2235; border:1px solid rgba(255,255,255,0.12); border-radius:20px; box-shadow:0 20px 60px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.04); padding:20px 16px 16px 16px; backdrop-filter:blur(30px); -webkit-backdrop-filter:blur(30px);">' +
                                        '<div style="display:flex; align-items:center; gap:8px; padding:0 4px; margin-bottom:16px;">' +
                                        '<span class="ap-dropdown-user-name" onclick="window.navigateToProfileTab(\'account\', event)" style="color:#ffffff; font-size:16.5px; font-weight:900; font-family:\'Montserrat\', \'Oswald\', \'Be Vietnam Pro\', system-ui, sans-serif !important; letter-spacing:0.03em !important; text-transform:none !important; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:180px; display:inline-block; cursor:pointer;" title="' + safeDisplayName + '">' + safeDisplayName + '</span>' +
                                        '<span class="ap-vip-modern-badge" title="Thành viên VIP" style="display:inline-flex; align-items:center; justify-content:center; flex-shrink:0;">' +
                                        '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" style="display:block; filter:drop-shadow(0 2px 8px rgba(129,140,248,0.7));"><polygon points="12,1.5 9.5,9.5 12,12" fill="#a5b4fc"/><polygon points="12,1.5 14.5,9.5 12,12" fill="#818cf8"/><polygon points="22.5,12 14.5,9.5 12,12" fill="#c084fc"/><polygon points="22.5,12 14.5,14.5 12,12" fill="#f472b6"/><polygon points="12,22.5 14.5,14.5 12,12" fill="#ec4899"/><polygon points="12,22.5 9.5,14.5 12,12" fill="#7c3aed"/><polygon points="1.5,12 9.5,14.5 12,12" fill="#38bdf8"/><polygon points="1.5,12 9.5,9.5 12,12" fill="#67e8f9"/><polygon points="12,8.5 13.8,12 12,15.5 10.2,12" fill="#ffffff" opacity="0.9"/></svg>' +
                                        '</span>' +
                                        '<button type="button" class="ap-user-menu-close" onclick="window.toggleUserNavDropdown(event, false)" title="Đóng menu" style="margin-left:auto; width:28px; height:28px; border-radius:9px; background:rgba(255,255,255,0.08); border:1px solid rgba(255,255,255,0.06); display:flex; align-items:center; justify-content:center; cursor:pointer; color:rgba(255,255,255,0.7); transition:all 0.2s ease;">' +
                                        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
                                        '</button>' +
                                        '</div>' +
                                        '<div style="display:flex; flex-direction:column; gap:3px;">' +
                                        '<a href="/profile?tab=account" onclick="window.navigateToProfileTab(\'account\', event)" style="display:flex; align-items:center; gap:10px; padding:6px 10px; border-radius:12px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.06); text-decoration:none;"><span style="width:30px; height:30px; border-radius:9px; background:rgba(99,102,241,0.18); border:1px solid rgba(99,102,241,0.3); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><svg style="width:14px; height:14px; color:#818cf8;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/></svg></span><span style="color:#e2e8f0; font-size:13.5px; font-weight:500;">Thông tin cá nhân</span></a>' +
                                        '<a href="/profile?tab=shop" onclick="window.navigateToProfileTab(\'shop\', event)" style="display:flex; align-items:center; gap:10px; padding:6px 10px; border-radius:12px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.06); text-decoration:none;"><span style="width:30px; height:30px; border-radius:9px; background:rgba(251,191,36,0.18); border:1px solid rgba(251,191,36,0.3); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><svg style="width:14px; height:14px; color:#fbbf24;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/></svg></span><span style="color:#e2e8f0; font-size:13.5px; font-weight:500;">Cửa hàng</span></a>' +
                                        '<a href="/profile?tab=favorites" onclick="window.navigateToProfileTab(\'favorites\', event)" style="display:flex; align-items:center; gap:10px; padding:6px 10px; border-radius:12px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.06); text-decoration:none;"><span style="width:30px; height:30px; border-radius:9px; background:rgba(244,63,94,0.18); border:1px solid rgba(244,63,94,0.3); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><svg style="width:14px; height:14px; color:#fb7185;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg></span><span style="color:#e2e8f0; font-size:13.5px; font-weight:500;">Yêu thích</span></a>' +
                                        '<a href="/profile?tab=history" onclick="window.navigateToProfileTab(\'history\', event)" style="display:flex; align-items:center; gap:10px; padding:6px 10px; border-radius:12px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.06); text-decoration:none;"><span style="width:30px; height:30px; border-radius:9px; background:rgba(34,197,94,0.18); border:1px solid rgba(34,197,94,0.3); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><svg style="width:14px; height:14px; color:#4ade80;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg></span><span style="color:#e2e8f0; font-size:13.5px; font-weight:500;">Lịch sử xem</span></a>' +
                                        '<a href="/profile?tab=watchlist" onclick="window.navigateToProfileTab(\'watchlist\', event)" style="display:flex; align-items:center; gap:10px; padding:6px 10px; border-radius:12px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.06); text-decoration:none;"><span style="width:30px; height:30px; border-radius:9px; background:rgba(56,189,248,0.18); border:1px solid rgba(56,189,248,0.3); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><svg style="width:14px; height:14px; color:#38bdf8;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 10h16M4 14h10M4 18h7"/></svg></span><span style="color:#e2e8f0; font-size:13.5px; font-weight:500;">Danh sách phát</span></a>' +
                                        '<a href="/profile?tab=cinema" onclick="window.navigateToProfileTab(\'cinema\', event)" style="display:flex; align-items:center; gap:10px; padding:6px 10px; border-radius:12px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.06); text-decoration:none;"><span style="width:30px; height:30px; border-radius:9px; background:rgba(168,85,247,0.18); border:1px solid rgba(168,85,247,0.3); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><svg style="width:14px; height:14px; color:#c084fc;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="m2 7 4.41-4.41A2 2 0 017.83 2h8.34a2 2 0 011.42.59L22 7M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8M15 22v-4a2 2 0 00-2-2h-2a2 2 0 00-2 2v4M2 7h20"/></svg></span><span style="color:#e2e8f0; font-size:13.5px; font-weight:500;">Lịch chiếu rạp</span></a>' +
                                        '<a href="/profile?tab=achievements" onclick="window.navigateToProfileTab(\'achievements\', event)" style="display:flex; align-items:center; gap:10px; padding:6px 10px; border-radius:12px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.06); text-decoration:none;"><span style="width:30px; height:30px; border-radius:9px; background:rgba(245,158,11,0.18); border:1px solid rgba(245,158,11,0.3); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><svg style="width:14px; height:14px; color:#f59e0b;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138z"/></svg></span><span style="color:#e2e8f0; font-size:13.5px; font-weight:500;">Thành tựu</span></a>' +
                                        '<a href="/profile?tab=settings" onclick="window.navigateToProfileTab(\'settings\', event)" style="display:flex; align-items:center; gap:10px; padding:6px 10px; border-radius:12px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.06); text-decoration:none;"><span style="width:30px; height:30px; border-radius:9px; background:rgba(100,116,139,0.22); border:1px solid rgba(100,116,139,0.35); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><svg style="width:14px; height:14px; color:#94a3b8;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/></svg></span><span style="color:#e2e8f0; font-size:13.5px; font-weight:500;">Cài đặt tiện ích</span></a>' +
                                        '</div>' +
                                        '<div style="margin-top:12px; padding-top:12px; border-top:1px solid rgba(255,255,255,0.07);">' +
                                        '<button onclick="if(window.doLogout){window.doLogout();}else if(window.authService){window.authService.logout();}else{localStorage.clear();window.location.href=\'/\';}" style="width:100%; display:flex; align-items:center; gap:10px; padding:6px 10px; border-radius:12px; background:rgba(239,68,68,0.08); border:1px solid rgba(239,68,68,0.18); cursor:pointer;"><span style="width:30px; height:30px; border-radius:9px; background:rgba(239,68,68,0.18); border:1px solid rgba(239,68,68,0.35); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><svg style="width:14px; height:14px; color:#ef4444;" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/></svg></span><span style="color:#ef4444; font-size:13.5px; font-weight:600;">Thoát</span></button>' +
                                        '</div>' +
                                        '</div>' +
                                        '</div>' +
                                        '</div>';

                                    container.innerHTML = profileLink;
                                    container.style.setProperty('overflow', 'visible', 'important');

                                    // Global dropdown toggle cho User Profile Menu
                                    window.toggleUserNavDropdown = function(e, forceState) {
                                        if (e) {
                                            if (typeof e.preventDefault === 'function') e.preventDefault();
                                            if (typeof e.stopPropagation === 'function') e.stopPropagation();
                                        }
                                        var dropdowns = document.querySelectorAll('.nav-profile-dropdown');
                                        if (!dropdowns.length) return;

                                        dropdowns.forEach(function(dropdown) {
                                            var isOpen = dropdown.classList.contains('is-open');
                                            var nextState = (typeof forceState === 'boolean') ? forceState : !isOpen;

                                            if (nextState) {
                                                document.querySelectorAll('.sofa-logo-box.is-open').forEach(function(b) {
                                                    b.classList.remove('is-open');
                                                });
                                                var panel = document.getElementById('navNotifPanel');
                                                if (panel && panel.classList.contains('opacity-100')) {
                                                    panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                                                    panel.classList.remove('opacity-100', 'visible', 'scale-100', 'translate-y-0');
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

                                    // Global dropdown toggle cho Notification Panel
                                    window.toggleNavNotifPanel = function(e) {
                                        if (e && e.stopPropagation) e.stopPropagation();
                                        var panel = document.getElementById('navNotifPanel');
                                        if (!panel) return;
                                        var isVisible = panel.classList.contains('opacity-100') && !panel.classList.contains('invisible');
                                        if (isVisible) {
                                            panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                                            panel.classList.remove('opacity-100', 'visible', 'scale-100', 'translate-y-0');
                                        } else {
                                            panel.classList.remove('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                                            panel.classList.add('opacity-100', 'visible', 'scale-100', 'translate-y-0');
                                            if (typeof window.renderNotifications === 'function') {
                                                try { window.renderNotifications(); } catch (err) { }
                                            }
                                            if (typeof window.syncNotifications === 'function') {
                                                try { window.syncNotifications(true); } catch (err) { }
                                            }
                                        }
                                    };

                                    if (!document._apDropdownClickGuard) {
                                        document._apDropdownClickGuard = true;
                                        var closeDropdownsOutside = function(e) {
                                            if (!e.target.closest('#navNotificationBtn')) {
                                                var panel = document.getElementById('navNotifPanel');
                                                if (panel && panel.classList.contains('opacity-100')) {
                                                    panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                                                    panel.classList.remove('opacity-100', 'visible', 'scale-100', 'translate-y-0');
                                                }
                                            }
                                            if (!e.target.closest('.nav-profile-dropdown')) {
                                                document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(function(dropdown) {
                                                    dropdown.classList.remove('is-open');
                                                    dropdown.classList.add('is-closing');
                                                    setTimeout(function() { dropdown.classList.remove('is-closing'); }, 300);
                                                });
                                            }
                                        };
                                        document.addEventListener('click', closeDropdownsOutside);
                                        document.addEventListener('touchend', closeDropdownsOutside, { passive: true });
                                    }
                                }
                            }
                        }
                    } catch (e) { }
                })();

    function toggleMobileHeaderMenu() {
        const drawer = document.getElementById('sofa-mobile-drawer');
        if (drawer) drawer.classList.toggle('open');
    }

    function getMobileRecentSearches() {
        let items = [];
        try {
            items = JSON.parse(localStorage.getItem('aphim_recent_searches') || '[]');
            if (!Array.isArray(items)) items = [];
        } catch (e) { items = []; }
        return items.filter(k => typeof k === 'string' && k.trim().length > 0).slice(0, 6);
    }

    function renderMobileRecentSearches() {
        const list = document.getElementById('sofa-mobile-recent-list');
        const clearAllBtn = document.getElementById('sofa-mobile-recent-clear');
        if (!list) return;
        const items = getMobileRecentSearches();
        if (clearAllBtn) clearAllBtn.classList.toggle('visible', items.length > 0);
        if (!items.length) {
            list.innerHTML = `<div class="sofa-mobile-recent-empty"><svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path></svg><span>Nhập tên phim hoặc diễn viên để tìm kiếm</span></div>`;
            return;
        }
        list.innerHTML = items.map(k => {
            const safe = k.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
            return `<div class="sofa-mobile-recent-row">` +
                `<button type="button" class="sofa-mobile-recent-main" data-kw="${safe}">` +
                    `<svg class="sofa-mobile-recent-clock" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>` +
                    `<span class="sofa-mobile-recent-text">${safe}</span>` +
                `</button>` +
                `<button type="button" class="sofa-mobile-recent-fill" data-kw="${safe}" aria-label="Điền lên thanh tìm kiếm" title="Đưa lên thanh tìm kiếm">` +
                    `<svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M17 17L7 7M7 15V7h8"></path></svg>` +
                `</button>` +
                `<button type="button" class="sofa-mobile-recent-del" data-del-kw="${safe}" aria-label="Xóa khỏi lịch sử">` +
                    `<svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"></path></svg>` +
                `</button>` +
            `</div>`;
        }).join('');

        const applyKw = (kw) => {
            const overlay = document.getElementById('sofa-mobile-search-overlay');
            const input = overlay && overlay.querySelector('.sofa-mobile-search-input-field');
            if (!input) return;
            input.value = kw;
            syncMobileSearchQueryState(input);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.focus();
        };

        list.querySelectorAll('.sofa-mobile-recent-main, .sofa-mobile-recent-fill').forEach(btn => {
            btn.addEventListener('click', () => applyKw(btn.getAttribute('data-kw') || ''));
        });
        list.querySelectorAll('.sofa-mobile-recent-del').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                removeMobileRecentSearch(btn.getAttribute('data-del-kw') || '');
            });
        });
    }

    function saveMobileRecentSearch(kw) {
        const clean = String(kw || '').trim();
        if (clean.length < 2) return;
        try {
            let items = getMobileRecentSearches();
            items = [clean, ...items.filter(x => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
            localStorage.setItem('aphim_recent_searches', JSON.stringify(items));
        } catch (e) {}
    }

    function removeMobileRecentSearch(kw) {
        const clean = String(kw || '').trim().toLowerCase();
        try {
            const items = getMobileRecentSearches().filter(x => x.toLowerCase() !== clean);
            localStorage.setItem('aphim_recent_searches', JSON.stringify(items));
        } catch (e) {}
        renderMobileRecentSearches();
    }

    function clearMobileRecentSearches() {
        try { localStorage.removeItem('aphim_recent_searches'); } catch (e) {}
        renderMobileRecentSearches();
    }

    function syncMobileSearchQueryState(input) {
        const overlay = document.getElementById('sofa-mobile-search-overlay');
        if (!overlay || !input) return;
        const hasText = input.value.trim().length > 0;
        overlay.classList.toggle('has-query', hasText);
        if (!hasText) {
            overlay.classList.remove('has-results');
            renderMobileRecentSearches();
        }
    }

    function clearMobileSearchInput() {
        const overlay = document.getElementById('sofa-mobile-search-overlay');
        const input = overlay && overlay.querySelector('.sofa-mobile-search-input-field');
        if (!input) return;
        input.value = '';
        syncMobileSearchQueryState(input);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
    }

    function toggleMobileSearchOverlay() {
        const overlay = document.getElementById('sofa-mobile-search-overlay');
        const backdrop = document.getElementById('sofa-mobile-search-backdrop');
        if (!overlay) return;
        if (overlay.classList.contains('open')) {
            closeMobileSearchOverlay();
        } else {
            renderMobileRecentSearches();
            overlay.classList.add('open');
            if (backdrop) backdrop.classList.add('open');
            const input = overlay.querySelector('.sofa-mobile-search-input-field');
            if (input) {
                syncMobileSearchQueryState(input);
                if (!input.dataset.msBound) {
                    input.dataset.msBound = '1';
                    input.addEventListener('input', () => syncMobileSearchQueryState(input), { passive: true });
                    const form = document.getElementById('sofa-mobile-search-form');
                    if (form) form.addEventListener('submit', () => saveMobileRecentSearch(input.value));
                }
                setTimeout(() => input.focus(), 50);
            }
        }
    }

    function closeMobileSearchOverlay() {
        const overlay = document.getElementById('sofa-mobile-search-overlay');
        const backdrop = document.getElementById('sofa-mobile-search-backdrop');
        if (overlay) {
            overlay.classList.remove('open');
            const input = overlay.querySelector('.sofa-mobile-search-input-field');
            if (input) input.blur();
        }
        if (backdrop) backdrop.classList.remove('open');
        if (typeof window.__apHideAllSuggestPanels === 'function') {
            window.__apHideAllSuggestPanels();
        }
    }

    window.__saveRecentSearch = saveMobileRecentSearch;
    window.__renderRecentSearches = renderMobileRecentSearches;

    // Tự lưu từ khóa nếu user đi thẳng vào /search?keyword=... hoặc /phim-ngan/tim-kiem?q=...
    try {
        var spInit = new URLSearchParams(window.location.search);
        var qInit = spInit.get('keyword') || spInit.get('q') || '';
        if (qInit && qInit.trim().length >= 2) saveMobileRecentSearch(qInit.trim());
    } catch (e) {}

    function toggleDrawerAccordion(id) {
        const target = document.getElementById(id);
        if (!target) return;
        const isActive = target.classList.contains('active');

        document.querySelectorAll('.drawer-accordion-item').forEach(item => {
            item.classList.remove('active');
        });

        if (!isActive) {
            target.classList.add('active');
        }
    }

    (function () {
        if ('scrollRestoration' in history) {
            history.scrollRestoration = 'manual';
        }

        let ticking = false;
        let lastAppliedHeaderState = null;

        function hasHeroOrBackdrop() {
            const isDesktop = window.innerWidth >= 1024;
            const desktopHero = document.getElementById('desktopHeroShowcase');
            const isDesktopHeroActive = isDesktop && !!desktopHero;
            const hasPhimNganHero = !isDesktop && !!(
                (document.getElementById('asHeroSection') && (!document.getElementById('asMainHub') || document.getElementById('asMainHub').style.display !== 'none')) ||
                (document.getElementById('asDramaDetailView') && document.getElementById('asDramaDetailView').style.display !== 'none') ||
                document.body.classList.contains('page-detail-mode') ||
                (document.body.classList.contains('page-phim-ngan') && !document.body.classList.contains('page-library-mode') && !document.body.classList.contains('page-search-mode'))
            );
            return !!(
                isDesktopHeroActive ||
                hasPhimNganHero ||
                document.querySelector('.movie-hero-backdrop-wrap') ||
                document.getElementById('movieHeroBackdrop') ||
                (isDesktop && document.querySelector('.has-desktop-hero')) ||
                document.body.classList.contains('page-phim-detail')
            );
        }

        function updateSofaHeaderScroll(force, forcedState) {
            const header = document.getElementById('sofa-header') || document.querySelector('header');
            if (!header) {
                ticking = false;
                return;
            }

            const scrollY = window.pageYOffset || document.documentElement.scrollTop || window.scrollY || 0;
            const realState = scrollY > 24 ? 'scrolled' : 'top';
            let nextState;
            if (typeof forcedState === 'string') {
                // Không bao giờ cho phép IntersectionObserver áp .scrolled khi thực tế vẫn đang ở đỉnh trang (scrollY <= 24)
                nextState = (forcedState === 'scrolled' && scrollY <= 24) ? 'top' : realState;
            } else {
                nextState = realState;
            }

            // ⚡ Tối ưu triệt để: Nếu trạng thái không đổi thì KHÔNG ghi DOM/Style -> Loại bỏ 100% giật lag
            if (lastAppliedHeaderState === nextState && !force) {
                ticking = false;
                return;
            }
            lastAppliedHeaderState = nextState;

            if (nextState === 'scrolled') {
                header.classList.add('scrolled');
                header.setAttribute('data-scrolled', 'true');
            } else {
                header.classList.remove('scrolled', 'sofa-header-scrolled');
                header.removeAttribute('data-scrolled');
            }
            ticking = false;
        }

        function forceHeaderTopState() {
            updateSofaHeaderScroll(true);
        }

        // Gom các sự kiện scroll vào đúng 1 requestAnimationFrame trong cùng khung hình (0ms EventDispatch, không chạy trùng với IntersectionObserver)
        // Chỉ ghi DOM đúng 1 lần duy nhất khi vượt ngưỡng 24px, 0 reflow khi cuộn bình thường.
        var scrollRafId = 0;
        function scheduleHeaderScrollSync() {
            if (scrollRafId) return;
            scrollRafId = requestAnimationFrame(function () {
                scrollRafId = 0;
                updateSofaHeaderScroll(false);
            });
        }
        window.addEventListener('scroll', scheduleHeaderScrollSync, { passive: true });

        // Đồng bộ lại header đúng với scrollY qua requestAnimationFrame (tránh Forced Synchronous Reflow)
        // kể cả khi IntersectionObserver vừa bật nhầm trong lúc splash/DOM đang tải chưa ổn định chiều cao.
        requestAnimationFrame(forceHeaderTopState);
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', function () { requestAnimationFrame(forceHeaderTopState); });
        }
        window.addEventListener('load', function () { requestAnimationFrame(forceHeaderTopState); }, { once: true });
        window.addEventListener('pageshow', function () {
            requestAnimationFrame(forceHeaderTopState);
        });
    })();

    /* ⚡ INSTANT RECOGNITION & SMART PREFETCH FOR REELS */
    (function () {
        var reelsPrefetched = false;

        function prefetchReelsNow() {
            if (reelsPrefetched) return;
            reelsPrefetched = true;
            try {
                var link = document.createElement('link');
                link.rel = 'prefetch';
                link.href = '/reels';
                link.as = 'document';
                document.head.appendChild(link);
                if (window.fetch) {
                    fetch('/reels', { priority: 'low' }).catch(function () { });
                }
            } catch (e) { }
        }

        function triggerNavProgress() {
            var bar = document.getElementById('aphim-nav-progress');
            if (!bar) return;
            bar.style.display = 'block';
            bar.style.width = '30%';
            setTimeout(function () {
                if (bar) bar.style.width = '88%';
            }, 50);
        }

        function setupInstantReelsInteraction() {
            var btns = document.querySelectorAll('.reels-nav-pill, .drawer-pill-btn.reels-pill, a[href="/reels"]');
            btns.forEach(function (btn) {
                // 1. Prefetch instantly upon mouse hover or initial touch
                btn.addEventListener('pointerenter', prefetchReelsNow, { passive: true, once: true });
                btn.addEventListener('touchstart', prefetchReelsNow, { passive: true, once: true });

                // 2. Immediate tactile feedback on press down (0ms latency recognition)
                btn.addEventListener('pointerdown', function () {
                    btn.classList.add('is-pressed');
                    triggerNavProgress();
                }, { passive: true });

                // Clear press state on release
                btn.addEventListener('pointerup', function () {
                    btn.classList.remove('is-pressed');
                }, { passive: true });
                btn.addEventListener('pointercancel', function () {
                    btn.classList.remove('is-pressed');
                }, { passive: true });

                // 3. Mark navigating on click/tap
                btn.addEventListener('click', function () {
                    btn.classList.add('is-navigating');
                    triggerNavProgress();
                });
            });
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', setupInstantReelsInteraction);
        } else {
            setupInstantReelsInteraction();
        }

        /* ⚡ Mở rộng thanh progress cho MỌI link nội bộ (không chỉ Reels).
           Click vào phim / nav / danh sách → thanh chạy tức thì, hết cảm giác
           "nhảy cái khựng, load chưa đủ". Dùng bubble phase + defaultPrevented
           để KHÔNG kích hoạt cho link mở modal / dropdown (đã preventDefault). */
        function setupGlobalNavProgress() {
            document.addEventListener('click', function (e) {
                if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                var t = e.target;
                var a = (t && t.closest) ? t.closest('a[href]') : null;
                if (!a) return;
                if (a.target === '_blank' || a.hasAttribute('download') || a.getAttribute('rel') === 'external') return;
                var href = a.getAttribute('href') || '';
                if (!href || href.charAt(0) === '#' || /^(javascript:|mailto:|tel:)/i.test(href)) return;
                if (/^https?:\/\//i.test(href) && href.indexOf(location.origin) !== 0) return;
                triggerNavProgress();
            });

            // Khi quay lại bằng bfcache (back/forward), thanh có thể kẹt ở 88% → hoàn tất + ẩn.
            window.addEventListener('pageshow', function () {
                var bar = document.getElementById('aphim-nav-progress');
                if (!bar || bar.style.display !== 'block') return;
                bar.style.width = '100%';
                setTimeout(function () {
                    bar.style.opacity = '0';
                    setTimeout(function () {
                        bar.style.display = 'none';
                        bar.style.width = '0%';
                        bar.style.opacity = '';
                    }, 240);
                }, 90);
            });
        }
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', setupGlobalNavProgress);
        } else {
            setupGlobalNavProgress();
        }
    })();

    // Đồng bộ chuyển đổi logo mượt mà khi vào trang Phim Ngắn & xử lý click logo trên mobile
    function handleSofaLogoClick(event) {
        var isPn = (window.location.pathname.indexOf('/phim-ngan') === 0) ||
            document.body.classList.contains('page-phim-ngan') ||
            (document.getElementById('sofa-header') && document.getElementById('sofa-header').classList.contains('is-phim-ngan'));

        if (isPn) {
            // Ngăn trình duyệt reload lại trang trên mobile khi chạm/click logo
            if (event) {
                event.preventDefault();
                event.stopPropagation();
            }

            var box = document.getElementById('sofaLogoBox') || (event && event.currentTarget && event.currentTarget.closest('.sofa-logo-box'));
            if (!box) return;

            var wasOpen = box.classList.contains('is-open');

            // Đóng tất cả nếu đang mở
            document.querySelectorAll('.sofa-logo-box.is-open').forEach(function(b) {
                b.classList.remove('is-open');
            });

            if (!wasOpen) {
                box.classList.add('is-open');

                var closeDropdown = function (e) {
                    if (!box.contains(e.target)) {
                        box.classList.remove('is-open');
                        document.removeEventListener('click', closeDropdown, true);
                        document.removeEventListener('touchend', closeDropdown, true);
                    }
                };

                setTimeout(function () {
                    document.addEventListener('click', closeDropdown, true);
                    document.addEventListener('touchend', closeDropdown, true);
                }, 50);
            }
        }
    }

    window.handleLogoPhimNganClick = function (event) {
        document.querySelectorAll('.sofa-logo-box.is-open').forEach(function (b) {
            b.classList.remove('is-open');
        });

        if (typeof window.showPhimNganView === 'function') {
            if (event) {
                event.preventDefault();
                event.stopPropagation();
            }
            try {
                if (window.location.pathname !== '/phim-ngan') {
                    window.history.pushState({ view: 'home' }, '', '/phim-ngan');
                }
            } catch (err) {}

            window.showPhimNganView('home');

            if (typeof window.syncBottomNavActive === 'function') {
                window.syncBottomNavActive('home');
            }
            if (typeof window.syncTopNavActive === 'function') {
                window.syncTopNavActive('home');
            }
            return false;
        }
        return true;
    };

    (function () {
        function syncPhimNganLogo() {
            var isPn = (window.location.pathname.indexOf('/phim-ngan') === 0);
            var header = document.getElementById('sofa-header');
            if (header) {
                header.classList.toggle('is-phim-ngan', isPn);
            }
            if (document.body) {
                document.body.classList.toggle('page-phim-ngan', isPn);
            }
        }
        syncPhimNganLogo();
        window.addEventListener('popstate', syncPhimNganLogo);

        // Đảm bảo click logo trên mobile/touch luôn kích hoạt mở dropdown
        function bindSofaLogoClick() {
            var link = document.getElementById('sofaLogoLink');
            if (link) {
                link.addEventListener('click', handleSofaLogoClick);
            }
        }
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', bindSofaLogoClick);
        } else {
            bindSofaLogoClick();
        }
    })();

/* APhim Header Shell — Auth Hydration, Mobile Drawer/Search, Scroll Sync & Nav Progress */
                (function initAPCorePrimitives() {
                    if (!window.APScrollLock) {
                        var _lockIds = new Set();
                        window.APScrollLock = {
                            lock: function (id) {
                                var key = String(id || 'default');
                                if (_lockIds.size === 0 && document.body) {
                                    var beforeW = document.documentElement.clientWidth;
                                    document.documentElement.classList.add('ap-scroll-locked');
                                    document.body.classList.add('ap-scroll-locked');
                                    var sbw = Math.max(0, document.documentElement.clientWidth - beforeW);
                                    document.documentElement.style.setProperty('--ap-sb-w', sbw + 'px');
                                }
                                _lockIds.add(key);
                            },
                            unlock: function (id) {
                                var key = String(id || 'default');
                                _lockIds.delete(key);
                                if (_lockIds.size === 0 && document.body) {
                                    document.documentElement.classList.remove('ap-scroll-locked');
                                    document.body.classList.remove('ap-scroll-locked');
                                    document.documentElement.style.setProperty('--ap-sb-w', '0px');
                                }
                            },
                            unlockAll: function () {
                                _lockIds.clear();
                                if (document.body) {
                                    document.documentElement.classList.remove('ap-scroll-locked');
                                    document.body.classList.remove('ap-scroll-locked');
                                    document.documentElement.style.setProperty('--ap-sb-w', '0px');
                                }
                            },
                            isLocked: function () {
                                return _lockIds.size > 0;
                            }
                        };
                    }

                    if (!window.APConfirm) {
                        var _confirmState = null;
                        function _escConfirm(s) {
                            return String(s == null ? '' : s)
                                .replace(/&/g, '&amp;')
                                .replace(/</g, '&lt;')
                                .replace(/>/g, '&gt;')
                                .replace(/"/g, '&quot;')
                                .replace(/'/g, '&#39;');
                        }
                        function _ensureConfirmEl() {
                            var el = document.getElementById('ap-confirm-overlay');
                            if (el) return el;
                            el = document.createElement('div');
                            el.id = 'ap-confirm-overlay';
                            el.setAttribute('role', 'dialog');
                            el.setAttribute('aria-modal', 'true');
                            el.innerHTML =
                                '<div class="ap-confirm-box">' +
                                    '<div class="ap-confirm-icon" id="apConfirmIcon" aria-hidden="true"></div>' +
                                    '<h3 class="ap-confirm-title" id="apConfirmTitle"></h3>' +
                                    '<p class="ap-confirm-msg" id="apConfirmMsg"></p>' +
                                    '<div class="ap-confirm-actions">' +
                                        '<button type="button" class="ap-confirm-btn ap-confirm-btn-cancel" id="apConfirmCancelBtn">Hủy</button>' +
                                        '<button type="button" class="ap-confirm-btn ap-confirm-btn-ok" id="apConfirmOkBtn">Xác nhận</button>' +
                                    '</div>' +
                                '</div>';
                            document.body.appendChild(el);
                            return el;
                        }
                        window.APConfirm = function (optsOrTitle, legacyMsg, legacyExtra) {
                            var opts = {};
                            if (optsOrTitle && typeof optsOrTitle === 'object') {
                                opts = optsOrTitle;
                            } else {
                                opts = Object.assign({
                                    title: String(optsOrTitle || 'Xác nhận'),
                                    message: String(legacyMsg || '')
                                }, (legacyExtra && typeof legacyExtra === 'object') ? legacyExtra : {});
                            }
                            if (_confirmState && typeof _confirmState.finish === 'function') {
                                _confirmState.finish(false);
                            }
                            return new Promise(function (resolve) {
                                if (!document.body) {
                                    resolve(false);
                                    return;
                                }
                                if (window.APHeaderBellNotif && typeof window.APHeaderBellNotif.setPanelOpen === 'function') {
                                    window.APHeaderBellNotif.setPanelOpen(false);
                                }
                                var overlay = _ensureConfirmEl();
                                var prevFocus = document.activeElement;
                                var iconEl = document.getElementById('apConfirmIcon');
                                var titleEl = document.getElementById('apConfirmTitle');
                                var msgEl = document.getElementById('apConfirmMsg');
                                var cancelBtn = document.getElementById('apConfirmCancelBtn');
                                var okBtn = document.getElementById('apConfirmOkBtn');

                                var isDanger = opts.danger === true || opts.type === 'danger';
                                var isAlertOnly = opts.alertOnly === true || opts.cancelText === null;
                                overlay.classList.toggle('is-danger', isDanger);

                                var defaultSvg = isDanger
                                    ? '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>'
                                    : '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
                                if (iconEl) {
                                    iconEl.innerHTML = opts.iconHtml ? opts.iconHtml : (opts.icon ? _escConfirm(opts.icon) : defaultSvg);
                                }
                                if (titleEl) titleEl.textContent = opts.title || 'Xác nhận thao tác';
                                if (msgEl) {
                                    if (opts.allowHtml) {
                                        msgEl.innerHTML = String(opts.message || '');
                                    } else {
                                        msgEl.textContent = String(opts.message || '');
                                    }
                                    msgEl.style.display = opts.message ? '' : 'none';
                                }
                                if (cancelBtn) {
                                    cancelBtn.textContent = opts.cancelText || 'Hủy bỏ';
                                    cancelBtn.style.display = isAlertOnly ? 'none' : '';
                                }
                                if (okBtn) {
                                    okBtn.textContent = opts.confirmText || (isAlertOnly ? 'Đã hiểu' : 'Xác nhận');
                                }

                                var settled = false;
                                function onKeyDown(e) {
                                    if (e.key === 'Escape') {
                                        e.preventDefault();
                                        finish(false);
                                    } else if (e.key === 'Tab') {
                                        var focusables = isAlertOnly ? [okBtn] : [cancelBtn, okBtn];
                                        var idx = focusables.indexOf(document.activeElement);
                                        if (e.shiftKey) {
                                            if (idx <= 0) {
                                                e.preventDefault();
                                                focusables[focusables.length - 1].focus();
                                            }
                                        } else {
                                            if (idx === focusables.length - 1) {
                                                e.preventDefault();
                                                focusables[0].focus();
                                            }
                                        }
                                    }
                                }
                                function onBackdropClick(e) {
                                    if (e.target === overlay) finish(false);
                                }
                                function onCancelClick() { finish(false); }
                                function onOkClick() { finish(true); }

                                function finish(confirmed) {
                                    if (settled) return;
                                    settled = true;
                                    _confirmState = null;
                                    document.removeEventListener('keydown', onKeyDown, true);
                                    overlay.removeEventListener('click', onBackdropClick);
                                    if (cancelBtn) cancelBtn.removeEventListener('click', onCancelClick);
                                    if (okBtn) okBtn.removeEventListener('click', onOkClick);
                                    overlay.classList.remove('is-open');
                                    if (window.APScrollLock) window.APScrollLock.unlock('ap-confirm');
                                    try {
                                        if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
                                            prevFocus.focus({ preventScroll: true });
                                        }
                                    } catch (err) {}
                                    if (confirmed && typeof opts.onConfirm === 'function') {
                                        try { opts.onConfirm(); } catch (err) {}
                                    } else if (!confirmed && typeof opts.onCancel === 'function') {
                                        try { opts.onCancel(); } catch (err) {}
                                    }
                                    resolve(Boolean(confirmed));
                                }

                                _confirmState = { finish: finish };
                                document.addEventListener('keydown', onKeyDown, true);
                                overlay.addEventListener('click', onBackdropClick);
                                if (cancelBtn) cancelBtn.addEventListener('click', onCancelClick);
                                if (okBtn) okBtn.addEventListener('click', onOkClick);
                                if (window.APScrollLock) window.APScrollLock.lock('ap-confirm');
                                requestAnimationFrame(function () {
                                    overlay.classList.add('is-open');
                                    try { (okBtn || cancelBtn).focus({ preventScroll: true }); } catch (err) {}
                                });
                            });
                        };
                        window.showConfirm = window.APConfirm;
                        window.showCustomConfirm = window.APConfirm;
                    }

                    if (!window.triggerNavProgress) {
                        var _navProgTimers = [];
                        function _clearNavProgTimers() {
                            while (_navProgTimers.length) {
                                clearTimeout(_navProgTimers.pop());
                            }
                        }
                        function _getNavProgBar() {
                            var bar = document.getElementById('aphim-nav-progress');
                            if (!bar && document.body) {
                                bar = document.createElement('div');
                                bar.id = 'aphim-nav-progress';
                                document.body.appendChild(bar);
                            }
                            return bar;
                        }
                        window.triggerNavProgress = function () {
                            var bar = _getNavProgBar();
                            if (!bar) return;
                            _clearNavProgTimers();
                            bar.style.transition = 'none';
                            bar.style.opacity = '1';
                            bar.style.transform = 'scaleX(0.08)';
                            requestAnimationFrame(function () {
                                bar.style.transition = '';
                                bar.style.transform = 'scaleX(0.42)';
                                _navProgTimers.push(setTimeout(function () {
                                    bar.style.transform = 'scaleX(0.76)';
                                }, 180));
                                _navProgTimers.push(setTimeout(function () {
                                    bar.style.transform = 'scaleX(0.88)';
                                }, 720));
                                _navProgTimers.push(setTimeout(function () {
                                    if (typeof window.completeNavProgress === 'function') window.completeNavProgress();
                                }, 8000));
                            });
                        };
                        window.completeNavProgress = function () {
                            var bar = document.getElementById('aphim-nav-progress');
                            if (!bar) return;
                            _clearNavProgTimers();
                            if (bar.style.opacity !== '1' && (!bar.style.transform || bar.style.transform === 'scaleX(0)')) return;
                            bar.style.transition = '';
                            bar.style.transform = 'scaleX(1)';
                            _navProgTimers.push(setTimeout(function () {
                                bar.style.opacity = '0';
                                _navProgTimers.push(setTimeout(function () {
                                    bar.style.transition = 'none';
                                    bar.style.transform = 'scaleX(0)';
                                }, 200));
                            }, 110));
                        };
                    }
                })();
                (function initAPHeaderBellNotif() {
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
                        var t = String(rawType || 'system').trim().toLowerCase();
                        if (t === 'tv_app') return 'tv_app';
                        if (t === 'app_update') return 'app_update';
                        if (t === 'vip' || t === 'promotion') return 'vip';
                        if (t === 'movie') return 'movie';
                        if (t === 'community' || t === 'telegram') return 'community';
                        if (t === 'shop' || t === 'purchase') return 'shop';
                        if (t === 'coin' || t === 'reward' || t === 'success') return 'coin';
                        return 'system';
                    }

                    var TYPE_META = {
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

                    var NORMALIZED_BADGE_MAP = {
                        'HỆ THỐNG': 'Hệ thống',
                        'APP SMART TV': 'App Smart TV',
                        'BẢN CẬP NHẬT': 'Bản cập nhật',
                        'ƯU ĐÃI VIP': 'Ưu đãi VIP',
                        'PHIM MỚI': 'Phim mới',
                        'CỘNG ĐỒNG': 'Cộng đồng',
                        'CỬA HÀNG': 'Cửa hàng',
                        'XU & QUÀ': 'Xu & Quà'
                    };

                    var AUTO_TITLE_MAP = {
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
                        var cls = normalizeType(rawType);
                        var base = TYPE_META[cls] || TYPE_META.system;
                        var label = base.badge;
                        if (typeof customBadge === 'string' && customBadge.trim()) {
                            var trimmed = customBadge.trim().slice(0, 24);
                            label = NORMALIZED_BADGE_MAP[trimmed.toUpperCase()] || trimmed;
                        }
                        return { cls: cls, badge: label, iconSvg: base.icon };
                    }

                    function formatRelativeTime(dateVal) {
                        if (!dateVal) return 'Vừa xong';
                        var d = new Date(dateVal);
                        if (isNaN(d.getTime())) return String(dateVal);
                        var diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
                        if (diffSec < 60) return 'Vừa xong';
                        if (diffSec < 3600) return Math.floor(diffSec / 60) + ' phút';
                        if (diffSec < 86400) return Math.floor(diffSec / 3600) + ' giờ';
                        if (diffSec < 172800) return 'Hôm qua';
                        if (diffSec < 604800) return Math.floor(diffSec / 86400) + ' ngày';
                        var day = String(d.getDate()).padStart(2, '0');
                        var month = String(d.getMonth() + 1).padStart(2, '0');
                        return day + '/' + month;
                    }

                    function highlightTokensHtml(escapedText) {
                        if (!escapedText) return '';
                        return escapedText.replace(
                            /(\(\s*[+-][\d.,]+\s*Xu\s*\)|[+-][\d.,]+\s*(?:Xu|XP)\b|\b(?:Lv\.?\s*\d+|Cấp\s*\d+)\b)/gi,
                            function (match) {
                                var core = match.replace(/^\(|\)$/g, '').trim();
                                if (core.charAt(0) === '+') return '<span class="nav-notif-num is-pos">' + match + '</span>';
                                if (core.charAt(0) === '-') return '<span class="nav-notif-num is-neg">' + match + '</span>';
                                return '<span class="nav-notif-num is-lvl">' + match + '</span>';
                            }
                        );
                    }

                    function isBroadcastItem(n) {
                        if (!n) return false;
                        return Boolean(n.is_broadcast || String(n.id || n._id || '').indexOf('ann_') === 0);
                    }

                    function formatTitleHtml(n) {
                        var raw = String((n && n.title) || 'Thông báo').trim();
                        if (!isBroadcastItem(n) && AUTO_TITLE_MAP[raw]) {
                            raw = AUTO_TITLE_MAP[raw];
                        }
                        return highlightTokensHtml(escHtml(raw));
                    }

                    function formatMsgHtml(n) {
                        var raw = String((n && (n.message || n.content)) || '').trim();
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
                        var raw = String(rawDetail || '').trim();
                        if (!raw) return '';
                        raw = raw.replace(/\r\n/g, '\n');
                        return highlightTokensHtml(escHtml(raw)).replace(/\n/g, '<br>');
                    }

                    function getSafeLinkInfo(rawLink) {
                        var link = typeof rawLink === 'string' ? rawLink.trim() : '';
                        if (/^\/(?!\/)/.test(link)) return { kind: 'internal', url: link };
                        if (/^https:\/\//i.test(link)) return { kind: 'external', url: link };
                        return { kind: 'default', url: '/profile?tab=notifications' };
                    }

                    function isProfileInternalPath(url) {
                        return /^\/profile(?:\?|$|\/)/i.test(String(url || '').trim());
                    }

                    var GUEST_READ_KEY = 'ap_guest_read_notifs';
                    var GUEST_DELETED_KEY = 'ap_guest_deleted_notifs';
                    var GUEST_CACHE_KEY = 'ap_guest_public_cache';

                    function getGuestIdList(storageKey) {
                        try {
                            var raw = JSON.parse(localStorage.getItem(storageKey) || '[]');
                            if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
                        } catch (e) { }
                        return [];
                    }

                    function saveGuestIdList(storageKey, arr) {
                        try {
                            var dedup = [];
                            var seen = {};
                            for (var i = 0; i < arr.length; i++) {
                                var v = String(arr[i] || '').trim();
                                if (v && !seen[v]) {
                                    seen[v] = true;
                                    dedup.push(v);
                                }
                            }
                            localStorage.setItem(storageKey, JSON.stringify(dedup.slice(-100)));
                        } catch (e) { }
                    }

                    function removeGuestIdFromList(storageKey, rawId) {
                        try {
                            var clean = String(rawId || '').trim();
                            if (!clean) return false;
                            var variants = {};
                            variants[clean] = true;
                            if (clean.indexOf('ann_') === 0) {
                                variants[clean.slice(4)] = true;
                            } else {
                                variants['ann_' + clean] = true;
                            }
                            var arr = getGuestIdList(storageKey);
                            var next = arr.filter(function (v) { return !variants[String(v || '').trim()]; });
                            if (next.length !== arr.length) {
                                saveGuestIdList(storageKey, next);
                                return true;
                            }
                        } catch (e) { }
                        return false;
                    }

                    function removeGuestDeletedId(rawId) {
                        var changedDel = removeGuestIdFromList(GUEST_DELETED_KEY, rawId);
                        var changedRead = removeGuestIdFromList(GUEST_READ_KEY, rawId);
                        return changedDel || changedRead;
                    }

                    function readGuestPublicCache() {
                        if (window._apGuestPublicCache && Array.isArray(window._apGuestPublicCache.items)) {
                            return window._apGuestPublicCache;
                        }
                        try {
                            var raw = sessionStorage.getItem(GUEST_CACHE_KEY);
                            if (raw) {
                                var parsed = JSON.parse(raw);
                                if (parsed && Array.isArray(parsed.items) && typeof parsed.ts === 'number') {
                                    window._apGuestPublicCache = parsed;
                                    return parsed;
                                }
                            }
                        } catch (e) { }
                        return null;
                    }

                    function writeGuestPublicCache(items, customTs) {
                        var entry = { ts: typeof customTs === 'number' ? customTs : Date.now(), items: Array.isArray(items) ? items : [] };
                        window._apGuestPublicCache = entry;
                        try {
                            sessionStorage.setItem(GUEST_CACHE_KEY, JSON.stringify(entry));
                        } catch (e) { }
                        return entry;
                    }

                    function buildGuestNotifications(rawItems) {
                        var items = Array.isArray(rawItems) ? rawItems : ((readGuestPublicCache() || {}).items || []);
                        var readArr = getGuestIdList(GUEST_READ_KEY);
                        var delArr = getGuestIdList(GUEST_DELETED_KEY);
                        var readMap = {};
                        var delMap = {};
                        for (var i = 0; i < readArr.length; i++) readMap[readArr[i]] = true;
                        for (var j = 0; j < delArr.length; j++) delMap[delArr[j]] = true;

                        var result = [];
                        for (var k = 0; k < items.length; k++) {
                            var n = items[k];
                            if (!n || (!n.title && !n.message && !n.content && !n.detail)) continue;
                            var aud = n.target_audience ? String(n.target_audience).trim().toLowerCase() : 'public';
                            if (aud !== 'public' && aud !== 'guest') continue;
                            var id = String(n.id || n._id || '');
                            if (!id || delMap[id]) continue;
                            var isRead = Boolean(readMap[id]);
                            result.push({
                                id: id,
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
                                isRead: isRead
                            });
                        }
                        return sortNotifs(result);
                    }

                    function sortNotifs(list) {
                        if (!Array.isArray(list)) return [];
                        return list
                            .filter(function (n) { return n && (n.title || n.message || n.content || n.detail); })
                            .slice()
                            .sort(function (a, b) {
                                var pinDiff = (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0);
                                if (pinDiff !== 0) return pinDiff;
                                return new Date(b.createdAt || b.date || 0) - new Date(a.createdAt || a.date || 0);
                            });
                    }

                    function renderItemsHtml(notifList, filterMode, opts) {
                        var options = opts || {};
                        var isGuest = options.mode === 'guest';
                        var expandedMap = options.expandedMap || window._apGuestExpandedNotifIds || {};
                        var sorted = sortNotifs(notifList);
                        var mode = filterMode === 'unread' ? 'unread' : 'all';
                        var filtered = mode === 'unread'
                            ? sorted.filter(function (n) { return !n.isRead && !n.read; })
                            : sorted;

                        if (!filtered.length) {
                            if (isGuest && mode === 'all') {
                                return '<div class="nav-notif-empty">' +
                                    '<div class="nav-notif-empty-icon">' +
                                    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/></svg>' +
                                    '</div>' +
                                    '<div class="nav-notif-empty-title">Chưa có thông báo công khai mới</div>' +
                                    '<div class="nav-notif-empty-desc">Đăng nhập để nhận thông báo cá nhân, Xu &amp; VIP</div>' +
                                    '<button type="button" class="nav-notif-guest-empty-cta" onclick="event.stopPropagation(); if(window.APHeaderBellNotif){window.APHeaderBellNotif.setPanelOpen(false);} if(window.showAuthModal){window.showAuthModal(\'login\');}else{window.location.href=\'/profile\';}">Đăng nhập nhận thông báo cá nhân</button>' +
                                    '</div>';
                            }
                            var emptyTitle = mode === 'unread' ? 'Không có thông báo chưa đọc' : 'Hộp thư thông báo trống';
                            var emptyDesc = mode === 'unread'
                                ? (isGuest ? 'Bạn đã xem hết các thông báo công khai mới' : 'Bạn đã xem hết tất cả thông báo mới')
                                : 'Thông báo mới và ưu đãi sẽ hiển thị tại đây';
                            return '<div class="nav-notif-empty">' +
                                '<div class="nav-notif-empty-icon">' +
                                '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/></svg>' +
                                '</div>' +
                                '<div class="nav-notif-empty-title">' + emptyTitle + '</div>' +
                                '<div class="nav-notif-empty-desc">' + emptyDesc + '</div>' +
                                '</div>';
                        }

                        var pinSvg = '<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 2a1 1 0 0 1 .7.3l5 5a1 1 0 0 1-1.4 1.4l-.8-.8-4.4 4.4.7 3.6a1 1 0 0 1-1.7.9L10.3 13l-5.6 5.6-1.4-1.4 5.6-5.6-3.8-3.8a1 1 0 0 1 .9-1.7l3.6.7 4.4-4.4-.8-.8A1 1 0 0 1 16 2z"/></svg>';

                        return filtered.slice(0, 12).map(function (n) {
                            var isUnread = !n.isRead && !n.read;
                            var isPinned = Boolean(n.is_pinned);
                            var notifId = String(n._id || n.id || '');
                            var safeId = escHtml(notifId);
                            var meta = getTypeMeta(n.type, n.badge_label);
                            var safeBadge = escHtml(meta.badge);
                            var safeTime = escHtml(formatRelativeTime(n.createdAt || n.date));
                            var titleHtml = formatTitleHtml(n);
                            var msgHtml = formatMsgHtml(n);
                            var linkInfo = getSafeLinkInfo(n.link);
                            var isProfileLink = linkInfo.kind === 'internal' && isProfileInternalPath(linkInfo.url);
                            var isExpanded = isGuest && Boolean(expandedMap[notifId]);

                            var pinHtml = isPinned
                                ? '<span class="nav-notif-pin-tag" title="Thông báo được ghim">' + pinSvg + '<span>Ghim</span></span>'
                                : '';

                            var ctaHtml = '';
                            var rawCta = (typeof n.cta_label === 'string') ? n.cta_label.trim() : '';
                            if (rawCta && !isExpanded) {
                                var ctaArrow = linkInfo.kind === 'external'
                                    ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>'
                                    : ((isGuest && (linkInfo.kind === 'default' || isProfileLink))
                                        ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
                                        : '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>');
                                ctaHtml = '<div class="nav-notif-cta-row"><span>' + escHtml(rawCta) + '</span>' + ctaArrow + '</div>';
                            }

                            var inlineDetailHtml = '';
                            if (isExpanded) {
                                var detailSrc = String(n.detail || n.message || n.content || '').trim();
                                var detailBody = formatDetailHtml(detailSrc);
                                var loginHintBtn = isProfileLink
                                    ? '<button type="button" class="nav-notif-inline-login-link" onclick="event.stopPropagation(); if(window.APHeaderBellNotif){window.APHeaderBellNotif.setPanelOpen(false);} if(window.showAuthModal){window.showAuthModal(\'login\');}else{window.location.href=\'/profile\';}"><span>Đăng nhập để mở</span><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>'
                                    : '';
                                inlineDetailHtml = '<div class="nav-notif-inline-detail" onclick="event.stopPropagation()">' +
                                    (detailBody ? '<div>' + detailBody + '</div>' : '') +
                                    '<div class="nav-notif-inline-detail-foot">' +
                                    '<button type="button" class="nav-notif-inline-collapse" data-collapse-id="' + safeId + '" onclick="event.stopPropagation(); if(window.toggleGuestNotifDetail) window.toggleGuestNotifDetail(this.getAttribute(\'data-collapse-id\'), event);">Thu gọn</button>' +
                                    loginHintBtn +
                                    '</div>' +
                                    '</div>';
                            }

                            return '<div class="nav-notif-item ' + (isUnread ? 'unread' : 'read') + ' type-' + meta.cls + (isPinned ? ' is-pinned' : '') + (isExpanded ? ' is-expanded' : '') + '" data-notif-id="' + safeId + '" onclick="event.stopPropagation(); if(window.handleNavNotifClick) window.handleNavNotifClick(this.getAttribute(\'data-notif-id\'));">' +
                                '<div class="nav-notif-icon-box ' + meta.cls + '">' + meta.iconSvg + '</div>' +
                                '<div class="nav-notif-content">' +
                                '<div class="nav-notif-head-row">' +
                                '<div class="nav-notif-item-title">' + titleHtml + '</div>' +
                                '<div class="nav-notif-meta-right">' +
                                '<span class="nav-notif-item-time">' + safeTime + '</span>' +
                                (isUnread ? '<span class="nav-notif-unread-dot" aria-label="Chưa đọc"></span>' : '') +
                                '<button type="button" class="nav-notif-dismiss-btn" data-dismiss-id="' + safeId + '" onclick="event.stopPropagation(); if(window.deleteNavNotif) window.deleteNavNotif(this.getAttribute(\'data-dismiss-id\'), event);" title="Ẩn thông báo" aria-label="Ẩn thông báo">' +
                                '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
                                '</button>' +
                                '</div>' +
                                '</div>' +
                                (!isExpanded && msgHtml ? '<div class="nav-notif-item-msg">' + msgHtml + '</div>' : '') +
                                '<div class="nav-notif-sub-row">' +
                                '<div class="nav-notif-meta-left">' +
                                '<span class="nav-notif-type-tag ' + meta.cls + '">' + safeBadge + '</span>' +
                                pinHtml +
                                '</div>' +
                                ctaHtml +
                                '</div>' +
                                inlineDetailHtml +
                                '</div>' +
                                '</div>';
                        }).join('');
                    }

                    function computeRenderSig(notifList, filterMode, opts) {
                        var options = opts || {};
                        var isGuest = options.mode === 'guest';
                        var expandedMap = options.expandedMap || window._apGuestExpandedNotifIds || {};
                        var sorted = sortNotifs(notifList);
                        var mode = filterMode === 'unread' ? 'unread' : 'all';
                        var filtered = mode === 'unread'
                            ? sorted.filter(function (n) { return !n.isRead && !n.read; })
                            : sorted;
                        var parts = [isGuest ? 'g' : 'a', mode, String(filtered.length)];
                        var slice = filtered.slice(0, 12);
                        for (var i = 0; i < slice.length; i++) {
                            var n = slice[i];
                            var id = String(n._id || n.id || '');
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
                                String(n.detail || ''),
                                String(n.createdAt || n.date || ''),
                                (isGuest && expandedMap[id]) ? 'E1' : 'E0'
                            ].join('\x1f'));
                        }
                        return parts.join('\x1e');
                    }

                    function syncScrollFade(listEl) {
                        var el = listEl || document.getElementById('notifListContainer');
                        if (!el) return;
                        var wrap = el.closest ? el.closest('.nav-notif-list-wrap') : el.parentElement;
                        if (!wrap || !wrap.classList || !wrap.classList.contains('nav-notif-list-wrap')) return;
                        if (!el._apFadeScrollBound) {
                            el._apFadeScrollBound = true;
                            var fadeRaf = 0;
                            el.addEventListener('scroll', function () {
                                if (fadeRaf) return;
                                fadeRaf = window.requestAnimationFrame(function () {
                                    fadeRaf = 0;
                                    var remain = el.scrollHeight - el.clientHeight - el.scrollTop;
                                    wrap.classList.toggle('has-more-below', remain > 10);
                                });
                            }, { passive: true });
                        }
                        var remaining = el.scrollHeight - el.clientHeight - el.scrollTop;
                        wrap.classList.toggle('has-more-below', remaining > 10);
                    }

                    function alignPanelPosition(panel) {
                        var el = panel || document.getElementById('navNotifPanel');
                        if (!el) return;
                        if (window.innerWidth <= 640) {
                            el.style.removeProperty('--nb-right-offset');
                            return;
                        }
                        var btn = document.getElementById('navNotificationBtn');
                        if (!btn) return;
                        var anchor = document.getElementById('userNavProfile') || document.getElementById('authContainer');
                        var btnRect = btn.getBoundingClientRect();
                        var anchorRect = anchor ? anchor.getBoundingClientRect() : btnRect;
                        var panelW = el.offsetWidth || 388;
                        var targetRight = Math.min(anchorRect.right, window.innerWidth - 16);
                        if (targetRight - panelW < 12) {
                            targetRight = Math.min(window.innerWidth - 12, panelW + 12);
                        }
                        var rightOffset = Math.round(btnRect.right - targetRight);
                        el.style.setProperty('--nb-right-offset', rightOffset + 'px');
                    }

                    function renderIntoContainer(container, notifList, filterMode, opts) {
                        if (!container) return false;
                        var sig = computeRenderSig(notifList, filterMode, opts);
                        var prevSig = container._apLastBellRenderSig || container.getAttribute('data-render-sig') || '';
                        if (prevSig === sig) {
                            window._lastBellRenderSig = sig;
                            syncScrollFade(container);
                            return false;
                        }
                        container.innerHTML = renderItemsHtml(notifList, filterMode, opts);
                        container._apLastBellRenderSig = sig;
                        container.setAttribute('data-render-sig', sig);
                        window._lastBellRenderSig = sig;
                        window.requestAnimationFrame(function () { syncScrollFade(container); });
                        return true;
                    }

                    function renderPanelShellHtml(notifList, filterMode, opts) {
                        var options = opts || {};
                        var isGuest = options.mode === 'guest';
                        var sorted = sortNotifs(notifList);
                        var unreadCount = sorted.filter(function (n) { return !n.isRead && !n.read; }).length;
                        var mode = filterMode === 'unread' ? 'unread' : 'all';
                        var badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);
                        var itemsHtml = renderItemsHtml(sorted, mode, options);
                        var sig = computeRenderSig(sorted, mode, options);
                        window._lastBellRenderSig = sig;
                        var footerHtml = isGuest
                            ? '<div class="nav-notif-footer is-guest">' +
                                '<button type="button" onclick="event.stopPropagation(); if(window.APHeaderBellNotif){window.APHeaderBellNotif.setPanelOpen(false);} if(window.showAuthModal){window.showAuthModal(\'login\');}else{window.location.href=\'/profile\';}" class="nav-notif-view-all-btn is-guest-login-cta">' +
                                '<span>Đăng nhập để xem thông báo Xu, VIP &amp; Phim</span>' +
                                '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>' +
                                '</button>' +
                                '</div>'
                            : '<div class="nav-notif-footer">' +
                                '<a href="/profile?tab=notifications" onclick="if(window.navigateToProfileTab){window.navigateToProfileTab(\'notifications\', event);}" class="nav-notif-view-all-btn">' +
                                '<span>Xem tất cả thông báo</span>' +
                                '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>' +
                                '</a>' +
                                '</div>';

                        return '<div id="navNotifPanel" class="nav-notif-dropdown' + (isGuest ? ' is-guest-mode' : '') + ' invisible opacity-0 scale-95" data-mode="' + (isGuest ? 'guest' : 'auth') + '" onclick="event.stopPropagation()">' +
                            '<div class="nav-notif-header">' +
                            '<div class="nav-notif-header-top">' +
                            '<div class="nav-notif-title-row">' +
                            '<span class="nav-notif-title-text">Thông báo</span>' +
                            '<span id="notifCountBadge" class="nav-notif-count-pill' + (unreadCount > 0 ? '' : ' hidden') + '">' + badgeLabel + '</span>' +
                            '</div>' +
                            '<button type="button" id="navNotifMarkAllBtn" onclick="event.stopPropagation(); if(window.markAllNotifsRead) window.markAllNotifsRead();" class="nav-notif-mark-read-btn' + (unreadCount > 0 ? '' : ' is-all-read') + '" title="Đánh dấu tất cả là đã đọc">' +
                            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L7 17l-5-5"/><path d="M22 10l-7.5 7.5L13 16"/></svg>' +
                            '<span>Đã đọc</span>' +
                            '</button>' +
                            '</div>' +
                            '<div class="nav-notif-tabs" role="tablist" aria-label="Lọc thông báo">' +
                            '<button type="button" role="tab" data-filter="all" aria-selected="' + (mode === 'all' ? 'true' : 'false') + '" onclick="event.stopPropagation(); if(window.setNavNotifFilter) window.setNavNotifFilter(\'all\', event);" class="nav-notif-tab-btn' + (mode === 'all' ? ' active' : '') + '"><span>Tất cả</span></button>' +
                            '<button type="button" role="tab" data-filter="unread" aria-selected="' + (mode === 'unread' ? 'true' : 'false') + '" onclick="event.stopPropagation(); if(window.setNavNotifFilter) window.setNavNotifFilter(\'unread\', event);" class="nav-notif-tab-btn' + (mode === 'unread' ? ' active' : '') + '"><span>Chưa đọc</span><span id="navNotifUnreadTabCount" class="nav-notif-tab-count' + (unreadCount > 0 ? '' : ' is-zero') + '">' + badgeLabel + '</span></button>' +
                            '</div>' +
                            '</div>' +
                            '<div class="nav-notif-list-wrap"><div id="notifListContainer" class="nav-notif-list" data-render-sig="' + escHtml(sig) + '">' + itemsHtml + '</div></div>' +
                            footerHtml +
                            '</div>';
                    }

                    function setPanelOpen(open) {
                        var panel = document.getElementById('navNotifPanel');
                        var trigger = document.querySelector('#navNotificationBtn .nav-bell-trigger');
                        if (!panel) return;
                        if (open) {
                            document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(function (d) {
                                d.classList.remove('is-open');
                            });
                            document.querySelectorAll('.sofa-logo-box.is-open').forEach(function (b) {
                                b.classList.remove('is-open');
                            });
                            alignPanelPosition(panel);
                            document.documentElement.classList.add('ap-notif-panel-open');
                            panel.classList.remove('invisible', 'opacity-0', 'scale-95', 'translate-y-3', 'translate-y-4');
                            panel.classList.add('is-open', 'opacity-100', 'visible', 'scale-100');
                            if (trigger) trigger.setAttribute('aria-expanded', 'true');
                            window.requestAnimationFrame(function () {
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
                        window.addEventListener('resize', function () {
                            var p = document.getElementById('navNotifPanel');
                            if (p && p.classList.contains('is-open')) alignPanelPosition(p);
                        }, { passive: true });
                    }

                    function syncTabUI(unreadCount, filterMode) {
                        var mode = filterMode === 'unread' ? 'unread' : 'all';
                        var tabBtns = document.querySelectorAll('#navNotifPanel .nav-notif-tab-btn');
                        tabBtns.forEach(function (btn) {
                            var isActive = btn.getAttribute('data-filter') === mode;
                            btn.classList.toggle('active', isActive);
                            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
                        });
                        var tabCount = document.getElementById('navNotifUnreadTabCount');
                        if (tabCount) {
                            tabCount.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
                            tabCount.classList.toggle('is-zero', unreadCount <= 0);
                        }
                        var markBtn = document.getElementById('navNotifMarkAllBtn');
                        if (markBtn) {
                            markBtn.classList.toggle('is-all-read', unreadCount <= 0);
                        }
                    }

                    function updateBellBadges(unreadCount, filterMode, includeSidebar) {
                        var badge = document.getElementById('navNotifBadge');
                        var panelBadge = document.getElementById('notifCountBadge');
                        var badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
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
                            var sidebarBadge = document.getElementById('sidebarNotifBadge');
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
                        GUEST_READ_KEY: GUEST_READ_KEY,
                        GUEST_DELETED_KEY: GUEST_DELETED_KEY,
                        GUEST_CACHE_KEY: GUEST_CACHE_KEY,
                        escHtml: escHtml,
                        normalizeType: normalizeType,
                        getTypeMeta: getTypeMeta,
                        formatRelativeTime: formatRelativeTime,
                        formatDetailHtml: formatDetailHtml,
                        sortNotifs: sortNotifs,
                        getSafeLinkInfo: getSafeLinkInfo,
                        isProfileInternalPath: isProfileInternalPath,
                        getGuestIdList: getGuestIdList,
                        saveGuestIdList: saveGuestIdList,
                        removeGuestDeletedId: removeGuestDeletedId,
                        readGuestPublicCache: readGuestPublicCache,
                        writeGuestPublicCache: writeGuestPublicCache,
                        buildGuestNotifications: buildGuestNotifications,
                        computeRenderSig: computeRenderSig,
                        renderIntoContainer: renderIntoContainer,
                        renderItemsHtml: renderItemsHtml,
                        renderPanelShellHtml: renderPanelShellHtml,
                        setPanelOpen: setPanelOpen,
                        syncTabUI: syncTabUI,
                        updateBellBadges: updateBellBadges
                    };
                })();

                // ⚡ ZERO-FLICKER INSTANT AUTH HYDRATION
                // Runs synchronously before the browser paints this section of the DOM
                (function () {
                    try {
                        var rawUser = localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user');
                        var token = localStorage.getItem('cinestream_token') || localStorage.getItem('cinestream_refresh_token');
                        if (rawUser && token) {
                            var u = JSON.parse(rawUser);
                            if (u && (u._id || u.id || u.name || u.displayName || u.email)) {
                                window.__apNotifMode = 'auth';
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

                                    // Unread notifications count (strictly user-scoped when userId is known)
                                    var unreadCount = 0;
                                    var notifList = [];
                                    try {
                                        var scopedRawNotifs = userId ? localStorage.getItem('ap_notifs_' + userId) : null;
                                        var rawNotifs = userId ? scopedRawNotifs : localStorage.getItem('cinestream_notifications');
                                        if (rawNotifs) {
                                            notifList = JSON.parse(rawNotifs);
                                            if (Array.isArray(notifList)) {
                                                unreadCount = notifList.filter(function (n) { return n && !n.isRead && !n.read; }).length;
                                            }
                                        }
                                    } catch (e) { }

                                    var hasExplicitFrame = (
                                        u.equippedFrame !== undefined || u.equipped_frame !== undefined ||
                                        u.equippedFrameUrl !== undefined || u.equipped_frame_url !== undefined ||
                                        u.equippedFrameClass !== undefined || u.equipped_frame_class !== undefined
                                    );
                                    var frameId = hasExplicitFrame
                                        ? ((u.equippedFrame !== undefined ? u.equippedFrame : u.equipped_frame) || '')
                                        : (localStorage.getItem('ap_frame_id') || localStorage.getItem('ap_equipped_frame') || '');
                                    var frameUrl = '';
                                    var frameClass = '';

                                    if (frameId !== 'frame_none' && frameId !== 'none') {
                                        frameUrl = hasExplicitFrame
                                            ? ((u.equippedFrameUrl !== undefined ? u.equippedFrameUrl : u.equipped_frame_url) || '')
                                            : (localStorage.getItem('ap_frame_url') || localStorage.getItem('ap_equipped_frame_url') || '');
                                        frameClass = hasExplicitFrame
                                            ? ((u.equippedFrameClass !== undefined ? u.equippedFrameClass : u.equipped_frame_class) || '')
                                            : (localStorage.getItem('ap_frame_class') || '');

                                        if (!frameUrl && frameId && (frameId.indexOf('http') === 0 || frameId.indexOf('data:') === 0)) {
                                            frameUrl = frameId;
                                        }
                                        if (!frameUrl && !frameClass && frameId) {
                                            if (typeof window.resolveFrameUrl === 'function') {
                                                frameUrl = window.resolveFrameUrl(frameId) || '';
                                            } else if (window.DISCORD_FRAMES_MAP && window.DISCORD_FRAMES_MAP[frameId]) {
                                                frameUrl = window.DISCORD_FRAMES_MAP[frameId];
                                            }
                                        }
                                    }

                                    var innerAvatar = savedAvatar
                                        ? '<img src="' + savedAvatar + '" alt="' + safeDisplayName + '" style="width:100%; height:100%; object-fit:cover; border-radius:50%; display:block;" onerror="this.outerHTML=\'<span style=\\\'color:#1a1100; font-weight:800; font-size:16px;\\\'>' + initial + '</span>\'"/>'
                                        : '<span style="color:#1a1100; font-weight:800; font-size:16px;">' + initial + '</span>';

                                    var avatarHtml = '';
                                    if (frameUrl) {
                                        avatarHtml = '<div class="user-avatar-frame-wrap" style="position:relative; display:inline-flex; align-items:center; justify-content:center; width:32px; height:32px; flex-shrink:0;">' +
                                            '<div class="user-avatar-inner" style="width:100%; height:100%; border-radius:50%; overflow:hidden; display:flex; align-items:center; justify-content:center; background:linear-gradient(135deg, #fcd576 0%, #f59e0b 100%) !important; position:relative; z-index:1; font-size:14px; font-weight:900; color:#1a1000 !important; box-shadow:0 4px 14px rgba(245,158,11,0.45);">' + innerAvatar + '</div>' +
                                            '<img src="' + frameUrl + '" style="position:absolute; top:50%; left:50%; transform:translate(-50%, -50%); width:120%; height:120%; max-width:none; max-height:none; object-fit:contain; pointer-events:none; z-index:5;" alt="frame">' +
                                            '</div>';
                                    } else if (frameClass && frameClass !== 'none') {
                                        avatarHtml = '<div class="shop-frame-wrap size-xs ' + frameClass + '" style="width:32px; height:32px; flex-shrink:0; position:relative; z-index:2;">' + innerAvatar + '</div>';
                                    } else {
                                        avatarHtml = '<div class="ap-user-avatar-badge ap-avatar-no-frame" style="width:32px; height:32px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:14px; font-weight:900; overflow:hidden; flex-shrink:0; position:relative; z-index:2; background:transparent !important; border:none !important; box-shadow:none !important;">' + innerAvatar + '</div>';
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

                                    var bellApi = window.APHeaderBellNotif;
                                    var notifPanelHtml = bellApi
                                        ? bellApi.renderPanelShellHtml(notifList, window._navNotifFilter || 'all', { mode: 'auth' })
                                        : '';

                                    var notifBell = '<div class="relative flex items-center" id="navNotificationBtn" data-notif-mode="auth" onclick="if(window.toggleNavNotifPanel){window.toggleNavNotifPanel(event);}" style="cursor:pointer; z-index: 60; margin-right: 0px; flex-shrink:0;">' +
                                        '<button type="button" class="nav-bell-trigger relative" aria-label="Thông báo" aria-expanded="false" title="Thông báo">' +
                                        '<svg class="nav-bell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
                                        '<path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"></path>' +
                                        '</svg>' +
                                        notifBadgeHtml +
                                        '</button>' +
                                        notifPanelHtml +
                                        '</div>';

                                    var profileLink = '<div id="userNavProfile" class="flex items-center" style="position: relative; z-index: 50; gap: 8px;" data-user-id="' + userId + '">' +
                                        notifBell +
                                        '<div class="relative group nav-profile-dropdown" style="padding: 0; overflow: visible !important;">' +
                                        '<div class="ap-user-bar-trigger flex items-center gap-2.5 px-2 py-1 rounded-full cursor-pointer transition-all duration-200" style="user-select: none;" title="' + safeDisplayName + '" onclick="window.toggleUserNavDropdown(event)">' +
                                        avatarHtml +
                                        '<span class="ap-user-name-wrap" style="display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:126px;">' +
                                        '<span class="ap-user-name-text" title="' + safeDisplayName + '" style="font-size: 13.5px; font-weight: 800; font-family: \'Be Vietnam Pro\', system-ui, sans-serif; letter-spacing: -0.01em; white-space: nowrap; max-width: 126px; overflow: hidden; text-overflow: ellipsis; vertical-align: middle;">' +
                                        safeDisplayName +
                                        '</span>' +
                                        '</span>' +
                                        '<svg class="ap-user-chevron-icon" style="width:14px; height:14px; flex-shrink:0; transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), color 0.2s ease; display:block;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">' +
                                        '<path d="m6 9 6 6 6-6"/>' +
                                        '</svg>' +
                                        '</div>' +
                                        '<div class="ap-user-dropdown-menu" style="position:absolute; right:0; top:calc(100% + 12px); opacity:0; visibility:hidden; transition: opacity 0.2s ease, transform 0.2s ease, visibility 0.2s; z-index:var(--z-dropdown, 10002); transform: scale(0.95) translateY(-6px); transform-origin: top right; width:280px; background:#1e2235; border:1px solid rgba(255,255,255,0.12); border-radius:20px; box-shadow:0 20px 60px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.04); padding:20px 16px 16px 16px; backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px);">' +
                                        '<div style="display:flex; align-items:center; gap:8px; padding:0 4px; margin-bottom:16px;">' +
                                        '<span class="ap-dropdown-user-name" onclick="window.navigateToProfileTab(\'account\', event)" style="color:#ffffff; font-size:16.5px; font-weight:900; font-family:\'Montserrat\', \'Oswald\', \'Be Vietnam Pro\', system-ui, sans-serif !important; letter-spacing:0.03em !important; text-transform:none !important; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:180px; display:inline-block; cursor:pointer;" title="' + safeDisplayName + '">' + safeDisplayName + '</span>' +
                                        '<span class="ap-vip-modern-badge" title="Thành viên VIP" style="display:inline-flex; align-items:center; justify-content:center; flex-shrink:0;">' +
                                        '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" style="display:block; filter:drop-shadow(0 2px 8px rgba(129,140,248,0.7));"><polygon points="12,1.5 9.5,9.5 12,12" fill="#a5b4fc"/><polygon points="12,1.5 14.5,9.5 12,12" fill="#818cf8"/><polygon points="22.5,12 14.5,9.5 12,12" fill="#c084fc"/><polygon points="22.5,12 14.5,14.5 12,12" fill="#f472b6"/><polygon points="12,22.5 14.5,14.5 12,12" fill="#ec4899"/><polygon points="12,22.5 9.5,14.5 12,12" fill="#7c3aed"/><polygon points="1.5,12 9.5,14.5 12,12" fill="#38bdf8"/><polygon points="1.5,12 9.5,9.5 12,12" fill="#67e8f9"/><polygon points="12,8.5 13.8,12 12,15.5 10.2,12" fill="#ffffff" opacity="0.9"/></svg>' +
                                        '</span>' +
                                        '<button type="button" class="ap-user-menu-close" onclick="window.toggleUserNavDropdown(event, false)" title="Đóng menu" style="margin-left:auto; width:28px; height:28px; border-radius:9px; background:rgba(255,255,255,0.08); border:1px solid rgba(255,255,255,0.06); display:flex; align-items:center; justify-content:center; cursor:pointer; color:rgba(255,255,255,0.7); transition:all 0.2s ease;">' +
                                        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
                                        '</button>' +
                                        '</div>' +
                                        '<div class="ap-dm-list">' +
                                        '<a href="/profile?tab=account" class="ap-dm-item" onclick="window.navigateToProfileTab(\'account\', event)"><span class="ap-dm-ico ap-dm-t-account"><svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/></svg></span><span class="ap-dm-label">Thông tin cá nhân</span></a>' +
                                        '<a href="/profile?tab=shop" class="ap-dm-item" onclick="window.navigateToProfileTab(\'shop\', event)"><span class="ap-dm-ico ap-dm-t-shop"><svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/></svg></span><span class="ap-dm-label">Cửa hàng</span></a>' +
                                        '<a href="/profile?tab=favorites" class="ap-dm-item" onclick="window.navigateToProfileTab(\'favorites\', event)"><span class="ap-dm-ico ap-dm-t-favorites"><svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg></span><span class="ap-dm-label">Yêu thích</span></a>' +
                                        '<a href="/profile?tab=history" class="ap-dm-item" onclick="window.navigateToProfileTab(\'history\', event)"><span class="ap-dm-ico ap-dm-t-history"><svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg></span><span class="ap-dm-label">Lịch sử xem</span></a>' +
                                        '<a href="/profile?tab=watchlist" class="ap-dm-item" onclick="window.navigateToProfileTab(\'watchlist\', event)"><span class="ap-dm-ico ap-dm-t-watchlist"><svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 10h16M4 14h10M4 18h7"/></svg></span><span class="ap-dm-label">Danh sách phát</span></a>' +
                                        '<a href="/profile?tab=cinema" class="ap-dm-item" onclick="window.navigateToProfileTab(\'cinema\', event)"><span class="ap-dm-ico ap-dm-t-cinema"><svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="m2 7 4.41-4.41A2 2 0 017.83 2h8.34a2 2 0 011.42.59L22 7M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8M15 22v-4a2 2 0 00-2-2h-2a2 2 0 00-2 2v4M2 7h20"/></svg></span><span class="ap-dm-label">Lịch chiếu rạp</span></a>' +
                                        '<a href="/profile?tab=achievements" class="ap-dm-item" onclick="window.navigateToProfileTab(\'achievements\', event)"><span class="ap-dm-ico ap-dm-t-achievements"><svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138z"/></svg></span><span class="ap-dm-label">Thành tựu</span></a>' +
                                        '<a href="/profile?tab=settings" class="ap-dm-item" onclick="window.navigateToProfileTab(\'settings\', event)"><span class="ap-dm-ico ap-dm-t-settings"><svg fill="none" stroke="currentColor" stroke-width="2.15" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/></svg></span><span class="ap-dm-label">Cài đặt tiện ích</span></a>' +
                                        '</div>' +
                                        '<div class="ap-dm-logout-wrap">' +
                                        '<button type="button" class="ap-dm-logout" onclick="if(window.doLogout){window.doLogout();}else if(window.authService){window.authService.logout();}else{localStorage.clear();window.location.href=\'/\';}"><span class="ap-dm-ico ap-dm-t-logout"><svg fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/></svg></span><span class="ap-dm-logout-label">Thoát</span></button>' +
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
                                                if (window.APHeaderBellNotif) {
                                                    window.APHeaderBellNotif.setPanelOpen(false);
                                                } else {
                                                    var panel = document.getElementById('navNotifPanel');
                                                    if (panel && panel.classList.contains('opacity-100')) {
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
                            }
                        } else {
                            window.__apNotifMode = 'guest';
                        }
                    } catch (e) { }

                    // Universal Guest + Member Bell Controls (active immediately for BOTH Guests and Logged-in users)
                    try {
                        var _hasStoredAuthSession = function () {
                            try {
                                var rUser = localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user');
                                var rTok = localStorage.getItem('cinestream_token') || localStorage.getItem('cinestream_refresh_token');
                                if (!rUser || !rTok) return false;
                                var parsed = JSON.parse(rUser);
                                return Boolean(parsed && (parsed._id || parsed.id || parsed.name || parsed.displayName || parsed.email));
                            } catch (e) { return false; }
                        };

                        if (!window.__apNotifMode) {
                            window.__apNotifMode = _hasStoredAuthSession() ? 'auth' : 'guest';
                        }
                        window._apGuestExpandedNotifIds = window._apGuestExpandedNotifIds || {};

                        window.getGuestNotifications = function () {
                            return window.APHeaderBellNotif ? window.APHeaderBellNotif.buildGuestNotifications() : [];
                        };

                        window.renderGuestNotifications = function () {
                            if (window.__apNotifMode === 'auth') return;
                            var api = window.APHeaderBellNotif;
                            if (!api) return;
                            var list = api.buildGuestNotifications();
                            var mode = window._navNotifFilter === 'unread' ? 'unread' : 'all';
                            var unread = list.filter(function (n) { return !n.isRead && !n.read; }).length;
                            var container = document.getElementById('notifListContainer');
                            if (container) {
                                api.renderIntoContainer(container, list, mode, { mode: 'guest', expandedMap: window._apGuestExpandedNotifIds });
                            }
                            api.updateBellBadges(unread, mode, false);
                        };

                        window.syncGuestNotifications = function (force) {
                            if (window.__apNotifMode === 'auth' || _hasStoredAuthSession()) {
                                return Promise.resolve([]);
                            }
                            window.__apNotifMode = 'guest';
                            var api = window.APHeaderBellNotif;
                            if (!api) return Promise.resolve([]);

                            var COOLDOWN_MS = 30000;
                            // Optimistic instant paint from sessionStorage; dedupe via shared in-flight promise + 30s cooldown
                            var cached = api.readGuestPublicCache();
                            if (cached && Array.isArray(cached.items)) {
                                window.renderGuestNotifications();
                                if (cached.ts) {
                                    window.__apGuestNotifLastTs = Math.max(window.__apGuestNotifLastTs || 0, cached.ts);
                                }
                            }
                            if (!force && window.__apGuestNotifLastTs && (Date.now() - window.__apGuestNotifLastTs < COOLDOWN_MS)) {
                                return Promise.resolve(api.buildGuestNotifications(cached && Array.isArray(cached.items) ? cached.items : undefined));
                            }
                            var inFlight = window.__apGuestNotifInFlight || window._apGuestNotifInFlight;
                            if (inFlight) {
                                if (force && !window._apGuestNotifInFlightForced) {
                                    window._guestNotifPendingForce = true;
                                }
                                return inFlight;
                            }

                            var backendUrl = (typeof API_CONFIG !== 'undefined' && API_CONFIG.BACKEND_URL) ? API_CONFIG.BACKEND_URL : '/api';
                            var reqUrl = backendUrl + '/notifications/public' + (force ? ('?_t=' + Date.now()) : '');
                            window._apGuestNotifInFlightForced = Boolean(force);
                            var reqPromise = fetch(reqUrl, {
                                cache: 'no-store'
                            })
                                .then(function (res) { return res && res.ok ? res.json() : null; })
                                .then(function (payload) {
                                    if (!payload || !payload.success || !Array.isArray(payload.data)) {
                                        return cached ? api.buildGuestNotifications(cached.items) : [];
                                    }
                                    var isDegraded = Boolean(payload.degraded || payload.broadcastsDegraded);
                                    if (isDegraded) {
                                        var hasExisting = Boolean(cached && Array.isArray(cached.items) && cached.items.length > 0);
                                        if (hasExisting || payload.data.length === 0) {
                                            return cached ? api.buildGuestNotifications(cached.items) : [];
                                        }
                                        api.writeGuestPublicCache(payload.data, 0);
                                    } else {
                                        api.writeGuestPublicCache(payload.data);
                                        window.__apGuestNotifLastTs = Date.now();
                                    }
                                    if (window.__apNotifMode === 'guest' && !_hasStoredAuthSession()) {
                                        window.renderGuestNotifications();
                                        return api.buildGuestNotifications(payload.data);
                                    }
                                    return [];
                                })
                                .catch(function () { return cached ? api.buildGuestNotifications(cached.items) : []; })
                                .finally(function () {
                                    window.__apGuestNotifInFlight = null;
                                    window._apGuestNotifInFlight = null;
                                    window._apGuestNotifInFlightForced = false;
                                    if (window._guestNotifPendingForce) {
                                        window._guestNotifPendingForce = false;
                                        if (window.__apNotifMode === 'guest' && !_hasStoredAuthSession()) {
                                            setTimeout(function () {
                                                try { window.syncGuestNotifications(true); } catch (e) { }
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
                            var cleanId = String(id || '');
                            if (!cleanId) return;
                            window._apGuestExpandedNotifIds = window._apGuestExpandedNotifIds || {};
                            window._apGuestExpandedNotifIds[cleanId] = !window._apGuestExpandedNotifIds[cleanId];
                            if (window.__apNotifMode === 'guest') {
                                window.renderGuestNotifications();
                            }
                        };

                        if (typeof window.setNavNotifFilter !== 'function') {
                            window.setNavNotifFilter = function (filterMode, e) {
                                if (e && e.stopPropagation) e.stopPropagation();
                                window._navNotifFilter = (filterMode === 'unread') ? 'unread' : 'all';
                                if (window.__apNotifMode === 'guest') {
                                    window.renderGuestNotifications();
                                    return;
                                }
                                if (typeof window.renderNotifications === 'function') {
                                    try { window.renderNotifications(); return; } catch (err) { }
                                }
                                var listEl = document.getElementById('notifListContainer');
                                if (listEl && window.APHeaderBellNotif) {
                                    var cached = [];
                                    try {
                                        var rUser = localStorage.getItem('cinestream_user') || localStorage.getItem('A Phim_user') || localStorage.getItem('user');
                                        var parsedU = rUser ? JSON.parse(rUser) : null;
                                        var uid = parsedU ? (parsedU._id || parsedU.id || '') : '';
                                        var scopedRaw = uid ? localStorage.getItem('ap_notifs_' + uid) : null;
                                        var rawFallback = uid ? scopedRaw : localStorage.getItem('cinestream_notifications');
                                        cached = JSON.parse(rawFallback || '[]');
                                    } catch (err) { cached = []; }
                                    var sorted = window.APHeaderBellNotif.sortNotifs(cached);
                                    var unread = sorted.filter(function (n) { return !n.isRead && !n.read; }).length;
                                    window.APHeaderBellNotif.renderIntoContainer(listEl, sorted, window._navNotifFilter, { mode: 'auth' });
                                    window.APHeaderBellNotif.syncTabUI(unread, window._navNotifFilter);
                                }
                            };
                        }

                        if (typeof window.markAllNotifsRead !== 'function') {
                            window.markAllNotifsRead = function () {
                                if (window.__apNotifMode !== 'guest' || !window.APHeaderBellNotif) return;
                                var api = window.APHeaderBellNotif;
                                var list = api.buildGuestNotifications();
                                var readArr = api.getGuestIdList(api.GUEST_READ_KEY);
                                list.forEach(function (n) {
                                    var nid = String(n.id || n._id || '');
                                    if (nid) readArr.push(nid);
                                });
                                api.saveGuestIdList(api.GUEST_READ_KEY, readArr);
                                window.renderGuestNotifications();
                            };
                        }

                        if (typeof window.deleteNavNotif !== 'function') {
                            window.deleteNavNotif = function (id, e) {
                                if (e && e.stopPropagation) e.stopPropagation();
                                var cleanId = String(id || '');
                                if (!cleanId || window.__apNotifMode !== 'guest' || !window.APHeaderBellNotif) return;
                                var api = window.APHeaderBellNotif;
                                var delArr = api.getGuestIdList(api.GUEST_DELETED_KEY);
                                delArr.push(cleanId);
                                api.saveGuestIdList(api.GUEST_DELETED_KEY, delArr);
                                if (window._apGuestExpandedNotifIds) delete window._apGuestExpandedNotifIds[cleanId];
                                window.renderGuestNotifications();
                            };
                        }

                        if (typeof window.handleNavNotifClick !== 'function') {
                            window.handleNavNotifClick = function (id) {
                                var cleanId = String(id || '');
                                if (!cleanId || window.__apNotifMode !== 'guest' || !window.APHeaderBellNotif) return;
                                var api = window.APHeaderBellNotif;
                                var list = api.buildGuestNotifications();
                                var clicked = list.find(function (n) { return String(n.id || n._id || '') === cleanId; });
                                var readArr = api.getGuestIdList(api.GUEST_READ_KEY);
                                readArr.push(cleanId);
                                api.saveGuestIdList(api.GUEST_READ_KEY, readArr);

                                var linkInfo = api.getSafeLinkInfo(clicked && clicked.link);
                                if (linkInfo.kind === 'external') {
                                    api.setPanelOpen(false);
                                    window.renderGuestNotifications();
                                    window.open(linkInfo.url, '_blank', 'noopener,noreferrer');
                                    return;
                                }
                                if (linkInfo.kind === 'internal' && !api.isProfileInternalPath(linkInfo.url)) {
                                    api.setPanelOpen(false);
                                    window.renderGuestNotifications();
                                    window.location.href = linkInfo.url;
                                    return;
                                }
                                window._apGuestExpandedNotifIds = window._apGuestExpandedNotifIds || {};
                                window._apGuestExpandedNotifIds[cleanId] = !window._apGuestExpandedNotifIds[cleanId];
                                window.renderGuestNotifications();
                            };
                        }

                        window.toggleNavNotifPanel = function (e) {
                            if (e && e.target && e.target.closest && e.target.closest('#navNotifPanel')) {
                                return;
                            }
                            if (e && e.stopPropagation) e.stopPropagation();
                            var panel = document.getElementById('navNotifPanel');
                            if (!panel) return;
                            var isVisible = (panel.classList.contains('is-open') || panel.classList.contains('opacity-100')) && !panel.classList.contains('invisible');
                            if (window.APHeaderBellNotif) {
                                window.APHeaderBellNotif.setPanelOpen(!isVisible);
                            } else if (isVisible) {
                                panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                                panel.classList.remove('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0');
                            } else {
                                panel.classList.remove('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                                panel.classList.add('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0');
                            }
                            if (!isVisible) {
                                if (window.__apNotifMode === 'guest') {
                                    window.renderGuestNotifications();
                                    window.syncGuestNotifications(true);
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

                        if (!document._apDropdownClickGuard) {
                            document._apDropdownClickGuard = true;
                            var closeDropdownsOutside = function (e) {
                                if (!e.target.closest('#navNotificationBtn')) {
                                    if (window.APHeaderBellNotif) {
                                        window.APHeaderBellNotif.setPanelOpen(false);
                                    } else {
                                        var panel = document.getElementById('navNotifPanel');
                                        if (panel && panel.classList.contains('opacity-100')) {
                                            panel.classList.add('invisible', 'opacity-0', 'scale-95', 'translate-y-3');
                                            panel.classList.remove('is-open', 'opacity-100', 'visible', 'scale-100', 'translate-y-0');
                                        }
                                    }
                                }
                                if (!e.target.closest('.nav-profile-dropdown')) {
                                    document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(function (dropdown) {
                                        dropdown.classList.remove('is-open');
                                        dropdown.classList.add('is-closing');
                                        setTimeout(function () { dropdown.classList.remove('is-closing'); }, 300);
                                    });
                                }
                            };
                            document.addEventListener('click', closeDropdownsOutside);
                            document.addEventListener('touchend', closeDropdownsOutside, { passive: true });
                            document.addEventListener('keydown', function (e) {
                                if (e.key !== 'Escape') return;
                                if (window.APHeaderBellNotif) {
                                    window.APHeaderBellNotif.setPanelOpen(false);
                                }
                                document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(function (dropdown) {
                                    dropdown.classList.remove('is-open');
                                });
                                var drawer = document.getElementById('sofa-mobile-drawer');
                                if (drawer && drawer.classList.contains('open')) {
                                    toggleMobileHeaderMenu(false);
                                }
                                var searchOverlay = document.getElementById('sofa-mobile-search-overlay');
                                if (searchOverlay && searchOverlay.classList.contains('open')) {
                                    closeMobileSearchOverlay();
                                }
                            });
                        }

                        if (window.__apNotifMode === 'guest') {
                            window.renderGuestNotifications();
                            window.syncGuestNotifications(false);
                        }
                    } catch (e) { }
                })();

    function toggleMobileHeaderMenu(forceState) {
        const drawer = document.getElementById('sofa-mobile-drawer');
        if (!drawer) return;
        const nextOpen = (typeof forceState === 'boolean') ? forceState : !drawer.classList.contains('open');
        const content = drawer.querySelector('.mobile-drawer-content');
        if (content) {
            content.style.transform = '';
            content.style.transition = '';
        }
        drawer.style.opacity = '';
        drawer.classList.remove('is-swiping');
        if (nextOpen) {
            closeMobileSearchOverlay();
            if (window.APHeaderBellNotif) window.APHeaderBellNotif.setPanelOpen(false);
            document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(function (d) {
                d.classList.remove('is-open');
            });
            drawer.classList.add('open');
            if (window.APScrollLock) window.APScrollLock.lock('mobile-drawer');
        } else {
            drawer.classList.remove('open');
            if (window.APScrollLock) window.APScrollLock.unlock('mobile-drawer');
        }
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
            const drawer = document.getElementById('sofa-mobile-drawer');
            if (drawer && drawer.classList.contains('open')) toggleMobileHeaderMenu(false);
            if (window.APHeaderBellNotif) window.APHeaderBellNotif.setPanelOpen(false);
            renderMobileRecentSearches();
            overlay.classList.add('open');
            if (backdrop) backdrop.classList.add('open');
            if (window.APScrollLock) window.APScrollLock.lock('mobile-search');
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
        if (window.APScrollLock) window.APScrollLock.unlock('mobile-search');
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
            } catch (e) { }
        }

        function triggerNavProgress() {
            if (typeof window.triggerNavProgress === 'function') {
                window.triggerNavProgress();
            }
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
                    try {
                        var currentPath = window.location.pathname || '/';
                        if (currentPath.indexOf('/reels') !== 0) {
                            sessionStorage.setItem('aphim_reels_referrer', currentPath + window.location.search);
                        }
                    } catch (_) {}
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
                if (a.target === '_blank' || a.hasAttribute('download') || a.getAttribute('rel') === 'external' || a.hasAttribute('data-no-progress')) return;
                var href = a.getAttribute('href') || '';
                if (!href || href.charAt(0) === '#' || /^(javascript:|mailto:|tel:)/i.test(href)) return;
                if (/^https?:\/\//i.test(href) && href.indexOf(location.origin) !== 0) return;
                if (href.indexOf('/profile') === 0 && location.pathname === '/profile') return;
                triggerNavProgress();
            });

            // Khi quay lại bằng bfcache (back/forward), hoàn tất + ẩn thanh progress GPU và gỡ trạng thái nút Reels.
            window.addEventListener('pageshow', function () {
                if (typeof window.completeNavProgress === 'function') {
                    window.completeNavProgress();
                }
                document.querySelectorAll('.reels-nav-pill, .drawer-pill-btn.reels-pill, a[href="/reels"], a[href^="/reels?"], a[href^="/reels/"]').forEach(function (el) {
                    el.classList.remove('is-navigating', 'is-pressed');
                });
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
                    document.addEventListener('touchend', closeDropdown, { capture: true, passive: true });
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

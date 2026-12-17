/* Extracted static UI & deferred widget helpers from views/phim.ejs (SEO HTML Weight Diet) */

/* === switchMovieTab === */
function switchMovieTab(tabName) {
                                var panels = document.querySelectorAll('.ap-tab-panel');
                                panels.forEach(function (p) { p.classList.add('hidden'); });

                                var btns = document.querySelectorAll('.ap-tab-btn');
                                btns.forEach(function (b) {
                                    b.classList.remove('text-[#fcd576]', 'border-[#fcd576]', 'active');
                                    b.classList.add('text-white/85', 'border-transparent', 'font-bold');
                                });

                                var targetPanel = document.getElementById('tab-panel-' + tabName);
                                if (targetPanel) {
                                    targetPanel.classList.remove('hidden');
                                }

                                var targetBtn = document.getElementById('tab-btn-' + tabName);
                                if (targetBtn) {
                                    targetBtn.classList.remove('text-white/85', 'text-gray-400', 'border-transparent');
                                    targetBtn.classList.add('text-[#fcd576]', 'border-[#fcd576]', 'font-bold', 'active');
                                }

                                try {
                                    document.dispatchEvent(new CustomEvent('aphim:tabchange', { detail: { tab: tabName } }));
                                } catch (_) {}
                            }
window.switchMovieTab = switchMovieTab;

/* === mobileSynopsisToggle === */
(function () {
                                    window.syncMobileSynopsisToggle = function () {
                                        var el = document.getElementById('movie-content');
                                        var btn = document.getElementById('movie-content-toggle');
                                        var txt = document.getElementById('movie-content-toggle-text');
                                        if (!el || !btn) return;
                                        if (window.innerWidth >= 1024) {
                                            btn.style.display = 'none';
                                            return;
                                        }
                                        var wasExpanded = !el.classList.contains('ap-synopsis-clamped');
                                        if (wasExpanded) {
                                            btn.style.display = 'inline-flex';
                                            btn.classList.add('expanded');
                                            if (txt) txt.textContent = 'Thu gọn';
                                            return;
                                        }
                                        var isOverflow = (el.scrollHeight - el.clientHeight) > 4;
                                        btn.style.display = isOverflow ? 'inline-flex' : 'none';
                                        btn.classList.remove('expanded');
                                        if (txt) txt.textContent = 'Xem thêm';
                                    };
                                    window.toggleMobileSynopsis = function () {
                                        var el = document.getElementById('movie-content');
                                        var btn = document.getElementById('movie-content-toggle');
                                        var txt = document.getElementById('movie-content-toggle-text');
                                        if (!el || !btn) return;
                                        var clamped = el.classList.toggle('ap-synopsis-clamped');
                                        btn.classList.toggle('expanded', !clamped);
                                        if (txt) txt.textContent = clamped ? 'Xem thêm' : 'Thu gọn';
                                    };
                                    if (document.readyState === 'loading') {
                                        document.addEventListener('DOMContentLoaded', window.syncMobileSynopsisToggle);
                                    } else {
                                        window.syncMobileSynopsisToggle();
                                    }
                                    window.addEventListener('resize', window.syncMobileSynopsisToggle, { passive: true });
                                })();

/* === prewarmWatchAssets === */
(function () {
                    var _prewarmed = false;
                    var _prefetchedDocs = {};
                    function isSlowOrSaveData() {
                        try {
                            var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
                            if (!conn) return false;
                            if (conn.saveData) return true;
                            var eff = String(conn.effectiveType || '').toLowerCase();
                            return eff === 'slow-2g' || eff === '2g';
                        } catch (_) { return false; }
                    }
                    function appendHeadLink(rel, href, asType, crossOrigin) {
                        if (!href) return;
                        try {
                            var link = document.createElement('link');
                            link.rel = rel;
                            link.href = href;
                            if (asType) link.as = asType;
                            if (crossOrigin) link.crossOrigin = crossOrigin;
                            document.head.appendChild(link);
                        } catch (_) { }
                    }
                    function prefetchWatchDocument(href) {
                        if (!href || _prefetchedDocs[href] || isSlowOrSaveData()) return;
                        _prefetchedDocs[href] = true;
                        // Tránh duplicate fetch document nếu Speculation Rules đã lo trên Chromium
                        var supportsSpec = false;
                        try {
                            supportsSpec = typeof HTMLScriptElement !== 'undefined' &&
                                typeof HTMLScriptElement.supports === 'function' &&
                                HTMLScriptElement.supports('speculationrules');
                        } catch (_) {}
                        if (!supportsSpec) {
                            appendHeadLink('prefetch', href, 'document');
                        }
                    }
                    function prewarmWatchAssets(e) {
                        if (isSlowOrSaveData()) return;
                        if (e && e.target) {
                            var anchor = e.target.closest ? e.target.closest('a[href*="/xem-phim/"]') : null;
                            if (anchor && anchor.href) prefetchWatchDocument(anchor.href);
                        }
                        if (_prewarmed) return;
                        _prewarmed = true;
                        var v = (window.__WATCH_ASSETS__ && typeof window.__WATCH_ASSETS__ === 'object') ? window.__WATCH_ASSETS__ : {};
                        var watchCss = v.watchCss || '20261217gpu2';
                        var watchJs = v.watchJs || '20261217shell1';
                        var hlsJs = v.hlsJs || '1.5.20';
                        var earlyJs = v.earlyJs || '20261217p1';
                        // Preconnect stream origin sớm nhất có thể
                        appendHeadLink('preconnect', 'https://p25.streamvsmov.com', null, 'anonymous');
                        var assets = [
                            { href: '/css/watch-page.css?v=' + encodeURIComponent(watchCss), as: 'style' },
                            { href: '/js/watch-early-render.js?v=' + encodeURIComponent(earlyJs), as: 'script' },
                            { href: '/js/hls.min.js?v=' + encodeURIComponent(hlsJs), as: 'script' },
                            { href: '/js/watch.js?v=' + encodeURIComponent(watchJs), as: 'script' }
                        ];
                        assets.forEach(function (item) {
                            appendHeadLink('prefetch', item.href, item.as);
                        });
                        var watchBtn = document.getElementById('watchNowBtn');
                        if (watchBtn && watchBtn.href) {
                            prefetchWatchDocument(watchBtn.href);
                        }
                    }

                    // Kích hoạt nạp trước tài nguyên xem phim KHI người dùng có ý định xem (Rê chuột hoặc chạm vào nút Xem Ngay hoặc Danh sách tập)
                    function attachIntentListeners() {
                        var watchBtn = document.getElementById('watchNowBtn');
                        if (watchBtn) {
                            watchBtn.addEventListener('pointerenter', prewarmWatchAssets, { passive: true, once: true });
                            watchBtn.addEventListener('touchstart', prewarmWatchAssets, { passive: true, once: true });
                        }
                        ['episodes-desktop', 'episodes-mobile', 'tab-panel-episodes'].forEach(function (id) {
                            var container = document.getElementById(id);
                            if (!container) return;
                            container.addEventListener('pointerenter', prewarmWatchAssets, { passive: true, once: true });
                            container.addEventListener('touchstart', prewarmWatchAssets, { passive: true, once: true });
                            container.addEventListener('pointerover', function (ev) {
                                var a = ev.target && ev.target.closest ? ev.target.closest('a[href*="/xem-phim/"]') : null;
                                if (a && a.href) prefetchWatchDocument(a.href);
                            }, { passive: true });
                        });
                        var reviewBtn = document.getElementById('headerRatingBtn');
                        if (reviewBtn) {
                            var prefetchReview = function () {
                                if (reviewBtn.dataset.prefetched || isSlowOrSaveData()) return;
                                reviewBtn.dataset.prefetched = 'true';
                                appendHeadLink('prefetch', reviewBtn.href, 'document');
                            };
                            reviewBtn.addEventListener('pointerenter', prefetchReview, { passive: true, once: true });
                            reviewBtn.addEventListener('touchstart', prefetchReview, { passive: true, once: true });
                        }
                    }
                    if (document.readyState === 'loading') {
                        document.addEventListener('DOMContentLoaded', attachIntentListeners);
                    } else {
                        attachIntentListeners();
                    }
                })();

/* === deferredSidebarComments === */
(function () {
                    var sidebarLoaded = false;
                    var commentsLoaded = false;
                    function injectScript(src) {
                        var s = document.createElement('script');
                        s.src = src;
                        s.defer = true;
                        document.body.appendChild(s);
                    }
                    function loadSidebar() {
                        if (sidebarLoaded) return;
                        if (window.innerWidth < 1024) return;
                        sidebarLoaded = true;
                        injectScript('/js/top-weekly-sidebar.js?v=10016');
                    }
                    function loadComments() {
                        if (commentsLoaded) return;
                        commentsLoaded = true;
                        injectScript('/js/firebase-comments.js?v=20261217t1');
                    }
                    function setupDeferredWidgets() {
                        var sidebarEl = document.getElementById('top-weekly-sidebar');
                        if (sidebarEl) {
                            var scheduleSidebar = function () {
                                if (window.innerWidth < 1024) return;
                                if ('requestIdleCallback' in window) {
                                    requestIdleCallback(loadSidebar, { timeout: 1200 });
                                } else {
                                    setTimeout(loadSidebar, 600);
                                }
                            };
                            if (document.readyState === 'complete') scheduleSidebar();
                            else window.addEventListener('load', scheduleSidebar, { once: true });
                            window.addEventListener('resize', loadSidebar, { passive: true });
                        }

                        var cmtEl = document.getElementById('comments-section');
                        if (cmtEl) {
                            if ('IntersectionObserver' in window) {
                                var io = new IntersectionObserver(function (entries) {
                                    if (entries.some(function (e) { return e.isIntersecting; })) {
                                        io.disconnect();
                                        loadComments();
                                    }
                                }, { rootMargin: '450px 0px' });
                                io.observe(cmtEl);
                            }
                            ['pointerdown', 'focusin', 'touchstart'].forEach(function (ev) {
                                cmtEl.addEventListener(ev, loadComments, { passive: true, once: true });
                            });
                            var fallbackComments = function () {
                                if ('requestIdleCallback' in window) {
                                    requestIdleCallback(loadComments, { timeout: 2500 });
                                } else {
                                    setTimeout(loadComments, 2000);
                                }
                            };
                            if (document.readyState === 'complete') fallbackComments();
                            else window.addEventListener('load', fallbackComments, { once: true });
                        }
                    }
                    if (document.readyState === 'loading') {
                        document.addEventListener('DOMContentLoaded', setupDeferredWidgets);
                    } else {
                        setupDeferredWidgets();
                    }
                })();

/* === mobileSwipeGuard === */
(function () {
                    var SWIPE_THRESHOLD = 8;
                    function initMobileSwipeGuard() {
                        var sliders = document.querySelectorAll('.overflow-x-auto, .snap-x, .scrollbar-hide, #heroThumbnails, .interests-wrapper, .mobile-thumb-wrapper, .cat-tab-container');
                        sliders.forEach(function (slider) {
                            if (slider.getAttribute('data-swipe-guard-attached')) return;
                            slider.setAttribute('data-swipe-guard-attached', 'true');
                            var startX = 0, startY = 0, isSwiping = false;
                            slider.addEventListener('touchstart', function (e) {
                                if (!e.touches || e.touches.length === 0) return;
                                startX = e.touches[0].clientX;
                                startY = e.touches[0].clientY;
                                isSwiping = false;
                                slider.setAttribute('data-swipe', 'pending');
                            }, { passive: true });
                            slider.addEventListener('touchmove', function (e) {
                                if (!e.touches || e.touches.length === 0) return;
                                var dx = Math.abs(e.touches[0].clientX - startX);
                                var dy = Math.abs(e.touches[0].clientY - startY);
                                if (dx > SWIPE_THRESHOLD || dy > SWIPE_THRESHOLD) {
                                    isSwiping = true;
                                    slider.setAttribute('data-swipe', 'swiping');
                                }
                            }, { passive: true });
                            slider.addEventListener('touchend', function () {
                                if (isSwiping) {
                                    slider.setAttribute('data-swipe', 'done');
                                    setTimeout(function () {
                                        slider.removeAttribute('data-swipe');
                                    }, 300);
                                } else {
                                    slider.removeAttribute('data-swipe');
                                }
                                isSwiping = false;
                            }, { passive: true });
                            slider.addEventListener('click', function (e) {
                                if (slider.getAttribute('data-swipe') === 'done') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                }
                            }, true);
                        });
                    }
                    if (document.readyState === 'loading') {
                        document.addEventListener('DOMContentLoaded', initMobileSwipeGuard);
                    } else {
                        initMobileSwipeGuard();
                    }
                    window.initMobileSwipeGuard = initMobileSwipeGuard;
                })();

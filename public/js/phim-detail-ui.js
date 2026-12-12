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
                    function prewarmWatchAssets() {
                        if (_prewarmed) return;
                        _prewarmed = true;
                        var assets = [
                            { href: '/css/watch-page.css?v=20261201a', as: 'style' },
                            { href: '/js/watch.js?v=20261209', as: 'script' }
                        ];
                        assets.forEach(function (item) {
                            try {
                                var link = document.createElement('link');
                                link.rel = 'prefetch';
                                link.as = item.as;
                                link.href = item.href;
                                document.head.appendChild(link);
                            } catch (e) { }
                        });
                    }

                    // Kích hoạt nạp trước tài nguyên xem phim KHI người dùng có ý định xem (Rê chuột hoặc chạm vào nút Xem Ngay hoặc Danh sách tập)
                    function attachIntentListeners() {
                        var watchBtn = document.getElementById('watchNowBtn');
                        if (watchBtn) {
                            watchBtn.addEventListener('mouseenter', prewarmWatchAssets, { passive: true, once: true });
                            watchBtn.addEventListener('touchstart', prewarmWatchAssets, { passive: true, once: true });
                        }
                        var epDesktop = document.getElementById('episodes-desktop');
                        if (epDesktop) {
                            epDesktop.addEventListener('mouseenter', prewarmWatchAssets, { passive: true, once: true });
                            epDesktop.addEventListener('touchstart', prewarmWatchAssets, { passive: true, once: true });
                        }
                        var reviewBtn = document.getElementById('headerRatingBtn');
                        if (reviewBtn) {
                            var prefetchReview = function () {
                                if (reviewBtn.dataset.prefetched) return;
                                reviewBtn.dataset.prefetched = 'true';
                                try {
                                    var l = document.createElement('link');
                                    l.rel = 'prefetch';
                                    l.href = reviewBtn.href;
                                    document.head.appendChild(l);
                                } catch (_) {}
                            };
                            reviewBtn.addEventListener('mouseenter', prefetchReview, { passive: true, once: true });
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
                        injectScript('/js/firebase-comments.js?v=20261208sync2');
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

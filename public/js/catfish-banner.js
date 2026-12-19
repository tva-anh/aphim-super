/**
 * APhim — Ad Management System: Catfish Bottom, Top Bar, Popup 1 Khung Chuyển 1s, Under Ads Gộp 4 vào 1
 * Version: 7.0 | 2026-11-19
 *
 * 1. Catfish Bottom: Stake (hàng trên) + 1 hàng 3 banner (VSBet + ColaTV + ColaScore)
 * 2. 3 Popup: 3 trong 1 khung, tự chuyển 1s 1 cái (400x400.gif, 728x180.gif)
 * 3. 3 Top: Desktop trải ngang, Mobile xếp hàng lên nhau (column)
 * 4. 4 Under (watch.html & movie-detail.html): Trên Mobile gộp 4 vào 1 khung chuyển xoay vòng gọn gàng
 */

(function () {
    'use strict';

    /* ─────────────────────────────────────────────────────────
       CONFIG
    ───────────────────────────────────────────────────────── */
    var CONFIG = {
        // 1. CATFISH ĐÁY (Stake + 3 banner)
        catfish: {
            enabled: false,
            sessionKey: 'aphim_catfish_closed_v8',
            stake: {
                img: '/quangcao/stake/Dice%20VN.gif',
                url: 'https://stake.com/pages/200depositvn',
                label: 'Stake — Dice VN Đăng Ký Nhận 364,000 VNĐ'
            },
            banners: [
                {
                    img: '/quangcao/catfish/vsbet.gif',
                    url: 'http://178.128.49.112/vsthethao.html',
                    label: 'VSBet — Bảo Hiểm Đơn Thể Thao 100%'
                },
                {
                    img: '/quangcao/catfish/colatv.gif',
                    url: 'http://178.128.49.112/colatv.html',
                    label: 'ColaTV — Trực Tiếp Bóng Đá'
                },
                {
                    img: '/quangcao/catfish/colascore.gif',
                    url: 'http://178.128.49.112/colaball.html',
                    label: 'ColaScore — Xem TTBĐ Full HD'
                }
            ]
        },

        // 2. 5 POPUP (Desktop: 5 ngang SC88 | OK9 | FLY88 | QQ88 | HI88; Mobile: 5 ô bằng nhau, khung bo sát 3 trên + 2 dưới)
        popup: {
            enabled: true,
            showAfterMs: 1500,
            sessionKey: 'aphim_popup_session_v6',
            excludePaths: ['/admin', '/reels'],
            banners: [
                {
                    img: '/quangcao/sc88/400x400.webp?v=20261209sc88',
                    fallbackImg: '/quangcao/sc88/400x400.gif?v=20261209sc88',
                    url: 'https://bit.ly/SC88phim105a',
                    label: 'SC88 — Tặng Thưởng Cực Khủng'
                },
                {
                    img: '/quangcao/ok9/banner_gif_ok9_300x300_1.webp',
                    url: 'https://ok999.me/aphim',
                    label: 'OK9 — Đăng Ký Tài Khoản 69K'
                },
                {
                    img: '/quangcao/fly88/FLY88_banner_gif_300x300.webp',
                    fallbackImg: '/quangcao/fly88/FLY88_banner_gif_300x300.gif',
                    url: 'https://fly88a1.site/aphim',
                    label: 'FLY88 — Đỉnh Cao Giải Trí'
                },
                {
                    img: '/quangcao/q88/gif-R-500x500-qq88-noel.gif?v=20261219qq88',
                    url: 'https://shortlink.linkroyal.workers.dev/booking471',
                    label: 'QQ88 — Giải Trí Đỉnh Cao'
                },
                {
                    img: '/quangcao/hi88/y-gif-500x500-noel.gif?v=20261219hi88',
                    url: 'https://shortlink.linkroyal.workers.dev/book1418',
                    label: 'HI88 — Nhà Cái Uy Tín Hàng Đầu'
                }
            ]
        },

        // 3. 5 TOP (SC88 | OK9 | FLY88 | QQ88 | HI88 — QQ88 & HI88 đặt liền kề nhau trên Desktop & Mobile)
        catfishTop: {
            enabled: true,
            sessionKey: 'aphim_top_closed_v7',
            excludePaths: ['/admin', '/reels'],
            banners: [
                {
                    img: '/quangcao/sc88/728x90.webp?v=20261209sc88',
                    fallbackImg: '/quangcao/sc88/728x90.gif?v=20261209sc88',
                    url: 'https://bit.ly/SC88phim105a',
                    label: 'SC88 — Cược Đỉnh Thắng Lớn'
                },
                {
                    img: '/quangcao/ok9/banner_gif_ok9_728x90.webp',
                    url: 'https://ok999.me/aphim',
                    label: 'OK9 — Đăng Ký Tài Khoản 69K'
                },
                {
                    img: '/quangcao/fly88/FLY88_banner_gif_728x90.webp',
                    fallbackImg: '/quangcao/fly88/FLY88_banner_gif_728x90.gif',
                    url: 'https://fly88a1.site/aphim',
                    label: 'FLY88 — Thưởng Nạp Siêu Khủng'
                },
                {
                    img: '/quangcao/q88/E-QQ88-728x90.webp',
                    url: 'https://shortlink.linkroyal.workers.dev/booking471',
                    label: 'QQ88 — Thưởng Nạp Siêu Khủng'
                },
                {
                    img: '/quangcao/hi88/R-Hi88-giff--SN-bk-728x90.webp',
                    url: 'https://shortlink.linkroyal.workers.dev/book1418',
                    label: 'HI88 — Khuyến Mãi Cực Đỉnh'
                }
            ]
        },

        // 4. UNDER PLAYER (3 BANNER: SC88, OK9, FLY88 — Desktop 3 ngang, Mobile gộp 3 vào 1 chuyển 1s)
        underAds: {
            enabled: true,
            intervalMs: 1000, // Chuyển banner mỗi 1s theo đúng yêu cầu
            banners: [
                {
                    img: '/quangcao/sc88/728x90.webp?v=20261209sc88',
                    fallbackImg: '/quangcao/sc88/728x90.gif?v=20261209sc88',
                    url: 'https://bit.ly/SC88phim105a',
                    label: 'SC88 — Thể Thao & Casino'
                },
                {
                    img: '/quangcao/ok9/banner_gif_ok9_728x90.webp',
                    url: 'https://ok999.me/aphim',
                    label: 'OK9 — Đăng Ký Tài Khoản 69K'
                },
                {
                    img: '/quangcao/fly88/FLY88_banner_gif_728x90.webp',
                    fallbackImg: '/quangcao/fly88/FLY88_banner_gif_728x90.gif',
                    url: 'https://fly88a1.site/aphim',
                    label: 'FLY88 — Khuyến Mãi Bùng Nổ'
                }
            ]
        }
    };

    /* ─────────────────────────────────────────────────────────
       HELPERS
    ───────────────────────────────────────────────────────── */
    function renderMedia(item, extraClass) {
        if (!item) return '';
        var cls = extraClass ? ' class="' + extraClass + '"' : '';
        if (item.isVideo || (item.img && item.img.toLowerCase().indexOf('.mp4') !== -1)) {
            return '<video src="' + item.img + '" autoplay loop muted playsinline disablePictureInPicture' + cls + ' style="width:100%; height:100%; object-fit:fill; display:block; pointer-events:none;"></video>';
        }
        var fbAttr = item.fallbackImg ? ' data-fb="' + item.fallbackImg + '" onerror="if(this.dataset.fb&&!this.dataset.fbd){this.dataset.fbd=\'1\';this.src=this.dataset.fb;}"' : '';
        return '<img src="' + item.img + '" alt="' + (item.label || '') + '"' + cls + fbAttr + ' loading="lazy" decoding="async" fetchpriority="low">';
    }

    function getSession(key) {
        try { return sessionStorage.getItem(key); } catch (e) { return null; }
    }

    function setSession(key) {
        try { sessionStorage.setItem(key, '1'); } catch (e) {}
    }

    function currentPath() {
        return window.location.pathname || '/';
    }

    function isPathExcluded(list) {
        if (!list || !list.length) return false;
        var p = currentPath();
        for (var i = 0; i < list.length; i++) {
            if (p.indexOf(list[i]) !== -1) return true;
        }
        return false;
    }

    function isMobileDevice() {
        if (typeof window === "undefined") return false;
        var ua = (navigator.userAgent || navigator.vendor || window.opera || "").toLowerCase();
        var isMobileUA = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(ua);
        var isNarrow = window.innerWidth <= 768;
        return isMobileUA || isNarrow;
    }

    function isBannerPermanentlyHidden(key) {
        try {
            if (localStorage.getItem(key + "_perm_closed") === "true") {
                return true;
            }
            if (localStorage.getItem("aphim_all_banners_perm_closed") === "true") {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function isBannerHidden(key, usePageKey) {
        if (isBannerPermanentlyHidden(key)) return true;
        if (usePageKey) {
            var pageKey = key + "_" + (window.location.pathname || "/");
            if (getSession(pageKey)) return true;
        } else {
            if (getSession(key)) return true;
        }
        return false;
    }

    function registerBannerClose(key, usePageKey) {
        if (usePageKey) {
            var pageKey = key + "_" + (window.location.pathname || "/");
            setSession(pageKey);
        } else {
            setSession(key);
        }

        try {
            if (isMobileDevice()) {
                // 📱 Mobile: Bấm nút đóng 1 lần là ẩn vĩnh viễn luôn!
                localStorage.setItem(key + "_perm_closed", "true");
                console.log("📱 [Banner Close - Mobile] Đã đóng và ẩn vĩnh viễn banner: " + key);
            } else {
                // 💻 Desktop: Bấm nút đóng 3 lần thì ẩn vĩnh viễn không hiển thị nữa!
                var countKey = key + "_close_count";
                var count = parseInt(localStorage.getItem(countKey) || "0", 10) + 1;
                localStorage.setItem(countKey, count.toString());
                console.log("💻 [Banner Close - Desktop] Đã đóng lần " + count + "/3 banner: " + key);
                if (count >= 3) {
                    localStorage.setItem(key + "_perm_closed", "true");
                    console.log("💻 [Banner Close - Desktop] Đạt 3 lần đóng -> Ẩn vĩnh viễn banner: " + key);
                }
            }
        } catch (e) {}
    }

    /* ─────────────────────────────────────────────────────────
       1. CATFISH BOTTOM
    ───────────────────────────────────────────────────────── */
    function shouldShowCatfish() {
        if (!CONFIG.catfish.enabled) return false;
        if (isPathExcluded(CONFIG.catfish.excludePaths)) return false;
        return !isBannerHidden(CONFIG.catfish.sessionKey, true);
    }

    function initCatfish() {
        if (!shouldShowCatfish()) return;

        var banners = CONFIG.catfish.banners;
        var stake = CONFIG.catfish.stake;
        var bar = document.createElement('div');
        bar.id = 'aphim-catfish';
        bar.setAttribute('role', 'complementary');
        bar.setAttribute('aria-label', 'Quảng cáo đối tác');

        var itemsHTML = '';
        for (var i = 0; i < banners.length; i++) {
            var b = banners[i];
            itemsHTML +=
                '<a class="catfish-item catfish-col-' + (i + 1) + '" href="' + b.url + '" target="_blank" rel="noopener nofollow" aria-label="' + b.label + '">' +
                    renderMedia(b) +
                '</a>';
        }

        var stakeHTML = '';
        if (stake) {
            stakeHTML =
                '<div class="catfish-row-stake">' +
                    '<a class="catfish-stake-item" href="' + stake.url + '" target="_blank" rel="noopener nofollow" aria-label="' + stake.label + '">' +
                        renderMedia(stake) +
                    '</a>' +
                '</div>';
        }

        bar.innerHTML =
            '<div class="catfish-inner">' +
                stakeHTML +
                '<div class="catfish-row-single">' +
                    itemsHTML +
                '</div>' +
            '</div>' +
            '<button id="aphim-catfish-close" title="Đóng quảng cáo" aria-label="Đóng">&#10005;</button>';

        document.body.appendChild(bar);
        document.body.classList.add('aphim-has-catfish');

        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                bar.classList.add('visible');
            });
        });

        var closeBtn = document.getElementById('aphim-catfish-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', function (e) {
                e.stopPropagation();
                bar.classList.remove('visible');
                document.body.classList.remove('aphim-has-catfish');
                setTimeout(function () {
                    if (bar.parentNode) bar.parentNode.removeChild(bar);
                }, 400);
                registerBannerClose(CONFIG.catfish.sessionKey, true);
            });
        }
    }

    /* ─────────────────────────────────────────────────────────
       2. CATFISH TOP: Desktop trải ngang, Mobile xếp hàng lên nhau
    ───────────────────────────────────────────────────────── */
    function shouldShowCatfishTop() {
        if (!CONFIG.catfishTop.enabled) return false;
        if (isPathExcluded(CONFIG.catfishTop.excludePaths)) return false;
        return !isBannerHidden(CONFIG.catfishTop.sessionKey, true);
    }

    function initCatfishTop() {
        if (!shouldShowCatfishTop()) return;

        var banners = CONFIG.catfishTop.banners;
        var bar = document.createElement('div');
        bar.id = 'aphim-catfish-top';
        bar.setAttribute('role', 'complementary');
        bar.setAttribute('aria-label', 'Quảng cáo Top đối tác');

        var itemsHTML = '';
        for (var i = 0; i < banners.length; i++) {
            var b = banners[i];
            itemsHTML +=
                '<a class="catfish-top-item" href="' + b.url + '" target="_blank" rel="noopener nofollow" aria-label="' + b.label + '">' +
                    renderMedia(b) +
                '</a>';
        }

        bar.innerHTML =
            '<div class="catfish-top-inner">' +
                '<div class="catfish-top-row">' +
                    itemsHTML +
                '</div>' +
                '<button id="aphim-catfish-top-close" title="Đóng quảng cáo" aria-label="Đóng">&#10005;</button>' +
            '</div>';

        document.body.appendChild(bar);

        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                bar.classList.add('visible');
            });
        });

        var closeBtn = document.getElementById('aphim-catfish-top-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', function (e) {
                e.stopPropagation();
                bar.classList.remove('visible');
                setTimeout(function () {
                    if (bar.parentNode) bar.parentNode.removeChild(bar);
                }, 400);
                registerBannerClose(CONFIG.catfishTop.sessionKey, true);
            });
        }
    }

    /* ─────────────────────────────────────────────────────────
       3. 3 POPUP (TRẢI NGANG 3 BANNER VUÔNG CHUẨN MẪU - SESSION LOGIC & MƯỢT MÀ)
    ───────────────────────────────────────────────────────── */
    function shouldShowPopup() {
        if (!CONFIG.popup.enabled) return false;
        if (isPathExcluded(CONFIG.popup.excludePaths)) return false;
        // User đang trong web xem phim bình thường: đã tắt rồi thì không hiện lại
        // Khi user thoát ra khỏi web (tắt hết tab/trình duyệt) vào lại từ đầu: sessionStorage tự xóa -> hiện lại 1 lần
        try {
            if (sessionStorage.getItem(CONFIG.popup.sessionKey)) {
                return false;
            }
        } catch (e) {}
        return true;
    }

    function initPopup() {
        if (window.__aphimAdConfig && window.__aphimAdConfig.blocked) return;
        if (document.getElementById('aphim-popup-overlay')) return;
        if (!shouldShowPopup()) return;

        var banners = CONFIG.popup.banners;
        var buildBox = function (b) {
            return (
                '<a class="aph-popup-box" href="' + b.url + '" target="_blank" rel="noopener nofollow" aria-label="' + b.label + '">' +
                    renderMedia(b) +
                '</a>'
            );
        };
        var row1HTML = '';
        var row2HTML = '';
        for (var i = 0; i < banners.length; i++) {
            if (i < 3) row1HTML += buildBox(banners[i]);
            else row2HTML += buildBox(banners[i]);
        }
        var colsHTML = row2HTML
            ? '<div class="aph-popup-group is-row-top"><div class="aph-popup-group-inner">' + row1HTML + '</div></div>' +
              '<div class="aph-popup-group is-row-bot"><div class="aph-popup-group-inner">' + row2HTML + '</div></div>'
            : row1HTML;

        var overlay = document.createElement('div');
        overlay.id = 'aphim-popup-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', 'Quảng cáo đối tác');
        overlay.style.contain = 'layout style';

        overlay.innerHTML =
            '<div class="aph-popup-wrapper aph-popup-triple-mode">' +
                '<button id="aphim-popup-close-btn" title="Đóng quảng cáo" aria-label="Đóng">&#10005;</button>' +
                '<div id="aphim-popup" class="aph-popup-card">' +
                    '<div class="aph-popup-triple-row">' +
                        colsHTML +
                    '</div>' +
                '</div>' +
            '</div>';

        document.body.appendChild(overlay);

        var closed = false;

        // Hiện mượt trên frame kế tiếp (popup chỉ được tạo sau window.load + settle)
        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                if (overlay.parentNode && !closed) {
                    overlay.classList.add('visible');
                }
            });
        });

        function escH(e) {
            if (e.key === 'Escape') {
                closePopup();
            }
        }

        function closePopup() {
            if (closed) return;
            closed = true;
            document.removeEventListener('keydown', escH);
            // Lưu trạng thái đã đóng trong phiên duyệt web hiện tại
            try {
                sessionStorage.setItem(CONFIG.popup.sessionKey, 'closed');
            } catch (e) {}
            overlay.classList.remove('visible');
            overlay.setAttribute('aria-hidden', 'true');
            setTimeout(function () {
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            }, 260);
        }

        var closeBtn = document.getElementById('aphim-popup-close-btn');
        if (closeBtn) {
            closeBtn.addEventListener('click', function (e) {
                e.stopPropagation();
                closePopup();
            });
        }
        overlay.addEventListener('click', function (e) {
            if (e.target.closest('.aph-popup-box')) {
                return;
            }
            closePopup();
        });
        document.addEventListener('keydown', escH);
    }

    function initUnderAds() {
        if (!CONFIG.underAds.enabled) return;
        var containers = document.querySelectorAll('#watch-episodes-ad, #movie-detail-content-ad');
        if (!containers || !containers.length) return;

        var banners = CONFIG.underAds.banners;
        var n = banners.length;

        containers.forEach(function (container) {
            var adKey = 'aphim_under_ad_' + (container.id || 'watch');
            if (getSession(adKey)) {
                container.style.display = 'none';
                container.hidden = true;
                container.classList.add('is-ad-dismissed');
                container.innerHTML = '';
                return;
            }

            var desktopItemsHTML = '';
            var mobileSlidesHTML = '';

            for (var i = 0; i < n; i++) {
                var b = banners[i];
                desktopItemsHTML +=
                    '<a href="' + b.url + '" target="_blank" rel="noopener nofollow" class="watch-ad-col-item" aria-label="' + b.label + '">' +
                        renderMedia(b) +
                    '</a>';

                mobileSlidesHTML +=
                    '<div class="watch-ad-mobile-slide' + (i === 0 ? ' active' : '') + '">' +
                        '<a href="' + b.url + '" target="_blank" rel="noopener nofollow" aria-label="' + b.label + '">' +
                            renderMedia(b) +
                        '</a>' +
                    '</div>';
            }

            var wrapper = document.createElement('div');
            wrapper.className = 'watch-ad-responsive-container';
            wrapper.style.position = 'relative';
            wrapper.innerHTML =
                '<!-- Desktop: 4 banner trải ngang -->' +
                '<div class="watch-ad-desktop-row">' +
                    desktopItemsHTML +
                '</div>' +
                '<!-- Mobile: Gộp 4 vào 1 khung chuyển slide gọn gàng -->' +
                '<div class="watch-ad-mobile-slider">' +
                    mobileSlidesHTML +
                '</div>';

            var closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'watch-ad-close-btn';
            closeBtn.title = 'Đóng quảng cáo';
            closeBtn.setAttribute('aria-label', 'Đóng quảng cáo');
            closeBtn.style.cssText = 'position:absolute;top:4px;right:4px;z-index:30;width:22px;height:22px;border-radius:9999px;background:rgba(15,23,42,0.78);color:#ffffff;border:1px solid rgba(255,255,255,0.28);box-shadow:0 2px 6px rgba(0,0,0,0.36);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;line-height:1;transition:transform 0.16s ease,color 0.16s ease,background-color 0.16s ease;';
            closeBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
            var sliderInterval = null;
            var isAdClosed = false;
            var mobMediaQuery = (typeof window.matchMedia === 'function') ? window.matchMedia('(max-width: 768px)') : null;
            var mobileSliderEl = null;
            var mobSlides = null;
            var currentMobIdx = 0;

            var stopMobileSlider = function () {
                if (sliderInterval !== null) {
                    clearInterval(sliderInterval);
                    sliderInterval = null;
                }
            };

            var isMobileSliderActive = function () {
                if (isAdClosed || document.hidden) return false;
                if (!mobileSliderEl || !mobSlides || mobSlides.length <= 1) return false;
                if (!container.isConnected || !mobileSliderEl.isConnected) return false;
                if (container.style.display === 'none') return false;
                var isMobileViewport = mobMediaQuery ? mobMediaQuery.matches : (window.innerWidth <= 768);
                if (!isMobileViewport) return false;
                if (window.getComputedStyle) {
                    var ccs = window.getComputedStyle(container);
                    if (!ccs || ccs.display === 'none' || ccs.visibility === 'hidden') return false;
                    var cs = window.getComputedStyle(mobileSliderEl);
                    if (!cs || cs.display === 'none' || cs.visibility === 'hidden') return false;
                }
                return true;
            };

            var syncMobileSlider = function () {
                if (!isMobileSliderActive()) {
                    stopMobileSlider();
                    return;
                }
                if (sliderInterval !== null) return;
                sliderInterval = setInterval(function () {
                    if (!isMobileSliderActive()) {
                        stopMobileSlider();
                        return;
                    }
                    mobSlides[currentMobIdx].classList.remove('active');
                    currentMobIdx = (currentMobIdx + 1) % mobSlides.length;
                    mobSlides[currentMobIdx].classList.add('active');
                }, CONFIG.underAds.intervalMs);
            };

            var cleanupMobileSlider = function () {
                stopMobileSlider();
                document.removeEventListener('visibilitychange', syncMobileSlider);
                window.removeEventListener('pagehide', cleanupMobileSlider);
                if (mobMediaQuery) {
                    if (typeof mobMediaQuery.removeEventListener === 'function') {
                        mobMediaQuery.removeEventListener('change', syncMobileSlider);
                    } else if (typeof mobMediaQuery.removeListener === 'function') {
                        mobMediaQuery.removeListener(syncMobileSlider);
                    }
                } else {
                    window.removeEventListener('resize', syncMobileSlider);
                }
            };

            closeBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                isAdClosed = true;
                cleanupMobileSlider();
                setSession(adKey);
                container.style.display = 'none';
                container.hidden = true;
                container.classList.add('is-ad-dismissed');
                container.innerHTML = '';
            });

            container.style.position = 'relative';
            container.style.overflow = 'visible';
            container.innerHTML = '';
            container.appendChild(wrapper);
            container.appendChild(closeBtn);

            mobileSliderEl = container.querySelector('.watch-ad-mobile-slider');
            if (mobileSliderEl) {
                mobSlides = mobileSliderEl.querySelectorAll('.watch-ad-mobile-slide');
                if (mobSlides && mobSlides.length > 1) {
                    syncMobileSlider();
                    document.addEventListener('visibilitychange', syncMobileSlider);
                    window.addEventListener('pagehide', cleanupMobileSlider, { once: true });
                    if (mobMediaQuery) {
                        if (typeof mobMediaQuery.addEventListener === 'function') {
                            mobMediaQuery.addEventListener('change', syncMobileSlider);
                        } else if (typeof mobMediaQuery.addListener === 'function') {
                            mobMediaQuery.addListener(syncMobileSlider);
                        }
                    } else {
                        window.addEventListener('resize', syncMobileSlider, { passive: true });
                    }
                }
            }
        });
    }

    /* ─────────────────────────────────────────────────────────
       BOOTSTRAP (Đợi màn hình chờ, tải xong trang & initial paint rồi mới nạp ads;
       riêng popup trễ thêm ~1500ms để bảo vệ hoàn toàn LCP)
    ───────────────────────────────────────────────────────── */
    function boot() {
        var adsStarted = false;
        var popupScheduled = false;
        var loadFallbackTimer = null;

        var schedulePopupAfterSettle = function () {
            if (popupScheduled) return;
            popupScheduled = true;
            var delay = CONFIG.popup.showAfterMs || 1500;
            var queuePopup = function () {
                setTimeout(function () {
                    if (window.__aphimAdConfig && window.__aphimAdConfig.blocked) return;
                    initPopup();
                }, delay);
            };
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(function () {
                    requestAnimationFrame(queuePopup);
                });
            } else {
                queuePopup();
            }
        };

        var startAds = function () {
            if (adsStarted) return;
            adsStarted = true;
            if (loadFallbackTimer) {
                clearTimeout(loadFallbackTimer);
                loadFallbackTimer = null;
            }
            if (window.__aphimAdConfig && window.__aphimAdConfig.blocked) return;
            initCatfish();
            initCatfishTop();
            initUnderAds();
            schedulePopupAfterSettle();
        };

        var scheduleAfterLoad = function () {
            if (document.readyState === 'complete') {
                setTimeout(startAds, 120);
            } else {
                window.addEventListener('load', function () {
                    setTimeout(startAds, 120);
                }, { once: true });
                // Safety fallback nếu window.load bị kẹt bởi tài nguyên bên thứ 3
                loadFallbackTimer = setTimeout(startAds, 3500);
            }
        };

        if (typeof window.__afterAphimSplash === 'function') {
            window.__afterAphimSplash(scheduleAfterLoad);
        } else {
            scheduleAfterLoad();
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();

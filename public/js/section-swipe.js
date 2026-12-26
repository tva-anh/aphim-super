/**
 * A PHIM SUPER — Ultra-Smooth 120FPS Desktop Mouse Drag & Kinetic Momentum Engine (v14.0)
 * Tối ưu hóa toàn diện: Triệt tiêu hoàn toàn hiện tượng giật lag khi kéo lướt trên Desktop.
 *
 * TÍNH NĂNG ĐỘT PHÁ V14.0:
 * 1. RequestAnimationFrame (rAF) Drag Coalescing: Đồng bộ hoàn toàn với tần số quét màn hình (60Hz / 120Hz / 144Hz / 240Hz),
 *    không bao giờ ghi đè DOM quá 1 lần/frame, giải phóng 100% CPU/GPU.
 * 2. Triệt tiêu layout thrashing: Loại bỏ hoàn toàn selector con '*', không kích hoạt style recalculation khi kéo.
 * 3. Bỏ setPointerCapture: Lắng nghe trực tiếp trên window, tracking mượt mà không khựng giật.
 * 4. Physics Inertia Glide: Gia tốc quán tính tự nhiên, giảm tốc mượt như macOS/iOS.
 * 5. Chống click nhầm tuyệt đối: Kéo lướt không mở phim, click nhẹ mở phim tức thì 0ms.
 * 6. Tuyệt đối không can thiệp vào cảm ứng di động (Mobile touch dùng 100% Native Compositor 120FPS).
 */
(function () {
    'use strict';

    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    // Danh sách toàn bộ các thanh trượt / container ngang trên website
    const SLIDER_SELECTORS = [
        '#slider-de-cu',
        '.de-cu-slider',
        '.sn-track',
        '#slider-cinema-hot',
        '.cinema-hot-slider',
        '#homeCommentsTrack',
        '.home-comments-track',
        '#tcFeaturedCarousel',
        '.tc-carousel-track',
        '#heroThumbnails',
        '.interests-wrapper',
        '.ranking-grid-container',
        '.top-movies-scroll',
        '#topMoviesList',
        '.country-scroll-container',
        '.cs-scroll-container',
        '#country-sections',
        '.top10-platforms-scroll',
        '#movie-gallery-scroll',
        '#actor-list',
        '.actor-track',
        '.similar-movies-track',
        '.season-tabs-track',
        '.cat-tab-container',
        '.mobile-thumb-wrapper',
        '.horizontal-scroll',
        '.overflow-x-auto',
        '.scrollbar-hide',
        '.snap-x'
    ].join(', ');

    function isDesktopDevice() {
        return window.innerWidth >= 768 && (!window.matchMedia || window.matchMedia('(hover: hover) and (pointer: fine)').matches);
    }

    function getScrollContainer(target) {
        if (!target || typeof target.closest !== 'function') return null;

        // Bỏ qua nếu bấm vào các phần tử điều khiển chuyên biệt
        if (target.closest('input, textarea, select, .hero-thumb-item, .home-comments-scroll-btn, .tc-nav-btn, .tc-expand-btn, .section-header-nav, .comment-switch, .top10-type-btn, .top10-region-capsule, [data-no-drag]')) {
            return null;
        }

        // 🎯 Ưu tiên tức thì cho 2 mục phim chính: Nếu chuột nằm trong section thì tìm slider tương ứng
        const deCuSection = target.closest('#deCuSection, .de-cu-section');
        if (deCuSection) {
            const s = deCuSection.querySelector('#slider-de-cu') || document.getElementById('slider-de-cu');
            if (s && s.scrollWidth > s.clientWidth) return s;
        }

        const cinemaSection = target.closest('#cinemaHotSection, .cinema-hot-section');
        if (cinemaSection) {
            const s = cinemaSection.querySelector('#slider-cinema-hot') || document.getElementById('slider-cinema-hot');
            if (s && s.scrollWidth > s.clientWidth) return s;
        }

        // 🎯 Ưu tiên cho khu Phim Song Ngữ: tìm đúng hàng .sn-track đang chạm
        const snSection = target.closest('#snCountrySection, .sn-country-section');
        if (snSection) {
            const s = target.closest('.sn-track') || snSection.querySelector('.sn-track');
            if (s && s.scrollWidth > s.clientWidth) return s;
        }

        const matched = target.closest(SLIDER_SELECTORS);
        if (matched) {
            if (matched.scrollWidth > matched.clientWidth || 
                matched.id === 'slider-de-cu' || matched.classList.contains('de-cu-slider') || 
                matched.id === 'slider-cinema-hot' || matched.classList.contains('cinema-hot-slider') ||
                matched.id === 'homeCommentsTrack' || matched.id === 'tcFeaturedCarousel') {
                return matched;
            }
        }

        // Tìm kiếm phân cấp cha
        let el = target;
        while (el && el !== document.body && el !== document.documentElement) {
            if (el.scrollWidth > el.clientWidth + 4) {
                const style = window.getComputedStyle(el);
                if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
                    return el;
                }
            }
            el = el.parentElement;
        }
        return null;
    }

    // ── BIẾN QUẢN LÝ TRẠNG THÁI DRAG & MOMENTUM ──
    let activeContainer = null;
    let isPointerDown = false;
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let scrollStart = 0;
    let targetScroll = 0;
    let maxScroll = 0;
    let dragRafId = null;
    let momentumAnimId = null;
    let suppressClickUntil = 0;
    let lastDraggedContainer = null;
    let moveHistory = [];

    function stopMomentum() {
        if (momentumAnimId) {
            cancelAnimationFrame(momentumAnimId);
            momentumAnimId = null;
        }
    }

    function stopDragRaf() {
        if (dragRafId) {
            cancelAnimationFrame(dragRafId);
            dragRafId = null;
        }
    }

    // ── 1. BẢO VỆ CHỐNG CLICK NHẦM KHI KÉO LƯỚT (CHỈ DESKTOP) ──
    document.addEventListener('click', function (e) {
        if (!isDesktopDevice()) return;
        if (performance.now() < suppressClickUntil && lastDraggedContainer && lastDraggedContainer.contains(e.target)) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            return false;
        }
    }, true);

    // ── 2. NHẤN CHUỘT / POINTER DOWN — NHẬN DIỆN TỨC THÌ 0MS ──
    function onPointerDown(e) {
        // CHUYÊN BIỆT CHO DESKTOP MOUSE: Tuyệt đối không can thiệp vào touch di động
        if (e.pointerType === 'touch' || !isDesktopDevice()) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        if (lastDraggedContainer && !lastDraggedContainer.contains(e.target)) {
            suppressClickUntil = 0;
            lastDraggedContainer = null;
        }

        const container = getScrollContainer(e.target);
        if (!container) return;

        container._userInteracted = true;

        // Tạm dừng auto-advance phim rạp nếu đang tương tác
        if (window.innerWidth < 640 && (container.id === 'slider-cinema-hot' || container.classList.contains('cinema-hot-slider'))) {
            if (typeof window.pauseCinemaHotOnUserAction === 'function') {
                window.pauseCinemaHotOnUserAction();
            }
        }

        stopMomentum();
        stopDragRaf();

        activeContainer = container;
        isPointerDown = true;
        isDragging = false;
        startX = e.clientX;
        startY = e.clientY;
        scrollStart = container.scrollLeft;
        targetScroll = scrollStart;
        maxScroll = 0; // Tính toán lười (lazy) trong move khi thực sự kéo để tránh ép reflow khi click

        const now = performance.now();
        moveHistory = [{ x: e.clientX, t: now }];

        // 🚀 TỐI ƯU HÓA CAO CẤP: Chỉ gắn sự kiện move/up khi thực sự bắt đầu nhấn chuột
        attachDragListeners();
    }

    function attachDragListeners() {
        window.addEventListener('pointermove', onPointerMove, { passive: false });
        window.addEventListener('pointerup', onPointerUp, { passive: true });
        window.addEventListener('pointercancel', onPointerUp, { passive: true });
        if (!window.PointerEvent) {
            window.addEventListener('mousemove', onPointerMove, { passive: false });
            window.addEventListener('mouseup', onPointerUp, { passive: true });
        }
    }

    function detachDragListeners() {
        window.removeEventListener('pointermove', onPointerMove, { passive: false });
        window.removeEventListener('pointerup', onPointerUp, { passive: true });
        window.removeEventListener('pointercancel', onPointerUp, { passive: true });
        if (!window.PointerEvent) {
            window.removeEventListener('mousemove', onPointerMove, { passive: false });
            window.removeEventListener('mouseup', onPointerUp, { passive: true });
        }
    }

    function resetDragState() {
        stopDragRaf();
        stopMomentum();
        if (activeContainer) {
            activeContainer.classList.remove('is-smooth-dragging');
            activeContainer.style.scrollBehavior = '';
            activeContainer.style.scrollSnapType = '';
            activeContainer = null;
        }
        isPointerDown = false;
        isDragging = false;
        detachDragListeners();
    }

    // ── 3. RÊ CHUỘT / POINTER MOVE — 120FPS BATCHED WITH RAF (ZERO JANK) ──
    function onPointerMove(e) {
        if (!isPointerDown || !activeContainer) return;

        const deltaX = e.clientX - startX;
        const now = performance.now();

        moveHistory.push({ x: e.clientX, t: now });
        if (moveHistory.length > 5) moveHistory.shift();

        if (!isDragging) {
            // Ngưỡng kích hoạt kéo mượt: 4px
            if (Math.abs(deltaX) >= 4) {
                isDragging = true;
                activeContainer.classList.add('is-smooth-dragging');
                activeContainer.style.scrollBehavior = 'auto';
                activeContainer.style.scrollSnapType = 'none';
                maxScroll = Math.max(0, activeContainer.scrollWidth - activeContainer.clientWidth);
            }
        }

        if (isDragging) {
            // Tính toán vị trí đích (clamped)
            targetScroll = Math.max(0, Math.min(maxScroll, scrollStart - deltaX));

            // Gom cụm DOM write vào requestAnimationFrame duy nhất theo chu kỳ VSYNC màn hình
            if (!dragRafId) {
                dragRafId = requestAnimationFrame(function () {
                    dragRafId = null;
                    if (activeContainer && isDragging) {
                        activeContainer.scrollLeft = targetScroll;
                    }
                });
            }

            if (e.cancelable) {
                e.preventDefault();
            }
        }
    }

    // ── 4. THẢ CHUỘT / POINTER UP — KHỞI CHẠY QUÁN TÍNH VẬT LÝ FLUID GLIDE ──
    function onPointerUp(e) {
        if (!isPointerDown) return;

        detachDragListeners();
        stopDragRaf();

        const container = activeContainer;
        const wasDragging = isDragging;
        const totalMoved = Math.abs(e.clientX - startX);

        if (container && wasDragging) {
            // Áp dụng vị trí cuộn cuối cùng ngay lập tức
            container.scrollLeft = targetScroll;

            if (window.innerWidth < 640 && (container.id === 'slider-cinema-hot' || container.classList.contains('cinema-hot-slider'))) {
                if (typeof window.resumeCinemaHotAfterUserAction === 'function') {
                    window.resumeCinemaHotAfterUserAction();
                }
            }
        }

        isPointerDown = false;
        isDragging = false;
        activeContainer = null;

        // Xử lý chặn click nhầm: Nếu đã kéo hơn 5px, chặn click vào link phim trong container vừa kéo
        if (wasDragging && totalMoved > 5 && container) {
            suppressClickUntil = performance.now() + 250;
            lastDraggedContainer = container;
        } else {
            suppressClickUntil = 0;
            lastDraggedContainer = null;
        }

        // Tính toán vận tốc thả tay dựa trên các điểm gần nhất (trong 100ms)
        const now = performance.now();
        const recentPoints = moveHistory.filter(p => (now - p.t) <= 100);
        let velocity = 0;
        if (recentPoints.length >= 2) {
            const first = recentPoints[0];
            const last = recentPoints[recentPoints.length - 1];
            const dt = last.t - first.t;
            if (dt > 8) {
                velocity = (last.x - first.x) / dt; // px/ms
            }
        }

        // Khởi chạy quán tính vật lý (Kinetic Momentum Glide) mượt mà
        if (wasDragging && container && Math.abs(velocity) > 0.15) {
            let v = -velocity * 16; // Chuyển đổi px/ms sang px/frame (nghịch đảo)
            v = Math.max(-42, Math.min(42, v)); // Giới hạn tốc độ tối đa tránh văng quá đà
            const friction = 0.925; // Hệ số ma sát mũ trơn tự nhiên
            const maxS = Math.max(0, container.scrollWidth - container.clientWidth);
            let currScroll = container.scrollLeft;

            function cleanupGlide() {
                if (container) {
                    container.classList.remove('is-smooth-dragging');
                    container.style.scrollBehavior = '';
                    container.style.scrollSnapType = '';
                }
                momentumAnimId = null;
            }

            function glideStep() {
                if (!container || Math.abs(v) < 0.25) {
                    cleanupGlide();
                    return;
                }

                currScroll = Math.max(0, Math.min(maxS, currScroll + v));
                container.scrollLeft = currScroll;
                v *= friction;

                // Dừng nếu chạm biên (dùng biến local currScroll, zero read-after-write reflow)
                if (currScroll <= 0 || currScroll >= maxS) {
                    cleanupGlide();
                    return;
                }

                momentumAnimId = requestAnimationFrame(glideStep);
            }

            stopMomentum();
            momentumAnimId = requestAnimationFrame(glideStep);
        } else if (container) {
            container.classList.remove('is-smooth-dragging');
            container.style.scrollBehavior = '';
            container.style.scrollSnapType = '';
        }
    }

    // ── GẮN LISTENER BẮT ĐẦU CHUẨN XÁC — KHÔNG BAO GIỜ POINTERMOVE THỪA KHI RẢNH RỖI ──
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    if (!window.PointerEvent) {
        document.addEventListener('mousedown', onPointerDown, { passive: true });
    }

    // ⚡ CHỐNG LAG KHI ĐỔI TAB HOẶC RỜI KHỎI TRANG: Reset sạch sẽ trạng thái
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            resetDragState();
        }
    });
    window.addEventListener('blur', resetDragState);

    // Ngăn chặn hành vi kéo ảnh / kéo link mặc định của trình duyệt
    document.addEventListener('dragstart', function (e) {
        if (getScrollContainer(e.target)) {
            e.preventDefault();
        }
    }, true);

    // ── 5. HỖ TRỢ CUỘN NGANG KHI GIỮ SHIFT HOẶC VUỐT TRACKPAD NGANG (KHÔNG CHẶN CUỘN TRANG DỌC) ──
    let wheelContainer = null;
    let wheelTargetScroll = 0;
    let wheelRafId = null;

    function stopWheelGlide() {
        if (wheelRafId) {
            cancelAnimationFrame(wheelRafId);
            wheelRafId = null;
        }
        if (wheelContainer) {
            wheelContainer.classList.remove('is-scrolling');
            wheelContainer = null;
        }
    }

    document.addEventListener('wheel', function (e) {
        if (!isDesktopDevice() || e.ctrlKey || e.altKey) return;

        // ⚡ NGUYÊN TẮC VÀNG: Khi người dùng lăn bánh xe chuột dọc thông thường,
        // TUYỆT ĐỐI KHÔNG can thiệp, không chặn e.preventDefault() để trang web cuộn lên/xuống tự nhiên 100%!
        // Chỉ cuộn ngang khi:
        // 1. Người dùng chủ động giữ phím Shift + lăn chuột
        // 2. Hoặc người dùng gạt 2 ngón ngang thuần túy trên Trackpad (deltaX áp đảo deltaY và deltaY gần như bằng 0)
        const isPureHorizontalTrackpad = Math.abs(e.deltaX) > 16 && Math.abs(e.deltaY) <= 3 && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 3;
        const isHorizontalIntent = e.shiftKey || isPureHorizontalTrackpad;

        if (!isHorizontalIntent) {
            stopWheelGlide();
            return;
        }

        const rawDelta = e.shiftKey ? (Math.abs(e.deltaY) > 0 ? e.deltaY : e.deltaX) : e.deltaX;
        if (Math.abs(rawDelta) <= 0) return;

        // Chuẩn hóa đơn vị cuộn trên Windows/macOS/Firefox (Line vs Pixel vs Page)
        let delta = rawDelta;
        if (e.deltaMode === 1) { // Line mode
            delta = rawDelta * 40;
        } else if (e.deltaMode === 2) { // Page mode
            delta = rawDelta * 400;
        }

        const container = getScrollContainer(e.target);
        if (!container) {
            stopWheelGlide();
            return;
        }

        const maxS = Math.max(0, container.scrollWidth - container.clientWidth);
        if (maxS <= 4) {
            stopWheelGlide();
            return;
        }

        // Kiểm tra xem vị trí hiện tại hoặc vị trí đích có thể cuộn ngang tiếp không
        const currentPos = (wheelContainer === container) ? wheelTargetScroll : container.scrollLeft;
        const canScrollForward = delta > 0 && currentPos < maxS - 2;
        const canScrollBackward = delta < 0 && currentPos > 2;

        if (canScrollForward || canScrollBackward) {
            stopMomentum();
            container._userInteracted = true;

            // Khóa hiệu ứng Hover ngay lập tức để GPU dồn toàn lực đạt 120 FPS
            if (!container.classList.contains('is-scrolling')) {
                container.classList.add('is-scrolling');
            }
            clearTimeout(container._scrollEndTimer);
            container._scrollEndTimer = setTimeout(() => {
                container.classList.remove('is-scrolling');
            }, 140);

            if (wheelContainer !== container) {
                wheelContainer = container;
                wheelTargetScroll = container.scrollLeft;
            }

            const step = delta * 1.35;
            wheelTargetScroll = Math.max(0, Math.min(maxS, wheelTargetScroll + step));

            if (!wheelRafId) {
                const runWheelGlide = () => {
                    if (!wheelContainer) return;
                    const diff = wheelTargetScroll - wheelContainer.scrollLeft;
                    if (Math.abs(diff) > 0.5) {
                        wheelContainer.scrollLeft += diff * 0.35;
                        wheelRafId = requestAnimationFrame(runWheelGlide);
                    } else {
                        wheelContainer.scrollLeft = wheelTargetScroll;
                        wheelRafId = null;
                    }
                };
                wheelRafId = requestAnimationFrame(runWheelGlide);
            }
        } else {
            stopWheelGlide();
        }
    }, { passive: true });

    // ── 5.1 TỰ ĐỘNG BẬT IS-SCROLLING KHI CUỘN (O(1) data-ap-slider tag + WeakSet memo) ──
    const _nonSliderMemo = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
    function tagKnownSliders() {
        try {
            const nodes = document.querySelectorAll(SLIDER_SELECTORS);
            for (let i = 0; i < nodes.length; i++) {
                nodes[i].dataset.apSlider = '1';
            }
        } catch (_) {}
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tagKnownSliders, { once: true });
    } else {
        tagKnownSliders();
    }

    document.addEventListener('scroll', function (e) {
        const target = e.target;
        if (!target || target.nodeType !== 1) return;
        let isSlider = target.dataset && target.dataset.apSlider === '1';
        if (!isSlider) {
            if (_nonSliderMemo && _nonSliderMemo.has(target)) return;
            if (target.matches && target.matches(SLIDER_SELECTORS)) {
                target.dataset.apSlider = '1';
                isSlider = true;
            } else {
                if (_nonSliderMemo) _nonSliderMemo.add(target);
                return;
            }
        }
        target._userInteracted = true;
        if (!target.classList.contains('is-scrolling')) {
            target.classList.add('is-scrolling');
        }
        clearTimeout(target._scrollEndTimer);
        target._scrollEndTimer = setTimeout(() => {
            target.classList.remove('is-scrolling');
        }, 120);
    }, { capture: true, passive: true });

    // ── 6. CSS INJECTION CHO TRẢI NGHIỆM DESKTOP MƯỢT NHƯ BƠ ──
    if (!document.getElementById('aphim-slider-engine-css')) {
        const style = document.createElement('style');
        style.id = 'aphim-slider-engine-css';
        style.textContent = `
        @media (min-width: 768px) {
            #slider-de-cu,
            .de-cu-slider,
            .sn-track,
            #slider-cinema-hot,
            .cinema-hot-slider,
            #homeCommentsTrack,
            .home-comments-track,
            #heroThumbnails,
            .interests-wrapper,
            .ranking-grid-container,
            .top-movies-scroll,
            #topMoviesList,
            .country-scroll-container,
            .cs-scroll-container,
            .top10-platforms-scroll,
            #movie-gallery-scroll,
            #actor-list,
            .actor-track,
            .similar-movies-track,
            .season-tabs-track,
            #tcFeaturedCarousel,
            .tc-carousel-track {
                cursor: pointer !important;
                scroll-snap-type: none !important;
                user-select: none !important;
                -webkit-user-select: none !important;
                scrollbar-width: none !important;
            }

            #slider-de-cu:active,
            .sn-track:active,
            .de-cu-slider:active,
            #slider-cinema-hot:active,
            .cinema-hot-slider:active,
            #homeCommentsTrack:active,
            .home-comments-track:active,
            #heroThumbnails:active,
            .interests-wrapper:active,
            .ranking-grid-container:active,
            .top-movies-scroll:active,
            .country-scroll-container:active,
            .top10-platforms-scroll:active,
            #tcFeaturedCarousel:active,
            .tc-carousel-track:active {
                cursor: pointer !important;
            }

            .is-smooth-dragging,
            .is-scrolling {
                user-select: none !important;
                -webkit-user-select: none !important;
            }

            .is-smooth-dragging {
                cursor: pointer !important;
                scroll-snap-type: none !important;
            }

            /* Khóa click link và đóng băng toàn bộ transition/transform hover CHỈ KHI ĐANG KÉO CHUỘT (drag) */
            .is-smooth-dragging a {
                pointer-events: none !important;
            }

            .is-smooth-dragging .de-cu-card,
            .is-smooth-dragging .cinema-hot-card,
            .is-smooth-dragging .sn-row-card,
            .is-smooth-dragging .tc-comment-card,
            .is-smooth-dragging .de-cu-poster-wrap,
            .is-smooth-dragging .cinema-hot-poster-wrap,
            .is-smooth-dragging .sn-row-card .landscape-poster-wrap {
                transition: none !important;
                pointer-events: none !important;
            }

            .sn-track.is-scrolling .sn-row-card,
            .sn-track.is-scrolling .sn-row-card .landscape-poster-wrap,
            .sn-track.is-scrolling .sn-row-card .landscape-poster-wrap img {
                transition: none !important;
            }

            .is-smooth-dragging .de-cu-card:hover .de-cu-poster-wrap,
            .is-smooth-dragging .cinema-hot-card:hover .cinema-hot-poster-wrap img,
            .is-smooth-dragging .sn-row-card:hover,
            .is-smooth-dragging .sn-row-card:hover .landscape-poster-wrap,
            .is-smooth-dragging .sn-row-card:hover .landscape-poster-wrap img,
            .sn-track.is-scrolling .sn-row-card:hover,
            .sn-track.is-scrolling .sn-row-card:hover .landscape-poster-wrap,
            .sn-track.is-scrolling .sn-row-card:hover .landscape-poster-wrap img {
                transform: none !important;
                box-shadow: none !important;
                border-color: rgba(255, 255, 255, 0.08) !important;
                transition: none !important;
            }

            .de-cu-slider img,
            .sn-track img,
            .sn-row-card img,
            #slider-de-cu img,
            .cinema-hot-slider img,
            #slider-cinema-hot img,
            .cinema-hot-card img,
            .cinema-hot-card a,
            .home-comments-track img,
            .tc-carousel-track img,
            .tc-comment-card img,
            .interests-wrapper img,
            #heroThumbnails img,
            .top10-platforms-scroll img,
            .country-scroll-container img {
                -webkit-user-drag: none !important;
                user-drag: none !important;
            }

            .de-cu-slider a,
            #slider-de-cu a,
            .cinema-hot-slider a,
            #slider-cinema-hot a,
            .home-comment-card,
            .tc-comment-card,
            .tc-carousel-track a,
            .interests-wrapper a {
                -webkit-user-drag: none !important;
                user-drag: none !important;
            }
        }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    console.log('⚡ [APhim Slider Engine] Desktop Ultra-Smooth Drag & Kinetic Momentum v15.0 Active.');
})();
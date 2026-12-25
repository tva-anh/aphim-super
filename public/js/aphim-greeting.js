/**
 * APhim Seasonal 3D Greeting Player (Homepage '/' Only)
 * - Reusable for Noel, Tết, Trung Thu... via window.APHIM_GREETING_CONFIG
 * - Pre-warms faststart MP4 from Cloudflare R2 on idle (zero LCP impact, instant play on tap)
 * - Plays visual 0 -> hideVideoAtSec (8.69s, right before black cut at 8.74s),
 *   freezes the crisp last frame during the 240ms fade-out (zero black flash),
 *   then keeps audio playing silently offscreen without any DOM reparenting until ended (~22.08s)
 * - No progress bar, no audio-playing pill; clicking X / backdrop / Esc stops immediately
 */
(function () {
    'use strict';

    // Strictly Homepage only guard (double-checked in views/index.ejs + JS)
    var path = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
    if (path !== '/' && path !== '/index.html') return;

    var DEFAULT_CONFIG = {
        enabled: true,
        id: 'noel-2026',
        videoUrl: 'https://pub-8f3b918d77aa4174a8b7af09fda29a8a.r2.dev/greetings/noel-v2.mp4',
        posterUrl: 'https://pub-8f3b918d77aa4174a8b7af09fda29a8a.r2.dev/greetings/noel-v2-poster.webp',
        endFrameUrl: 'https://pub-8f3b918d77aa4174a8b7af09fda29a8a.r2.dev/greetings/noel-v2-end.webp',
        iconUrl: 'https://pub-8f3b918d77aa4174a8b7af09fda29a8a.r2.dev/greetings/noel-gift-3d.webp',
        hideVideoAtSec: 8.66, // Exact verified cutoff: t=8.72s bright frame, t=8.74s solid black
        badgeText: '🎄 Chúc Mừng Giáng Sinh',
        tooltipText: 'Mở lời chúc Giáng Sinh'
    };

    var cfg = Object.assign({}, DEFAULT_CONFIG, window.APHIM_GREETING_CONFIG || {});
    if (!cfg.enabled || !cfg.videoUrl) return;
    if (document.getElementById('aphim-greeting-fab')) return;

    var state = {
        mode: 'idle', // 'idle' | 'video' | 'audio'
        muted: false,
        warmed: false,
        watchTimer: null,
        hideDelayTimer: null
    };

    // ── Festive Noel Garland Fairy Lights Coordinates (perimeter %) ──
    function buildFairyLightsHtml() {
        var bulbs = [
            // Top edge (avoid top-center bow area)
            { x: 14, y: 0.4, c: 'b-gold' },
            { x: 30, y: 0.2, c: 'b-red' },
            { x: 70, y: 0.2, c: 'b-green' },
            { x: 86, y: 0.4, c: 'b-white' },
            // Bottom edge
            { x: 18, y: 99.6, c: 'b-white' },
            { x: 39, y: 99.8, c: 'b-gold' },
            { x: 61, y: 99.8, c: 'b-red' },
            { x: 82, y: 99.6, c: 'b-green' },
            // Left edge
            { x: 0.6, y: 12, c: 'b-red' },
            { x: 0.4, y: 27, c: 'b-green' },
            { x: 0.5, y: 42, c: 'b-gold' },
            { x: 0.4, y: 58, c: 'b-white' },
            { x: 0.5, y: 73, c: 'b-red' },
            { x: 0.6, y: 87, c: 'b-gold' },
            // Right edge
            { x: 99.4, y: 12, c: 'b-green' },
            { x: 99.6, y: 27, c: 'b-gold' },
            { x: 99.5, y: 42, c: 'b-red' },
            { x: 99.6, y: 58, c: 'b-green' },
            { x: 99.5, y: 73, c: 'b-white' },
            { x: 99.4, y: 87, c: 'b-red' }
        ];
        var oddHtml = '';
        var evenHtml = '';
        for (var i = 0; i < bulbs.length; i++) {
            var b = bulbs[i];
            var tag = '<span class="apg-bulb ' + b.c + '" style="left:' + b.x + '%;top:' + b.y + '%;"></span>';
            if (i % 2 === 0) oddHtml += tag;
            else evenHtml += tag;
        }
        return '<div class="apg-lights-group is-odd">' + oddHtml + '</div>' +
               '<div class="apg-lights-group is-even">' + evenHtml + '</div>';
    }

    var SVG_GARLAND =
        '<svg class="apg-garland" viewBox="0 0 362 636" preserveAspectRatio="none" aria-hidden="true">' +
            '<defs>' +
                '<linearGradient id="apgPineGrad" x1="0%" y1="0%" x2="100%" y2="100%">' +
                    '<stop offset="0%" stop-color="#14532d"/>' +
                    '<stop offset="50%" stop-color="#15803d"/>' +
                    '<stop offset="100%" stop-color="#14532d"/>' +
                '</linearGradient>' +
            '</defs>' +
            // Fluffy pine outer wreath edge
            '<rect x="4" y="4" width="354" height="628" rx="25" ry="25" fill="none" stroke="#052e16" stroke-width="6.5" stroke-dasharray="6 3"/>' +
            '<rect x="4" y="4" width="354" height="628" rx="25" ry="25" fill="none" stroke="url(#apgPineGrad)" stroke-width="4.5" stroke-linecap="round"/>' +
            // Delicate golden tinsel ribbon wrapped softly around the pine cord
            '<rect x="4" y="4" width="354" height="628" rx="25" ry="25" fill="none" stroke="rgba(253,224,71,0.58)" stroke-width="1.4" stroke-dasharray="14 18"/>' +
        '</svg>';

    var SVG_TOP_BOW =
        '<svg class="apg-top-bow" viewBox="0 0 80 42" aria-hidden="true">' +
            // Holly sprigs behind bow
            '<path d="M24 22 C13 13, 6 20, 4 28 C14 27, 21 25, 24 22 Z" fill="#15803d" stroke="#052e16" stroke-width="1"/>' +
            '<path d="M56 22 C67 13, 74 20, 76 28 C66 27, 59 25, 56 22 Z" fill="#15803d" stroke="#052e16" stroke-width="1"/>' +
            // Ribbon tails
            '<path d="M35 20 L22 39 L30 35 L38 22 Z" fill="#b91c1c"/>' +
            '<path d="M45 20 L58 39 L50 35 L42 22 Z" fill="#dc2626"/>' +
            // Bow loops
            '<path d="M39 18 C25 2, 9 9, 17 24 C23 30, 35 24, 39 18 Z" fill="#ef4444" stroke="#991b1b" stroke-width="1.2"/>' +
            '<path d="M41 18 C55 2, 71 9, 63 24 C57 30, 45 24, 41 18 Z" fill="#dc2626" stroke="#991b1b" stroke-width="1.2"/>' +
            // Center knot + golden bell dot
            '<ellipse cx="40" cy="18" rx="6.5" ry="5.8" fill="#b91c1c" stroke="#7f1d1d" stroke-width="1"/>' +
            '<circle cx="40" cy="24" r="4.2" fill="#facc15" stroke="#a16207" stroke-width="0.9"/>' +
            '<circle cx="38.8" cy="22.8" r="1.2" fill="#fef9c3"/>' +
        '</svg>';

    var SVG_HOLLY_CORNER =
        '<svg viewBox="0 0 44 40" aria-hidden="true">' +
            '<path d="M18 22 C8 14, 2 22, 2 32 C12 31, 18 28, 18 22 Z" fill="#16a34a" stroke="#052e16" stroke-width="1.1"/>' +
            '<path d="M22 24 C30 14, 38 14, 42 22 C35 28, 28 30, 22 24 Z" fill="#15803d" stroke="#052e16" stroke-width="1.1"/>' +
            '<circle cx="17" cy="24" r="4.2" fill="#ef4444" stroke="#7f1d1d" stroke-width="0.8"/>' +
            '<circle cx="24" cy="26" r="4.2" fill="#dc2626" stroke="#7f1d1d" stroke-width="0.8"/>' +
            '<circle cx="20.5" cy="19.5" r="3.6" fill="#f43f5e" stroke="#7f1d1d" stroke-width="0.8"/>' +
            '<circle cx="15.8" cy="22.6" r="1.1" fill="#ffe4e6"/>' +
            '<circle cx="22.8" cy="24.6" r="1.1" fill="#ffe4e6"/>' +
        '</svg>';

    // ── Build Compact Floating 3D Greeting Button ──
    var fab = document.createElement('button');
    fab.type = 'button';
    fab.id = 'aphim-greeting-fab';
    fab.setAttribute('aria-label', cfg.tooltipText);
    fab.innerHTML =
        '<img src="' + cfg.iconUrl + '" alt="' + cfg.tooltipText + '" width="50" height="50" decoding="async">' +
        '<span class="apg-tooltip">' + cfg.tooltipText + '</span>';

    // ── Build Clean Garland-Framed Video Modal (NO badge, NO mute button, NO progress bar; single corner X) ──
    var modal = document.createElement('div');
    modal.id = 'aphim-greeting-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', cfg.badgeText);
    modal.innerHTML =
        '<div class="apg-backdrop" id="apgBackdrop"></div>' +
        '<div class="apg-frame">' +
            SVG_GARLAND +
            '<div class="apg-garland-lights" aria-hidden="true">' + buildFairyLightsHtml() + '</div>' +
            SVG_TOP_BOW +
            '<div class="apg-corner-holly is-left" aria-hidden="true">' + SVG_HOLLY_CORNER + '</div>' +
            '<div class="apg-corner-holly is-right" aria-hidden="true">' + SVG_HOLLY_CORNER + '</div>' +
            '<button type="button" class="apg-close-corner" id="apgCloseBtn" aria-label="Đóng" title="Đóng">' +
                '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
            '</button>' +
            '<div class="apg-card">' +
                '<div class="apg-video-slot" id="apgVideoSlot">' +
                    (cfg.endFrameUrl ? '<img class="apg-freeze-frame" id="apgFreezeImg" alt="" aria-hidden="true" decoding="sync">' : '') +
                '</div>' +
                '<button type="button" class="apg-unmute-pill" id="apgUnmutePill">🔊 Chạm để bật tiếng</button>' +
            '</div>' +
        '</div>';

    // ── Single Reusable Video Element kept permanently inside modal slot (ZERO reparenting -> zero audio hiccup!) ──
    var video = document.createElement('video');
    video.id = 'aphim-greeting-video';
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('preload', 'auto');
    video.playsInline = true;
    if (cfg.posterUrl) video.poster = cfg.posterUrl;

    var videoSlot = modal.querySelector('#apgVideoSlot');
    var freezeImg = modal.querySelector('#apgFreezeImg');
    if (freezeImg) {
        videoSlot.insertBefore(video, freezeImg);
    } else {
        videoSlot.appendChild(video);
    }

    document.body.appendChild(fab);
    document.body.appendChild(modal);

    var backdrop = modal.querySelector('#apgBackdrop');
    var closeBtn = modal.querySelector('#apgCloseBtn');
    var unmutePill = modal.querySelector('#apgUnmutePill');

    function primeFreezeImg() {
        if (!freezeImg || !cfg.endFrameUrl) return;
        if (!freezeImg.getAttribute('src')) {
            freezeImg.src = cfg.endFrameUrl;
        }
        if (typeof freezeImg.decode === 'function') {
            freezeImg.decode().catch(function () {});
        }
    }

    // ── Idle Pre-Warm from Cloudflare R2 (0ms LCP cost, instant tap-to-play) ──
    function warmMedia() {
        if (state.warmed) return;
        state.warmed = true;
        video.src = cfg.videoUrl;
        try { video.load(); } catch (_) {}
        primeFreezeImg();
    }

    function scheduleWarm() {
        // Respect Save-Data / 2G connections — still warms instantaneously on hover / touchstart / click
        try {
            var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
            if (conn && (conn.saveData || /2g/i.test(conn.effectiveType || ''))) return;
        } catch (_) {}
        var trigger = function () {
            if ('requestIdleCallback' in window) {
                requestIdleCallback(warmMedia, { timeout: 1200 });
            } else {
                setTimeout(warmMedia, 600);
            }
        };
        if (document.readyState === 'complete') {
            setTimeout(trigger, 500);
        } else {
            window.addEventListener('load', function () { setTimeout(trigger, 500); }, { once: true });
        }
    }
    scheduleWarm();

    // ── Smart Catfish Clearance: keeps compact 3D icon clear of #aphimAdCatfish + close button ──
    function syncCatfishClearance() {
        var root = document.documentElement;
        var cat = document.getElementById('aphimAdCatfish');
        var isVisible = false;
        var safeTop = window.innerHeight;

        if (cat && !cat.classList.contains('is-hidden')) {
            var cs = window.getComputedStyle(cat);
            var rect = cat.getBoundingClientRect();
            if (cs.display !== 'none' && cs.visibility !== 'hidden' && rect.height > 10 && rect.top < window.innerHeight) {
                isVisible = true;
                safeTop = rect.top;
                var closeEl = document.getElementById('aphimAdCatfishCloseBtn');
                if (closeEl) {
                    var cRect = closeEl.getBoundingClientRect();
                    if (cRect.height > 0 && cRect.top < safeTop) {
                        safeTop = cRect.top;
                    }
                }
            }
        }

        if (isVisible) {
            var lift = Math.max(0, Math.ceil(window.innerHeight - safeTop));
            var isMob = window.innerWidth < 1024;
            if (isMob) {
                root.style.setProperty('--apg-fab-bottom-mob', (lift + 4) + 'px');
                fab.classList.add('is-above-catfish');
            } else {
                root.style.setProperty('--apg-fab-bottom', Math.max(10, lift + 5) + 'px');
                fab.classList.remove('is-above-catfish');
            }
        } else {
            root.style.removeProperty('--apg-fab-bottom');
            root.style.removeProperty('--apg-fab-bottom-mob');
            fab.classList.remove('is-above-catfish');
        }
    }

    syncCatfishClearance();
    window.addEventListener('resize', syncCatfishClearance, { passive: true });
    window.addEventListener('load', function () {
        syncCatfishClearance();
        setTimeout(syncCatfishClearance, 400);
        setTimeout(syncCatfishClearance, 1400);
    }, { once: true });

    if ('MutationObserver' in window) {
        var catTarget = document.getElementById('aphimAdCatfish');
        if (catTarget) {
            new MutationObserver(syncCatfishClearance).observe(catTarget, { attributes: true, attributeFilter: ['class', 'style'] });
        } else {
            setTimeout(function () {
                var lateCat = document.getElementById('aphimAdCatfish');
                if (lateCat) {
                    new MutationObserver(syncCatfishClearance).observe(lateCat, { attributes: true, attributeFilter: ['class', 'style'] });
                    syncCatfishClearance();
                }
            }, 600);
        }
    }

    fab.addEventListener('pointerenter', warmMedia, { passive: true, once: true });
    fab.addEventListener('touchstart', warmMedia, { passive: true, once: true });

    function clearTimers() {
        if (state.watchTimer) {
            clearInterval(state.watchTimer);
            state.watchTimer = null;
        }
        if (state.hideDelayTimer) {
            clearTimeout(state.hideDelayTimer);
            state.hideDelayTimer = null;
        }
    }

    // ── Transition seamlessly at hideVideoAtSec (8.66s): hide video opacity to reveal pre-decoded end-frame, fade out silently, keep audio rolling! ──
    function switchToAudioOnly() {
        if (state.mode !== 'video') return;
        state.mode = 'audio';
        clearTimers();

        video.classList.add('is-hidden-tail');
        modal.classList.add('is-closing');
        modal.classList.remove('is-open');

        state.hideDelayTimer = setTimeout(function () {
            if (state.mode === 'audio') {
                modal.classList.remove('is-closing');
                modal.classList.add('is-audio-parked');
            }
        }, 260);
    }

    // ── Full Stop & Reset (zero repaint/flash even when exiting .is-audio-parked at ~22.08s!) ──
    function stopAll() {
        clearTimers();
        var wasParked = modal.classList.contains('is-audio-parked');
        state.mode = 'idle';
        if (wasParked) {
            modal.style.transition = 'none';
            backdrop.style.transition = 'none';
        }
        modal.classList.remove('is-open', 'is-closing', 'is-audio-parked');
        video.classList.remove('is-hidden-tail');
        unmutePill.classList.remove('show');
        try {
            video.pause();
            video.currentTime = 0;
        } catch (_) {}
        if (wasParked) {
            void modal.offsetWidth;
            modal.style.transition = '';
            backdrop.style.transition = '';
        }
    }

    function checkCutoff() {
        if (state.mode !== 'video') return;
        var t = Number(video.currentTime || 0);
        if (t >= cfg.hideVideoAtSec) {
            switchToAudioOnly();
        }
    }

    function startGreeting() {
        warmMedia();
        primeFreezeImg();
        clearTimers();
        state.mode = 'video';
        state.muted = false;
        unmutePill.classList.remove('show');
        video.classList.remove('is-hidden-tail');

        modal.classList.remove('is-closing', 'is-audio-parked');
        modal.classList.add('is-open');

        try {
            video.pause();
            video.currentTime = 0;
            video.muted = false;
        } catch (_) {}

        var playPromise = video.play();
        if (playPromise && typeof playPromise.then === 'function') {
            playPromise.catch(function () {
                try {
                    video.muted = true;
                    state.muted = true;
                    unmutePill.classList.add('show');
                    video.play().catch(function () {});
                } catch (_) {}
            });
        }

        // Fast 30ms watcher ONLY while modal visual is open (guarantees exact frame stop at 8.66s before black cut at 8.74s)
        state.watchTimer = setInterval(checkCutoff, 30);
    }

    // ── Event Wiring ──
    fab.addEventListener('click', startGreeting);

    closeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        stopAll();
    });

    unmutePill.addEventListener('click', function (e) {
        e.stopPropagation();
        state.muted = false;
        video.muted = false;
        unmutePill.classList.remove('show');
    });

    backdrop.addEventListener('click', function () {
        stopAll();
    });

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && (state.mode === 'video' || state.mode === 'audio')) {
            stopAll();
        }
    });

    video.addEventListener('timeupdate', checkCutoff);
    video.addEventListener('ended', stopAll);
    window.addEventListener('pagehide', stopAll);
})();

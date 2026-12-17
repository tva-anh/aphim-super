/**
 * APhim Super — Flagship Liquid-Glass Toast & Notification System
 * Unified global renderer styled by /css/toast-system.css (Dark & Light Mode).
 */
(function () {
    'use strict';

    const MAX_VISIBLE = 3;
    const LEAVE_MS = 280;

    const KNOWN_TYPES = new Set([
        'info', 'success', 'warning', 'warn', 'error', 'danger', 'fail', 'failed',
        'promo', 'coin', 'xu', 'balance', 'coin_change',
        'tv_app', 'app_update', 'vip', 'promotion', 'reward', 'levelup', 'gift',
        'default', 'ok', 'done', 'notice', 'notification', 'system', 'announcement'
    ]);

    const DEFAULT_KICKERS = {
        info: 'THÔNG BÁO',
        promo: 'CẬP NHẬT MỚI',
        success: 'THÀNH CÔNG',
        warning: 'LƯU Ý',
        error: 'LỖI',
        coin: 'BIẾN ĐỘNG XU'
    };

    // Crisp minimal 15x15 Lucide-style SVGs matching every semantic type
    const ICONS = {
        info: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
        promo: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/></svg>',
        success: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
        warning: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
        error: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>',
        coin: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v10"/><path d="M14.8 9.2A2.5 2.5 0 0 0 12 8c-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.9 2.5 2-1 2-2.5 2a2.6 2.6 0 0 1-2.8-1.3"/></svg>'
    };

    const CLOSE_ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

    function isKnownType(val) {
        return typeof val === 'string' && KNOWN_TYPES.has(val.trim().toLowerCase());
    }

    function normalizeType(rawType) {
        const key = String(rawType || 'info').trim().toLowerCase();
        if (key === 'success' || key === 'ok' || key === 'done') return 'success';
        if (key === 'error' || key === 'danger' || key === 'fail' || key === 'failed') return 'error';
        if (key === 'warning' || key === 'warn') return 'warning';
        if (key === 'coin' || key === 'xu' || key === 'balance' || key === 'coin_change') return 'coin';
        if (
            key === 'promo' || key === 'tv_app' || key === 'app_update' ||
            key === 'vip' || key === 'promotion' || key === 'reward' ||
            key === 'levelup' || key === 'gift'
        ) {
            return 'promo';
        }
        return 'info';
    }

    function stripLeadingEmoji(str) {
        const raw = String(str || '').trim();
        if (!raw) return '';
        const cleaned = raw
            .replace(/^(?:[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{FE00}-\u{FE0F}\u{200D}]+[\s]*)+/gu, '')
            .trim();
        return cleaned || raw;
    }

    function getToastContainer() {
        let container = document.getElementById('ap-toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'ap-toast-container';
            container.className = 'ap-toast-container';
            container.setAttribute('role', 'region');
            container.setAttribute('aria-label', 'Thông báo');
            container.setAttribute('aria-live', 'polite');
            if (document.body) {
                document.body.appendChild(container);
            } else {
                document.addEventListener('DOMContentLoaded', function () {
                    if (!container.parentElement && document.body) {
                        document.body.appendChild(container);
                    }
                }, { once: true });
            }
        }
        return container;
    }

    function parseToastArgs(arg1, arg2, arg3, arg4, defaultType, defaultDuration) {
        const opts = {
            msg: '',
            title: undefined,
            type: defaultType,
            duration: defaultDuration,
            onClick: null,
            html: false,
            coinDiff: undefined,
            className: '',
            persistent: false
        };

        if (arg1 && typeof arg1 === 'object') {
            opts.msg = arg1.message !== undefined ? arg1.message : (arg1.msg || '');
            opts.title = arg1.title;
            if (arg1.type !== undefined) opts.type = arg1.type;
            if (typeof arg1.duration === 'number') opts.duration = arg1.duration;
            if (typeof arg1.onClick === 'function') opts.onClick = arg1.onClick;
            if (arg1.html === true) opts.html = true;
            if (arg1.coinDiff !== undefined) opts.coinDiff = arg1.coinDiff;
            if (arg1.className) opts.className = String(arg1.className);
            if (arg1.persistent === true) opts.persistent = true;
            return opts;
        }

        if (arg2 && typeof arg2 === 'object') {
            opts.msg = arg1;
            opts.title = arg2.title;
            if (arg2.type !== undefined) opts.type = arg2.type;
            if (typeof arg2.duration === 'number') opts.duration = arg2.duration;
            if (typeof arg2.onClick === 'function') opts.onClick = arg2.onClick;
            if (arg2.html === true) opts.html = true;
            if (arg2.coinDiff !== undefined) opts.coinDiff = arg2.coinDiff;
            if (arg2.className) opts.className = String(arg2.className);
            if (arg2.persistent === true) opts.persistent = true;
            return opts;
        }

        // Signature: showToast(title, msg, type, duration)
        if (typeof arg2 === 'string' && arg2.trim() && !isKnownType(arg2)) {
            opts.title = arg1;
            opts.msg = arg2;
            if (arg3 && typeof arg3 === 'object') {
                if (arg3.type !== undefined) opts.type = arg3.type;
                if (typeof arg3.duration === 'number') opts.duration = arg3.duration;
                if (typeof arg3.onClick === 'function') opts.onClick = arg3.onClick;
                if (arg3.html === true) opts.html = true;
                if (arg3.coinDiff !== undefined) opts.coinDiff = arg3.coinDiff;
                if (arg3.className) opts.className = String(arg3.className);
                if (arg3.persistent === true) opts.persistent = true;
            } else {
                if (typeof arg3 === 'string' && arg3.trim()) opts.type = arg3;
                else if (typeof arg3 === 'number') opts.duration = arg3;
                if (typeof arg4 === 'number') opts.duration = arg4;
            }
            return opts;
        }

        // Standard signature: showToast(msg, type, duration)
        opts.msg = arg1;
        if (typeof arg2 === 'string' && arg2.trim()) {
            opts.type = arg2;
        } else if (typeof arg2 === 'number') {
            opts.duration = arg2;
        }
        if (typeof arg3 === 'number') {
            opts.duration = arg3;
        } else if (arg3 && typeof arg3 === 'object') {
            if (typeof arg3.duration === 'number') opts.duration = arg3.duration;
            if (arg3.title !== undefined) opts.title = arg3.title;
            if (typeof arg3.onClick === 'function') opts.onClick = arg3.onClick;
            if (arg3.html === true) opts.html = true;
            if (arg3.coinDiff !== undefined) opts.coinDiff = arg3.coinDiff;
            if (arg3.className) opts.className = String(arg3.className);
            if (arg3.persistent === true) opts.persistent = true;
        }
        return opts;
    }

    function renderToast(opts) {
        const rawMsg = opts.msg == null ? '' : String(opts.msg).trim();
        if (!rawMsg) return null;

        const container = getToastContainer();
        if (!container) return null;

        const type = normalizeType(opts.type);
        const duration = opts.persistent
            ? 0
            : (typeof opts.duration === 'number' && Number.isFinite(opts.duration) && opts.duration >= 0
                ? opts.duration
                : 3600);

        const cleanMsg = opts.html ? rawMsg : stripLeadingEmoji(rawMsg);

        // Evict oldest active toasts beyond stacking limit
        const activeCards = Array.from(container.querySelectorAll('.ap-toast-card:not(.is-leaving)'));
        while (activeCards.length >= MAX_VISIBLE) {
            const oldest = activeCards.shift();
            if (oldest && typeof oldest._dismiss === 'function') {
                oldest._dismiss();
            } else if (oldest && oldest.parentElement) {
                oldest.remove();
            }
        }

        const toast = document.createElement('div');
        const extraClass = opts.className ? ` ${opts.className.trim()}` : '';
        const clickableClass = typeof opts.onClick === 'function' ? ' is-clickable' : '';
        toast.className = `ap-toast-card ap-toast--${type} ap-toast-${type}${clickableClass}${extraClass}`;
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        if (duration > 0) {
            toast.style.setProperty('--ap-toast-duration', `${duration}ms`);
        }

        // Semantic icon orb (15x15 Lucide SVG)
        const iconWrap = document.createElement('div');
        iconWrap.className = 'ap-toast-icon';
        iconWrap.setAttribute('aria-hidden', 'true');
        iconWrap.innerHTML = ICONS[type] || ICONS.info;
        toast.appendChild(iconWrap);

        // Body (optional compact kicker + message)
        const bodyEl = document.createElement('div');
        bodyEl.className = 'ap-toast-body';

        let kickerText = '';
        if (opts.title !== false && opts.title !== '') {
            if (typeof opts.title === 'string' && opts.title.trim()) {
                const cleanedTitle = stripLeadingEmoji(opts.title);
                kickerText = cleanedTitle && cleanedTitle !== cleanMsg
                    ? cleanedTitle
                    : (DEFAULT_KICKERS[type] || DEFAULT_KICKERS.info);
            } else {
                kickerText = DEFAULT_KICKERS[type] || DEFAULT_KICKERS.info;
            }
        }

        if (kickerText) {
            const kickerEl = document.createElement('div');
            kickerEl.className = 'ap-toast-kicker';
            kickerEl.textContent = kickerText;
            bodyEl.appendChild(kickerEl);
        }

        const msgEl = document.createElement('div');
        msgEl.className = 'ap-toast-msg';
        if (opts.html) {
            msgEl.innerHTML = cleanMsg;
            toast.title = (msgEl.textContent || '').replace(/\s+/g, ' ').trim();
        } else {
            msgEl.textContent = cleanMsg;
            toast.title = cleanMsg;
        }
        bodyEl.appendChild(msgEl);
        toast.appendChild(bodyEl);

        // Optional coin delta pill
        if (opts.coinDiff !== undefined && opts.coinDiff !== null && !Number.isNaN(Number(opts.coinDiff))) {
            const diffNum = Number(opts.coinDiff);
            const isPlus = diffNum >= 0;
            const coinEl = document.createElement('div');
            coinEl.className = `ap-toast-coin ${isPlus ? 'is-plus' : 'is-minus'}`;
            const formatted = `${isPlus ? '+' : ''}${diffNum.toLocaleString('vi-VN')} `;
            coinEl.textContent = formatted;
            const unitSpan = document.createElement('span');
            unitSpan.textContent = 'XU';
            coinEl.appendChild(unitSpan);
            toast.appendChild(coinEl);
        }

        // Crisp close button
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'ap-toast-close';
        closeBtn.setAttribute('aria-label', 'Đóng thông báo');
        closeBtn.innerHTML = CLOSE_ICON;
        toast.appendChild(closeBtn);

        // Whisper-thin 2px bottom progress bar
        if (duration > 0) {
            const progressWrap = document.createElement('div');
            progressWrap.className = 'ap-toast-progress';
            const progressBar = document.createElement('span');
            progressBar.className = 'ap-toast-progress-bar';
            progressWrap.appendChild(progressBar);
            toast.appendChild(progressWrap);
        }

        // Lifecycle with hover-pause auto-dismiss
        let remaining = duration;
        let startedAt = Date.now();
        let timerId = null;
        let dismissed = false;

        function dismiss() {
            if (dismissed) return;
            dismissed = true;
            if (timerId) {
                clearTimeout(timerId);
                timerId = null;
            }
            toast.classList.remove('is-visible');
            toast.classList.add('is-leaving');
            setTimeout(function () {
                if (toast.parentElement) toast.remove();
            }, LEAVE_MS);
        }

        function startTimer() {
            if (dismissed || remaining <= 0) return;
            startedAt = Date.now();
            timerId = setTimeout(dismiss, remaining);
        }

        function pauseTimer() {
            if (dismissed || !timerId) return;
            clearTimeout(timerId);
            timerId = null;
            const elapsed = Date.now() - startedAt;
            remaining = Math.max(400, remaining - elapsed);
        }

        toast._dismiss = dismiss;
        toast.dismiss = dismiss;

        if (duration > 0) {
            toast.addEventListener('mouseenter', pauseTimer);
            toast.addEventListener('mouseleave', startTimer);
        }

        closeBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            dismiss();
        });

        if (typeof opts.onClick === 'function') {
            toast.addEventListener('click', function (e) {
                if (e.target && e.target.closest && e.target.closest('.ap-toast-close')) return;
                try { opts.onClick(e); } catch (_) {}
                dismiss();
            });
        }

        container.appendChild(toast);

        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                if (!dismissed) toast.classList.add('is-visible');
            });
        });

        if (duration > 0) startTimer();
        return toast;
    }

    window.showToast = function (arg1, arg2, arg3, arg4) {
        const opts = parseToastArgs(arg1, arg2, arg3, arg4, 'success', 3600);
        return renderToast(opts);
    };

    window.showMessage = function (arg1, arg2, arg3, arg4) {
        const opts = parseToastArgs(arg1, arg2, arg3, arg4, 'info', 4000);
        return renderToast(opts);
    };

    window.showCoinChange = function (amount, reason) {
        const num = Number(amount);
        const safeAmount = Number.isFinite(num) ? num : 0;
        return renderToast({
            msg: reason || 'Giao dịch thành công',
            title: 'Biến động Xu',
            type: 'coin',
            duration: 5200,
            coinDiff: safeAmount,
            html: false,
            onClick: null,
            className: '',
            persistent: false
        });
    };

    if (typeof window.showNotification !== 'function') {
        window.showNotification = window.showMessage;
    }

    window.APToast = {
        show: window.showToast,
        message: window.showMessage,
        coin: window.showCoinChange,
        icons: ICONS,
        closeIcon: CLOSE_ICON,
        normalizeType: normalizeType,
        stripLeadingEmoji: stripLeadingEmoji
    };

    // Kiểm tra thông báo điều hướng hệ thống (Chặn DMCA / Ẩn khỏi website)
    try {
        const urlParams = new URLSearchParams(window.location.search);
        const notice = urlParams.get('notice');
        const slug = urlParams.get('slug') || '';
        if (notice === 'dmca') {
            setTimeout(function () {
                window.showToast(`Phim "${slug || 'này'}" tạm thời dừng phát do khiếu nại bản quyền DMCA!`, 'error', 6500);
            }, 600);
        } else if (notice === 'hidden') {
            setTimeout(function () {
                window.showToast(`Phim "${slug || 'này'}" hiện tạm ẩn khỏi website!`, 'warning', 5500);
            }, 600);
        }
    } catch (_) {}
})();

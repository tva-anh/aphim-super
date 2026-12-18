/**
 * A PHIM - Auth Modal (Login / Register / Forgot Password)
 * Ultra-Fast Apple Glassmorphic Modal with GPU-Accelerated 120fps Sliding Segmented Tabs
 * - 0ms Instant response on pointerdown/click
 * - Single GPU compositing layer (Zero double-blur jank)
 * - Pure Declarative CSS Mode Switching
 */
(function () {
    'use strict';

    const _currentPage = window.location.pathname.replace(/.*\//, '');
    const _isAuthPage  = _currentPage === 'login.html' || _currentPage === 'register.html';

    let _cachedEmail = '';
    let currentAuthMode = 'login';
    let _prevFocusEl = null;

    function loadSavedCredentials() {
        try {
            _cachedEmail = localStorage.getItem('ap_saved_login_email') || localStorage.getItem('cinestream_last_email') || '';
            // Clear any legacy plaintext saved password for security
            if (localStorage.getItem('ap_saved_login_pass')) {
                localStorage.removeItem('ap_saved_login_pass');
            }
        } catch (e) {
            _cachedEmail = '';
        }
    }

    function isMobileTouchEnv() {
        try {
            if (window.innerWidth <= 768) return true;
            if (window.matchMedia && (window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(hover: none)').matches)) return true;
        } catch (e) {}
        return false;
    }

    function focusFirstAuthField(backdrop, mode) {
        if (!backdrop || isMobileTouchEnv()) return;
        requestAnimationFrame(() => {
            const nameInput = backdrop.querySelector('#ap-field-name');
            const emailInput = backdrop.querySelector('#ap-field-email');
            const passInput = backdrop.querySelector('#ap-field-password');
            let target = null;
            if (mode === 'register') {
                target = nameInput;
            } else if (mode === 'forgot') {
                target = emailInput;
            } else {
                target = (emailInput && emailInput.value && passInput) ? passInput : emailInput;
            }
            if (target && typeof target.focus === 'function') {
                try { target.focus({ preventScroll: true }); } catch (err) {}
            }
        });
    }

    function getSpinnerHtml(label) {
        return `<span class="ap-btn-spinner-wrap"><svg class="ap-btn-spinner" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 2a10 10 0 0 1 10 10"/></svg><span>${label}</span></span>`;
    }

    // Inject High-Performance Styles
    function injectStyles() {
        if (document.getElementById('ap-auth-modal-css')) return;
        const s = document.createElement('style');
        s.id = 'ap-auth-modal-css';
        s.textContent = `
        /* ── Backdrop (High Performance Solid Dim, Unified Z-Index, Zero nested blur jank) ── */
        #ap-auth-backdrop {
            position: fixed; inset: 0; z-index: var(--z-modal, 20000);
            background: rgba(5, 7, 14, 0.72);
            display: flex; align-items: center; justify-content: center;
            padding: 16px;
            animation: ap-modal-fadein 180ms cubic-bezier(0.16, 1, 0.3, 1);
            transition: opacity 160ms cubic-bezier(0.16, 1, 0.3, 1);
            box-sizing: border-box;
            overscroll-behavior: contain;
            scrollbar-width: none;
            -ms-overflow-style: none;
        }
        #ap-auth-backdrop::-webkit-scrollbar {
            display: none;
            width: 0;
            height: 0;
        }
        @keyframes ap-modal-fadein {
            from { opacity: 0; } to { opacity: 1; }
        }
        @keyframes ap-btn-spin {
            to { transform: rotate(360deg); }
        }
        .ap-btn-spinner-wrap {
            display: inline-flex; align-items: center; justify-content: center; gap: 8px;
        }
        .ap-btn-spinner {
            animation: ap-btn-spin 0.7s linear infinite;
            flex-shrink: 0;
        }

        /* ── Modal Card (Single Lightweight Desktop Blur / Solid Mobile — Pure GPU Transform) ── */
        #ap-auth-modal {
            width: 100%; max-width: 860px;
            background: rgba(18, 22, 34, 0.96) !important;
            backdrop-filter: blur(8px) saturate(140%) !important;
            -webkit-backdrop-filter: blur(8px) saturate(140%) !important;
            border-radius: 24px;
            overflow: hidden;
            display: flex;
            box-shadow: 0 25px 80px rgba(0, 0, 0, 0.72), 0 0 30px rgba(252, 213, 118, 0.1) !important;
            animation: ap-modal-slidein 200ms cubic-bezier(0.16, 1, 0.3, 1);
            transition: transform 160ms cubic-bezier(0.16, 1, 0.3, 1), opacity 160ms ease;
            position: relative;
            border: 1px solid rgba(255, 255, 255, 0.12) !important;
            box-sizing: border-box;
            transform: translate3d(0, 0, 0);
            backface-visibility: hidden;
            contain: layout style;
        }
        #ap-auth-modal::before {
            content: '';
            position: absolute;
            inset: 0;
            border-radius: 24px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18);
            pointer-events: none;
            z-index: 25;
        }
        @keyframes ap-modal-slidein {
            from { transform: translate3d(0, 14px, 0) scale(0.97); opacity: 0; }
            to   { transform: translate3d(0, 0, 0) scale(1); opacity: 1; }
        }

        /* Fixed Identical Dimensions across ALL modes on Desktop (0px jump, zero filler boxes) */
        @media (min-width: 641px) {
            #ap-auth-modal {
                width: 880px !important;
                height: 592px !important;
                max-width: 94vw !important;
                max-height: 92dvh !important;
            }
            .ap-auth-left {
                width: 380px !important;
                height: 100% !important;
            }
            .ap-auth-right {
                height: 100% !important;
                padding: 28px 36px 26px 36px !important;
                justify-content: flex-start !important;
            }
            #ap-auth-modal[data-mode="login"] .ap-auth-field,
            #ap-auth-modal[data-mode="forgot"] .ap-auth-field {
                margin-bottom: 14px !important;
            }
            #ap-auth-modal[data-mode="login"] .ap-forgot-wrap {
                margin-top: 4px !important;
                margin-bottom: 18px !important;
            }
            #ap-auth-modal[data-mode="register"] .ap-auth-field {
                margin-bottom: 10px !important;
            }
            #ap-auth-modal[data-mode="register"] .ap-reg-identity-box {
                padding: 8px 10px !important;
                gap: 6px !important;
                margin-bottom: 10px !important;
            }
            #ap-auth-modal[data-mode="register"] .ap-auth-input {
                padding: 11px 15px !important;
            }
            .ap-reg-expand-btn { display: none !important; }
            .ap-reg-identity-extra { display: flex !important; }
        }

        /* ── Desktop Left Panel (Poster Column) ── */
        .ap-auth-left {
            width: 380px; flex-shrink: 0;
            background: linear-gradient(to bottom, rgba(15, 18, 30, 0.05) 0%, rgba(15, 18, 30, 0.25) 45%, rgba(15, 18, 30, 0.72) 100%),
                        url('/images/auth-poster-doraemon.jpg') center / cover no-repeat;
            display: flex; flex-direction: column;
            justify-content: flex-end; align-items: center;
            padding: 36px 28px 44px 28px;
            box-sizing: border-box;
            position: relative;
            contain: paint;
        }
        @media (max-width: 640px) {
            .ap-auth-left { display: none !important; }
            #ap-auth-backdrop {
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: flex-start;
                overflow-y: auto;
                -webkit-overflow-scrolling: touch;
                padding: max(clamp(84px, 18dvh, 170px), env(safe-area-inset-top, 0px)) 14px max(28px, env(safe-area-inset-bottom, 0px)) 14px;
            }
            #ap-auth-modal {
                width: min(430px, 100%) !important;
                max-width: 100% !important;
                min-height: auto !important;
                height: auto !important;
                max-height: none !important;
                flex-shrink: 0;
                margin: 0 !important;
                border-radius: 24px !important;
                background: #141826 !important;
                backdrop-filter: none !important;
                -webkit-backdrop-filter: none !important;
            }
            .ap-auth-right {
                width: 100% !important;
                min-width: 0 !important;
                max-width: 100% !important;
                min-height: auto !important;
                height: auto !important;
                max-height: none !important;
                overflow: visible !important;
                padding: 22px 20px 24px 20px !important;
                justify-content: flex-start !important;
            }
            .ap-reg-identity-extra {
                display: none !important;
                flex-direction: column;
                gap: 7px;
                margin-top: 2px;
            }
            .ap-reg-identity-box.is-expanded .ap-reg-identity-extra {
                display: flex !important;
            }
            .ap-reg-id-subnote {
                display: none !important;
            }
            .ap-auth-head-row {
                gap: 10px !important;
                margin-bottom: 16px !important;
            }
            .ap-auth-close {
                width: 38px !important;
                height: 38px !important;
                font-size: 20px !important;
            }
            .ap-auth-tab-btn {
                font-size: 15px !important;
                padding: 10px 0 !important;
            }
            .ap-auth-subtitle {
                font-size: 14px !important;
                margin: 0 0 16px !important;
            }
            .ap-auth-field {
                margin-bottom: 13px !important;
            }
            .ap-forgot-wrap {
                margin-top: 2px !important;
                margin-bottom: 18px !important;
            }
            #ap-field-remember-label,
            .ap-forgot-link {
                font-size: 13.5px !important;
            }
            .ap-auth-submit-btn {
                padding: 14px !important;
                border-radius: 14px !important;
                font-size: 16px !important;
                min-height: 50px;
            }
            .ap-reg-identity-box {
                padding: 10px 12px !important;
                gap: 7px !important;
                border-radius: 14px !important;
                margin-bottom: 13px !important;
            }
            #ap-reg-avatar-preview {
                width: 34px !important;
                height: 34px !important;
            }
            .ap-reg-gender-btn {
                height: 32px !important;
                font-size: 12.5px !important;
            }
            .ap-reg-icon-btn {
                height: 30px !important;
                min-width: 32px !important;
            }
            .ap-auth-close::after,
            .ap-pwd-toggle-btn::after {
                content: '';
                position: absolute;
                inset: -6px;
            }
        }

        .ap-auth-brand-logo {
            position: absolute; top: 16px; left: 18px;
            display: flex; align-items: center; z-index: 2;
        }
        .ap-auth-brand-logo img {
            height: 40px; width: auto; max-width: 200px; object-fit: contain;
            filter: drop-shadow(0 3px 10px rgba(0, 0, 0, 0.75));
        }

        .ap-auth-poster-text {
            width: 100%;
            display: flex; flex-direction: column;
            align-items: center; justify-content: center;
            text-align: center;
            z-index: 2;
            padding: 0 8px;
            box-sizing: border-box;
            min-height: 120px;
        }
        .ap-auth-poster-title {
            font-family: inherit;
            font-size: 24px; font-weight: 700; color: #ffffff !important;
            line-height: 1.35; margin: 0 0 12px 0;
            letter-spacing: 0.6px;
            text-transform: uppercase;
            text-align: center;
            font-style: normal;
            text-shadow: 0 2px 10px rgba(0, 0, 0, 0.6);
        }
        .ap-auth-poster-sub {
            font-family: inherit;
            font-size: 14px; color: rgba(255, 255, 255, 0.92) !important;
            margin: 0; font-weight: 400; line-height: 1.45;
            text-align: center;
            max-width: 290px;
            font-style: normal;
            text-shadow: 0 1px 6px rgba(0, 0, 0, 0.5);
        }

        /* ── Right Panel (Form Area) ── */
        .ap-auth-right {
            flex: 1; min-width: 0; padding: 28px 30px 24px 30px;
            display: flex; flex-direction: column;
            justify-content: flex-start !important;
            position: relative;
            overflow-y: auto;
            scrollbar-width: none;
            -ms-overflow-style: none;
            box-sizing: border-box;
            isolation: isolate;
            transform: translateZ(0);
            contain: paint;
        }
        .ap-auth-right::-webkit-scrollbar {
            display: none;
            width: 0;
            height: 0;
        }
        #ap-auth-form {
            display: flex;
            flex-direction: column;
            flex: 1;
            width: 100%;
            min-width: 0;
            max-width: 100%;
            box-sizing: border-box;
        }
        #ap-field-identity-wrap {
            width: 100%;
            min-width: 0;
            max-width: 100%;
            box-sizing: border-box;
        }
        .ap-reg-identity-extra {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .ap-reg-head-actions {
            display: flex;
            align-items: center;
            gap: 5px;
            flex-shrink: 0;
        }
        .ap-reg-expand-btn {
            padding: 0 8px !important;
            gap: 3px;
            font-size: 11px !important;
            font-weight: 700 !important;
        }
        .ap-reg-expand-btn svg {
            transition: transform 0.16s ease;
        }
        .ap-reg-identity-box.is-expanded .ap-reg-expand-btn svg {
            transform: rotate(180deg);
        }

        /* Top Header Row: Segmented Tabs + Close Button aligned cleanly on one row */
        .ap-auth-head-row {
            display: flex;
            align-items: center;
            gap: 10px;
            margin-bottom: 14px;
            flex-shrink: 0;
            width: 100%;
            box-sizing: border-box;
        }

        /* Close Button X */
        .ap-auth-close {
            position: relative;
            flex-shrink: 0;
            width: 36px; height: 36px; border-radius: 50%;
            background: rgba(255, 255, 255, 0.12); border: 1px solid rgba(255, 255, 255, 0.18);
            color: rgba(255, 255, 255, 0.85); cursor: pointer;
            display: flex; align-items: center; justify-content: center;
            font-size: 19px; line-height: 1;
            transition: background 0.12s, color 0.12s, transform 0.12s;
            z-index: 10; outline: none !important;
            touch-action: manipulation;
            -webkit-tap-highlight-color: transparent;
        }
        .ap-auth-close:hover {
            background: rgba(255, 255, 255, 0.25); color: #ffffff;
            transform: rotate(90deg);
        }

        /* ── Segmented Sliding Pill Tabs (Apple-Grade 120fps Smooth Transition) ── */
        .ap-auth-tabs-wrap {
            position: relative;
            display: grid;
            grid-template-columns: 1fr 1fr;
            background: rgba(0, 0, 0, 0.35);
            border-radius: 9999px;
            padding: 3px;
            margin-bottom: 0;
            border: 1px solid rgba(255, 255, 255, 0.1);
            flex: 1;
            min-width: 0;
            box-sizing: border-box;
            isolation: isolate;
        }

        /* Pure Hardware Accelerated Sliding Pill */
        .ap-tab-slider-pill {
            position: absolute;
            top: 3px;
            bottom: 3px;
            left: 3px;
            width: calc(50% - 3px);
            background: rgba(255, 255, 255, 0.24);
            border-radius: 9999px;
            box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35), inset 0 1px 1px rgba(255, 255, 255, 0.3);
            transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
            pointer-events: none;
            z-index: 1;
            transform: translate3d(0, 0, 0);
            will-change: transform;
        }

        #ap-auth-modal[data-mode="register"] .ap-tab-slider-pill {
            transform: translate3d(100%, 0, 0);
        }
        #ap-auth-modal[data-mode="forgot"] .ap-tab-slider-pill {
            opacity: 0;
        }

        .ap-auth-tab-btn {
            position: relative;
            z-index: 2;
            background: transparent !important;
            border: none !important;
            color: rgba(255, 255, 255, 0.65);
            font-size: 14px;
            font-weight: 500;
            padding: 9px 0;
            cursor: pointer;
            text-align: center;
            border-radius: 9999px;
            transition: color 0.12s ease, font-weight 0.12s ease;
            user-select: none;
            outline: none;
            font-family: inherit;
            touch-action: manipulation;
            -webkit-tap-highlight-color: transparent;
        }
        .ap-auth-tab-btn:hover {
            color: #ffffff;
        }

        #ap-auth-modal[data-mode="login"] .ap-auth-tab-btn.tab-login {
            color: #ffffff !important;
            font-weight: 700 !important;
        }
        #ap-auth-modal[data-mode="register"] .ap-auth-tab-btn.tab-register {
            color: #ffffff !important;
            font-weight: 700 !important;
        }

        .ap-auth-subtitle {
            font-size: 13.5px; color: #d1d5db;
            margin: 0 0 14px; text-align: left;
            line-height: 1.4;
            min-height: 20px;
        }
        .ap-gold-link {
            color: #fcd576 !important; font-weight: 700;
            cursor: pointer; text-decoration: none;
            transition: color 0.12s ease;
            background: none; border: none; padding: 0; font-family: inherit; font-size: inherit;
            display: inline;
            touch-action: manipulation;
        }
        .ap-gold-link:hover {
            color: #ffe18d !important;
            text-decoration: underline;
        }

        /* ── Form Inputs (Ultra-Fast GPU Typing, 0ms Lag) ── */
        .ap-auth-field {
            margin-bottom: 12px; position: relative;
            contain: layout style;
        }
        .ap-auth-input {
            width: 100%; box-sizing: border-box;
            background: rgba(0, 0, 0, 0.32);
            border: 1px solid rgba(255, 255, 255, 0.14);
            border-radius: 14px; padding: 12px 16px;
            color: #ffffff; font-size: 15px; font-family: inherit;
            outline: none !important;
            outline-offset: 0 !important;
            caret-color: #fcd576;
            -webkit-appearance: none;
            appearance: none;
            transition: border-color 0.12s ease, box-shadow 0.12s ease, background-color 0.12s ease;
        }
        #ap-field-password,
        #ap-field-confirm {
            padding-right: 44px !important;
        }
        #ap-auth-modal .ap-auth-input:focus,
        #ap-auth-modal .ap-auth-input:focus-visible,
        #ap-auth-modal input:not([type="checkbox"]):focus,
        #ap-auth-modal input:not([type="checkbox"]):focus-visible {
            outline: none !important;
            outline-offset: 0 !important;
            border-color: #fcd576;
            background: rgba(0, 0, 0, 0.45);
            box-shadow: 0 0 0 3px rgba(252, 213, 118, 0.16);
        }
        #ap-auth-modal button:focus-visible {
            outline: none !important;
            outline-offset: 0 !important;
        }
        .ap-auth-input::placeholder {
            color: rgba(255, 255, 255, 0.45);
            font-size: 14px;
        }

        /* Password Eye Icon Button */
        .ap-pwd-toggle-btn {
            position: absolute; right: 14px; top: 50%;
            transform: translateY(-50%);
            background: none; border: none;
            color: rgba(255, 255, 255, 0.5);
            cursor: pointer; padding: 4px;
            display: flex; align-items: center; justify-content: center;
            transition: color 0.12s ease; outline: none;
            touch-action: manipulation;
        }
        .ap-pwd-toggle-btn:hover { color: #fcd576; }

        /* "Quên mật khẩu?" & Remember me */
        .ap-forgot-wrap {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-top: 2px;
            margin-bottom: 14px;
        }
        #ap-field-remember-label {
            display: inline-flex !important;
            align-items: center !important;
            gap: 8px !important;
            font-size: 13px !important;
            color: rgba(255, 255, 255, 0.8) !important;
            cursor: pointer !important;
            user-select: none !important;
            margin: 0 !important;
            padding: 2px 0 !important;
            touch-action: manipulation;
        }
        #ap-field-remember {
            appearance: auto !important;
            -webkit-appearance: checkbox !important;
            width: 16px !important;
            height: 16px !important;
            accent-color: #fcd576 !important;
            cursor: pointer !important;
            margin: 0 !important;
        }
        .ap-forgot-link {
            font-size: 13px; color: #9ca3af;
            cursor: pointer; text-decoration: none;
            transition: color 0.12s ease; font-weight: 500;
            background: none; border: none; padding: 0; font-family: inherit;
            touch-action: manipulation;
        }
        .ap-forgot-link:hover { color: #fcd576; }

        /* ── Submit Button ── */
        .ap-auth-submit-btn {
            width: 100%; padding: 13px;
            background: linear-gradient(135deg, #fff3b0 0%, #fcd576 45%, #f59e0b 100%);
            color: #0d0f1a; font-size: 15px; font-weight: 800;
            border: 1.5px solid rgba(255, 248, 210, 0.85);
            border-radius: 14px; cursor: pointer;
            transition: transform 0.12s ease, background 0.12s ease, box-shadow 0.12s ease;
            margin-top: 4px; letter-spacing: 0.02em;
            box-shadow: 0 8px 22px rgba(252, 213, 118, 0.35), 0 2px 6px rgba(0, 0, 0, 0.4);
            text-shadow: 0 1px 0 rgba(255, 255, 255, 0.4);
            outline: none;
            touch-action: manipulation;
        }
        .ap-auth-submit-btn:hover {
            background: linear-gradient(135deg, #ffffff 0%, #ffe18d 45%, #e69d05 100%);
            transform: translateY(-1px);
            box-shadow: 0 12px 28px rgba(252, 213, 118, 0.5), 0 4px 10px rgba(0, 0, 0, 0.5);
        }
        .ap-auth-submit-btn:active {
            transform: translateY(1px);
        }
        .ap-auth-submit-btn:disabled {
            opacity: 0.5; cursor: not-allowed; transform: none; box-shadow: none;
        }

        /* ── Structured Alert Banner (WCAG AAA Contrast in Dark + Warm-Cream Light Mode) ── */
        @keyframes ap-msg-enter {
            from { opacity: 0; transform: translate3d(0, -4px, 0); }
            to   { opacity: 1; transform: translate3d(0, 0, 0); }
        }
        .ap-auth-msg {
            display: none;
            width: 100%;
            box-sizing: border-box;
            padding: 11px 13px;
            border-radius: 13px;
            margin-bottom: 12px;
            font-size: 13px;
            line-height: 1.45;
            font-weight: 500;
            text-align: left;
            animation: ap-msg-enter 0.16s cubic-bezier(0.16, 1, 0.3, 1);
            word-break: break-word;
            overflow-wrap: anywhere;
        }
        .ap-auth-msg.error,
        .ap-auth-msg.success {
            display: flex;
            align-items: flex-start;
            gap: 10px;
        }
        .ap-auth-msg-icon {
            width: 28px;
            height: 28px;
            border-radius: 9px;
            flex-shrink: 0;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            margin-top: 1px;
        }
        .ap-auth-msg-icon svg {
            width: 16px;
            height: 16px;
            display: block;
            flex-shrink: 0;
        }
        .ap-auth-msg-content {
            flex: 1;
            min-width: 0;
            display: flex;
            flex-direction: column;
            gap: 2px;
        }
        .ap-auth-msg-title {
            font-size: 13.5px;
            font-weight: 800;
            line-height: 1.3;
            letter-spacing: -0.01em;
            margin: 0;
        }
        .ap-auth-msg-body {
            font-size: 12.75px;
            font-weight: 500;
            line-height: 1.45;
            margin: 0;
        }
        .ap-auth-msg-body.is-single {
            font-weight: 600;
            padding-top: 4px;
        }
        .ap-auth-msg-meta {
            font-size: 11.5px;
            font-weight: 600;
            line-height: 1.35;
            margin-top: 3px;
            opacity: 0.92;
        }

        /* Dark Mode: Default Error / INVALID_CREDENTIALS / Rate Limit */
        .ap-auth-msg.error {
            background: rgba(225, 29, 72, 0.18);
            border: 1px solid rgba(251, 113, 133, 0.36);
            border-left: 4px solid #f43f5e;
            color: #fecdd3;
        }
        .ap-auth-msg.error .ap-auth-msg-icon {
            background: rgba(244, 63, 94, 0.22);
            border: 1px solid rgba(251, 113, 133, 0.34);
            color: #fda4af;
        }
        .ap-auth-msg.error .ap-auth-msg-title { color: #ffe4e6; }
        .ap-auth-msg.error .ap-auth-msg-body  { color: #fecdd3; }
        .ap-auth-msg.error .ap-auth-msg-meta  { color: #fda4af; }

        /* Dark Mode: ACCOUNT_DELETED (Rose/Crimson) */
        .ap-auth-msg.error.ap-msg-deleted {
            background: rgba(190, 18, 60, 0.24);
            border: 1px solid rgba(251, 113, 133, 0.48);
            border-left: 4px solid #fb7185;
            color: #ffe4e6;
            box-shadow: 0 6px 20px rgba(159, 18, 57, 0.22);
        }
        .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-icon {
            background: rgba(225, 29, 72, 0.3);
            border: 1px solid rgba(253, 164, 175, 0.42);
            color: #ffe4e6;
        }
        .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-title { color: #fff1f2; }
        .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-body  { color: #fecdd3; }
        .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-meta  { color: #fda4af; }

        /* Dark Mode: ACCOUNT_BLOCKED (Amber-Crimson Lock) */
        .ap-auth-msg.error.ap-msg-blocked {
            background: rgba(194, 65, 12, 0.24);
            border: 1px solid rgba(251, 146, 60, 0.46);
            border-left: 4px solid #f59e0b;
            color: #fef3c7;
            box-shadow: 0 6px 20px rgba(154, 52, 18, 0.22);
        }
        .ap-auth-msg.error.ap-msg-blocked .ap-auth-msg-icon {
            background: rgba(245, 158, 11, 0.24);
            border: 1px solid rgba(252, 211, 77, 0.4);
            color: #fde68a;
        }
        .ap-auth-msg.error.ap-msg-blocked .ap-auth-msg-title { color: #fffbeb; }
        .ap-auth-msg.error.ap-msg-blocked .ap-auth-msg-body  { color: #fde68a; }

        /* Dark Mode: Success */
        .ap-auth-msg.success {
            background: rgba(16, 185, 129, 0.18);
            border: 1px solid rgba(52, 211, 153, 0.36);
            border-left: 4px solid #10b981;
            color: #a7f3d0;
        }
        .ap-auth-msg.success .ap-auth-msg-icon {
            background: rgba(16, 185, 129, 0.24);
            border: 1px solid rgba(52, 211, 153, 0.38);
            color: #6ee7b7;
        }
        .ap-auth-msg.success .ap-auth-msg-title { color: #ecfdf5; }
        .ap-auth-msg.success .ap-auth-msg-body  { color: #a7f3d0; }

        body.ap-modal-open {
            overflow: hidden !important;
        }

        /* ── DECLARATIVE 0ms MODE SWITCHING RULES ── */
        .ap-mode-login,
        .ap-mode-register,
        .ap-mode-forgot {
            display: none !important;
        }

        /* LOGIN MODE */
        #ap-auth-modal[data-mode="login"] .ap-mode-login { display: block !important; }
        #ap-auth-modal[data-mode="login"] .ap-forgot-wrap { display: flex !important; }
        #ap-auth-modal[data-mode="login"] .ap-not-forgot { display: block !important; }

        /* REGISTER MODE */
        #ap-auth-modal[data-mode="register"] .ap-mode-register { display: block !important; }
        #ap-auth-modal[data-mode="register"] .ap-forgot-wrap { display: none !important; }
        #ap-auth-modal[data-mode="register"] .ap-not-forgot { display: block !important; }

        /* FORGOT MODE */
        #ap-auth-modal[data-mode="forgot"] .ap-mode-forgot { display: block !important; }
        #ap-auth-modal[data-mode="forgot"] .ap-mode-login,
        #ap-auth-modal[data-mode="forgot"] .ap-mode-register,
        #ap-auth-modal[data-mode="forgot"] .ap-not-forgot,
        #ap-auth-modal[data-mode="forgot"] .ap-forgot-wrap { display: none !important; }
        
        #ap-auth-modal[data-mode="forgot"] .ap-auth-submit-btn {
            background: linear-gradient(135deg, #b5c6ff 0%, #9cb0ff 100%) !important;
            color: #0c0f1d !important;
            border: 1.5px solid rgba(255, 255, 255, 0.4) !important;
            box-shadow: 0 8px 22px rgba(156, 176, 255, 0.35), 0 2px 6px rgba(0, 0, 0, 0.4) !important;
            text-shadow: none !important;
        }
        #ap-auth-modal[data-mode="forgot"] .ap-auth-submit-btn:hover {
            background: linear-gradient(135deg, #c7d5ff 0%, #adbfff 100%) !important;
            box-shadow: 0 12px 28px rgba(156, 176, 255, 0.5), 0 4px 10px rgba(0, 0, 0, 0.5) !important;
        }

        /* ── Light Mode Overrides ── */
        html.light-mode #ap-auth-backdrop {
            background: rgba(30, 24, 15, 0.6) !important;
        }
        html.light-mode #ap-auth-modal {
            background: #faf7f2 !important;
            background-color: #faf7f2 !important;
            border: 1px solid #e7e0d3 !important;
            box-shadow: 0 24px 70px rgba(78, 64, 45, 0.25) !important;
        }
        html.light-mode #ap-auth-modal::before {
            display: none !important;
        }
        html.light-mode .ap-auth-input,
        html.light-mode input.ap-auth-input,
        html.light-mode #ap-auth-modal input:not([type="checkbox"]),
        html.light-mode #ap-auth-form input:not([type="checkbox"]) {
            background: #ffffff !important;
            background-color: #ffffff !important;
            border: 1.5px solid #d6cebf !important;
            color: #1c1917 !important;
            -webkit-text-fill-color: #1c1917 !important;
            font-weight: 600 !important;
            font-size: 15px !important;
            opacity: 1 !important;
            outline: none !important;
            outline-offset: 0 !important;
        }
        html.light-mode .ap-auth-input::placeholder,
        html.light-mode input.ap-auth-input::placeholder,
        html.light-mode #ap-auth-modal input:not([type="checkbox"])::placeholder,
        html.light-mode #ap-auth-form input:not([type="checkbox"])::placeholder {
            color: #78716c !important;
            -webkit-text-fill-color: #78716c !important;
            opacity: 1 !important;
            font-size: 14.5px !important;
            font-weight: 500 !important;
        }
        html.light-mode .ap-auth-input:focus,
        html.light-mode .ap-auth-input:focus-visible,
        html.light-mode input.ap-auth-input:focus,
        html.light-mode input.ap-auth-input:focus-visible,
        html.light-mode #ap-auth-modal input:not([type="checkbox"]):focus,
        html.light-mode #ap-auth-modal input:not([type="checkbox"]):focus-visible {
            background: #ffffff !important;
            background-color: #ffffff !important;
            border-color: #d97706 !important;
            color: #1c1917 !important;
            -webkit-text-fill-color: #1c1917 !important;
            outline: none !important;
            outline-offset: 0 !important;
            box-shadow: 0 0 0 3px rgba(217, 119, 6, 0.14) !important;
        }
        /* Strict 16px on Mobile (Both Dark + Light Mode) — 100% eliminates iOS Safari auto-zoom */
        @media (max-width: 640px) {
            #ap-auth-modal .ap-auth-input,
            #ap-auth-modal input:not([type="checkbox"]),
            html.light-mode #ap-auth-modal .ap-auth-input,
            html.light-mode #ap-auth-modal input:not([type="checkbox"]),
            html.light-mode #ap-auth-form input:not([type="checkbox"]) {
                font-size: 16px !important;
                line-height: 1.35 !important;
                padding: 13px 16px !important;
                border-radius: 14px !important;
            }
            #ap-auth-modal #ap-field-password,
            #ap-auth-modal #ap-field-confirm,
            html.light-mode #ap-auth-modal #ap-field-password,
            html.light-mode #ap-auth-modal #ap-field-confirm {
                padding-right: 46px !important;
            }
            #ap-auth-modal input:not([type="checkbox"])::placeholder,
            html.light-mode #ap-auth-modal input:not([type="checkbox"])::placeholder {
                font-size: 15px !important;
            }
        }
        html.light-mode .ap-pwd-toggle-btn { color: #57534e !important; }
        html.light-mode .ap-pwd-toggle-btn:hover { color: #d97706 !important; }
        html.light-mode .ap-auth-tabs-wrap {
            background: #eae3d5 !important;
            border: 1px solid #d6cebf !important;
        }
        html.light-mode .ap-tab-slider-pill {
            background: #ffffff !important;
            box-shadow: 0 2px 8px rgba(78, 64, 45, 0.15) !important;
        }
        html.light-mode .ap-auth-tab-btn { color: #57534e !important; }
        html.light-mode #ap-auth-modal[data-mode="login"] .ap-auth-tab-btn.tab-login,
        html.light-mode #ap-auth-modal[data-mode="register"] .ap-auth-tab-btn.tab-register {
            color: #1c1917 !important;
            font-weight: 800 !important;
        }
        html.light-mode .ap-auth-subtitle { color: #57534e !important; }
        html.light-mode .ap-gold-link { color: #b45309 !important; font-weight: 700 !important; }
        html.light-mode .ap-gold-link:hover { color: #d97706 !important; }
        html.light-mode .ap-forgot-link { color: #57534e !important; font-weight: 600 !important; }
        html.light-mode .ap-forgot-link:hover { color: #d97706 !important; }
        html.light-mode .ap-auth-close {
            background: #eae3d5 !important;
            border: 1px solid #d6cebf !important;
            color: #1c1917 !important;
        }
        html.light-mode .ap-auth-close:hover {
            background: #dfd7c6 !important;
            color: #d97706 !important;
        }
        /* ── Register Identity Picker: Gender (♂ / ♀ / ∞) + Flair Icon ── */
        .ap-reg-identity-box {
            width: 100%;
            min-width: 0;
            max-width: 100%;
            box-sizing: border-box;
            overflow: hidden;
            margin-bottom: 12px;
            padding: 10px 12px;
            border-radius: 14px;
            background: rgba(0, 0, 0, 0.26);
            border: 1px solid rgba(255, 255, 255, 0.1);
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .ap-reg-id-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
        }
        .ap-reg-id-label {
            font-size: 11.5px;
            font-weight: 700;
            color: rgba(255, 255, 255, 0.72);
            letter-spacing: 0.01em;
        }
        .ap-reg-id-preview {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            padding: 3px 9px;
            border-radius: 999px;
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.12);
            font-size: 12.5px;
            font-weight: 800;
            color: #ffffff;
            max-width: 190px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .ap-reg-gender-row {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 6px;
        }
        .ap-reg-gender-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 5px;
            height: 32px;
            border-radius: 10px;
            border: 1px solid rgba(255, 255, 255, 0.11);
            background: rgba(255, 255, 255, 0.04);
            color: rgba(255, 255, 255, 0.78);
            font-size: 12px;
            font-weight: 700;
            cursor: pointer;
            transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
            font-family: inherit;
        }
        .ap-reg-gender-btn:hover {
            border-color: rgba(252, 213, 118, 0.45);
            color: #ffffff;
        }
        .ap-reg-gender-btn.active {
            background: rgba(252, 213, 118, 0.16);
            border-color: #fcd576;
            color: #ffffff;
        }
        .ap-reg-gender-sym {
            font-size: 14px;
            font-weight: 800;
            line-height: 1;
        }
        .ap-reg-gender-sym.is-male { color: #38bdf8; }
        .ap-reg-gender-sym.is-female { color: #f472b6; }
        .ap-reg-gender-sym.is-other { color: #94a3b8; }

        .ap-reg-icons-strip {
            width: 100%;
            min-width: 0;
            max-width: 100%;
            box-sizing: border-box;
            display: flex;
            align-items: center;
            gap: 5px;
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
            padding-bottom: 2px;
            scrollbar-width: none;
        }
        .ap-reg-icons-strip::-webkit-scrollbar { display: none; }
        .ap-reg-icon-btn {
            flex: 0 0 auto;
            min-width: 32px;
            height: 30px;
            padding: 0 6px;
            border-radius: 8px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            background: rgba(255, 255, 255, 0.04);
            color: rgba(255, 255, 255, 0.75);
            font-size: 14.5px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            transition: border-color 0.14s ease, background-color 0.14s ease;
        }
        .ap-reg-icon-btn.is-none {
            font-size: 11px;
            font-weight: 700;
            padding: 0 9px;
        }
        .ap-reg-icon-btn:hover {
            border-color: rgba(252, 213, 118, 0.5);
            background: rgba(252, 213, 118, 0.1);
        }
        .ap-reg-icon-btn.active {
            border-color: #fcd576;
            background: rgba(252, 213, 118, 0.22);
            color: #fde68a;
        }

        html.light-mode .ap-reg-identity-box {
            background: #f3ede2 !important;
            border-color: #dfd5c4 !important;
        }
        html.light-mode .ap-reg-id-label { color: #57534e !important; }
        html.light-mode .ap-reg-id-preview {
            background: #ffffff !important;
            border-color: #dcd1be !important;
            color: #1c1917 !important;
        }
        html.light-mode .ap-reg-gender-btn,
        html.light-mode .ap-reg-icon-btn {
            background: #ffffff !important;
            border-color: #dcd1be !important;
            color: #44403c !important;
        }
        html.light-mode .ap-reg-gender-btn.active,
        html.light-mode .ap-reg-icon-btn.active {
            background: #fef3c7 !important;
            border-color: #d97706 !important;
            color: #92400e !important;
        }
        html.light-mode .ap-reg-gender-sym.is-male { color: #0284c7 !important; }
        html.light-mode .ap-reg-gender-sym.is-female { color: #db2777 !important; }
        html.light-mode .ap-reg-gender-sym.is-other { color: #64748b !important; }

        html.light-mode .ap-auth-submit-btn {
            background: linear-gradient(135deg, #fcd576 0%, #f59e0b 100%) !important;
            color: #0d0f1a !important;
            -webkit-text-fill-color: #0d0f1a !important;
            font-weight: 800 !important;
            border: none !important;
            box-shadow: 0 4px 14px rgba(217, 119, 6, 0.35) !important;
            text-shadow: none !important;
        }
        html.light-mode .ap-auth-submit-btn:hover {
            background: linear-gradient(135deg, #ffe08c 0%, #d97706 100%) !important;
            box-shadow: 0 6px 18px rgba(217, 119, 6, 0.5) !important;
        }
        html.light-mode .ap-auth-poster-title,
        html.light-mode #ap-auth-modal .ap-auth-poster-title {
            color: #ffffff !important;
            -webkit-text-fill-color: #ffffff !important;
            text-shadow: 0 2px 10px rgba(0, 0, 0, 0.8) !important;
        }
        html.light-mode .ap-auth-poster-sub,
        html.light-mode #ap-auth-modal .ap-auth-poster-sub {
            color: rgba(255, 255, 255, 0.95) !important;
            -webkit-text-fill-color: rgba(255, 255, 255, 0.95) !important;
            text-shadow: 0 1px 6px rgba(0, 0, 0, 0.8) !important;
        }

        /* ── Alert Banner Light / Warm-Cream Mode Overrides (WCAG AAA Contrast) ── */
        html.light-mode #ap-auth-modal .ap-auth-msg.error,
        body.light-mode #ap-auth-modal .ap-auth-msg.error {
            background: #fff1f2 !important;
            background-color: #fff1f2 !important;
            border: 1px solid #fecdd3 !important;
            border-left: 4px solid #e11d48 !important;
            color: #9f1239 !important;
            -webkit-text-fill-color: #9f1239 !important;
            box-shadow: 0 2px 10px rgba(190, 18, 60, 0.08) !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error .ap-auth-msg-icon,
        body.light-mode #ap-auth-modal .ap-auth-msg.error .ap-auth-msg-icon {
            background: #ffe4e6 !important;
            border: 1px solid #fda4af !important;
            color: #be123c !important;
            -webkit-text-fill-color: #be123c !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error .ap-auth-msg-title,
        body.light-mode #ap-auth-modal .ap-auth-msg.error .ap-auth-msg-title {
            color: #881337 !important;
            -webkit-text-fill-color: #881337 !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error .ap-auth-msg-body,
        body.light-mode #ap-auth-modal .ap-auth-msg.error .ap-auth-msg-body {
            color: #9f1239 !important;
            -webkit-text-fill-color: #9f1239 !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error .ap-auth-msg-meta,
        body.light-mode #ap-auth-modal .ap-auth-msg.error .ap-auth-msg-meta {
            color: #881337 !important;
            -webkit-text-fill-color: #881337 !important;
        }

        /* Light Mode: ACCOUNT_DELETED (Deep Crimson on Crisp Rose) */
        html.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-deleted,
        body.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-deleted {
            background: #fff1f2 !important;
            background-color: #fff1f2 !important;
            border: 1px solid #fda4af !important;
            border-left: 4px solid #be123c !important;
            color: #881337 !important;
            -webkit-text-fill-color: #881337 !important;
            box-shadow: 0 4px 14px rgba(190, 18, 60, 0.12) !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-icon,
        body.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-icon {
            background: #ffe4e6 !important;
            border: 1px solid #fb7185 !important;
            color: #be123c !important;
            -webkit-text-fill-color: #be123c !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-title,
        body.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-title {
            color: #881337 !important;
            -webkit-text-fill-color: #881337 !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-body,
        body.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-deleted .ap-auth-msg-body {
            color: #9f1239 !important;
            -webkit-text-fill-color: #9f1239 !important;
        }

        /* Light Mode: ACCOUNT_BLOCKED (Amber-Crimson Lock) */
        html.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-blocked,
        body.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-blocked {
            background: #fff7ed !important;
            background-color: #fff7ed !important;
            border: 1px solid #fdba74 !important;
            border-left: 4px solid #c2410c !important;
            color: #7c2d12 !important;
            -webkit-text-fill-color: #7c2d12 !important;
            box-shadow: 0 4px 14px rgba(194, 65, 12, 0.11) !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-blocked .ap-auth-msg-icon,
        body.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-blocked .ap-auth-msg-icon {
            background: #ffedd5 !important;
            border: 1px solid #fb923c !important;
            color: #c2410c !important;
            -webkit-text-fill-color: #c2410c !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-blocked .ap-auth-msg-title,
        body.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-blocked .ap-auth-msg-title {
            color: #7c2d12 !important;
            -webkit-text-fill-color: #7c2d12 !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-blocked .ap-auth-msg-body,
        body.light-mode #ap-auth-modal .ap-auth-msg.error.ap-msg-blocked .ap-auth-msg-body {
            color: #9a3412 !important;
            -webkit-text-fill-color: #9a3412 !important;
        }

        /* Light Mode: Success */
        html.light-mode #ap-auth-modal .ap-auth-msg.success,
        body.light-mode #ap-auth-modal .ap-auth-msg.success {
            background: #ecfdf5 !important;
            background-color: #ecfdf5 !important;
            border: 1px solid #a7f3d0 !important;
            border-left: 4px solid #059669 !important;
            color: #065f46 !important;
            -webkit-text-fill-color: #065f46 !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.success .ap-auth-msg-icon,
        body.light-mode #ap-auth-modal .ap-auth-msg.success .ap-auth-msg-icon {
            background: #d1fae5 !important;
            border: 1px solid #6ee7b7 !important;
            color: #047857 !important;
            -webkit-text-fill-color: #047857 !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.success .ap-auth-msg-title,
        body.light-mode #ap-auth-modal .ap-auth-msg.success .ap-auth-msg-title {
            color: #064e3b !important;
            -webkit-text-fill-color: #064e3b !important;
        }
        html.light-mode #ap-auth-modal .ap-auth-msg.success .ap-auth-msg-body,
        body.light-mode #ap-auth-modal .ap-auth-msg.success .ap-auth-msg-body {
            color: #065f46 !important;
            -webkit-text-fill-color: #065f46 !important;
        }
        `;
        document.head.appendChild(s);
    }

    // Cinema Poster Image
    const defaultPosterURL = '/images/auth-poster-doraemon.jpg';

    // Toggle Password Visibility
    window.apTogglePassword = function (inputId, btnEl) {
        const input = document.getElementById(inputId);
        if (!input) return;
        const isPassword = input.type === 'password';
        input.type = isPassword ? 'text' : 'password';
        
        btnEl.innerHTML = isPassword ? `
            <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
            </svg>` : `
            <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>`;
    };

    /**
     * Instant 0ms Tab Switcher
     */
    function switchAuthTab(mode) {
        if (currentAuthMode === mode) return;
        currentAuthMode = mode;
        const modal = document.getElementById('ap-auth-modal');
        if (!modal) return;

        // 1. Instant CSS data-mode attribute switch
        modal.setAttribute('data-mode', mode);

        // 2. Clear error/success cleanly
        clearMsg(document.getElementById('ap-auth-msg'));

        // 3. Fast Input prefill & state
        const emailInput    = document.getElementById('ap-field-email');
        const passwordInput = document.getElementById('ap-field-password');

        if (mode === 'forgot') {
            if (passwordInput) passwordInput.removeAttribute('required');
            if (emailInput) emailInput.placeholder = 'email@example.com';
        } else if (mode === 'register') {
            if (passwordInput) passwordInput.setAttribute('required', 'required');
            if (emailInput) emailInput.placeholder = 'Email';
        } else {
            // mode === 'login'
            if (passwordInput) passwordInput.setAttribute('required', 'required');
            if (emailInput) {
                emailInput.placeholder = 'Nhập email của bạn';
                if (!emailInput.value && _cachedEmail) emailInput.value = _cachedEmail;
            }
        }
        focusFirstAuthField(document.getElementById('ap-auth-backdrop'), mode);
    }
    window.switchAuthTab = switchAuthTab;

    // Pre-populate saved login email only (never store or hydrate plaintext password)
    function populateSavedLoginInfo(backdrop) {
        if (!backdrop) backdrop = document.getElementById('ap-auth-backdrop');
        if (!backdrop) return;
        loadSavedCredentials();
        const emailInput = backdrop.querySelector('#ap-field-email');
        const remInput   = backdrop.querySelector('#ap-field-remember');

        if (_cachedEmail && emailInput && !emailInput.value) {
            emailInput.value = _cachedEmail;
        }
        if (remInput) {
            remInput.checked = true;
        }
    }

    // Build & Open Modal Box
    function createModal(mode) {
        let backdrop = document.getElementById('ap-auth-backdrop');
        if (backdrop) {
            switchAuthTab(mode || 'login');
            return;
        }

        if (window.APHeaderBellNotif && typeof window.APHeaderBellNotif.setPanelOpen === 'function') {
            window.APHeaderBellNotif.setPanelOpen(false);
        }
        document.querySelectorAll('.nav-profile-dropdown.is-open').forEach(d => d.classList.remove('is-open'));
        if (typeof window.toggleMobileHeaderMenu === 'function') {
            const drawer = document.getElementById('sofa-mobile-drawer');
            if (drawer && drawer.classList.contains('open')) window.toggleMobileHeaderMenu(false);
        }

        _prevFocusEl = document.activeElement;
        injectStyles();
        loadSavedCredentials();
        currentAuthMode = mode || 'login';

        const posterURL = window.AUTH_MODAL_POSTER || defaultPosterURL;

        backdrop = document.createElement('div');
        backdrop.id = 'ap-auth-backdrop';
        backdrop.setAttribute('role', 'dialog');
        backdrop.setAttribute('aria-modal', 'true');
        backdrop.setAttribute('aria-label', 'Tài khoản APhim');

        backdrop.innerHTML = `
        <div id="ap-auth-modal" data-mode="${currentAuthMode}">
            <!-- Left Poster Column (Desktop) -->
            <div class="ap-auth-left" style="background: linear-gradient(to bottom, rgba(15, 18, 30, 0.1) 0%, rgba(15, 18, 30, 0.4) 45%, rgba(15, 18, 30, 0.85) 100%), url('${posterURL}') center / cover no-repeat;">
                <div class="ap-auth-brand-logo">
                    <picture>
                        <source srcset="/logo-aphim1.webp" type="image/webp" />
                        <img src="/logo-aphim1.png" alt="A Phim Logo" width="240" height="100" decoding="async" />
                    </picture>
                </div>

                <div class="ap-auth-poster-text">
                    <!-- Login Poster Text -->
                    <div class="ap-mode-login">
                        <h3 class="ap-auth-poster-title">CHÀO MỪNG BẠN ĐẾN VỚI A PHIM</h3>
                        <p class="ap-auth-poster-sub">Thỏa sức thưởng thức hàng ngàn bộ phim Vietsub HD chất lượng cao mỗi ngày.</p>
                    </div>
                    <!-- Register Poster Text -->
                    <div class="ap-mode-register">
                        <h3 class="ap-auth-poster-title">GIA NHẬP CỘNG ĐỒNG A PHIM</h3>
                        <p class="ap-auth-poster-sub">Tạo tài khoản miễn phí để lưu phim hay và thảo luận cùng bạn bè.</p>
                    </div>
                    <!-- Forgot Poster Text -->
                    <div class="ap-mode-forgot">
                        <h3 class="ap-auth-poster-title">KHÔI PHỤC MẬT KHẨU</h3>
                        <p class="ap-auth-poster-sub">Điền email của bạn để nhận liên kết tạo lại mật khẩu mới.</p>
                    </div>
                </div>
            </div>

            <!-- Right Form Column (Both Mobile & Desktop) -->
            <div class="ap-auth-right">
                <!-- Header Row: Segmented Tabs + Close Button aligned cleanly -->
                <div class="ap-auth-head-row">
                    <div class="ap-auth-tabs-wrap">
                        <div class="ap-tab-slider-pill"></div>
                        <button type="button" class="ap-auth-tab-btn tab-login" data-tab-action="login">Đăng nhập</button>
                        <button type="button" class="ap-auth-tab-btn tab-register" data-tab-action="register">Đăng ký</button>
                    </div>
                    <button type="button" class="ap-auth-close" id="ap-auth-close-btn" aria-label="Đóng">&times;</button>
                </div>

                <!-- Subtitle Links (Declarative 0ms Switch) -->
                <div class="ap-auth-subtitle" id="ap-auth-subtitle-wrap">
                    <div class="ap-mode-login">
                        Nếu bạn chưa có tài khoản, <button type="button" class="ap-gold-link" data-tab-action="register">đăng ký ngay</button>
                    </div>
                    <div class="ap-mode-register">
                        Nếu bạn đã có tài khoản, <button type="button" class="ap-gold-link" data-tab-action="login">đăng nhập ngay</button>
                    </div>
                    <div class="ap-mode-forgot">
                        Nhập email đã đăng ký để nhận liên kết khôi phục, hoặc <button type="button" class="ap-gold-link" data-tab-action="login">quay lại đăng nhập</button>
                    </div>
                </div>

                <div class="ap-auth-msg" id="ap-auth-msg" role="alert" aria-live="polite"></div>

                <form id="ap-auth-form" autocomplete="on">
                    <!-- Tên hiển thị (Chỉ hiện khi Đăng ký) -->
                    <div class="ap-auth-field ap-mode-register" id="ap-field-name-wrap">
                        <input class="ap-auth-input" type="text" id="ap-field-name" name="name" autocomplete="name" placeholder="Tên hiển thị" spellcheck="false" autocorrect="off" autocapitalize="none" data-gramm="false">
                    </div>

                    <!-- Chọn ảnh Anime mặc định + ký hiệu giới tính (♂ / ♀ / ∞) & Icon 3D (Chỉ hiện khi Đăng ký) -->
                    <div class="ap-mode-register" id="ap-field-identity-wrap">
                        <div class="ap-reg-identity-box" id="ap-reg-identity-box">
                            <div class="ap-reg-id-head">
                                <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                                    <img id="ap-reg-avatar-preview" src="${typeof getDefaultAnimeAvatar === 'function' ? getDefaultAnimeAvatar() : '/images/avatars/anime-girl-1.webp'}" alt="Avatar Sakura" style="width:34px;height:34px;border-radius:50%;object-fit:cover;border:1.5px solid rgba(252,213,118,0.65);flex-shrink:0;background:#1e293b;">
                                    <div style="display:flex;flex-direction:column;gap:1px;min-width:0;">
                                        <span class="ap-reg-id-preview" id="ap-reg-id-preview"><span>Tên của bạn</span>${typeof renderUserFlairHtml === 'function' ? renderUserFlairHtml('', 'other', { size: 'sm' }) : '<span class="ap-reg-gender-sym is-other">∞</span>'}</span>
                                        <span class="ap-reg-id-subnote" style="font-size:10px;opacity:0.68;">Avatar mặc định Sakura · Bấm Đổi ảnh nếu thích</span>
                                    </div>
                                </div>
                                <div class="ap-reg-head-actions">
                                    <button type="button" class="ap-reg-icon-btn" id="ap-reg-shuffle-avatar" data-reg-shuffle="1" title="Đổi ảnh Anime khác" style="padding:0 8px;gap:4px;font-size:11px;font-weight:700;">
                                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>
                                        <span>Đổi ảnh</span>
                                    </button>
                                    <button type="button" class="ap-reg-icon-btn ap-reg-expand-btn" id="ap-reg-toggle-extra" data-reg-toggle-extra="1" aria-expanded="false" title="Tùy chỉnh giới tính & biểu tượng">
                                        <span>Icon</span>
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                                    </button>
                                </div>
                            </div>
                            <input type="hidden" id="ap-field-avatar" value="${typeof getDefaultAnimeAvatar === 'function' ? getDefaultAnimeAvatar() : '/images/avatars/anime-girl-1.webp'}">
                            <input type="hidden" id="ap-field-gender" value="other">
                            <input type="hidden" id="ap-field-name-icon" value="">
                            <div class="ap-reg-identity-extra">
                                <div class="ap-reg-gender-row" id="ap-reg-gender-row">
                                    <button type="button" class="ap-reg-gender-btn" data-reg-gender="male"><span class="ap-reg-gender-sym is-male"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="14" r="5.5"/><path d="M14 10l6-6M15.5 4H20v4.5"/></svg></span><span>Nam</span></button>
                                    <button type="button" class="ap-reg-gender-btn" data-reg-gender="female"><span class="ap-reg-gender-sym is-female"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="9.5" r="5.5"/><path d="M12 15v6M9.2 18.5h5.6"/></svg></span><span>Nữ</span></button>
                                    <button type="button" class="ap-reg-gender-btn active" data-reg-gender="other"><span class="ap-reg-gender-sym is-other"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg></span><span>Bí mật</span></button>
                                </div>
                                <div class="ap-reg-icons-strip" id="ap-reg-icons-strip">
                                    <button type="button" class="ap-reg-icon-btn is-none active" data-reg-icon="" title="Không dùng icon">Không</button>
                                    ${((typeof USER_NAME_ICONS_META !== 'undefined' && Array.isArray(USER_NAME_ICONS_META))
                                        ? USER_NAME_ICONS_META
                                        : ((typeof USER_NAME_ICONS !== 'undefined' && Array.isArray(USER_NAME_ICONS)) ? USER_NAME_ICONS : ['🍑','🔥','⚡','👑','💎','🦋','🌸','✨']).map(k => ({ key: k, label: k }))
                                    ).map(m => {
                                        const svgHtml = typeof renderFlairIconSvg === 'function' ? renderFlairIconSvg(m.key, 18) : m.key;
                                        return `<button type="button" class="ap-reg-icon-btn" data-reg-icon="${m.key}" title="${m.label || m.key}">${svgHtml}</button>`;
                                    }).join('')}
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Email (Luôn hiện) -->
                    <div class="ap-auth-field" id="ap-field-email-wrap">
                        <input class="ap-auth-input" type="email" id="ap-field-email" name="email" autocomplete="username email" placeholder="${currentAuthMode === 'forgot' ? 'email@example.com' : (currentAuthMode === 'login' ? 'Nhập email của bạn' : 'Email')}" spellcheck="false" autocorrect="off" autocapitalize="none" data-gramm="false" required>
                    </div>

                    <!-- Mật khẩu (Hiện khi Login & Register) -->
                    <div class="ap-auth-field ap-not-forgot" id="ap-field-password-wrap">
                        <input class="ap-auth-input" type="password" id="ap-field-password" name="password" autocomplete="current-password" placeholder="Mật khẩu" spellcheck="false" autocorrect="off" autocapitalize="none" data-gramm="false" required>
                        <button type="button" class="ap-pwd-toggle-btn" onclick="window.apTogglePassword('ap-field-password', this)" aria-label="Ẩn hiện mật khẩu">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                                <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                        </button>
                    </div>

                    <!-- Nhập lại mật khẩu (Chỉ hiện khi Đăng ký) -->
                    <div class="ap-auth-field ap-mode-register" id="ap-field-confirm-wrap">
                        <input class="ap-auth-input" type="password" id="ap-field-confirm" name="confirm_password" autocomplete="new-password" placeholder="Nhập lại mật khẩu" spellcheck="false" autocorrect="off" autocapitalize="none" data-gramm="false">
                        <button type="button" class="ap-pwd-toggle-btn" onclick="window.apTogglePassword('ap-field-confirm', this)" aria-label="Ẩn hiện mật khẩu">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                                <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                        </button>
                    </div>

                    <!-- Ghi nhớ & Quên mật khẩu (Chỉ hiện khi Đăng nhập) -->
                    <div class="ap-forgot-wrap ap-mode-login" id="ap-forgot-wrap">
                        <label id="ap-field-remember-label" for="ap-field-remember">
                            <input type="checkbox" id="ap-field-remember" name="remember" checked>
                            <span>Ghi nhớ đăng nhập</span>
                        </label>
                        <button type="button" class="ap-forgot-link" id="ap-forgot-link" data-tab-action="forgot">Quên mật khẩu?</button>
                    </div>

                    <!-- Submit Button -->
                    <button class="ap-auth-submit-btn" type="submit" id="ap-auth-submit-btn">
                        <span class="ap-mode-login">Đăng nhập</span>
                        <span class="ap-mode-register">Đăng ký</span>
                        <span class="ap-mode-forgot">Gửi yêu cầu</span>
                    </button>
                </form>
            </div>
        </div>`;

        document.body.appendChild(backdrop);
        document.body.classList.add('ap-modal-open');
        if (window.APScrollLock) window.APScrollLock.lock('auth-modal');

        if (currentAuthMode === 'login') {
            populateSavedLoginInfo(backdrop);
        }
        focusFirstAuthField(backdrop, currentAuthMode);

        // Mobile Virtual Keyboard: let native backdrop overflow-y scroll handle keyboard naturally
        // (avoids iOS Safari visualViewport resize/scroll layout jump & fighting)

        // Instant Touch / Pointer / Click Handling for 0ms tab transitions + safe backdrop close guard
        let _lastTabSwitchAt = 0;
        let _backdropPointerDownOnSelf = false;
        const handleTabTrigger = (e) => {
            _backdropPointerDownOnSelf = (e.target === backdrop);
            const actionBtn = e.target.closest('[data-tab-action]');
            if (actionBtn) {
                e.preventDefault();
                e.stopPropagation();
                _lastTabSwitchAt = Date.now();
                const targetTab = actionBtn.getAttribute('data-tab-action');
                switchAuthTab(targetTab);
            }
        };

        backdrop.addEventListener('pointerdown', handleTabTrigger, { passive: false });
        // Live Identity Preview for Register Tab (Name + Flair Icon + Gender Symbol)
        const updateRegIdentityPreview = () => {
            const pv = backdrop.querySelector('#ap-reg-id-preview');
            if (!pv) return;
            const rawName = (backdrop.querySelector('#ap-field-name')?.value || '').trim() || 'Tên của bạn';
            const gVal = backdrop.querySelector('#ap-field-gender')?.value || 'other';
            const iVal = backdrop.querySelector('#ap-field-name-icon')?.value || '';
            const safeName = rawName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            if (typeof renderUserFlairHtml === 'function') {
                pv.innerHTML = `<span>${safeName}</span>${renderUserFlairHtml(iVal, gVal, { size: 'sm' })}`;
            } else {
                const symHtml = gVal === 'male'
                    ? '<span class="ap-reg-gender-sym is-male">♂</span>'
                    : (gVal === 'female' ? '<span class="ap-reg-gender-sym is-female">♀</span>' : '<span class="ap-reg-gender-sym is-other">∞</span>');
                pv.innerHTML = `<span>${safeName}</span>${iVal ? `<span>${iVal}</span>` : ''}${symHtml}`;
            }
        };

        const regNameInput = backdrop.querySelector('#ap-field-name');
        if (regNameInput) {
            regNameInput.addEventListener('input', updateRegIdentityPreview);
        }

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) {
                const canClose = _backdropPointerDownOnSelf && (Date.now() - _lastTabSwitchAt > 350);
                _backdropPointerDownOnSelf = false;
                if (canClose) removeModal(backdrop);
                return;
            }
            const toggleExtraBtn = e.target.closest('[data-reg-toggle-extra]');
            if (toggleExtraBtn) {
                e.preventDefault();
                const box = backdrop.querySelector('#ap-reg-identity-box');
                if (box) {
                    const expanded = box.classList.toggle('is-expanded');
                    toggleExtraBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
                }
                return;
            }
            const shuffleBtn = e.target.closest('[data-reg-shuffle]');
            if (shuffleBtn) {
                e.preventDefault();
                const gVal = backdrop.querySelector('#ap-field-gender')?.value || 'other';
                const pool = typeof getAnimeAvatarsByGender === 'function'
                    ? getAnimeAvatarsByGender(gVal)
                    : ['/images/avatars/anime-girl-1.webp', '/images/avatars/anime-boy-1.webp', '/images/avatars/anime-cute-1.webp'];
                const avInput = backdrop.querySelector('#ap-field-avatar');
                const avImg = backdrop.querySelector('#ap-reg-avatar-preview');
                const cur = avInput ? avInput.value : '';
                const curIdx = pool.indexOf(cur);
                const nextUrl = pool[(curIdx + 1) % pool.length];
                if (avInput) avInput.value = nextUrl;
                if (avImg) avImg.src = nextUrl;
                return;
            }
            const gBtn = e.target.closest('[data-reg-gender]');
            if (gBtn) {
                e.preventDefault();
                const val = gBtn.getAttribute('data-reg-gender') || 'other';
                const hidden = backdrop.querySelector('#ap-field-gender');
                if (hidden) hidden.value = val;
                backdrop.querySelectorAll('[data-reg-gender]').forEach(b => b.classList.toggle('active', b === gBtn));
                updateRegIdentityPreview();
                return;
            }
            const iBtn = e.target.closest('[data-reg-icon]');
            if (iBtn) {
                e.preventDefault();
                const val = iBtn.getAttribute('data-reg-icon') || '';
                const hidden = backdrop.querySelector('#ap-field-name-icon');
                if (hidden) hidden.value = val;
                backdrop.querySelectorAll('[data-reg-icon]').forEach(b => b.classList.toggle('active', b === iBtn));
                updateRegIdentityPreview();
                return;
            }
            const closeBtn = e.target.closest('#ap-auth-close-btn');
            if (closeBtn) {
                e.preventDefault();
                e.stopPropagation();
                removeModal(backdrop);
            }
        });

        // Keyboard ESC close + Tab Focus Trap inside Modal
        document._apModalEsc = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                removeModal(backdrop);
                return;
            }
            if (e.key === 'Tab') {
                const modalEl = backdrop.querySelector('#ap-auth-modal');
                if (!modalEl) return;
                const focusables = Array.from(modalEl.querySelectorAll(
                    'button:not([disabled]), input:not([disabled]):not([type="hidden"]), a[href], [tabindex]:not([tabindex="-1"])'
                )).filter(el => el.offsetParent !== null);
                if (!focusables.length) return;
                const first = focusables[0];
                const last = focusables[focusables.length - 1];
                if (e.shiftKey) {
                    if (document.activeElement === first || !modalEl.contains(document.activeElement)) {
                        e.preventDefault();
                        last.focus();
                    }
                } else {
                    if (document.activeElement === last || !modalEl.contains(document.activeElement)) {
                        e.preventDefault();
                        first.focus();
                    }
                }
            }
        };
        document.addEventListener('keydown', document._apModalEsc);

        // Form Submit & Key Event Isolation (Stops background search/hotkey interference while typing)
        const form = backdrop.querySelector('#ap-auth-form');
        if (form) {
            form.addEventListener('keydown', (e) => {
                if (e.key !== 'Escape' && e.key !== 'Tab' && e.key !== 'Enter') {
                    e.stopPropagation();
                }
            }, { passive: true });

            form.addEventListener('input', (e) => {
                if (e.target && e.target.matches('input.ap-auth-input')) {
                    const msgEl = backdrop.querySelector('#ap-auth-msg');
                    if (msgEl && msgEl.classList.contains('error')) {
                        clearMsg(msgEl);
                    }
                }
            });

            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                await handleSubmit(backdrop);
            });
        }
    }

    // Handle Form Submit
    async function handleSubmit(backdrop) {
        const btn   = backdrop.querySelector('#ap-auth-submit-btn');
        const msgEl = backdrop.querySelector('#ap-auth-msg');
        const email = (backdrop.querySelector('#ap-field-email')?.value || '').trim();

        if (currentAuthMode === 'forgot') {
            if (!email) {
                showMsg(msgEl, 'Vui lòng nhập email của bạn', 'error');
                return;
            }
            btn.disabled = true;
            const originalText = btn.innerHTML;
            btn.innerHTML = getSpinnerHtml('Đang gửi yêu cầu...');
            clearMsg(msgEl);

            try {
                let result;
                if (typeof authService !== 'undefined' && authService.sendPasswordResetEmail) {
                    result = await authService.sendPasswordResetEmail(email);
                } else if (typeof authService !== 'undefined' && authService.forgotPassword) {
                    result = await authService.forgotPassword(email);
                } else {
                    result = { success: true, message: 'Yêu cầu khôi phục mật khẩu đã được gửi đến email!' };
                }

                if (result.success) {
                    showMsg(msgEl, result.message || 'Đã gửi yêu cầu khôi phục! Vui lòng kiểm tra hộp thư email của bạn.', 'success');
                    setTimeout(() => {
                        window.switchAuthTab('login');
                        btn.disabled = false;
                        btn.innerHTML = originalText;
                    }, 2500);
                } else {
                    showMsg(msgEl, result.message || 'Không thể gửi yêu cầu, vui lòng thử lại', 'error', { code: result.code });
                    resetBtn(btn, originalText);
                }
            } catch (err) {
                showMsg(msgEl, 'Lỗi kết nối server', 'error');
                resetBtn(btn, originalText);
            }
            return;
        }

        const isLogin  = currentAuthMode === 'login';
        const password = backdrop.querySelector('#ap-field-password')?.value || '';

        if (!email || !password) {
            showMsg(msgEl, 'Vui lòng nhập đầy đủ thông tin', 'error');
            return;
        }

        btn.disabled = true;
        const originalText = btn.innerHTML;
        btn.innerHTML = getSpinnerHtml(isLogin ? 'Đang xử lý đăng nhập...' : 'Đang xử lý đăng ký...');
        clearMsg(msgEl);

        try {
            let result;
            let registeredName = '';
            const rememberMe = backdrop.querySelector('#ap-field-remember')?.checked ?? true;
            if (isLogin) {
                if (typeof authService !== 'undefined' && authService.login) {
                    result = await authService.login(email, password, rememberMe);
                } else {
                    result = { success: true, message: 'Đăng nhập thành công!' };
                }
            } else {
                const name    = (backdrop.querySelector('#ap-field-name')?.value || '').trim();
                const confirm = backdrop.querySelector('#ap-field-confirm')?.value || '';

                if (!name) {
                    showMsg(msgEl, 'Vui lòng nhập tên hiển thị', 'error');
                    resetBtn(btn, originalText);
                    return;
                }

                const normName = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd');
                const reservedRegex = /\b(admin|administrator|superadmin|super\s*admin|bqt|quan\s*tri|quan\s*tri\s*vien|ban\s*quan\s*tri|moderator|mod\s*aphim|he\s*thong|system)\b/i;
                if (reservedRegex.test(normName) || normName.includes('admin') || normName.includes('bqt') || normName.includes('quan tri vien')) {
                    showMsg(msgEl, 'Tên chứa từ khóa đặc quyền (Admin, Quản trị viên, BQT...). Vui lòng chọn tên khác!', 'error');
                    resetBtn(btn, originalText);
                    return;
                }

                if (password !== confirm) {
                    showMsg(msgEl, 'Mật khẩu xác nhận không khớp', 'error');
                    resetBtn(btn, originalText);
                    return;
                }
                if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(password)) {
                    showMsg(msgEl, 'Mật khẩu tối thiểu 8 ký tự, bao gồm cả chữ cái và chữ số', 'error');
                    resetBtn(btn, originalText);
                    return;
                }

                registeredName = name;
                const regGender = backdrop.querySelector('#ap-field-gender')?.value || 'other';
                const regNameIcon = backdrop.querySelector('#ap-field-name-icon')?.value || '';
                const regAvatar = backdrop.querySelector('#ap-field-avatar')?.value || '';
                if (typeof authService !== 'undefined' && authService.register) {
                    result = await authService.register(email, password, name, '', true, { gender: regGender, nameIcon: regNameIcon, avatar: regAvatar });
                } else {
                    result = { success: true, message: 'Đăng ký thành công!' };
                }
            }

            if (result.success) {
                try {
                    localStorage.setItem('ap_saved_login_email', email);
                    localStorage.removeItem('ap_saved_login_pass');
                    _cachedEmail = email;
                } catch (e) {}

                showMsg(msgEl, isLogin ? 'Đăng nhập thành công!' : 'Đăng ký thành công!', 'success');
                if (typeof window.showToast === 'function') {
                    const welcomeName = (result && result.user && (result.user.displayName || result.user.name)) || registeredName || '';
                    window.showToast(
                        isLogin
                            ? (welcomeName ? `Chào mừng ${welcomeName} quay trở lại!` : 'Đăng nhập thành công!')
                            : 'Đăng ký thành công! Chào mừng đến với APhim!',
                        'success'
                    );
                }
                setTimeout(() => {
                    removeModal(backdrop);
                    if (typeof updateUserUI === 'function') updateUserUI();
                    else if (window.userUI) window.userUI.update?.();
                    if (typeof window.rebuildMobileMenu === 'function') {
                        window.rebuildMobileMenu();
                    }
                    if (typeof window.rebuildBottomNav === 'function') {
                        window.rebuildBottomNav();
                    }
                    if (!isLogin) {
                        const finalName = registeredName || result?.user?.name || '';
                        setTimeout(() => {
                            if (typeof window.showTelegramWelcomeModal === 'function') {
                                window.showTelegramWelcomeModal({ userName: finalName });
                            }
                        }, 190);
                    }
                }, 200);
            } else {
                showMsg(msgEl, result.message || '', 'error', {
                    code: result.code || '',
                    deletedAt: result.deletedAt ?? result.deleted_at ?? null,
                    status: result.status || 0,
                    isLogin: isLogin
                });
                resetBtn(btn, originalText);
            }
        } catch (err) {
            showMsg(msgEl, 'Lỗi kết nối server', 'error');
            resetBtn(btn, originalText);
        }
    }

    const ALERT_ICONS = {
        deleted: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="17" y1="8" x2="22" y2="13"/><line x1="22" y1="8" x2="17" y2="13"/></svg>',
        blocked: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/><circle cx="12" cy="16" r="1"/></svg>',
        ratelimit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
        error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
        success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>'
    };

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatDeletedAt(rawDate) {
        if (!rawDate) return '';
        try {
            const d = new Date(rawDate);
            if (isNaN(d.getTime())) return '';
            const formatted = new Intl.DateTimeFormat('vi-VN', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            }).format(d);
            return 'Thời điểm xóa: ' + formatted;
        } catch (e) {
            return '';
        }
    }

    function clearMsg(msgEl) {
        const el = msgEl || document.getElementById('ap-auth-msg');
        if (!el) return;
        el.className = 'ap-auth-msg';
        el.innerHTML = '';
        delete el.dataset.code;
        delete el.dataset.variant;
    }

    function showMsg(msgEl, text, type, options) {
        if (!msgEl) return;
        const opts = (options && typeof options === 'object') ? options : {};
        const code = String(opts.code || '').toUpperCase();
        const rawText = String(text || '').trim();

        if (type === 'success') {
            const cleanSuccess = rawText.replace(/^✓\s*/, '') || 'Thành công!';
            msgEl.className = 'ap-auth-msg success ap-msg-success';
            msgEl.dataset.variant = 'success';
            delete msgEl.dataset.code;
            msgEl.innerHTML =
                '<span class="ap-auth-msg-icon">' + ALERT_ICONS.success + '</span>' +
                '<div class="ap-auth-msg-content">' +
                    '<div class="ap-auth-msg-body is-single">' + escapeHtml(cleanSuccess) + '</div>' +
                '</div>';
            return;
        }

        let variantClass = 'ap-msg-default';
        let variantName = 'default';
        let iconSvg = ALERT_ICONS.error;
        let title = '';
        let body = rawText;
        let meta = '';

        if (code === 'ACCOUNT_DELETED') {
            variantClass = 'ap-msg-deleted';
            variantName = 'deleted';
            iconSvg = ALERT_ICONS.deleted;
            title = 'Tài khoản đã bị xóa';
            body = rawText || 'Tài khoản này đã bị Quản Trị Viên xóa vĩnh viễn khỏi hệ thống. Vui lòng liên hệ hỗ trợ nếu bạn cho rằng đây là nhầm lẫn.';
            meta = formatDeletedAt(opts.deletedAt);
        } else if (code === 'ACCOUNT_BLOCKED') {
            variantClass = 'ap-msg-blocked';
            variantName = 'blocked';
            iconSvg = ALERT_ICONS.blocked;
            title = 'Tài khoản đang bị khóa';
            body = rawText || 'Tài khoản của bạn đã bị Quản Trị Viên khóa. Vui lòng liên hệ hỗ trợ để được giải đáp.';
        } else if (code === 'RATE_LIMITED' || opts.status === 429) {
            variantClass = 'ap-msg-ratelimit';
            variantName = 'ratelimit';
            iconSvg = ALERT_ICONS.ratelimit;
            title = 'Quá nhiều yêu cầu';
            body = rawText || 'Bạn đã thử quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.';
        } else if (code === 'INVALID_CREDENTIALS') {
            variantClass = 'ap-msg-invalid';
            variantName = 'invalid';
            iconSvg = ALERT_ICONS.error;
            title = 'Đăng nhập không thành công';
            body = rawText || 'Email hoặc mật khẩu không đúng. Vui lòng kiểm tra lại.';
        } else {
            body = rawText || 'Thất bại, vui lòng thử lại';
        }

        msgEl.className = 'ap-auth-msg error ' + variantClass;
        msgEl.dataset.variant = variantName;
        if (code) msgEl.dataset.code = code;
        else delete msgEl.dataset.code;

        msgEl.innerHTML =
            '<span class="ap-auth-msg-icon">' + iconSvg + '</span>' +
            '<div class="ap-auth-msg-content">' +
                (title ? '<div class="ap-auth-msg-title">' + escapeHtml(title) + '</div>' : '') +
                '<div class="ap-auth-msg-body' + (title ? '' : ' is-single') + '">' + escapeHtml(body) + '</div>' +
                (meta ? '<div class="ap-auth-msg-meta">' + escapeHtml(meta) + '</div>' : '') +
            '</div>';
    }

    function resetBtn(btn, originalHTML) {
        btn.disabled  = false;
        btn.innerHTML = originalHTML;
    }

    function removeModal(specificBackdrop) {
        const el = specificBackdrop || document.getElementById('ap-auth-backdrop');
        if (!el) return;

        if (el._apVpHandler && window.visualViewport) {
            window.visualViewport.removeEventListener('resize', el._apVpHandler);
            window.visualViewport.removeEventListener('scroll', el._apVpHandler);
            delete el._apVpHandler;
        }
        if (document._apModalEsc) {
            document.removeEventListener('keydown', document._apModalEsc);
            delete document._apModalEsc;
        }

        el.id = 'ap-auth-backdrop-removing';
        el.style.opacity = '0';
        const modal = el.querySelector('#ap-auth-modal');
        if (modal) {
            modal.style.transform = 'translate3d(0, 12px, 0) scale(0.97)';
            modal.style.opacity = '0';
        }

        setTimeout(() => {
            el.remove();
            if (!document.getElementById('ap-auth-backdrop')) {
                document.body.classList.remove('ap-modal-open');
                if (window.APScrollLock) window.APScrollLock.unlock('auth-modal');
            }
            try {
                if (_prevFocusEl && typeof _prevFocusEl.focus === 'function' && document.contains(_prevFocusEl)) {
                    _prevFocusEl.focus({ preventScroll: true });
                }
            } catch (err) {}
            _prevFocusEl = null;
        }, 160);
    }

    // Public API
    window.showAuthModal = function (mode) {
        if (_isAuthPage) {
            const page = (mode === 'register') ? 'register.html' : 'login.html';
            if (!window.location.pathname.endsWith(page)) {
                window.location.href = page;
            }
            return;
        }
        createModal(mode || 'login');
    };

    // Narrowed Global Click Interceptor (Never hijacks guest /profile?tab=history|favorites|settings or unrelated links)
    if (!_isAuthPage) {
        document.addEventListener('click', function (e) {
            if (e.target.closest('#ap-auth-modal')) return;

            const el = e.target.closest('[data-auth-required], a, button, .sofa-login-rect-btn, .nav-auth-btn, .mm-user-wrap');
            if (!el) return;

            const token = localStorage.getItem('cinestream_token');
            const user  = (typeof authService !== 'undefined' && authService.getCurrentUser) ? authService.getCurrentUser() : null;
            if (token || user) return;

            const authAttr = el.getAttribute('data-auth-required');
            const href = (el.getAttribute('href') || el.getAttribute('data-href') || '').toLowerCase().trim();
            const cls  = (el.className || '').toString().toLowerCase();

            // Allow guest local tabs on /profile without forcing login modal
            if (/^\/profile\?tab=(history|favorites|settings|watchlist|cinema)\b/.test(href)) {
                return;
            }

            const isLoginLink    = href === 'login' || href === '/login' || href.includes('login.html') || href === '/profile' || href === '/profile?tab=account';
            const isRegisterLink = href === 'register' || href === '/register' || href.includes('register.html');
            const isAuthClass    = cls.includes('sofa-login-rect-btn') || cls.includes('nav-auth-btn') || cls.includes('mm-user-wrap');

            if (authAttr || isLoginLink || isRegisterLink || isAuthClass) {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (typeof window.closeMobileMenu === 'function') window.closeMobileMenu();
                const mode = (authAttr === 'register' || isRegisterLink) ? 'register' : 'login';
                window.showAuthModal(mode);
            }
        }, { capture: true, passive: false });
    }

    // Auto open login modal if directed with ?login=true or ?login=1 for unauthenticated visitors
    try {
        const sp = new URLSearchParams(window.location.search);
        if (sp.get('login') === 'true' || sp.get('login') === '1') {
            const hasUser = localStorage.getItem('cinestream_user') || localStorage.getItem('user') || localStorage.getItem('A Phim_user');
            const hasToken = localStorage.getItem('cinestream_token') || localStorage.getItem('token');
            if (!hasUser && !hasToken) {
                setTimeout(() => {
                    if (typeof window.showAuthModal === 'function') {
                        window.showAuthModal('login');
                    }
                }, 350);
            }
        }
    } catch (e) {}

})();

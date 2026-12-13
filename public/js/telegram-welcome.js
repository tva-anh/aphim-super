/**
 * APhim - Post-Registration Telegram Community Welcome Modal
 * Self-contained, zero-LCP-impact (lazy CSS injection), dual-theme (Warm Cream & Midnight Cinema),
 * GPU-composited desktop dialog + mobile bottom sheet.
 */
(function () {
    'use strict';

    var TELEGRAM_URL = 'https://t.me/+VsCfrulXuXw1NTE9';
    var SESSION_SHOWN_KEY = 'aphim_tg_welcome_shown';
    var SESSION_JUST_REGISTERED_KEY = 'aphim_just_registered';
    var STYLE_ID = 'ap-tg-welcome-css';
    var BACKDROP_ID = 'ap-tg-welcome-backdrop';
    var BODY_LOCK_CLASS = 'ap-tg-modal-open';
    var MAX_NAME_LENGTH = 28;
    var EXIT_DURATION_MS = 180;
    var THANK_YOU_CLOSE_MS = 1400;
    var COPY_FEEDBACK_MS = 1800;

    var activeCleanup = null;

    /* Crisp Inline SVGs (Zero external dependencies, zero raw emojis) */
    var SVG_CHECK_SM =
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<polyline points="20 6 9 17 4 12"></polyline>' +
        '</svg>';

    var SVG_TELEGRAM_HERO =
        '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
            '<path d="M21.94 4.66c.29-1.22-.44-1.7-1.25-1.39L2.88 10.14c-1.21.48-1.2 1.17-.22 1.47l4.57 1.43 10.6-6.68c.5-.31.96-.14.58.2l-8.59 7.75-.32 4.74c.47 0 .67-.21.93-.46l2.24-2.18 4.66 3.44c.86.47 1.47.23 1.69-.79l2.92-14.4z"/>' +
        '</svg>';

    var SVG_TELEGRAM_BTN =
        '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
            '<path d="M21.94 4.66c.29-1.22-.44-1.7-1.25-1.39L2.88 10.14c-1.21.48-1.2 1.17-.22 1.47l4.57 1.43 10.6-6.68c.5-.31.96-.14.58.2l-8.59 7.75-.32 4.74c.47 0 .67-.21.93-.46l2.24-2.18 4.66 3.44c.86.47 1.47.23 1.69-.79l2.92-14.4z"/>' +
        '</svg>';

    var SVG_COPY =
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<rect x="9" y="9" width="13" height="13" rx="2.5" ry="2.5"></rect>' +
            '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>' +
        '</svg>';

    var SVG_CHECK_UTIL =
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<polyline points="20 6 9 17 4 12"></polyline>' +
        '</svg>';

    var SVG_CLOSE =
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<line x1="18" y1="6" x2="6" y2="18"></line>' +
            '<line x1="6" y1="6" x2="18" y2="18"></line>' +
        '</svg>';

    var SVG_BENEFIT_BOLT =
        '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>' +
        '</svg>';

    var SVG_BENEFIT_SHIELD =
        '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>' +
            '<polyline points="9 12 11.2 14.2 15.5 9.8"></polyline>' +
        '</svg>';

    var SVG_BENEFIT_SPARK =
        '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"></path>' +
            '<path d="M19 3v3"></path>' +
            '<path d="M20.5 4.5h-3"></path>' +
            '<path d="M5 17v2.5"></path>' +
            '<path d="M6.25 18.25h-2.5"></path>' +
        '</svg>';

    var SVG_THANK_YOU_CHECK =
        '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<polyline points="20 6 9 17 4 12"></polyline>' +
        '</svg>';

    function safeSessionGet(key) {
        try {
            return window.sessionStorage.getItem(key);
        } catch (_) {
            return null;
        }
    }

    function safeSessionSet(key, value) {
        try {
            window.sessionStorage.setItem(key, value);
        } catch (_) {}
    }

    function safeSessionRemove(key) {
        try {
            window.sessionStorage.removeItem(key);
        } catch (_) {}
    }

    function trackEvent(eventName, params) {
        if (typeof window.gtag === 'function') {
            try {
                window.gtag('event', eventName, params || {});
            } catch (_) {}
        }
    }

    function prefersReducedMotion() {
        try {
            return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        } catch (_) {
            return false;
        }
    }

    function sanitizeUserName(rawName) {
        if (typeof rawName !== 'string') return '';
        var cleaned = rawName
            .replace(/[\u0000-\u001F\u007F]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        if (!cleaned) return '';
        if (cleaned.length > MAX_NAME_LENGTH) {
            cleaned = cleaned.slice(0, MAX_NAME_LENGTH - 1).trim() + '\u2026';
        }
        return cleaned;
    }

    function fallbackCopyText(text) {
        var ta = null;
        try {
            ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none;';
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, text.length);
            return Boolean(document.execCommand('copy'));
        } catch (_) {
            return false;
        } finally {
            if (ta && ta.parentNode) {
                ta.parentNode.removeChild(ta);
            }
        }
    }

    function copyTextToClipboard(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(text).then(
                function () { return true; },
                function () { return fallbackCopyText(text); }
            );
        }
        return Promise.resolve(fallbackCopyText(text));
    }

    /* Lazy CSS Injection (0 bytes parsed during normal browsing) */
    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;

        var style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
html.ap-tg-modal-open,body.ap-tg-modal-open{overflow:hidden!important;overflow-y:hidden!important}
#ap-tg-welcome-backdrop,#ap-tg-welcome-backdrop *{box-sizing:border-box}
#ap-tg-welcome-backdrop{
  position:fixed;inset:0;z-index:1000000;
  display:flex;align-items:center;justify-content:center;padding:20px;
  background:rgba(4,6,12,0.72);
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  font-family:"Be Vietnam Pro","Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  -webkit-font-smoothing:antialiased;
  opacity:0;animation:ap-tg-backdrop-in .24s cubic-bezier(0.16,1,0.3,1) forwards;
  overscroll-behavior:contain;
}
#ap-tg-welcome-backdrop.is-closing{animation:ap-tg-backdrop-out .18s ease-out forwards;pointer-events:none}
#ap-tg-welcome-backdrop .ap-tg-card{
  position:relative;width:min(440px,92vw);max-width:100%;max-height:92dvh;
  overflow-y:auto;overflow-x:hidden;border-radius:22px;padding:24px 26px 22px;
  background:linear-gradient(165deg,rgba(24,29,44,0.97) 0%,rgba(13,16,26,0.98) 100%);
  border:1px solid rgba(255,255,255,0.10);
  box-shadow:inset 0 1px 0 rgba(255,255,255,0.14),0 28px 72px rgba(0,0,0,0.65);
  color:#F8F4EC;text-align:center;outline:none;
  transform:translate3d(0,18px,0) scale(0.96);opacity:0;
  animation:ap-tg-card-in .34s cubic-bezier(0.16,1,0.3,1) forwards;
  scrollbar-width:none;
}
#ap-tg-welcome-backdrop .ap-tg-card::-webkit-scrollbar{display:none}
#ap-tg-welcome-backdrop.is-closing .ap-tg-card{animation:ap-tg-card-out .18s ease-out forwards}
#ap-tg-welcome-backdrop .ap-tg-card::before{
  content:"";position:absolute;top:-54px;left:50%;width:240px;height:120px;
  transform:translate3d(-50%,0,0);
  background:radial-gradient(ellipse at center,rgba(41,182,246,0.18) 0%,rgba(212,162,78,0.06) 52%,transparent 75%);
  pointer-events:none;z-index:0;
}
#ap-tg-welcome-backdrop .ap-tg-drag-handle{
  display:none;width:38px;height:4px;border-radius:999px;margin:0 auto 14px;
  background:rgba(255,255,255,0.22);
}
#ap-tg-welcome-backdrop .ap-tg-utils{
  position:absolute;top:16px;right:16px;z-index:5;display:flex;align-items:center;gap:6px;
}
#ap-tg-welcome-backdrop .ap-tg-util-btn{
  position:relative;display:inline-flex;align-items:center;justify-content:center;
  width:32px;height:32px;padding:0;margin:0;border-radius:999px;
  border:1px solid rgba(255,255,255,0.10);background:rgba(255,255,255,0.05);color:#A3AAB8;
  cursor:pointer;transition:background-color .18s ease,border-color .18s ease,color .18s ease,transform .16s ease;
  -webkit-tap-highlight-color:transparent;
}
#ap-tg-welcome-backdrop .ap-tg-util-btn:hover{
  background:rgba(255,255,255,0.12);border-color:rgba(255,255,255,0.18);color:#F8F4EC;
}
#ap-tg-welcome-backdrop .ap-tg-util-btn:active{transform:scale(0.93)}
#ap-tg-welcome-backdrop .ap-tg-util-btn:focus:not(:focus-visible),
#ap-tg-welcome-backdrop #ap-tg-join-btn:focus:not(:focus-visible),
#ap-tg-welcome-backdrop #ap-tg-skip-btn:focus:not(:focus-visible){outline:none}
#ap-tg-welcome-backdrop .ap-tg-util-btn:focus-visible,
#ap-tg-welcome-backdrop #ap-tg-skip-btn:focus-visible{outline:2px solid #29B6F6;outline-offset:2px}
#ap-tg-welcome-backdrop #ap-tg-copy-btn.is-copied{
  background:rgba(16,185,129,0.16);border-color:rgba(52,211,153,0.42);color:#34D399;
}
#ap-tg-welcome-backdrop .ap-tg-copy-toast{
  position:absolute;top:calc(100% + 7px);right:0;padding:4px 9px;border-radius:8px;
  background:rgba(16,185,129,0.95);color:#FFFFFF;font-size:11px;font-weight:600;
  line-height:1.2;white-space:nowrap;letter-spacing:0.01em;
  box-shadow:0 6px 16px rgba(0,0,0,0.32);
  opacity:0;transform:translate3d(0,-4px,0) scale(0.94);pointer-events:none;
  transition:opacity .18s ease,transform .2s cubic-bezier(0.16,1,0.3,1);
}
#ap-tg-welcome-backdrop #ap-tg-copy-btn.is-copied .ap-tg-copy-toast{
  opacity:1;transform:translate3d(0,0,0) scale(1);
}
#ap-tg-welcome-backdrop .ap-tg-view{position:relative;z-index:2}
#ap-tg-welcome-backdrop .ap-tg-badge{
  display:inline-flex;align-items:center;justify-content:center;gap:5px;
  padding:5px 12px;margin:2px auto 16px;border-radius:999px;
  background:rgba(16,185,129,0.12);border:1px solid rgba(52,211,153,0.24);
  color:#34D399;font-size:12px;font-weight:600;line-height:1.2;letter-spacing:0.01em;
}
#ap-tg-welcome-backdrop .ap-tg-emblem-wrap{
  position:relative;width:58px;height:58px;margin:0 auto 16px;
  display:flex;align-items:center;justify-content:center;
}
#ap-tg-welcome-backdrop .ap-tg-emblem{
  position:relative;z-index:2;width:58px;height:58px;border-radius:999px;
  display:flex;align-items:center;justify-content:center;
  background:linear-gradient(145deg,rgba(41,182,246,0.24) 0%,rgba(0,136,204,0.14) 100%);
  border:1px solid rgba(41,182,246,0.42);
  box-shadow:inset 0 1px 0 rgba(255,255,255,0.26),0 10px 28px rgba(34,158,217,0.28);
  color:#38BDF8;
}
#ap-tg-welcome-backdrop .ap-tg-emblem svg{transform:translate3d(-1px,0.5px,0)}
#ap-tg-welcome-backdrop .ap-tg-emblem-wrap::before{
  content:"";position:absolute;inset:0;border-radius:999px;
  border:1.5px solid rgba(41,182,246,0.55);opacity:0;transform:scale(0.92);
  animation:ap-tg-pulse-ring .9s cubic-bezier(0.16,1,0.3,1) .14s 1 forwards;pointer-events:none;
}
#ap-tg-welcome-backdrop .ap-tg-dot{
  position:absolute;top:50%;left:50%;border-radius:999px;pointer-events:none;opacity:0;z-index:1;
}
#ap-tg-welcome-backdrop .ap-tg-dot-1{
  width:6px;height:6px;margin:-3px 0 0 -3px;background:#D4A24E;
  animation:ap-tg-dot-burst-1 .8s cubic-bezier(0.16,1,0.3,1) .12s 1 forwards;
}
#ap-tg-welcome-backdrop .ap-tg-dot-2{
  width:5px;height:5px;margin:-2.5px 0 0 -2.5px;background:#E8C47A;
  animation:ap-tg-dot-burst-2 .8s cubic-bezier(0.16,1,0.3,1) .16s 1 forwards;
}
#ap-tg-welcome-backdrop .ap-tg-dot-3{
  width:5.5px;height:5.5px;margin:-2.75px 0 0 -2.75px;background:#229ED9;
  animation:ap-tg-dot-burst-3 .8s cubic-bezier(0.16,1,0.3,1) .18s 1 forwards;
}
#ap-tg-welcome-backdrop .ap-tg-title{
  margin:0 0 8px;padding:0 6px;font-size:21px;font-weight:700;line-height:1.32;
  letter-spacing:-0.02em;color:#F8F4EC!important;word-break:break-word;text-wrap:balance;
}
#ap-tg-welcome-backdrop .ap-tg-subtitle{
  margin:0 auto 18px;max-width:340px;font-size:13.5px;font-weight:400;line-height:1.52;color:#A3AAB8;text-wrap:balance;
}
#ap-tg-welcome-backdrop .ap-tg-benefits{
  margin:0 0 20px;padding:4px 0;list-style:none;text-align:left;border-radius:16px;
  background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.07);
}
#ap-tg-welcome-backdrop .ap-tg-benefit-item{
  display:flex;align-items:center;gap:12px;padding:11px 14px;
}
#ap-tg-welcome-backdrop .ap-tg-benefit-item + .ap-tg-benefit-item{
  border-top:1px solid rgba(255,255,255,0.06);
}
#ap-tg-welcome-backdrop .ap-tg-benefit-icon{
  flex-shrink:0;width:34px;height:34px;border-radius:10px;
  display:inline-flex;align-items:center;justify-content:center;
  background:rgba(252,213,118,0.10);border:1px solid rgba(252,213,118,0.16);color:#FCD576;
}
#ap-tg-welcome-backdrop .ap-tg-benefit-text{font-size:13px;line-height:1.45;color:#A3AAB8}
#ap-tg-welcome-backdrop .ap-tg-benefit-text strong{font-weight:600;color:#F8F4EC}
#ap-tg-welcome-backdrop #ap-tg-join-btn{
  position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;gap:9px;
  width:100%;height:48px;padding:0 20px;border-radius:14px;border:none;
  background:linear-gradient(135deg,#29B6F6 0%,#229ED9 45%,#0088CC 100%);
  color:#FFFFFF!important;font-size:14.5px;font-weight:700;line-height:1;letter-spacing:-0.01em;
  text-decoration:none!important;
  box-shadow:0 10px 26px rgba(34,158,217,0.34),inset 0 1px 0 rgba(255,255,255,0.28);
  cursor:pointer;transition:transform .2s cubic-bezier(0.16,1,0.3,1),box-shadow .2s ease,filter .2s ease;
  -webkit-tap-highlight-color:transparent;
}
#ap-tg-welcome-backdrop #ap-tg-join-btn::after{
  content:"";position:absolute;top:0;left:0;width:44%;height:100%;
  background:linear-gradient(90deg,transparent 0%,rgba(255,255,255,0.30) 50%,transparent 100%);
  transform:translate3d(-160%,0,0) skewX(-22deg);
  animation:ap-tg-cta-sheen 4.2s cubic-bezier(0.25,0.8,0.25,1) .9s infinite;pointer-events:none;
}
#ap-tg-welcome-backdrop #ap-tg-join-btn:hover{
  transform:translate3d(0,-1.5px,0);
  box-shadow:0 14px 32px rgba(34,158,217,0.44),inset 0 1px 0 rgba(255,255,255,0.36);
  filter:brightness(1.04);
}
#ap-tg-welcome-backdrop #ap-tg-join-btn:active{transform:translate3d(0,0.5px,0) scale(0.985)}
#ap-tg-welcome-backdrop #ap-tg-join-btn:focus-visible{outline:2px solid #7DD3FC;outline-offset:2px}
#ap-tg-welcome-backdrop #ap-tg-join-btn svg,
#ap-tg-welcome-backdrop #ap-tg-join-btn span{position:relative;z-index:1;color:#FFFFFF!important}
#ap-tg-welcome-backdrop #ap-tg-skip-btn{
  display:inline-flex;align-items:center;justify-content:center;margin-top:10px;padding:8px 16px;
  border:none;border-radius:10px;background:transparent;color:#94A3B8;
  font-family:inherit;font-size:13px;font-weight:500;line-height:1.3;cursor:pointer;
  transition:color .18s ease,background-color .18s ease;-webkit-tap-highlight-color:transparent;
}
#ap-tg-welcome-backdrop #ap-tg-skip-btn:hover{color:#F8F4EC;background:rgba(255,255,255,0.06)}
#ap-tg-welcome-backdrop .ap-tg-thanks{
  padding:24px 8px 18px;animation:ap-tg-thanks-in .28s cubic-bezier(0.16,1,0.3,1) forwards;
}
#ap-tg-welcome-backdrop .ap-tg-thanks-icon{
  width:60px;height:60px;margin:0 auto 16px;border-radius:999px;
  display:flex;align-items:center;justify-content:center;
  background:rgba(16,185,129,0.15);border:1px solid rgba(52,211,153,0.38);
  color:#34D399;box-shadow:0 10px 28px rgba(16,185,129,0.22);
}
#ap-tg-welcome-backdrop .ap-tg-thanks-title{
  margin:0 0 8px;font-size:19px;font-weight:700;line-height:1.35;
  letter-spacing:-0.015em;color:#F8F4EC!important;text-wrap:balance;
}
#ap-tg-welcome-backdrop .ap-tg-thanks-sub{margin:0;font-size:13.5px;line-height:1.5;color:#A3AAB8}

/* Warm Cream Light Mode (html.light-mode) */
html.light-mode #ap-tg-welcome-backdrop{
  background:rgba(24,18,10,0.48);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-card{
  background:linear-gradient(165deg,#FFFDF8 0%,#FAF3E6 100%);
  border:1px solid rgba(180,140,80,0.24);
  box-shadow:inset 0 1px 0 rgba(255,255,255,0.90),0 24px 64px rgba(78,52,18,0.16);
  color:#241C14;
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-card::before{
  background:radial-gradient(ellipse at center,rgba(34,158,217,0.13) 0%,rgba(200,138,36,0.08) 54%,transparent 76%);
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-drag-handle{background:rgba(120,100,72,0.24)}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-util-btn{
  border-color:rgba(180,140,80,0.22);background:rgba(255,255,255,0.72);color:#786858;
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-util-btn:hover{
  background:#FFFFFF;border-color:rgba(180,140,80,0.40);color:#241C14;
}
html.light-mode #ap-tg-welcome-backdrop #ap-tg-copy-btn.is-copied{
  background:rgba(16,185,129,0.12);border-color:rgba(5,150,105,0.36);color:#059669;
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-copy-toast{
  background:#059669;box-shadow:0 6px 16px rgba(5,150,105,0.24);
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-badge{
  background:rgba(5,150,105,0.09);border-color:rgba(5,150,105,0.22);color:#047857;
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-emblem{
  background:linear-gradient(145deg,rgba(41,182,246,0.18) 0%,rgba(0,136,204,0.09) 100%);
  border-color:rgba(34,158,217,0.32);
  box-shadow:inset 0 1px 0 rgba(255,255,255,0.85),0 8px 22px rgba(34,158,217,0.18);
  color:#0284C7;
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-title,
html.light-mode #ap-tg-welcome-backdrop .ap-tg-thanks-title{color:#241C14!important}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-subtitle,
html.light-mode #ap-tg-welcome-backdrop .ap-tg-thanks-sub{color:#6B5D4F}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-benefits{
  background:rgba(255,255,255,0.78);border:1px solid rgba(180,140,80,0.16);
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-benefit-item + .ap-tg-benefit-item{
  border-top-color:rgba(180,140,80,0.12);
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-benefit-icon{
  background:rgba(200,138,36,0.10);border-color:rgba(200,138,36,0.20);color:#C88A24;
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-benefit-text{color:#6B5D4F}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-benefit-text strong{color:#241C14}
html.light-mode #ap-tg-welcome-backdrop #ap-tg-skip-btn{color:#786858}
html.light-mode #ap-tg-welcome-backdrop #ap-tg-skip-btn:hover{
  color:#241C14;background:rgba(180,140,80,0.10);
}
html.light-mode #ap-tg-welcome-backdrop .ap-tg-thanks-icon{
  background:rgba(5,150,105,0.11);border-color:rgba(5,150,105,0.28);
  color:#059669;box-shadow:0 8px 22px rgba(5,150,105,0.14);
}

/* Mobile Bottom Sheet (<= 640px) */
@media (max-width:640px){
  #ap-tg-welcome-backdrop{align-items:flex-end;justify-content:center;padding:0}
  #ap-tg-welcome-backdrop .ap-tg-card{
    width:100%;max-width:100%;border-radius:24px 24px 0 0;
    border-left:none;border-right:none;border-bottom:none;
    padding:10px 20px calc(20px + env(safe-area-inset-bottom,0px));
    max-height:92dvh;transform:translate3d(0,100%,0);opacity:1;
    animation:ap-tg-sheet-in .34s cubic-bezier(0.16,1,0.3,1) forwards;
  }
  #ap-tg-welcome-backdrop.is-closing .ap-tg-card{animation:ap-tg-sheet-out .18s ease-out forwards}
  #ap-tg-welcome-backdrop .ap-tg-drag-handle{display:block}
  #ap-tg-welcome-backdrop .ap-tg-utils{top:14px;right:14px}
  #ap-tg-welcome-backdrop .ap-tg-badge{margin-top:0;margin-bottom:14px}
  #ap-tg-welcome-backdrop .ap-tg-title{font-size:19px}
  #ap-tg-welcome-backdrop .ap-tg-subtitle{font-size:13px;margin-bottom:16px}
  #ap-tg-welcome-backdrop .ap-tg-benefits{margin-bottom:18px}
  #ap-tg-welcome-backdrop .ap-tg-benefit-item{padding:10px 12px;gap:11px}
}

/* GPU-Only Keyframes (transform & opacity strictly) */
@keyframes ap-tg-backdrop-in{from{opacity:0}to{opacity:1}}
@keyframes ap-tg-backdrop-out{from{opacity:1}to{opacity:0}}
@keyframes ap-tg-card-in{from{opacity:0;transform:translate3d(0,18px,0) scale(0.96)}to{opacity:1;transform:translate3d(0,0,0) scale(1)}}
@keyframes ap-tg-card-out{from{opacity:1;transform:translate3d(0,0,0) scale(1)}to{opacity:0;transform:translate3d(0,10px,0) scale(0.97)}}
@keyframes ap-tg-sheet-in{from{transform:translate3d(0,100%,0)}to{transform:translate3d(0,0,0)}}
@keyframes ap-tg-sheet-out{from{transform:translate3d(0,0,0);opacity:1}to{transform:translate3d(0,36px,0);opacity:0}}
@keyframes ap-tg-pulse-ring{0%{opacity:0.65;transform:scale(0.96)}100%{opacity:0;transform:scale(1.48)}}
@keyframes ap-tg-dot-burst-1{0%{opacity:0;transform:translate3d(0,0,0) scale(0.4)}28%{opacity:0.95}100%{opacity:0;transform:translate3d(-34px,-22px,0) scale(1.05)}}
@keyframes ap-tg-dot-burst-2{0%{opacity:0;transform:translate3d(0,0,0) scale(0.4)}28%{opacity:0.95}100%{opacity:0;transform:translate3d(36px,-18px,0) scale(1)}}
@keyframes ap-tg-dot-burst-3{0%{opacity:0;transform:translate3d(0,0,0) scale(0.4)}28%{opacity:0.9}100%{opacity:0;transform:translate3d(26px,28px,0) scale(0.95)}}
@keyframes ap-tg-cta-sheen{0%,74%{transform:translate3d(-160%,0,0) skewX(-22deg)}100%{transform:translate3d(340%,0,0) skewX(-22deg)}}
@keyframes ap-tg-thanks-in{from{opacity:0;transform:translate3d(0,8px,0) scale(0.97)}to{opacity:1;transform:translate3d(0,0,0) scale(1)}}

/* Reduced Motion Accessibility */
@media (prefers-reduced-motion:reduce){
  #ap-tg-welcome-backdrop,#ap-tg-welcome-backdrop .ap-tg-card,#ap-tg-welcome-backdrop .ap-tg-thanks{
    animation:none!important;opacity:1!important;transform:none!important;transition:none!important;
  }
  #ap-tg-welcome-backdrop .ap-tg-emblem-wrap::before,
  #ap-tg-welcome-backdrop .ap-tg-dot,
  #ap-tg-welcome-backdrop #ap-tg-join-btn::after{animation:none!important;display:none!important}
  #ap-tg-welcome-backdrop #ap-tg-join-btn:hover,
  #ap-tg-welcome-backdrop #ap-tg-join-btn:active,
  #ap-tg-welcome-backdrop .ap-tg-util-btn:active{transform:none!important}
}`;

        (document.head || document.documentElement).appendChild(style);
    }

    function buildBenefitRow(iconSvg, leadText, tailText) {
        var li = document.createElement('li');
        li.className = 'ap-tg-benefit-item';

        var iconWrap = document.createElement('span');
        iconWrap.className = 'ap-tg-benefit-icon';
        iconWrap.innerHTML = iconSvg;

        var textWrap = document.createElement('span');
        textWrap.className = 'ap-tg-benefit-text';

        var strong = document.createElement('strong');
        strong.textContent = leadText;
        textWrap.appendChild(strong);

        if (tailText) {
            textWrap.appendChild(document.createTextNode(' ' + tailText));
        }

        li.appendChild(iconWrap);
        li.appendChild(textWrap);
        return li;
    }

    function buildModalDOM(safeName) {
        var backdrop = document.createElement('div');
        backdrop.id = BACKDROP_ID;

        var card = document.createElement('div');
        card.className = 'ap-tg-card';
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.setAttribute('aria-labelledby', 'ap-tg-welcome-title');
        card.setAttribute('aria-describedby', 'ap-tg-welcome-desc');
        card.setAttribute('tabindex', '-1');

        var handle = document.createElement('div');
        handle.className = 'ap-tg-drag-handle';
        handle.setAttribute('aria-hidden', 'true');
        card.appendChild(handle);

        var utils = document.createElement('div');
        utils.className = 'ap-tg-utils';

        var copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.id = 'ap-tg-copy-btn';
        copyBtn.className = 'ap-tg-util-btn';
        copyBtn.setAttribute('aria-label', 'Sao chép liên kết nhóm Telegram');
        copyBtn.setAttribute('title', 'Sao chép liên kết nhóm');

        var copyIcon = document.createElement('span');
        copyIcon.className = 'ap-tg-copy-icon';
        copyIcon.style.display = 'inline-flex';
        copyIcon.innerHTML = SVG_COPY;

        var copyToast = document.createElement('span');
        copyToast.className = 'ap-tg-copy-toast';
        copyToast.setAttribute('aria-live', 'polite');

        copyBtn.appendChild(copyIcon);
        copyBtn.appendChild(copyToast);

        var closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.id = 'ap-tg-close-btn';
        closeBtn.className = 'ap-tg-util-btn';
        closeBtn.setAttribute('aria-label', 'Đóng');
        closeBtn.setAttribute('title', 'Đóng');
        closeBtn.innerHTML = SVG_CLOSE;

        utils.appendChild(copyBtn);
        utils.appendChild(closeBtn);
        card.appendChild(utils);

        var view = document.createElement('div');
        view.className = 'ap-tg-view';

        var badge = document.createElement('div');
        badge.className = 'ap-tg-badge';
        var badgeIcon = document.createElement('span');
        badgeIcon.style.display = 'inline-flex';
        badgeIcon.innerHTML = SVG_CHECK_SM;
        var badgeLabel = document.createElement('span');
        badgeLabel.textContent = 'Đăng ký thành công';
        badge.appendChild(badgeIcon);
        badge.appendChild(badgeLabel);
        view.appendChild(badge);

        var emblemWrap = document.createElement('div');
        emblemWrap.className = 'ap-tg-emblem-wrap';
        emblemWrap.setAttribute('aria-hidden', 'true');

        var dot1 = document.createElement('span');
        dot1.className = 'ap-tg-dot ap-tg-dot-1';
        var dot2 = document.createElement('span');
        dot2.className = 'ap-tg-dot ap-tg-dot-2';
        var dot3 = document.createElement('span');
        dot3.className = 'ap-tg-dot ap-tg-dot-3';

        var emblem = document.createElement('div');
        emblem.className = 'ap-tg-emblem';
        emblem.innerHTML = SVG_TELEGRAM_HERO;

        emblemWrap.appendChild(dot1);
        emblemWrap.appendChild(dot2);
        emblemWrap.appendChild(dot3);
        emblemWrap.appendChild(emblem);
        view.appendChild(emblemWrap);

        var title = document.createElement('h2');
        title.id = 'ap-tg-welcome-title';
        title.className = 'ap-tg-title';
        title.textContent = 'Chào mừng ' + (safeName || 'bạn') + ' gia nhập APhim!';
        view.appendChild(title);

        var subtitle = document.createElement('p');
        subtitle.id = 'ap-tg-welcome-desc';
        subtitle.className = 'ap-tg-subtitle';
        subtitle.textContent = 'Tham gia nhóm Telegram chính thức của APhim để nhận quyền lợi ưu tiên:';
        view.appendChild(subtitle);

        var benefitsList = document.createElement('ul');
        benefitsList.className = 'ap-tg-benefits';
        benefitsList.appendChild(
            buildBenefitRow(
                SVG_BENEFIT_BOLT,
                'Cập nhật phim mới & tập mới nhanh nhất',
                'ngay khi vừa lên sóng'
            )
        );
        benefitsList.appendChild(
            buildBenefitRow(
                SVG_BENEFIT_SHIELD,
                'Nhận link dự phòng tức thì',
                'mỗi khi nhà mạng chặn truy cập'
            )
        );
        benefitsList.appendChild(
            buildBenefitRow(
                SVG_BENEFIT_SPARK,
                'Yêu cầu phim & ưu tiên thông báo bản 4K / Song Ngữ',
                ''
            )
        );
        view.appendChild(benefitsList);

        var joinBtn = document.createElement('a');
        joinBtn.id = 'ap-tg-join-btn';
        joinBtn.href = TELEGRAM_URL;
        joinBtn.target = '_blank';
        joinBtn.rel = 'noopener noreferrer';

        var joinIcon = document.createElement('span');
        joinIcon.style.display = 'inline-flex';
        joinIcon.innerHTML = SVG_TELEGRAM_BTN;

        var joinText = document.createElement('span');
        joinText.textContent = 'Tham gia nhóm Telegram ngay';

        joinBtn.appendChild(joinIcon);
        joinBtn.appendChild(joinText);
        view.appendChild(joinBtn);

        var skipBtn = document.createElement('button');
        skipBtn.type = 'button';
        skipBtn.id = 'ap-tg-skip-btn';
        skipBtn.textContent = 'Để sau, vào xem phim ngay';
        view.appendChild(skipBtn);

        card.appendChild(view);
        backdrop.appendChild(card);

        return {
            backdrop: backdrop,
            card: card,
            view: view,
            copyBtn: copyBtn,
            copyIcon: copyIcon,
            copyToast: copyToast,
            closeBtn: closeBtn,
            joinBtn: joinBtn,
            skipBtn: skipBtn
        };
    }

    function renderThankYouState(view) {
        while (view.firstChild) {
            view.removeChild(view.firstChild);
        }

        var box = document.createElement('div');
        box.className = 'ap-tg-thanks';
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');

        var iconWrap = document.createElement('div');
        iconWrap.className = 'ap-tg-thanks-icon';
        iconWrap.innerHTML = SVG_THANK_YOU_CHECK;

        var heading = document.createElement('h2');
        heading.id = 'ap-tg-welcome-title';
        heading.className = 'ap-tg-thanks-title';
        heading.textContent = 'Cảm ơn bạn đã tham gia cộng đồng APhim!';

        var sub = document.createElement('p');
        sub.id = 'ap-tg-welcome-desc';
        sub.className = 'ap-tg-thanks-sub';
        sub.textContent = 'Chúc bạn xem phim thật mượt mà';

        box.appendChild(iconWrap);
        box.appendChild(heading);
        box.appendChild(sub);
        view.appendChild(box);
    }

    function lockPageScroll() {
        if (document.documentElement) {
            document.documentElement.classList.add(BODY_LOCK_CLASS);
        }
        if (document.body) {
            document.body.classList.add(BODY_LOCK_CLASS);
        }
    }

    function unlockPageScroll() {
        if (document.documentElement) {
            document.documentElement.classList.remove(BODY_LOCK_CLASS);
        }
        if (document.body) {
            document.body.classList.remove(BODY_LOCK_CLASS);
        }
    }

    function showTelegramWelcomeModal(opts) {
        var options = (opts && typeof opts === 'object') ? opts : {};
        var force = options.force === true;

        if (!document.body) {
            document.addEventListener('DOMContentLoaded', function onReady() {
                document.removeEventListener('DOMContentLoaded', onReady);
                showTelegramWelcomeModal(options);
            });
            return false;
        }

        var existing = document.getElementById(BACKDROP_ID);
        if (existing) {
            if (!force) return false;
            if (typeof activeCleanup === 'function') {
                activeCleanup(true);
            } else if (existing.parentNode) {
                existing.parentNode.removeChild(existing);
                unlockPageScroll();
            }
        }

        if (!force && safeSessionGet(SESSION_SHOWN_KEY) === '1') {
            return false;
        }

        safeSessionSet(SESSION_SHOWN_KEY, '1');
        injectStyles();

        var safeName = sanitizeUserName(typeof opts === 'string' ? opts : options.userName);
        var prevActiveElement = document.activeElement;
        var dom = buildModalDOM(safeName);

        var isClosing = false;
        var hasJoined = false;
        var copyTimer = null;
        var autoCloseTimer = null;
        var exitTimer = null;

        function clearTimers() {
            if (copyTimer) {
                window.clearTimeout(copyTimer);
                copyTimer = null;
            }
            if (autoCloseTimer) {
                window.clearTimeout(autoCloseTimer);
                autoCloseTimer = null;
            }
            if (exitTimer) {
                window.clearTimeout(exitTimer);
                exitTimer = null;
            }
        }

        function onKeyDown(e) {
            if (e.key === 'Escape' || e.keyCode === 27) {
                e.preventDefault();
                closeModal('escape');
                return;
            }
            if (e.key === 'Tab') {
                var focusables = dom.card.querySelectorAll('a[href], button:not([disabled])');
                if (!focusables || focusables.length === 0) return;
                var first = focusables[0];
                var last = focusables[focusables.length - 1];
                if (e.shiftKey) {
                    if (document.activeElement === first || document.activeElement === dom.card) {
                        e.preventDefault();
                        last.focus();
                    }
                } else if (document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                }
            }
        }

        function teardownNow() {
            clearTimers();
            document.removeEventListener('keydown', onKeyDown, true);
            unlockPageScroll();
            if (dom.backdrop.parentNode) {
                dom.backdrop.parentNode.removeChild(dom.backdrop);
            }
            if (activeCleanup === cleanupForce) {
                activeCleanup = null;
            }
            if (prevActiveElement && typeof prevActiveElement.focus === 'function' && document.contains(prevActiveElement)) {
                try {
                    prevActiveElement.focus({ preventScroll: true });
                } catch (_) {}
            }
        }

        function cleanupForce(immediate) {
            if (immediate) {
                isClosing = true;
                teardownNow();
            }
        }

        function closeModal(reason) {
            if (isClosing) return;
            isClosing = true;

            clearTimers();
            document.removeEventListener('keydown', onKeyDown, true);
            unlockPageScroll();

            if (!hasJoined) {
                trackEvent('telegram_welcome_dismiss', { source: reason || 'dismiss' });
            }

            if (prefersReducedMotion()) {
                teardownNow();
                return;
            }

            dom.backdrop.classList.add('is-closing');
            exitTimer = window.setTimeout(teardownNow, EXIT_DURATION_MS);
        }

        activeCleanup = cleanupForce;

        dom.closeBtn.addEventListener('click', function () {
            closeModal('close_btn');
        });

        dom.skipBtn.addEventListener('click', function () {
            closeModal('skip_btn');
        });

        dom.backdrop.addEventListener('click', function (e) {
            if (e.target === dom.backdrop) {
                closeModal('backdrop');
            }
        });

        dom.copyBtn.addEventListener('click', function () {
            copyTextToClipboard(TELEGRAM_URL).then(function () {
                if (isClosing) return;
                if (copyTimer) window.clearTimeout(copyTimer);
                dom.copyBtn.classList.add('is-copied');
                dom.copyIcon.innerHTML = SVG_CHECK_UTIL;
                dom.copyToast.textContent = 'Đã chép';
                copyTimer = window.setTimeout(function () {
                    copyTimer = null;
                    if (isClosing) return;
                    dom.copyBtn.classList.remove('is-copied');
                    dom.copyIcon.innerHTML = SVG_COPY;
                    dom.copyToast.textContent = '';
                }, COPY_FEEDBACK_MS);
            });
        });

        dom.joinBtn.addEventListener('click', function () {
            if (hasJoined || isClosing) return;
            hasJoined = true;
            trackEvent('telegram_welcome_join', { source: 'post_register' });

            if (copyTimer) {
                window.clearTimeout(copyTimer);
                copyTimer = null;
            }

            renderThankYouState(dom.view);
            autoCloseTimer = window.setTimeout(function () {
                autoCloseTimer = null;
                closeModal('join_complete');
            }, THANK_YOU_CLOSE_MS);
        });

        document.addEventListener('keydown', onKeyDown, true);
        lockPageScroll();
        document.body.appendChild(dom.backdrop);

        try {
            dom.card.focus({ preventScroll: true });
        } catch (_) {}

        return true;
    }

    window.showTelegramWelcomeModal = showTelegramWelcomeModal;

    /* One-Shot Redirect Flag Support (Standalone /register flows) */
    function checkJustRegisteredFlag() {
        var raw = safeSessionGet(SESSION_JUST_REGISTERED_KEY);
        if (!raw) return;
        safeSessionRemove(SESSION_JUST_REGISTERED_KEY);

        var userName = '';
        try {
            var parsed = JSON.parse(raw);
            if (typeof parsed === 'string') {
                userName = parsed;
            } else if (parsed && typeof parsed === 'object') {
                userName = parsed.userName || parsed.name || '';
            }
        } catch (_) {
            if (raw !== '1' && raw !== 'true') {
                userName = raw;
            }
        }

        window.setTimeout(function () {
            showTelegramWelcomeModal({ userName: userName });
        }, 350);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', checkJustRegisteredFlag, { once: true });
    } else {
        checkJustRegisteredFlag();
    }
})();

(function () {
    'use strict';

    var hostname = window.location.hostname;
    var isLocal = hostname === 'localhost' ||
                  hostname === '127.0.0.1' ||
                  hostname === '::1' ||
                  hostname === '0.0.0.0' ||
                  hostname === '' ||
                  hostname.endsWith('.local') ||
                  hostname.endsWith('.internal') ||
                  hostname.startsWith('192.168.') ||
                  hostname.startsWith('10.') ||
                  /^172.(1[6-9]|2[0-9]|3[0-1])./.test(hostname) ||
                  window.location.protocol === 'file:' ||
                  window.location.search.indexOf('allow_devtools=1') !== -1;

    var isSeoBot = /googlebot|google-inspectiontool|inspectiontool|storebot-google|googleother|bingbot|yandexbot|baiduspider|applebot|petalbot|bytespider|chrome-lighthouse|headlesschrome/i.test(navigator.userAgent || '');

    if (isLocal || isSeoBot) {
        return;
    }

    var TRAP_REDIRECT_URL = 'https://youtu.be/vLa5jvCJMGk?si=jZknktQr6iKtXRO6';
    var isBlocked = false;

    function triggerRedirectTrap() {
        if (isBlocked) return;
        isBlocked = true;
        try {
            window.location.replace(TRAP_REDIRECT_URL);
        } catch (e) {
            window.location.href = TRAP_REDIRECT_URL;
        }
    }

    // Lightweight event-driven guards only (zero timers, zero periodic allocations):
    // F12 / Ctrl+Shift+I/J/C / Ctrl+U / Ctrl+S (+ macOS Cmd+Opt variants).
    window.addEventListener('keydown', function (event) {
        var key = String(event.key || '').toLowerCase();
        var keyCode = event.keyCode || event.which;
        var isF12 = key === 'f12' || keyCode === 123;
        var isInspect = event.ctrlKey && event.shiftKey && (key === 'i' || key === 'j' || key === 'c');
        var isViewSource = event.ctrlKey && (key === 'u' || keyCode === 85);
        var isSave = event.ctrlKey && (key === 's' || keyCode === 83);
        var isMacInspect = event.metaKey && event.altKey && (key === 'i' || key === 'j' || key === 'c');
        var isMacViewSource = event.metaKey && event.altKey && key === 'u';

        if (isF12 || isInspect || isViewSource || isSave || isMacInspect || isMacViewSource) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            triggerRedirectTrap();
            return false;
        }
    }, true);

    // Block the context menu everywhere except text inputs (comment boxes, search, ...).
    window.addEventListener('contextmenu', function (event) {
        var tag = event.target && event.target.tagName ? event.target.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea') return true;
        event.preventDefault();
        event.stopPropagation();
        return false;
    }, true);

    // ⚡ PERF: The bundled "disable-devtool" library was removed on purpose.
    // Its periodic timer loop printed a 50×500 object array on every tick
    // (forever on desktop, first 5s on mobile) → constant main-thread
    // allocations, GC pressure and Long Tasks (TBT/INP) for every real visitor, plus
    // false-positive redirects (window-size heuristics trip on browser side panels / zoom).
    // The shortcut + context-menu guards above are event-driven and cost nothing at idle.
})();

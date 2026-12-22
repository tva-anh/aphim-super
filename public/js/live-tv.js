/* ==========================================================================
   APHIM LIVE TV (/xem-tv) — LIVE HLS ENGINE & SPA CHANNEL ZAPPER
   hls.js v1.5.20 (Live-Tuned) + iOS/iPadOS Native HLS (AVPlayer)
   0-Reload SPA Zapping | Multi-Source Failover | Smart TV OSD & Shortcuts
   ========================================================================== */
(function () {
  'use strict';

  var STORAGE_FAVS = 'aphim_tv_favs';
  var STORAGE_LAST = 'aphim_tv_last_channel';
  var STORAGE_VOL = 'aphim_tv_vol';
  var STORAGE_VIEW = 'aphim_tv_view_mode';

  var bootstrap = window.__APHIM_LIVE_TV__ || {};
  var channels = Array.isArray(bootstrap.channels) ? bootstrap.channels : [];
  var categories = Array.isArray(bootstrap.categories) ? bootstrap.categories : [];
  if (!channels.length) return;

  var channelBySlug = Object.create(null);
  var catNameById = Object.create(null);
  for (var cIdx = 0; cIdx < categories.length; cIdx++) {
    if (categories[cIdx] && categories[cIdx].id) {
      catNameById[categories[cIdx].id] = categories[cIdx].name || categories[cIdx].id;
    }
  }

  function normalizeVi(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function compactText(str) {
    return normalizeVi(str).replace(/\s+/g, '');
  }

  for (var i = 0; i < channels.length; i++) {
    var item = channels[i];
    if (!item || !item.slug) continue;
    var catLabel = catNameById[item.category] || item.provider || '';
    var tagStr = Array.isArray(item.tags) ? item.tags.join(' ') : '';
    item._numStr = String(item.number || String(i + 1).padStart(2, '0'));
    item._numInt = parseInt(item._numStr, 10) || (i + 1);
    item._searchNorm = normalizeVi([item.name, item.shortName, item.slug, item.provider, catLabel, tagStr, item.description, item._numStr].join(' '));
    item._searchCompact = compactText([item.name, item.shortName, item.slug, item._numStr].join(' '));
    channelBySlug[item.slug] = item;
  }

  /* ── DOM References ── */
  var video = document.getElementById('tvVideoPlayer');
  var wrapper = document.getElementById('tv-player-wrapper');
  var clickzone = document.getElementById('tv-clickzone');
  var radioStage = document.getElementById('tv-radio-stage');
  var radioBackdrop = document.getElementById('tvRadioBackdrop');
  var radioBadge = document.getElementById('tvRadioBadge');
  var radioTitle = document.getElementById('tvRadioTitle');
  var centerBezel = document.getElementById('tv-center-bezel');
  var centerBezelIcon = document.getElementById('tv-center-bezel-icon');
  var bufferingOverlay = document.getElementById('tv-buffering-overlay');
  var bufferingText = document.getElementById('tvBufferingText');
  var bufferingSwitchBtn = document.getElementById('tvBufferingSwitchBtn');
  var unmutePill = document.getElementById('tv-unmute-pill');
  var errorOverlay = document.getElementById('tv-error-overlay');
  var errorTitle = document.getElementById('tvErrorTitle');
  var errorDesc = document.getElementById('tvErrorDesc');
  var errRetryBtn = document.getElementById('tvErrRetryBtn');
  var errBackupBtn = document.getElementById('tvErrBackupBtn');
  var errNextBtn = document.getElementById('tvErrNextBtn');
  var errReportBtn = document.getElementById('tvErrReportBtn');
  var channelOsd = document.getElementById('tv-channel-osd');
  var osdBadge = document.getElementById('tvOsdBadge');
  var osdName = document.getElementById('tvOsdName');
  var osdSub = document.getElementById('tvOsdSub');
  var digitOsd = document.getElementById('tv-digit-osd');
  var digitValue = document.getElementById('tvDigitValue');

  /* HUD Top & Bottom */
  var hudBadge = document.getElementById('tvHudBadge');
  var hudName = document.getElementById('tvHudName');
  var hudQuality = document.getElementById('tvHudQuality');
  var hudSignal = document.getElementById('tvHudSignal');
  var hudSignalText = document.getElementById('tvHudSignalText');
  var hudFav = document.getElementById('tvHudFav');
  var hudDrawerBtn = document.getElementById('tvHudDrawerBtn');

  var btnPlay = document.getElementById('tvBtnPlay');
  var iconPlay = document.getElementById('tvIconPlay');
  var iconPause = document.getElementById('tvIconPause');
  var btnPrev = document.getElementById('tvBtnPrev');
  var btnNext = document.getElementById('tvBtnNext');
  var livePill = document.getElementById('tvLivePill');
  var livePillText = document.getElementById('tvLivePillText');
  var btnMute = document.getElementById('tvBtnMute');
  var iconVolHigh = document.getElementById('tvIconVolHigh');
  var iconVolLow = document.getElementById('tvIconVolLow');
  var iconVolMute = document.getElementById('tvIconVolMute');
  var volRange = document.getElementById('tvVolRange');
  var volFill = document.getElementById('tvVolFill');
  var volDot = document.getElementById('tvVolDot');

  var sourceWrap = document.getElementById('tvSourceWrap');
  var btnSource = document.getElementById('tvBtnSource');
  var sourceBtnText = document.getElementById('tvSourceBtnText');
  var sourceMenu = document.getElementById('tvSourceMenu');
  var sourceMenuList = document.getElementById('tvSourceMenuList');

  var btnQuality = document.getElementById('tvBtnQuality');
  var qualityChip = document.getElementById('tvQualityChip');
  var qualityMenu = document.getElementById('tvQualityMenu');
  var qualityMenuList = document.getElementById('tvQualityMenuList');

  var btnTheater = document.getElementById('tvBtnTheater');
  var btnPip = document.getElementById('tvBtnPip');
  var btnFullscreen = document.getElementById('tvBtnFullscreen');
  var iconFsEnter = document.getElementById('tvIconFsEnter');
  var iconFsExit = document.getElementById('tvIconFsExit');

  /* Fullscreen Drawer */
  var fsDrawer = document.getElementById('tvFsDrawer');
  var fsDrawerClose = document.getElementById('tvFsDrawerClose');
  var fsSearchInput = document.getElementById('tvFsSearchInput');
  var fsDrawerList = document.getElementById('tvFsDrawerList');

  /* Page Chrome & Sidebar */
  var breadcrumbChannel = document.getElementById('tvBreadcrumbChannel');
  var btnExpandStage = document.getElementById('tvBtnExpandStage');
  var expandStageText = document.getElementById('tvExpandStageText');
  var cinemaOverlay = document.getElementById('tvCinemaOverlay');
  var cinemaExitHint = document.getElementById('tvCinemaExitHint');
  var notFoundBanner = document.getElementById('tvNotFoundBanner');
  var notFoundClose = document.getElementById('tvNotFoundClose');

  var mainContainer = document.getElementById('tvMainContainer');
  var nowBottom = document.getElementById('tvNowBottom') || document.querySelector('.tv-now-bottom');
  var nowBadge = document.getElementById('tvNowBadge');
  var nowName = document.getElementById('tvNowName');
  var nowQualityTag = document.getElementById('tvNowQualityTag');
  var nowCategory = document.getElementById('tvNowCategory');
  var nowNumber = document.getElementById('tvNowNumber');
  var nowDesc = document.getElementById('tvNowDesc');
  var inlineSources = document.getElementById('tvInlineSources');
  var inlineSourcesHadLabel = Boolean(inlineSources && inlineSources.querySelector('.tv-inline-src-label'));
  var quickPrev = document.getElementById('tvQuickPrev');
  var quickNext = document.getElementById('tvQuickNext');
  var quickFav = document.getElementById('tvQuickFav');
  var quickTheater = document.getElementById('tvQuickTheater');
  var quickShare = document.getElementById('tvQuickShare');
  var quickHelp = document.getElementById('tvQuickHelp');

  /* VTVgo Horizontal Quick-Zap Logo Ribbon */
  var quickRibbon = document.getElementById('tvQuickRibbon');
  var ribbonTrack = document.getElementById('tvRibbonTrack');
  var ribbonPrevBtn = document.getElementById('tvRibbonPrev');
  var ribbonNextBtn = document.getElementById('tvRibbonNext');

  var searchInput = document.getElementById('tvSearchInput');
  var searchClear = document.getElementById('tvSearchClear');
  var catTabs = document.getElementById('tvCatTabs');
  var favTabCount = document.getElementById('tvFavTabCount');
  var listCount = document.getElementById('tvListCount');
  var channelListEl = document.getElementById('tvChannelList');
  var emptyState = document.getElementById('tvEmptyState');
  var emptyTitle = document.getElementById('tvEmptyTitle');
  var emptyDesc = document.getElementById('tvEmptyDesc');
  var emptyResetBtn = document.getElementById('tvEmptyResetBtn');
  var viewGridBtn = document.getElementById('tvViewGridBtn');
  var viewListBtn = document.getElementById('tvViewListBtn');

  var shortcutsModal = document.getElementById('tvShortcutsModal');
  var shortcutsClose = document.getElementById('tvShortcutsClose');

  if (!video || !wrapper) return;

  /* ── Runtime State ── */
  var state = {
    currentChannel: null,
    streamIndex: 0,
    hls: null,
    useNativeHls: false,
    sessionId: 0,
    mediaRecoverCount: 0,
    activeCategory: 'all',
    searchQuery: '',
    favorites: loadFavorites(),
    filteredSlugs: channels.map(function (c) { return c.slug; }),
    controlsTimer: null,
    osdTimer: null,
    watchdogTimer: null,
    bufferHintTimer: null,
    liveSyncInterval: null,
    digitBuffer: '',
    digitTimer: null,
    isBehindLive: false,
    isWebFullscreen: false,
    isTheater: false,
    isSidebarExpanded: false,
    isFsDrawerOpen: false,
    isTouchDevice: Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches),
    lastPointerType: (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ? 'touch' : 'mouse',
    lastHiddenAt: 0,
    isSwitching: false,
    userPaused: false,
    selectedLevel: -1,
    availableLevels: []
  };

  /* ── Safe Storage Helpers ── */
  function readStorage(key, fallback) {
    try {
      var val = localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeStorage(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (_) { }
  }

  function loadFavorites() {
    try {
      var raw = readStorage(STORAGE_FAVS, '[]');
      var arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter(function (s) { return typeof s === 'string'; }) : [];
    } catch (_) {
      return [];
    }
  }

  function saveFavorites() {
    writeStorage(STORAGE_FAVS, JSON.stringify(state.favorites));
  }

  function isFavorite(slug) {
    return state.favorites.indexOf(slug) !== -1;
  }

  function notify(msg, type) {
    if (typeof window.showToast === 'function') {
      try {
        window.showToast(msg, type || 'info');
        return;
      } catch (_) { }
    }
    if (channelOsd && osdName && osdSub) {
      osdName.textContent = msg;
      osdSub.textContent = state.currentChannel ? state.currentChannel.name : 'APhim Live TV';
      triggerOsd();
    }
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ── Broadcast Vector Logo Builder (APhimTvLogos SVG with safe fallback) ── */
  function mapLogoVariant(sizeClassOrVariant) {
    if (sizeClassOrVariant === 'tile' || sizeClassOrVariant === 'ribbon' || sizeClassOrVariant === 'list' || sizeClassOrVariant === 'hud') {
      return sizeClassOrVariant;
    }
    if (sizeClassOrVariant === 'tv-badge--lg') return 'tile';
    if (sizeClassOrVariant === 'tv-badge--md') return 'hud';
    return 'hud';
  }

  function renderBadgeHtml(ch, sizeClassOrVariant) {
    var variant = mapLogoVariant(sizeClassOrVariant);
    if (window.APhimTvLogos && typeof window.APhimTvLogos.renderSvg === 'function') {
      try {
        var svg = window.APhimTvLogos.renderSvg(ch, variant);
        if (svg && typeof svg === 'string') return svg;
      } catch (_) { }
    }
    var logo = (ch && ch.logo && typeof ch.logo === 'object') ? ch.logo : {};
    var code = String(logo.code || (ch && ch.shortName) || 'TV').trim();
    var isVtv = logo.type === 'vtv-badge';
    var from = String(logo.from || '#1d4ed8');
    var to = String(logo.to || '#1e3a8a');
    var accent = String(logo.accent || '#fcd576');
    var prefix = code;
    var suffix = '';
    if (isVtv && /^VTV/i.test(code) && code.length > 3) {
      prefix = 'VTV';
      suffix = code.slice(3).trim();
    } else if (/^(HTV|THVL|SCTV)\s*\d+/i.test(code)) {
      var m = code.match(/^(HTV|THVL|SCTV)\s*(.+)$/i);
      if (m) {
        prefix = m[1].toUpperCase();
        suffix = m[2].trim();
      }
    }
    var lenCls = code.length >= 6 ? ' is-compact' : (code.length >= 5 ? ' is-medium' : '');
    var tri = isVtv ? '<span class="tv-badge-tri" aria-hidden="true"><i></i><i></i><i></i></span>' : '';
    var sufHtml = suffix ? '<em class="tv-badge-accent">' + escapeHtml(suffix) + '</em>' : '';
    var fallbackSize = (sizeClassOrVariant && String(sizeClassOrVariant).indexOf('tv-badge--') === 0)
      ? sizeClassOrVariant
      : (variant === 'tile' ? 'tv-badge--lg' : 'tv-badge--sm');
    return (
      '<span class="tv-badge ' + fallbackSize + ' ' + (isVtv ? 'tv-badge--vtv' : 'tv-badge--std') + lenCls +
      '" style="--tv-b-from:' + escapeHtml(from) + ';--tv-b-to:' + escapeHtml(to) + ';--tv-b-accent:' + escapeHtml(accent) + '">' +
      tri +
      '<span class="tv-badge-code"><span>' + escapeHtml(prefix) + '</span>' + sufHtml + '</span>' +
      '</span>'
    );
  }
  var buildBadgeHtml = renderBadgeHtml;

  function applyChannelGlow(ch) {
    if (!ch) return;
    var accent = '';
    if (window.APhimTvLogos && typeof window.APhimTvLogos.getAccentColor === 'function') {
      try {
        accent = window.APhimTvLogos.getAccentColor(ch.slug) || '';
      } catch (_) { }
    }
    if (!accent && ch.logo) {
      accent = ch.logo.from || ch.logo.accent || '';
    }
    if (accent) {
      document.documentElement.style.setProperty('--tv-active-glow', accent);
    }
  }

  /* ── Apple / iOS Safari Native HLS Detection ── */
  function shouldUseAppleNativeHls() {
    var ua = navigator.userAgent || '';
    var isAppleTouch = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var canNative = Boolean(video.canPlayType && video.canPlayType('application/vnd.apple.mpegurl'));
    var hlsSupported = Boolean(window.Hls && typeof window.Hls.isSupported === 'function' && window.Hls.isSupported());
    if (isAppleTouch && canNative) return true;
    if (!hlsSupported && canNative) return true;
    return false;
  }

  /* ── Signal Status Indicator ── */
  function setSignal(status, label) {
    if (!hudSignal || !hudSignalText) return;
    hudSignal.classList.remove('is-ok', 'is-warn', 'is-err', 'is-loading');
    hudSignal.classList.add('is-' + status);
    hudSignalText.textContent = label;
  }

  /* ── Buffering & Error Overlays ── */
  function showBuffering(msg, allowBackupHint) {
    if (errorOverlay) errorOverlay.classList.add('tv-hidden');
    if (bufferingText && msg) bufferingText.textContent = msg;
    if (bufferingSwitchBtn) bufferingSwitchBtn.classList.add('tv-hidden');
    if (bufferingOverlay) bufferingOverlay.classList.remove('tv-hidden');
    clearTimeout(state.bufferHintTimer);
    if (allowBackupHint && state.currentChannel && state.currentChannel.streams && state.currentChannel.streams.length > 1) {
      state.bufferHintTimer = setTimeout(function () {
        if (bufferingSwitchBtn && bufferingOverlay && !bufferingOverlay.classList.contains('tv-hidden')) {
          bufferingSwitchBtn.classList.remove('tv-hidden');
        }
      }, 3200);
    }
  }

  function hideBuffering() {
    clearTimeout(state.bufferHintTimer);
    if (bufferingOverlay) bufferingOverlay.classList.add('tv-hidden');
    if (bufferingSwitchBtn) bufferingSwitchBtn.classList.add('tv-hidden');
  }

  function showErrorCard(titleText, descText) {
    hideBuffering();
    if (unmutePill) unmutePill.classList.add('tv-hidden');
    setSignal('err', 'Mất tín hiệu');
    if (errorTitle) errorTitle.textContent = titleText || 'Kênh tạm thời gián đoạn tín hiệu';
    if (errorDesc) errorDesc.textContent = descText || 'Luồng phát sóng từ nhà đài đang phản hồi chậm hoặc tạm bảo trì.';
    var hasMulti = Boolean(state.currentChannel && state.currentChannel.streams && state.currentChannel.streams.length > 1);
    if (errBackupBtn) errBackupBtn.classList.toggle('tv-hidden', !hasMulti);
    if (errorOverlay) errorOverlay.classList.remove('tv-hidden');
    showControls(true);
  }

  function hideErrorCard() {
    if (errorOverlay) errorOverlay.classList.add('tv-hidden');
  }

  /* ── Smart TV OSD Toast & Center Bezel ── */
  function hideOsd() {
    clearTimeout(state.osdTimer);
    if (channelOsd) channelOsd.classList.remove('is-visible');
  }

  function triggerOsd() {
    // Disabled intentionally: channel info is already shown cleanly in the bar below player.
  }

  function popCenterBezel(type) {
    if (!centerBezel || !centerBezelIcon) return;
    var svg = '';
    if (type === 'play') {
      svg = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.53.85l10.6-6.86a1 1 0 0 0 0-1.7L9.53 4.29A1 1 0 0 0 8 5.14z"/></svg>';
    } else if (type === 'pause') {
      svg = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.2" height="15" rx="1.4"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4"/></svg>';
    } else if (type === 'mute') {
      svg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>';
    } else if (type === 'unmute') {
      svg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
    }
    centerBezelIcon.innerHTML = svg;
    centerBezel.classList.remove('is-pop');
    void centerBezel.offsetWidth;
    centerBezel.classList.add('is-pop');
  }

  /* ── Controls Auto-Hide ── */
  function anyMenuOpen() {
    return (
      (sourceMenu && !sourceMenu.classList.contains('tv-hidden')) ||
      (qualityMenu && !qualityMenu.classList.contains('tv-hidden')) ||
      state.isFsDrawerOpen
    );
  }

  function closeAllFlyouts() {
    if (sourceMenu) sourceMenu.classList.add('tv-hidden');
    if (qualityMenu) qualityMenu.classList.add('tv-hidden');
    if (btnSource) btnSource.setAttribute('aria-expanded', 'false');
    if (btnQuality) btnQuality.setAttribute('aria-expanded', 'false');
    wrapper.classList.remove('is-menu-open');
  }

  function showControls(keepVisible) {
    wrapper.classList.remove('is-controls-hidden', 'is-cursor-hidden');
    clearTimeout(state.controlsTimer);
    if (keepVisible || video.paused || anyMenuOpen() || (errorOverlay && !errorOverlay.classList.contains('tv-hidden'))) {
      return;
    }
    var hideDelay = state.lastPointerType === 'touch' ? 3000 : 2800;
    state.controlsTimer = setTimeout(function () {
      if (!video.paused && !anyMenuOpen()) {
        wrapper.classList.add('is-controls-hidden');
        if (state.lastPointerType !== 'touch') wrapper.classList.add('is-cursor-hidden');
      }
    }, hideDelay);
  }

  function hideControlsNow() {
    if ((state.userPaused && video.paused) || anyMenuOpen() || (errorOverlay && !errorOverlay.classList.contains('tv-hidden'))) return;
    clearTimeout(state.controlsTimer);
    wrapper.classList.add('is-controls-hidden');
  }

  function forceHideControls() {
    clearTimeout(state.controlsTimer);
    wrapper.classList.add('is-controls-hidden');
  }

  /* ── Play/Pause & Volume UI Sync ── */
  function syncPlayState() {
    var paused = video.paused;
    if (iconPlay) iconPlay.classList.toggle('tv-hidden', !paused);
    if (iconPause) iconPause.classList.toggle('tv-hidden', paused);
    if (radioStage) radioStage.classList.toggle('is-paused', paused);
    if (document.body) document.body.classList.toggle('tv-is-paused', paused);
    if (mainContainer) mainContainer.classList.toggle('tv-is-paused', paused);
    if (paused) {
      if (state.userPaused && !state.isSwitching) {
        showControls(true);
        updateLiveEdgeStatus();
      }
    } else {
      state.isSwitching = false;
      state.userPaused = false;
      if (!wrapper.classList.contains('is-controls-hidden')) {
        showControls(false);
      }
    }
  }

  function syncVolumeUI() {
    var effVol = video.muted ? 0 : video.volume;
    var pct = Math.round(effVol * 100);
    if (volRange) volRange.value = String(effVol);
    if (volFill) volFill.style.width = pct + '%';
    if (volDot) volDot.style.left = pct + '%';
    if (iconVolMute) iconVolMute.classList.toggle('tv-hidden', effVol > 0);
    if (iconVolLow) iconVolLow.classList.toggle('tv-hidden', !(effVol > 0 && effVol < 0.5));
    if (iconVolHigh) iconVolHigh.classList.toggle('tv-hidden', !(effVol >= 0.5));
    if (!video.muted && effVol > 0 && unmutePill) {
      unmutePill.classList.add('tv-hidden');
    }
  }

  function applySavedVolume() {
    var saved = parseFloat(readStorage(STORAGE_VOL, '1'));
    if (!Number.isFinite(saved) || saved < 0 || saved > 1) saved = 1;
    video.volume = saved > 0 ? saved : 1;
    video.muted = false;
    syncVolumeUI();
  }

  function togglePlayPause() {
    if (!state.currentChannel) return;
    if (video.paused) {
      state.userPaused = false;
      if (state.isBehindLive) {
        jumpToLiveEdge(true);
      } else {
        attemptPlayback(state.sessionId);
      }
      popCenterBezel('play');
    } else {
      state.userPaused = true;
      video.pause();
      popCenterBezel('pause');
    }
  }

  function toggleMute() {
    if (video.muted || video.volume === 0) {
      video.muted = false;
      if (video.volume === 0) {
        var restored = parseFloat(readStorage(STORAGE_VOL, '0.85'));
        video.volume = (Number.isFinite(restored) && restored > 0.05) ? restored : 0.85;
      }
      if (unmutePill) unmutePill.classList.add('tv-hidden');
      popCenterBezel('unmute');
    } else {
      video.muted = true;
      popCenterBezel('mute');
    }
    syncVolumeUI();
  }

  /* ── Live Edge Calculation & Jump-to-Live ── */
  function getLiveEdgeTime() {
    if (state.hls && Number.isFinite(state.hls.liveSyncPosition) && state.hls.liveSyncPosition > 0) {
      return state.hls.liveSyncPosition;
    }
    try {
      if (video.seekable && video.seekable.length > 0) {
        var end = video.seekable.end(video.seekable.length - 1);
        if (Number.isFinite(end) && end > 0) return end;
      }
    } catch (_) { }
    return NaN;
  }

  function getBehindThresholdSec() {
    var td = (state.currentChannel && Number(state.currentChannel.targetDuration)) || 4;
    return Math.max(12, td * 3.5);
  }

  function updateLiveEdgeStatus() {
    if (!livePill || !livePillText) return;
    var edge = getLiveEdgeTime();
    var threshold = getBehindThresholdSec();
    var lag = Number.isFinite(edge) ? Math.max(0, edge - video.currentTime) : 0;
    var behind = video.paused || (Number.isFinite(edge) && lag > threshold);
    state.isBehindLive = behind;

    if (!behind) {
      livePill.classList.remove('is-behind');
      livePill.classList.add('is-live');
      livePillText.textContent = 'Trực tiếp';
      livePill.title = 'Đang ở thời điểm trực tiếp · Bấm hoặc nhấn L để đồng bộ live';
    } else {
      livePill.classList.remove('is-live');
      livePill.classList.add('is-behind');
      var isCompactMobile = window.innerWidth < 640;
      if ((video.paused && lag < threshold) || isCompactMobile) {
        livePillText.textContent = 'Về Live';
      } else {
        var sec = Math.max(1, Math.round(lag));
        livePillText.textContent = '-' + sec + 's · Về Live';
      }
      livePill.title = 'Đang trễ so với phát sóng · Bấm hoặc nhấn L để về trực tiếp';
    }
  }

  function jumpToLiveEdge(silent) {
    if (!state.currentChannel) return;
    var jumped = false;
    if (state.hls && Number.isFinite(state.hls.liveSyncPosition) && state.hls.liveSyncPosition > 0) {
      try {
        video.currentTime = state.hls.liveSyncPosition;
        jumped = true;
      } catch (_) { }
    } else {
      try {
        if (video.seekable && video.seekable.length > 0) {
          var end = video.seekable.end(video.seekable.length - 1);
          if (Number.isFinite(end) && end > 0) {
            video.currentTime = Math.max(0, end - 2);
            jumped = true;
          }
        }
      } catch (_) { }
    }

    if (video.paused) {
      attemptPlayback(state.sessionId);
    } else if (!jumped && state.hls) {
      try { state.hls.startLoad(-1); } catch (_) { }
    }
    state.isBehindLive = false;
    updateLiveEdgeStatus();
    if (!silent) {
      triggerOsd(state.currentChannel.name, '• Đã đồng bộ về thời điểm trực tiếp');
    }
  }

  /* ── Quality Levels & Badge Sync ── */
  function normalizeHeight(h) {
    if (!h || !Number.isFinite(h)) return 0;
    if (h >= 1060 && h <= 1100) return 1080;
    if (h >= 700 && h <= 740) return 720;
    if (h >= 520 && h <= 560) return 540;
    if (h >= 460 && h <= 500) return 480;
    if (h >= 340 && h <= 380) return 360;
    if (h >= 250 && h <= 290) return 270;
    return Math.round(h);
  }

  function formatQualityLabel(height) {
    var nh = normalizeHeight(height);
    if (!nh) return 'HD';
    if (nh >= 1080) return '1080p FHD';
    if (nh >= 720) return '720p HD';
    return nh + 'p';
  }

  function updateQualityBadges(height) {
    var nh = normalizeHeight(height);
    var shortTag = 'AUTO';
    var rawChQ = (state.currentChannel && state.currentChannel.quality) ? String(state.currentChannel.quality).trim() : '720p';
    var hudTag = /^(\d+p)$/i.test(rawChQ) ? rawChQ.toLowerCase() : rawChQ.replace(/^(?:FHD|HD)\s+/i, '').trim() || 'HD';
    var nowTag = /^1080p$/i.test(rawChQ) ? '1080p FHD' : (/^720p$/i.test(rawChQ) ? '720p HD' : rawChQ);
    if (nh > 0) {
      hudTag = nh + 'p';
      nowTag = formatQualityLabel(nh);
      shortTag = state.selectedLevel === -1 ? 'AUTO' : (nh >= 1080 ? 'FHD' : (nh >= 720 ? 'HD' : nh + 'P'));
    }
    if (hudQuality) hudQuality.textContent = hudTag;
    if (nowQualityTag) nowQualityTag.textContent = nowTag;
    if (qualityChip) qualityChip.textContent = shortTag;
  }

  function renderQualityMenu() {
    if (!qualityMenuList) return;
    var checkSvg = '<svg class="tv-flyout-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';

    if (state.useNativeHls || !state.availableLevels.length) {
      var autoLabel = state.useNativeHls ? 'Tự động (Apple HLS)' : 'Tự động (Auto)';
      qualityMenuList.innerHTML =
        '<button type="button" class="tv-flyout-opt is-active" data-level="-1">' +
        '<span>' + autoLabel + '</span>' + checkSvg + '</button>';
      return;
    }

    var html =
      '<button type="button" class="tv-flyout-opt' + (state.selectedLevel === -1 ? ' is-active' : '') + '" data-level="-1">' +
      '<span>Tự động (Auto)</span>' + checkSvg + '</button>';

    for (var i = 0; i < state.availableLevels.length; i++) {
      var lv = state.availableLevels[i];
      var active = state.selectedLevel === lv.index;
      html +=
        '<button type="button" class="tv-flyout-opt' + (active ? ' is-active' : '') + '" data-level="' + lv.index + '">' +
        '<span>' + escapeHtml(lv.label) + '</span>' + checkSvg + '</button>';
    }
    qualityMenuList.innerHTML = html;
  }

  /* ── Stream Source Renderers (Player Flyout + Under-Player Inline Pills) ── */
  function renderSourceSelectors() {
    var ch = state.currentChannel;
    var streams = (ch && Array.isArray(ch.streams)) ? ch.streams : [];
    var hasMulti = streams.length > 1;
    var activeStream = streams[state.streamIndex] || streams[0];

    if (sourceWrap) sourceWrap.classList.toggle('tv-hidden', !hasMulti);
    if (sourceBtnText) {
      sourceBtnText.textContent = 'Luồng ' + (state.streamIndex + 1);
    }

    if (sourceMenuList) {
      var checkSvg = '<svg class="tv-flyout-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
      var mHtml = '';
      for (var i = 0; i < streams.length; i++) {
        var st = streams[i];
        var act = i === state.streamIndex;
        mHtml +=
          '<button type="button" class="tv-flyout-opt' + (act ? ' is-active' : '') + '" data-stream-idx="' + i + '">' +
          '<span>' + escapeHtml(st.label || ('Luồng ' + (i + 1))) + '</span>' + checkSvg + '</button>';
      }
      sourceMenuList.innerHTML = mHtml;
    }

    var isSingleSource = streams.length <= 1;
    if (nowBottom) nowBottom.classList.toggle('tv-single-source', isSingleSource);

    if (inlineSources) {
      inlineSources.classList.toggle('tv-single-source', isSingleSource);
      var iHtml = inlineSourcesHadLabel ? '<span class="tv-inline-src-label">Nguồn phát:</span>' : '';
      for (var j = 0; j < streams.length; j++) {
        var sItem = streams[j];
        var isAct = j === state.streamIndex;
        var sLabel = (sItem && sItem.label) ? String(sItem.label) : (j === 0 ? 'Luồng 1 · Chính' : ('Luồng ' + (j + 1) + ' · Dự phòng'));
        iHtml +=
          '<button type="button" class="tv-src-pill' + (isAct ? ' is-active' : '') + '" data-stream-idx="' + j + '">' +
          '<span class="tv-src-dot" aria-hidden="true"></span>' +
          '<span>' + escapeHtml(sLabel) + '</span>' +
          '</button>';
      }
      if (!streams.length && activeStream === undefined) {
        iHtml += '<span class="tv-inline-src-label">Chưa có luồng</span>';
      }
      inlineSources.innerHTML = iHtml;
    }
  }

  /* ── Clean Teardown & Stream Loader ── */
  function destroyPlayer() {
    clearTimeout(state.watchdogTimer);
    clearTimeout(state.bufferHintTimer);
    clearInterval(state.liveSyncInterval);
    state.watchdogTimer = null;
    state.liveSyncInterval = null;
    state.mediaRecoverCount = 0;
    state.availableLevels = [];
    state.selectedLevel = -1;

    if (state.hls) {
      try { state.hls.stopLoad(); } catch (_) { }
      try { state.hls.detachMedia(); } catch (_) { }
      try { state.hls.destroy(); } catch (_) { }
      state.hls = null;
    }

    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch (_) { }
  }

  function attemptPlayback(sid) {
    if (sid !== state.sessionId) return;
    var p;
    try {
      p = video.play();
    } catch (_) {
      return;
    }
    if (p && typeof p.catch === 'function') {
      p.catch(function (err) {
        if (sid !== state.sessionId) return;
        if (err && (err.name === 'NotAllowedError' || /notallowed|interact|autoplay/i.test(String(err.message || '')))) {
          video.muted = true;
          syncVolumeUI();
          if (unmutePill) unmutePill.classList.remove('tv-hidden');
          try {
            var p2 = video.play();
            if (p2 && typeof p2.catch === 'function') p2.catch(function () { });
          } catch (_) { }
        }
      });
    }
  }

  function triggerFailover(sid, reason) {
    if (sid !== state.sessionId || !state.currentChannel) return;
    var streams = state.currentChannel.streams || [];
    if (state.streamIndex + 1 < streams.length) {
      var nextIdx = state.streamIndex + 1;
      var nextLabel = (streams[nextIdx] && streams[nextIdx].label) || ('Luồng ' + (nextIdx + 1));
      notify('Luồng ' + (state.streamIndex + 1) + ' phản hồi chậm — đang chuyển ' + nextLabel, 'warning');
      loadStream(state.currentChannel, nextIdx);
    } else {
      showErrorCard(
        'Không thể phát ' + state.currentChannel.name,
        reason || 'Tín hiệu nhà đài tạm thời gián đoạn. Vui lòng thử lại hoặc chuyển kênh kế tiếp.'
      );
    }
  }

  function loadStream(ch, streamIdx) {
    state.sessionId += 1;
    var sid = state.sessionId;
    destroyPlayer();

    var streams = Array.isArray(ch.streams) ? ch.streams : [];
    var idx = (streamIdx >= 0 && streamIdx < streams.length) ? streamIdx : 0;
    state.streamIndex = idx;
    var streamObj = streams[idx];

    renderSourceSelectors();
    hideErrorCard();

    if (!streamObj || !streamObj.url) {
      showErrorCard('Kênh chưa có luồng phát', 'Vui lòng chọn kênh khác trong danh sách.');
      return;
    }

    var isRadio = ch.kind === 'audio' || ch.kind === 'radio';
    if (radioStage) {
      radioStage.classList.toggle('tv-hidden', !isRadio);
      if (isRadio) {
        var logoFrom = (ch.logo && ch.logo.from) || '#1d4ed8';
        if (radioBackdrop) radioBackdrop.style.setProperty('--tv-radio-from', logoFrom);
        if (radioBadge) radioBadge.innerHTML = renderBadgeHtml(ch, 'tile');
        if (radioTitle) radioTitle.textContent = ch.name;
      }
    }

    setSignal('warn', 'Đang kết nối');
    showBuffering('Đang kết nối ' + ch.name + (streams.length > 1 ? ' (' + (streamObj.label || ('Luồng ' + (idx + 1))) + ')' : '') + '...', true);
    updateQualityBadges(0);

    /* Watchdog failover after 6.5s if playback hasn't started */
    state.watchdogTimer = setTimeout(function () {
      if (sid !== state.sessionId) return;
      if (video.readyState < 2) {
        triggerFailover(sid, 'Quá thời gian kết nối tới máy chủ phát sóng.');
      }
    }, 6500);

    /* Live-edge lag poller */
    state.liveSyncInterval = setInterval(function () {
      if (sid !== state.sessionId) return;
      updateLiveEdgeStatus();
    }, 1000);

    var streamUrl = String(streamObj.url).trim();
    var isAudioDirect = streamObj.type === 'audio' || /\.(mp3|aac)(\?|$)/i.test(streamUrl);
    state.useNativeHls = isAudioDirect || shouldUseAppleNativeHls();

    if (!state.useNativeHls && window.Hls && window.Hls.isSupported()) {
      var hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: false,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 6,
        liveDurationInfinity: true,
        maxBufferLength: 20,
        maxMaxBufferLength: 35,
        backBufferLength: 30,
        manifestLoadingTimeOut: 6500,
        manifestLoadingMaxRetry: 1,
        levelLoadingTimeOut: 6500,
        fragLoadingTimeOut: 7500,
        fragLoadingMaxRetry: 2,
        startLevel: -1,
        capLevelToPlayerSize: true,
        xhrSetup: function (xhr) {
          xhr.withCredentials = false;
        }
      });
      state.hls = hls;

      hls.on(window.Hls.Events.MANIFEST_PARSED, function (_ev, data) {
        if (sid !== state.sessionId) return;
        var rawLevels = (data && Array.isArray(data.levels)) ? data.levels : (hls.levels || []);
        var seenHeights = Object.create(null);
        var mapped = [];
        for (var li = 0; li < rawLevels.length; li++) {
          var h = rawLevels[li].height || 0;
          var key = h ? String(h) : ('lv_' + li);
          if (seenHeights[key]) continue;
          seenHeights[key] = true;
          mapped.push({
            index: li,
            height: h,
            label: h ? formatQualityLabel(h) : ('Mức ' + (li + 1))
          });
        }
        mapped.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
        state.availableLevels = mapped;
        state.selectedLevel = -1;
        renderQualityMenu();
        attemptPlayback(sid);
      });

      hls.on(window.Hls.Events.LEVEL_SWITCHED, function (_ev, data) {
        if (sid !== state.sessionId || !data) return;
        var lv = hls.levels && hls.levels[data.level];
        if (lv && lv.height) {
          updateQualityBadges(lv.height);
        }
      });

      hls.on(window.Hls.Events.ERROR, function (_ev, data) {
        if (sid !== state.sessionId || !data || !data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && state.mediaRecoverCount < 1) {
          state.mediaRecoverCount += 1;
          try {
            hls.recoverMediaError();
            return;
          } catch (_) { }
        }
        triggerFailover(sid, 'Luồng HLS bị gián đoạn (' + (data.details || data.type) + ').');
      });

      hls.attachMedia(video);
      hls.loadSource(streamUrl);
    } else {
      /* iOS / iPadOS Native HLS (AVPlayer) or direct audio stream */
      state.availableLevels = [];
      state.selectedLevel = -1;
      renderQualityMenu();
      video.src = streamUrl;
      video.load();
      attemptPlayback(sid);
    }
  }

  /* ── 0-Reload SPA Channel Selection ── */
  function syncFavoriteButtons() {
    var count = state.favorites.length;
    if (favTabCount) {
      favTabCount.textContent = String(count);
      favTabCount.classList.toggle('tv-hidden', count === 0);
    }

    var curFav = state.currentChannel ? isFavorite(state.currentChannel.slug) : false;
    if (hudFav) {
      hudFav.classList.toggle('is-fav-active', curFav);
      hudFav.setAttribute('aria-pressed', curFav ? 'true' : 'false');
    }
    if (quickFav) {
      quickFav.classList.toggle('is-fav-active', curFav);
      quickFav.setAttribute('aria-pressed', curFav ? 'true' : 'false');
    }

    var listBtns = channelListEl ? channelListEl.querySelectorAll('.tv-ch-fav-btn') : [];
    for (var i = 0; i < listBtns.length; i++) {
      var s = listBtns[i].getAttribute('data-fav-slug');
      var fav = isFavorite(s);
      listBtns[i].classList.toggle('is-fav', fav);
      listBtns[i].setAttribute('aria-pressed', fav ? 'true' : 'false');
    }
  }

  function toggleFavorite(slug) {
    if (!slug || !channelBySlug[slug]) return;
    var idx = state.favorites.indexOf(slug);
    var ch = channelBySlug[slug];
    if (idx === -1) {
      state.favorites.push(slug);
      notify('Đã ghim ' + ch.name + ' vào Yêu thích', 'success');
    } else {
      state.favorites.splice(idx, 1);
      notify('Đã bỏ ' + ch.name + ' khỏi Yêu thích', 'info');
    }
    saveFavorites();
    syncFavoriteButtons();
    if (state.activeCategory === 'favorites') {
      applyChannelFilters();
    }
  }

  /* ── VTVgo Quick-Zap Ribbon Scroll Helpers (Horizontal Only — Zero Vertical Page Jump) ── */
  function syncRibbonNavButtons() {
    if (!ribbonTrack) return;
    var maxScroll = Math.max(0, ribbonTrack.scrollWidth - ribbonTrack.clientWidth);
    var atStart = ribbonTrack.scrollLeft <= 2;
    var atEnd = maxScroll <= 2 || ribbonTrack.scrollLeft >= maxScroll - 2;
    if (ribbonPrevBtn) {
      ribbonPrevBtn.disabled = atStart;
      ribbonPrevBtn.classList.toggle('is-disabled', atStart);
      ribbonPrevBtn.setAttribute('aria-disabled', atStart ? 'true' : 'false');
    }
    if (ribbonNextBtn) {
      ribbonNextBtn.disabled = atEnd;
      ribbonNextBtn.classList.toggle('is-disabled', atEnd);
      ribbonNextBtn.setAttribute('aria-disabled', atEnd ? 'true' : 'false');
    }
  }

  function scrollRibbonToTile(tile, instant) {
    if (!ribbonTrack || !tile) return;
    var maxScroll = Math.max(0, ribbonTrack.scrollWidth - ribbonTrack.clientWidth);
    if (maxScroll <= 0) return;
    var trackRect = ribbonTrack.getBoundingClientRect();
    var tileRect = tile.getBoundingClientRect();
    var relativeLeft = tileRect.left - trackRect.left + ribbonTrack.scrollLeft;
    var targetLeft = relativeLeft - (ribbonTrack.clientWidth - tileRect.width) / 2;
    targetLeft = Math.max(0, Math.min(maxScroll, targetLeft));
    try {
      ribbonTrack.scrollTo({ left: targetLeft, behavior: instant ? 'auto' : 'smooth' });
    } catch (_) {
      ribbonTrack.scrollLeft = targetLeft;
    }
  }

  function scrollRibbonByStep(dir) {
    if (!ribbonTrack) return;
    var step = Math.max(180, Math.round(ribbonTrack.clientWidth * 0.65));
    var target = Math.max(0, Math.min(ribbonTrack.scrollWidth - ribbonTrack.clientWidth, ribbonTrack.scrollLeft + dir * step));
    try {
      ribbonTrack.scrollTo({ left: target, behavior: 'smooth' });
    } catch (_) {
      ribbonTrack.scrollLeft = target;
    }
  }

  function syncActiveHighlights(slug, scrollSidebar) {
    /* 1. VTVgo Quick-Zap Ribbon */
    if (ribbonTrack) {
      var ribbonTiles = ribbonTrack.querySelectorAll('.tv-ribbon-tile[data-ribbon-slug]');
      var activeRibbonTile = null;
      for (var r = 0; r < ribbonTiles.length; r++) {
        var rMatch = ribbonTiles[r].getAttribute('data-ribbon-slug') === slug;
        ribbonTiles[r].classList.toggle('is-active', rMatch);
        ribbonTiles[r].setAttribute('aria-current', rMatch ? 'true' : 'false');
        if (rMatch) activeRibbonTile = ribbonTiles[r];
      }
      if (activeRibbonTile) {
        scrollRibbonToTile(activeRibbonTile, !scrollSidebar);
      }
      syncRibbonNavButtons();
    }

    /* 2. Sidebar / Mobile Channel List */
    if (channelListEl) {
      var items = channelListEl.querySelectorAll('.tv-ch-item');
      for (var i = 0; i < items.length; i++) {
        var match = items[i].getAttribute('data-slug') === slug;
        items[i].classList.toggle('is-active', match);
        items[i].setAttribute('aria-selected', match ? 'true' : 'false');
        if (match && scrollSidebar && window.innerWidth >= 1024 && channelListEl.scrollHeight > channelListEl.clientHeight) {
          try {
            var listRect = channelListEl.getBoundingClientRect();
            var itemRect = items[i].getBoundingClientRect();
            if (itemRect.top < listRect.top || itemRect.bottom > listRect.bottom) {
              var nextTop = channelListEl.scrollTop + (itemRect.top - listRect.top) - (channelListEl.clientHeight - itemRect.height) / 2;
              channelListEl.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
            }
          } catch (_) { }
        }
      }
    }

    /* 3. Below-Fold Directory Grid */
    var dirCards = document.querySelectorAll('.tv-dir-card');
    for (var j = 0; j < dirCards.length; j++) {
      dirCards[j].classList.toggle('is-active', dirCards[j].getAttribute('data-dir-slug') === slug);
    }

    /* 4. Fullscreen Channel Drawer */
    if (fsDrawerList) {
      var fsRows = fsDrawerList.querySelectorAll('.tv-fs-row');
      for (var k = 0; k < fsRows.length; k++) {
        fsRows[k].classList.toggle('is-active', fsRows[k].getAttribute('data-slug') === slug);
      }
    }
  }

  function selectChannel(slug, options) {
    var opts = options || {};
    var ch = channelBySlug[slug];
    if (!ch) return;

    state.currentChannel = ch;
    var catName = catNameById[ch.category] || ch.provider || 'Truyền hình';

    /* Update URL via history.replaceState (0-reload SPA zap without polluting Back stack) */
    if (opts.updateUrl !== false && window.history && typeof window.history.replaceState === 'function') {
      var targetPath = '/xem-tv/' + encodeURIComponent(ch.slug);
      if (window.location.pathname !== targetPath) {
        try {
          window.history.replaceState({ slug: ch.slug }, '', targetPath);
        } catch (_) { }
      }
    }

    document.title = 'Xem ' + ch.name + ' Trực Tuyến Miễn Phí | APhim Live TV';
    writeStorage(STORAGE_LAST, ch.slug);

    /* Update Ambient Glow, Chrome & Info Bar */
    applyChannelGlow(ch);
    if (breadcrumbChannel) breadcrumbChannel.textContent = ch.name;
    if (wrapper) wrapper.setAttribute('aria-label', 'Trình phát Live TV ' + ch.name);
    if (hudBadge) hudBadge.innerHTML = renderBadgeHtml(ch, 'hud');
    if (hudName) hudName.textContent = ch.name;
    if (nowBadge) nowBadge.innerHTML = renderBadgeHtml(ch, 'hud');
    if (nowName) nowName.textContent = ch.name;
    if (nowCategory) nowCategory.textContent = catName;
    if (nowNumber) nowNumber.textContent = 'Kênh ' + ch._numStr;
    if (nowDesc) nowDesc.textContent = ch.description || 'Truyền hình trực tuyến chất lượng cao miễn phí';

    closeAllFlyouts();
    if (state.isFsDrawerOpen) setFsDrawerOpen(false);
    state.isSwitching = true;
    state.userPaused = false;
    hideOsd();
    forceHideControls();
    syncActiveHighlights(ch.slug, opts.scrollSidebar !== false);
    syncFavoriteButtons();

    if (opts.forceOsd === true) {
      triggerOsd();
    }

    loadStream(ch, 0);

    if (opts.scrollToPlayer && window.scrollY > 220) {
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (_) {
        window.scrollTo(0, 0);
      }
    }
  }

  function zapRelative(delta) {
    var list = state.filteredSlugs.length ? state.filteredSlugs : channels.map(function (c) { return c.slug; });
    if (!list.length) return;
    var curSlug = state.currentChannel ? state.currentChannel.slug : list[0];
    var idx = list.indexOf(curSlug);
    if (idx === -1) idx = 0;
    var nextIdx = (idx + delta + list.length) % list.length;
    selectChannel(list[nextIdx], { showOsd: true, scrollSidebar: true });
  }

  /* ── Search (Vietnamese Accent-Insensitive) & Category Filtering ── */
  function applyChannelFilters() {
    var qNorm = normalizeVi(state.searchQuery);
    var qCompact = compactText(state.searchQuery);
    var cat = state.activeCategory;
    var matchedSlugs = [];

    if (channelListEl) {
      var items = channelListEl.querySelectorAll('.tv-ch-item');
      for (var i = 0; i < items.length; i++) {
        var el = items[i];
        var slug = el.getAttribute('data-slug');
        var ch = channelBySlug[slug];
        if (!ch) continue;

        var catPass = true;
        if (cat === 'favorites') {
          catPass = isFavorite(slug);
        } else if (cat !== 'all') {
          catPass = ch.category === cat;
        }

        var searchPass = true;
        if (qNorm) {
          searchPass = ch._searchNorm.indexOf(qNorm) !== -1 || (qCompact && ch._searchCompact.indexOf(qCompact) !== -1);
        }

        var visible = catPass && searchPass;
        el.classList.toggle('tv-hidden', !visible);
        if (visible) matchedSlugs.push(slug);
      }
    }

    state.filteredSlugs = matchedSlugs;
    if (listCount) listCount.textContent = String(matchedSlugs.length);

    if (emptyState) {
      var isEmpty = matchedSlugs.length === 0;
      emptyState.classList.toggle('tv-hidden', !isEmpty);
      if (isEmpty && emptyTitle && emptyDesc) {
        if (cat === 'favorites' && !qNorm) {
          emptyTitle.textContent = 'Chưa có kênh yêu thích nào';
          emptyDesc.textContent = 'Bấm biểu tượng ngôi sao ★ trên bất kỳ kênh nào để ghim xem nhanh.';
        } else {
          emptyTitle.textContent = 'Không tìm thấy kênh phù hợp';
          emptyDesc.textContent = 'Thử từ khóa khác như VTV3, HTV7, THVL1, SCTV9 hoặc Hà Nội.';
        }
      }
    }
  }

  function renderFsDrawerList(filterStr) {
    if (!fsDrawerList) return;
    var qNorm = normalizeVi(filterStr || '');
    var qCompact = compactText(filterStr || '');
    var curSlug = state.currentChannel ? state.currentChannel.slug : '';
    var html = '';
    for (var i = 0; i < channels.length; i++) {
      var ch = channels[i];
      if (qNorm && ch._searchNorm.indexOf(qNorm) === -1 && (!qCompact || ch._searchCompact.indexOf(qCompact) === -1)) {
        continue;
      }
      var act = ch.slug === curSlug;
      html +=
        '<button type="button" class="tv-fs-row' + (act ? ' is-active' : '') + '" data-slug="' + escapeHtml(ch.slug) + '">' +
        '<span class="tv-fs-row-logo">' + renderBadgeHtml(ch, 'tile') + '</span>' +
        '<span class="tv-fs-row-name">' + escapeHtml(ch.name) + '</span>' +
        '<span class="tv-eq" aria-hidden="true"><i></i><i></i><i></i></span>' +
        '</button>';
    }
    fsDrawerList.innerHTML = html || '<div style="padding:18px;text-align:center;font-size:12.5px;color:#94a3b8;">Không tìm thấy kênh</div>';
  }

  function setFsDrawerOpen(open) {
    if (!fsDrawer) return;
    state.isFsDrawerOpen = Boolean(open);
    fsDrawer.classList.toggle('is-open', state.isFsDrawerOpen);
    fsDrawer.setAttribute('aria-hidden', state.isFsDrawerOpen ? 'false' : 'true');
    if (state.isFsDrawerOpen) {
      closeAllFlyouts();
      renderFsDrawerList(fsSearchInput ? fsSearchInput.value : '');
      showControls(true);
    } else {
      showControls(false);
    }
  }

  /* ── Fullscreen, Theater Mode, Expand Sidebar, PiP ── */
  function isNativeFullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function syncFullscreenUI() {
    var active = isNativeFullscreen() || state.isWebFullscreen;
    if (iconFsEnter) iconFsEnter.classList.toggle('tv-hidden', active);
    if (iconFsExit) iconFsExit.classList.toggle('tv-hidden', !active);
    if (!active && state.isFsDrawerOpen && !state.isTheater) {
      setFsDrawerOpen(false);
    }
  }

  function enterWebFullscreen() {
    if (state.isWebFullscreen) return;
    state._savedScrollY = window.scrollY || window.pageYOffset || 0;
    state.isWebFullscreen = true;
    wrapper.classList.add('tv-is-web-fullscreen');
    document.documentElement.classList.add('tv-web-fullscreen');
    document.body.classList.add('tv-web-fullscreen');
    try {
      var themeMeta = document.getElementById('aphim-theme-color') || document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        state._savedThemeColor = themeMeta.getAttribute('content') || '';
        themeMeta.setAttribute('content', '#000000');
      }
    } catch (_) { }
    try { window.scrollTo(0, 0); } catch (_) { }
    try {
      if (screen && screen.orientation && typeof screen.orientation.lock === 'function') {
        var lockP = screen.orientation.lock('landscape');
        if (lockP && typeof lockP.catch === 'function') lockP.catch(function () { });
      }
    } catch (_) { }
    syncFullscreenUI();
  }

  function exitWebFullscreen() {
    if (!state.isWebFullscreen) return;
    var restoreY = state._savedScrollY || 0;
    state.isWebFullscreen = false;
    wrapper.classList.remove('tv-is-web-fullscreen');
    document.documentElement.classList.remove('tv-web-fullscreen');
    document.body.classList.remove('tv-web-fullscreen');
    try {
      var themeMeta = document.getElementById('aphim-theme-color') || document.querySelector('meta[name="theme-color"]');
      if (themeMeta && state._savedThemeColor) {
        themeMeta.setAttribute('content', state._savedThemeColor);
      }
    } catch (_) { }
    try {
      if (screen && screen.orientation && typeof screen.orientation.unlock === 'function') {
        screen.orientation.unlock();
      }
    } catch (_) { }
    syncFullscreenUI();
    try {
      requestAnimationFrame(function () {
        window.scrollTo(0, restoreY);
      });
    } catch (_) { }
  }

  function toggleFullscreen(e) {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    state._fsEpoch = (state._fsEpoch || 0) + 1;
    var epoch = state._fsEpoch;
    if (isNativeFullscreen()) {
      var exitFn = document.exitFullscreen || document.webkitExitFullscreen;
      if (exitFn) {
        try { exitFn.call(document); } catch (_) { }
      }
      return;
    }
    if (state.isWebFullscreen) {
      exitWebFullscreen();
      return;
    }

    var fsAllowed = (typeof document.fullscreenEnabled === 'boolean')
      ? document.fullscreenEnabled
      : (typeof document.webkitFullscreenEnabled === 'boolean' ? document.webkitFullscreenEnabled : true);
    var reqFn = fsAllowed ? (wrapper.requestFullscreen || wrapper.webkitRequestFullscreen) : null;
    if (reqFn) {
      var fallbackTimer = null;
      var cleanupFsProbe = function () {
        if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
        document.removeEventListener('fullscreenerror', onFsError);
        document.removeEventListener('webkitfullscreenerror', onFsError);
      };
      var fallbackToWebFs = function () {
        cleanupFsProbe();
        if (state._fsEpoch !== epoch) return;
        if (!isNativeFullscreen() && !state.isWebFullscreen) enterWebFullscreen();
      };
      var onFsError = function () { fallbackToWebFs(); };
      document.addEventListener('fullscreenerror', onFsError);
      document.addEventListener('webkitfullscreenerror', onFsError);
      fallbackTimer = setTimeout(fallbackToWebFs, 280);
      try {
        var res = reqFn.call(wrapper);
        if (res && typeof res.catch === 'function') {
          res.catch(fallbackToWebFs);
        }
        return;
      } catch (_) {
        fallbackToWebFs();
        return;
      }
    }
    /* iPhone Safari / WebView fallback: 100dvh Web Fullscreen preserving custom Live TV HUD */
    enterWebFullscreen();
  }

  function setTheaterMode(on) {
    if (window.innerWidth < 1024) return;
    state.isTheater = Boolean(on);
    document.body.classList.toggle('cinema-active', state.isTheater);
    if (btnTheater) {
      btnTheater.classList.toggle('is-active', state.isTheater);
      btnTheater.setAttribute('aria-pressed', state.isTheater ? 'true' : 'false');
    }
    if (quickTheater) {
      quickTheater.classList.toggle('is-active', state.isTheater);
      quickTheater.setAttribute('aria-pressed', state.isTheater ? 'true' : 'false');
    }
    if (!state.isTheater && state.isFsDrawerOpen && !isNativeFullscreen() && !state.isWebFullscreen) {
      setFsDrawerOpen(false);
    }
  }

  function toggleSidebarExpand() {
    if (window.innerWidth < 1024) return;
    state.isSidebarExpanded = !state.isSidebarExpanded;
    document.body.classList.toggle('tv-stage-expanded', state.isSidebarExpanded);
    if (btnExpandStage) {
      btnExpandStage.classList.toggle('is-active', state.isSidebarExpanded);
      btnExpandStage.setAttribute('aria-pressed', state.isSidebarExpanded ? 'true' : 'false');
    }
    if (expandStageText) {
      expandStageText.textContent = state.isSidebarExpanded ? 'Hiện danh sách kênh' : 'Mở rộng màn chiếu';
    }
  }

  function initPipSupport() {
    if (!btnPip) return;
    var supported = Boolean(
      (document.pictureInPictureEnabled && !video.disablePictureInPicture) ||
      (typeof video.webkitSupportsPresentationMode === 'function' && video.webkitSupportsPresentationMode('picture-in-picture'))
    );
    if (supported) btnPip.classList.remove('tv-hidden');
  }

  function togglePip() {
    try {
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(function () { });
      } else if (typeof video.requestPictureInPicture === 'function') {
        video.requestPictureInPicture().catch(function () { });
      } else if (typeof video.webkitSetPresentationMode === 'function') {
        var nextMode = video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
        video.webkitSetPresentationMode(nextMode);
      }
    } catch (_) { }
  }

  /* ── Numeric Remote Channel Zap (0-9, 900ms buffer) ── */
  function handleNumericDigit(digit) {
    state.digitBuffer = (state.digitBuffer + digit).slice(-2);
    if (digitValue) digitValue.textContent = state.digitBuffer.length === 1 ? state.digitBuffer + '_' : state.digitBuffer;
    if (digitOsd) digitOsd.classList.add('is-visible');

    clearTimeout(state.digitTimer);
    state.digitTimer = setTimeout(function () {
      var targetNum = parseInt(state.digitBuffer, 10);
      state.digitBuffer = '';
      if (digitOsd) digitOsd.classList.remove('is-visible');
      if (!Number.isFinite(targetNum) || targetNum <= 0) return;

      var found = null;
      for (var i = 0; i < channels.length; i++) {
        if (channels[i]._numInt === targetNum) {
          found = channels[i];
          break;
        }
      }
      if (found) {
        selectChannel(found.slug, { showOsd: true, scrollSidebar: true });
      } else {
        notify('Không có kênh số ' + String(targetNum).padStart(2, '0'), 'warning');
      }
    }, 900);
  }

  /* ── Desktop & Mobile Grid / List View Mode ── */
  function setChannelViewMode(mode) {
    var m = mode === 'list' ? 'list' : 'grid';
    if (channelListEl) {
      channelListEl.classList.toggle('is-tile-grid', m === 'grid');
      channelListEl.classList.toggle('is-list-mode', m === 'list');
      channelListEl.classList.toggle('is-mobile-grid', m === 'grid');
    }
    if (viewGridBtn) {
      viewGridBtn.classList.toggle('is-active', m === 'grid');
      viewGridBtn.setAttribute('aria-pressed', m === 'grid' ? 'true' : 'false');
    }
    if (viewListBtn) {
      viewListBtn.classList.toggle('is-active', m === 'list');
      viewListBtn.setAttribute('aria-pressed', m === 'list' ? 'true' : 'false');
    }
    writeStorage(STORAGE_VIEW, m);
  }

  /* ── Share Channel Link ── */
  function shareCurrentChannel() {
    if (!state.currentChannel) return;
    var url = window.location.origin + '/xem-tv/' + encodeURIComponent(state.currentChannel.slug);
    var shareTitle = 'Xem ' + state.currentChannel.name + ' trực tuyến miễn phí trên APhim';
    if (navigator.share && state.isTouchDevice) {
      navigator.share({ title: shareTitle, url: url }).catch(function () { });
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        notify('Đã sao chép link kênh ' + state.currentChannel.name, 'success');
      }).catch(function () {
        notify('Link kênh: ' + url, 'info');
      });
    } else {
      notify('Link kênh: ' + url, 'info');
    }
  }

  /* ── Shortcuts Modal ── */
  function setShortcutsOpen(open) {
    if (!shortcutsModal) return;
    shortcutsModal.classList.toggle('tv-hidden', !open);
  }

  /* ── Event Bindings ── */
  video.addEventListener('playing', function () {
    clearTimeout(state.watchdogTimer);
    hideBuffering();
    hideErrorCard();
    setSignal('ok', 'Ổn định');
    syncPlayState();
    updateLiveEdgeStatus();
    if (state.useNativeHls && video.videoHeight) {
      updateQualityBadges(video.videoHeight);
    }
  });

  video.addEventListener('waiting', function () {
    setSignal('warn', 'Đang đệm');
    if (state.currentChannel) {
      showBuffering('Đang tải luồng ' + state.currentChannel.name + '...', true);
    }
  });

  video.addEventListener('pause', syncPlayState);
  video.addEventListener('play', syncPlayState);
  video.addEventListener('volumechange', syncVolumeUI);
  video.addEventListener('loadedmetadata', function () {
    if (video.videoHeight) updateQualityBadges(video.videoHeight);
  });

  video.addEventListener('error', function () {
    if (state.useNativeHls && state.currentChannel) {
      triggerFailover(state.sessionId, 'Trình duyệt không thể tải luồng phát sóng.');
    }
  });

  /* Click / Tap Interaction on Video Stage (Pointer-Native: Mouse works on Touchscreen Laptops too!) */
  var lastClickAt = 0;
  var lastMoveWakeAt = 0;
  var lastTouchToggleAt = 0;

  wrapper.addEventListener('pointerdown', function (e) {
    if (e && e.pointerType) state.lastPointerType = e.pointerType;
    var tgt = e && e.target;
    if (tgt && tgt !== clickzone && tgt.closest && tgt.closest('#tv-ctrl-top, #tv-ctrl-bottom, #tvFsDrawer, #tv-error-overlay')) {
      showControls(false);
    }
  }, { passive: true });

  if (clickzone) {
    /* Instant 0ms Touch Tap on Mobile (bypasses synthetic click latency) */
    clickzone.addEventListener('pointerup', function (e) {
      if (!e || e.pointerType !== 'touch') return;
      state.lastPointerType = 'touch';
      lastTouchToggleAt = Date.now();
      if (anyMenuOpen()) {
        closeAllFlyouts();
        if (state.isFsDrawerOpen) setFsDrawerOpen(false);
        return;
      }
      if (wrapper.classList.contains('is-controls-hidden')) {
        showControls(false);
      } else {
        hideControlsNow();
      }
    });

    clickzone.addEventListener('click', function () {
      if (Date.now() - lastTouchToggleAt < 450) return;
      if (anyMenuOpen()) {
        closeAllFlyouts();
        if (state.isFsDrawerOpen) setFsDrawerOpen(false);
        return;
      }
      var now = Date.now();
      if (state.lastPointerType !== 'touch' && now - lastClickAt < 260) {
        lastClickAt = 0;
        toggleFullscreen();
        return;
      }
      lastClickAt = now;
      if (wrapper.classList.contains('is-controls-hidden')) {
        showControls(false);
      } else {
        hideControlsNow();
      }
    });
  }

  wrapper.addEventListener('pointerenter', function (e) {
    if (e && e.pointerType === 'mouse') {
      state.lastPointerType = 'mouse';
    }
  }, { passive: true });

  wrapper.addEventListener('pointermove', function (e) {
    if (!e || e.pointerType !== 'mouse') return;
    state.lastPointerType = 'mouse';
    if (wrapper.classList.contains('is-controls-hidden')) return;
    var now = Date.now();
    if (now - lastMoveWakeAt > 120) {
      lastMoveWakeAt = now;
      showControls(false);
    }
  }, { passive: true });

  wrapper.addEventListener('pointerleave', function (e) {
    if (e && e.pointerType === 'mouse' && !state.userPaused && !anyMenuOpen()) {
      hideControlsNow();
    }
  }, { passive: true });

  if (btnPlay) btnPlay.addEventListener('click', togglePlayPause);
  if (btnPrev) btnPrev.addEventListener('click', function () { zapRelative(-1); });
  if (btnNext) btnNext.addEventListener('click', function () { zapRelative(1); });
  if (quickPrev) quickPrev.addEventListener('click', function () { zapRelative(-1); });
  if (quickNext) quickNext.addEventListener('click', function () { zapRelative(1); });
  if (livePill) livePill.addEventListener('click', function () { jumpToLiveEdge(false); });
  if (btnMute) btnMute.addEventListener('click', toggleMute);

  if (volRange) {
    volRange.addEventListener('input', function () {
      var v = parseFloat(volRange.value);
      if (!Number.isFinite(v)) v = 1;
      video.volume = Math.max(0, Math.min(1, v));
      video.muted = video.volume === 0;
      if (video.volume > 0) writeStorage(STORAGE_VOL, String(video.volume));
      syncVolumeUI();
    });
  }

  if (unmutePill) {
    unmutePill.addEventListener('click', function (e) {
      e.stopPropagation();
      video.muted = false;
      if (video.volume === 0) video.volume = 1;
      unmutePill.classList.add('tv-hidden');
      syncVolumeUI();
      popCenterBezel('unmute');
    });
  }

  /* Source Flyout & Inline Source Pills */
  if (btnSource && sourceMenu) {
    btnSource.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = sourceMenu.classList.contains('tv-hidden');
      closeAllFlyouts();
      if (willOpen) {
        sourceMenu.classList.remove('tv-hidden');
        btnSource.setAttribute('aria-expanded', 'true');
        wrapper.classList.add('is-menu-open');
        showControls(true);
      }
    });
  }

  function handleStreamSwitchClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-stream-idx]') : null;
    if (!btn || !state.currentChannel) return;
    var idx = parseInt(btn.getAttribute('data-stream-idx'), 10);
    if (!Number.isFinite(idx) || idx === state.streamIndex) {
      closeAllFlyouts();
      return;
    }
    closeAllFlyouts();
    loadStream(state.currentChannel, idx);
    triggerOsd(state.currentChannel.name, 'Đã chuyển sang Luồng ' + (idx + 1));
  }

  if (sourceMenuList) sourceMenuList.addEventListener('click', handleStreamSwitchClick);
  if (inlineSources) inlineSources.addEventListener('click', handleStreamSwitchClick);

  /* Quality Flyout */
  if (btnQuality && qualityMenu) {
    btnQuality.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = qualityMenu.classList.contains('tv-hidden');
      closeAllFlyouts();
      if (willOpen) {
        renderQualityMenu();
        qualityMenu.classList.remove('tv-hidden');
        btnQuality.setAttribute('aria-expanded', 'true');
        wrapper.classList.add('is-menu-open');
        showControls(true);
      }
    });
  }

  if (qualityMenuList) {
    qualityMenuList.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-level]') : null;
      if (!btn) return;
      var lv = parseInt(btn.getAttribute('data-level'), 10);
      if (state.hls && Number.isFinite(lv)) {
        state.selectedLevel = lv;
        state.hls.currentLevel = lv;
        if (lv === -1) {
          updateQualityBadges(video.videoHeight || 0);
        } else if (state.hls.levels && state.hls.levels[lv]) {
          updateQualityBadges(state.hls.levels[lv].height || 0);
        }
        renderQualityMenu();
      }
      closeAllFlyouts();
    });
  }

  /* Buffering Backup & Error Card Actions */
  if (bufferingSwitchBtn) {
    bufferingSwitchBtn.addEventListener('click', function () {
      if (!state.currentChannel || !state.currentChannel.streams || state.currentChannel.streams.length < 2) return;
      var nextIdx = (state.streamIndex + 1) % state.currentChannel.streams.length;
      loadStream(state.currentChannel, nextIdx);
    });
  }

  if (errRetryBtn) {
    errRetryBtn.addEventListener('click', function () {
      if (state.currentChannel) loadStream(state.currentChannel, state.streamIndex);
    });
  }

  if (errBackupBtn) {
    errBackupBtn.addEventListener('click', function () {
      if (!state.currentChannel || !state.currentChannel.streams || state.currentChannel.streams.length < 2) return;
      var nextIdx = (state.streamIndex + 1) % state.currentChannel.streams.length;
      loadStream(state.currentChannel, nextIdx);
    });
  }

  if (errNextBtn) errNextBtn.addEventListener('click', function () { zapRelative(1); });
  if (errReportBtn) {
    errReportBtn.addEventListener('click', function () {
      var chName = state.currentChannel ? state.currentChannel.name : 'kênh TV';
      notify('Đã ghi nhận phản hồi lỗi tín hiệu ' + chName + '. Cảm ơn bạn!', 'success');
    });
  }

  /* Favorite, Theater, Expand, PiP, Fullscreen, Share, Help */
  if (hudFav) hudFav.addEventListener('click', function () { if (state.currentChannel) toggleFavorite(state.currentChannel.slug); });
  if (quickFav) quickFav.addEventListener('click', function () { if (state.currentChannel) toggleFavorite(state.currentChannel.slug); });
  if (btnTheater) btnTheater.addEventListener('click', function () { setTheaterMode(!state.isTheater); });
  if (quickTheater) quickTheater.addEventListener('click', function () { setTheaterMode(!state.isTheater); });
  if (cinemaOverlay) cinemaOverlay.addEventListener('click', function () { setTheaterMode(false); });
  if (cinemaExitHint) cinemaExitHint.addEventListener('click', function () { setTheaterMode(false); });
  if (btnExpandStage) btnExpandStage.addEventListener('click', toggleSidebarExpand);
  if (btnPip) btnPip.addEventListener('click', togglePip);
  if (btnFullscreen) btnFullscreen.addEventListener('click', toggleFullscreen);
  if (quickShare) quickShare.addEventListener('click', shareCurrentChannel);
  if (quickHelp) quickHelp.addEventListener('click', function () { setShortcutsOpen(true); });
  if (shortcutsClose) shortcutsClose.addEventListener('click', function () { setShortcutsOpen(false); });
  if (shortcutsModal) {
    shortcutsModal.addEventListener('click', function (e) {
      if (e.target === shortcutsModal) setShortcutsOpen(false);
    });
  }
  if (notFoundClose && notFoundBanner) {
    notFoundClose.addEventListener('click', function () { notFoundBanner.classList.add('tv-hidden'); });
  }

  /* Fullscreen Channel Drawer */
  if (hudDrawerBtn) {
    hudDrawerBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      setFsDrawerOpen(!state.isFsDrawerOpen);
    });
  }
  if (fsDrawerClose) fsDrawerClose.addEventListener('click', function () { setFsDrawerOpen(false); });
  if (fsSearchInput) {
    fsSearchInput.addEventListener('input', function () { renderFsDrawerList(fsSearchInput.value); });
  }
  if (fsDrawerList) {
    fsDrawerList.addEventListener('click', function (e) {
      var row = e.target && e.target.closest ? e.target.closest('.tv-fs-row') : null;
      if (!row) return;
      var slug = row.getAttribute('data-slug');
      if (slug) {
        selectChannel(slug, { showOsd: true, scrollSidebar: true });
        setFsDrawerOpen(false);
      }
    });
  }

  /* Sidebar Channel List & Favorites Click Delegation (0-Reload SPA Zap) */
  if (channelListEl) {
    channelListEl.addEventListener('click', function (e) {
      var favBtn = e.target && e.target.closest ? e.target.closest('.tv-ch-fav-btn') : null;
      if (favBtn) {
        e.preventDefault();
        e.stopPropagation();
        toggleFavorite(favBtn.getAttribute('data-fav-slug'));
        return;
      }
      var link = e.target && e.target.closest ? e.target.closest('.tv-ch-item') : null;
      if (!link) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      var slug = link.getAttribute('data-slug');
      if (slug) selectChannel(slug, { showOsd: true, scrollSidebar: false });
    });
  }

  /* Below-Fold Directory Cards Click Delegation */
  var dirSection = document.getElementById('tvDirectorySection');
  if (dirSection) {
    dirSection.addEventListener('click', function (e) {
      var card = e.target && e.target.closest ? e.target.closest('.tv-dir-card') : null;
      if (!card) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      var slug = card.getAttribute('data-dir-slug');
      if (slug) selectChannel(slug, { showOsd: true, scrollSidebar: true, scrollToPlayer: true });
    });
  }

  /* Category Filter Tabs */
  if (catTabs) {
    catTabs.addEventListener('click', function (e) {
      var tab = e.target && e.target.closest ? e.target.closest('.tv-cat-pill') : null;
      if (!tab) return;
      var cat = tab.getAttribute('data-cat') || 'all';
      state.activeCategory = cat;
      var allTabs = catTabs.querySelectorAll('.tv-cat-pill');
      for (var i = 0; i < allTabs.length; i++) {
        var act = allTabs[i] === tab;
        allTabs[i].classList.toggle('is-active', act);
        allTabs[i].setAttribute('aria-selected', act ? 'true' : 'false');
      }
      applyChannelFilters();
    });
  }

  /* Search Input */
  if (searchInput) {
    searchInput.addEventListener('input', function () {
      state.searchQuery = searchInput.value || '';
      if (searchClear) searchClear.classList.toggle('tv-hidden', !state.searchQuery.trim());
      applyChannelFilters();
    });

    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (state.filteredSlugs.length) {
          selectChannel(state.filteredSlugs[0], { showOsd: true, scrollSidebar: false });
          if (state.isTouchDevice) searchInput.blur();
        }
      } else if (e.key === 'Escape') {
        searchInput.value = '';
        state.searchQuery = '';
        if (searchClear) searchClear.classList.add('tv-hidden');
        applyChannelFilters();
        searchInput.blur();
      }
    });
  }

  if (searchClear && searchInput) {
    searchClear.addEventListener('click', function () {
      searchInput.value = '';
      state.searchQuery = '';
      searchClear.classList.add('tv-hidden');
      applyChannelFilters();
      searchInput.focus();
    });
  }

  if (emptyResetBtn) {
    emptyResetBtn.addEventListener('click', function () {
      state.activeCategory = 'all';
      state.searchQuery = '';
      if (searchInput) searchInput.value = '';
      if (searchClear) searchClear.classList.add('tv-hidden');
      if (catTabs) {
        var allTabs = catTabs.querySelectorAll('.tv-cat-pill');
        for (var i = 0; i < allTabs.length; i++) {
          var isAll = allTabs[i].getAttribute('data-cat') === 'all';
          allTabs[i].classList.toggle('is-active', isAll);
          allTabs[i].setAttribute('aria-selected', isAll ? 'true' : 'false');
        }
      }
      applyChannelFilters();
    });
  }

  /* VTVgo Quick-Zap Horizontal Logo Ribbon Delegation & Prev/Next Scroll */
  if (ribbonTrack) {
    ribbonTrack.addEventListener('click', function (e) {
      var tile = e.target && e.target.closest ? e.target.closest('.tv-ribbon-tile[data-ribbon-slug]') : null;
      if (!tile) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      var slug = tile.getAttribute('data-ribbon-slug');
      if (slug) selectChannel(slug, { showOsd: true, scrollSidebar: true });
    });

    var ribbonScrollRaf = 0;
    ribbonTrack.addEventListener('scroll', function () {
      if (ribbonScrollRaf) return;
      ribbonScrollRaf = window.requestAnimationFrame(function () {
        ribbonScrollRaf = 0;
        syncRibbonNavButtons();
      });
    }, { passive: true });
  }

  if (ribbonPrevBtn) {
    ribbonPrevBtn.addEventListener('click', function () { scrollRibbonByStep(-1); });
  }
  if (ribbonNextBtn) {
    ribbonNextBtn.addEventListener('click', function () { scrollRibbonByStep(1); });
  }

  var ribbonResizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(ribbonResizeTimer);
    ribbonResizeTimer = setTimeout(syncRibbonNavButtons, 150);
  });

  /* Desktop & Mobile Grid/List Toggle */
  if (viewGridBtn) viewGridBtn.addEventListener('click', function () { setChannelViewMode('grid'); });
  if (viewListBtn) viewListBtn.addEventListener('click', function () { setChannelViewMode('list'); });

  /* Global Click Outside Flyouts */
  document.addEventListener('click', function (e) {
    if (!wrapper.contains(e.target)) {
      closeAllFlyouts();
      if (state.isFsDrawerOpen) setFsDrawerOpen(false);
    }
  });

  document.addEventListener('fullscreenchange', syncFullscreenUI);
  document.addEventListener('webkitfullscreenchange', syncFullscreenUI);

  /* Tab Resume Live Drift Detection */
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      state.lastHiddenAt = Date.now();
    } else if (state.lastHiddenAt && (Date.now() - state.lastHiddenAt > 30000)) {
      state.lastHiddenAt = 0;
      updateLiveEdgeStatus();
    }
  });

  /* Desktop Keyboard Shortcuts + Numeric Remote Zap */
  document.addEventListener('keydown', function (e) {
    var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) {
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    var key = e.key;
    if (key === 'Escape') {
      if (shortcutsModal && !shortcutsModal.classList.contains('tv-hidden')) {
        setShortcutsOpen(false);
      } else if (anyMenuOpen()) {
        closeAllFlyouts();
        if (state.isFsDrawerOpen) setFsDrawerOpen(false);
      } else if (state.isWebFullscreen) {
        exitWebFullscreen();
      } else if (state.isTheater) {
        setTheaterMode(false);
      }
      return;
    }

    if (key === ' ' || key === 'k' || key === 'K') {
      e.preventDefault();
      togglePlayPause();
    } else if (key === 'ArrowUp' || key === '[' || key === 'PageUp') {
      e.preventDefault();
      zapRelative(-1);
    } else if (key === 'ArrowDown' || key === ']' || key === 'PageDown') {
      e.preventDefault();
      zapRelative(1);
    } else if (key === 'l' || key === 'L') {
      e.preventDefault();
      jumpToLiveEdge(false);
    } else if (key === 'm' || key === 'M') {
      e.preventDefault();
      toggleMute();
    } else if (key === 'f' || key === 'F') {
      e.preventDefault();
      toggleFullscreen();
    } else if (key === 't' || key === 'T') {
      e.preventDefault();
      setTheaterMode(!state.isTheater);
    } else if (key === 'c' || key === 'C') {
      e.preventDefault();
      if (isNativeFullscreen() || state.isWebFullscreen || state.isTheater) {
        setFsDrawerOpen(!state.isFsDrawerOpen);
      } else {
        toggleSidebarExpand();
      }
    } else if (key === '/') {
      if (searchInput) {
        e.preventDefault();
        if (state.isSidebarExpanded) toggleSidebarExpand();
        searchInput.focus();
      }
    } else if (/^[0-9]$/.test(key)) {
      e.preventDefault();
      handleNumericDigit(key);
    }
  });

  /* Cleanup on page unload */
  window.addEventListener('pagehide', destroyPlayer);

  /* ── Initialize Page ── */
  function init() {
    applySavedVolume();
    initPipSupport();
    setChannelViewMode(readStorage(STORAGE_VIEW, 'grid'));
    syncFavoriteButtons();
    syncRibbonNavButtons();

    var startSlug = bootstrap.initialSlug || channels[0].slug;
    if (!bootstrap.isChannelDeepLink && !bootstrap.isNotFound) {
      var savedLast = readStorage(STORAGE_LAST, '');
      if (savedLast && channelBySlug[savedLast]) {
        startSlug = savedLast;
      }
    }
    if (!channelBySlug[startSlug]) {
      startSlug = channels[0].slug;
    }

    /* Keep clean /xem-tv URL on hub landing unless user actively zaps or deep-linked */
    var keepHubUrl = !bootstrap.isChannelDeepLink && !bootstrap.isNotFound && window.location.pathname === '/xem-tv';
    hideOsd();
    forceHideControls();
    selectChannel(startSlug, {
      updateUrl: !keepHubUrl,
      showOsd: false,
      scrollSidebar: false
    });
  }

  window.APhimLiveTV = {
    selectChannel: selectChannel,
    zapRelative: zapRelative,
    jumpToLiveEdge: jumpToLiveEdge,
    toggleFavorite: toggleFavorite,
    setTheaterMode: setTheaterMode
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

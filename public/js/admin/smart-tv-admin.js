/**
 * APhim Super Enterprise — Smart TV Fleet, QR Audit & APK Release Controller
 * 3D Ceramic-Glass Tactile Enterprise • Full SSE Realtime Sync (< 300ms) • PJAX Safe
 */
(function () {
  'use strict';

  const CHART_COLORS = [
    '#4f46e5',
    '#059669',
    '#0284c7',
    '#d97706',
    '#db2777',
    '#7c3aed',
    '#0d9488',
    '#64748b'
  ];

  const PLATFORM_NAMES = {
    'android-tv': 'Android TV',
    'android-box': 'Android Box',
    'tizen': 'Samsung Tizen',
    'webos': 'LG webOS',
    'web-tv': 'Web TV',
    'unknown': 'Khác'
  };

  const SSE_RECONNECT_BACKOFF_MS = [2500, 5000, 10000, 20000, 30000];
  const MAX_FEED_EVENTS = 20;
  const MAX_VISIBLE_FEED_CHIPS = 8;

  const state = {
    initialized: false,
    activeTab: 'overview',
    doughnutMode: 'platform',
    overviewData: null,
    configCache: null,

    // Devices tab state
    devPage: 1,
    devLimit: 25,
    devChip: 'all',
    devSearch: '',
    devBrand: '',
    devPlatform: '',
    devSearchTimer: null,
    devicesById: new Map(),

    // Pair logs tab state
    pairPage: 1,
    pairLimit: 25,
    pairStatus: 'all',
    pairSearch: '',
    pairSearchTimer: null,

    // Charts & fallback timer
    doughnutChart: null,
    trendChart: null,
    liveTimer: null,

    // SSE Realtime stream & debounced refreshers
    sseSource: null,
    sseState: 'connecting',
    sseRetryCount: 0,
    sseReconnectTimer: null,
    visibilityHandler: null,
    lastOnlineTotal: 0,
    lastOnlineAuthed: 0,
    lastOnlineGuest: 0,
    overviewRefreshTimer: null,
    devicesRefreshTimer: null,
    pairsRefreshTimer: null,
    inspectorRefreshTimer: null,
    feedPulseTimer: null,
    kpiFlashTimers: new Map(),

    // Live activity feed strip
    recentEvents: [],
    feedTrayOpen: false,

    // Open Device Inspector drawer context (for realtime updates)
    openInspector: null,

    tabLoaded: {
      overview: false,
      devices: false,
      'pair-logs': false,
      config: false
    }
  };

  function getCore() {
    return window.AdminCore || {};
  }

  function esc(str) {
    const core = getCore();
    if (typeof core.sanitize === 'function') return core.sanitize(str);
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function escAttr(str) {
    return esc(String(str ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' '));
  }

  function toast(msg, type) {
    const core = getCore();
    if (typeof core.showToast === 'function') {
      core.showToast(msg, type || 'info');
    }
  }

  function buildRealtimeToast(baseMsg, deliveredCount) {
    const msg = String(baseMsg || '').trim();
    if (typeof deliveredCount !== 'number' || !Number.isFinite(deliveredCount)) {
      return msg;
    }
    if (/đồng bộ tức thì|smart tv đang mở|tv đang mở/i.test(msg)) {
      return msg;
    }
    if (deliveredCount > 0) {
      return `${msg} — Đã đồng bộ tức thì tới ${fmtNumber(deliveredCount)} Smart TV đang mở.`;
    }
    return `${msg} (0 Smart TV đang mở SSE, sẽ tự đồng bộ khi kết nối).`;
  }

  function renderIcons(root) {
    const core = getCore();
    if (typeof core.renderScopedIcons === 'function') {
      core.renderScopedIcons(root);
      return;
    }
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      try {
        window.lucide.createIcons(root ? { root } : undefined);
      } catch (_) {}
    }
  }

  function getToken() {
    const core = getCore();
    if (typeof core.getToken === 'function') return core.getToken();
    try {
      return localStorage.getItem('aphim_admin_token') || '';
    } catch (_) {
      return '';
    }
  }

  function getSignal() {
    const core = getCore();
    return typeof core.getPageSignal === 'function' ? core.getPageSignal() : undefined;
  }

  function fmtNumber(n) {
    return new Intl.NumberFormat('vi-VN').format(Number(n) || 0);
  }

  function fmtDateTime(val) {
    if (!val) return '—';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function fmtRelTime(val) {
    if (!val) return '—';
    const d = new Date(val);
    const ts = d.getTime();
    if (Number.isNaN(ts)) return '—';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 45) return 'Vừa xong';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
    const days = Math.floor(diffSec / 86400);
    if (days < 30) return `${days} ngày trước`;
    return fmtDateTime(val);
  }

  function shortId(id, len) {
    const s = String(id || '').trim();
    if (!s) return '—';
    const max = len || 14;
    return s.length <= max ? s : s.slice(0, max) + '...';
  }

  function platformIconName(platform) {
    switch (String(platform || '').toLowerCase()) {
      case 'android-tv': return 'tv';
      case 'android-box': return 'hard-drive';
      case 'tizen': return 'monitor';
      case 'webos': return 'monitor-play';
      default: return 'globe';
    }
  }

  function platformLabel(platform, fallback) {
    const key = String(platform || '').toLowerCase();
    if (PLATFORM_NAMES[key]) return PLATFORM_NAMES[key];
    return fallback || 'Web TV';
  }

  async function tvApi(path, opts) {
    const options = opts || {};
    const method = (options.method || 'GET').toUpperCase();
    const headers = Object.assign(
      { 'Accept': 'application/json' },
      options.headers || {}
    );
    const token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (options.body && typeof options.body === 'object' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const fetchOpts = {
      method,
      headers,
      credentials: 'same-origin'
    };
    if (method === 'GET' && !options.noAbort) {
      const sig = getSignal();
      if (sig) fetchOpts.signal = sig;
    }
    if (options.body !== undefined) {
      fetchOpts.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }

    const res = await fetch('/api/admin/tv' + path, fetchOpts);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function copyText(text, label) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(String(text));
      toast(`Đã sao chép ${label || 'nội dung'}!`, 'success');
    } catch (_) {
      toast('Không thể sao chép tự động trên trình duyệt này.', 'warning');
    }
  }

  function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  // ─── REALTIME SSE ENGINE & LIVE FEED STRIP ─────────────────────────────────

  function setRealtimePillState(mode, onlineCount) {
    state.sseState = mode;
    const pill = document.getElementById('tvRealtimeStatusPill');
    const textEl = document.getElementById('tvRealtimeStatusText');
    if (!pill || !textEl) return;

    const count = Math.max(0, Number(onlineCount !== undefined ? onlineCount : state.lastOnlineTotal) || 0);
    pill.classList.remove('is-live', 'is-connecting', 'is-reconnecting');

    if (mode === 'live') {
      pill.classList.add('is-live');
      textEl.textContent = `Realtime Live · ${fmtNumber(count)} TV`;
    } else if (mode === 'reconnecting') {
      pill.classList.add('is-reconnecting');
      textEl.textContent = `SSE · Đang kết nối lại (${fmtNumber(count)} TV)`;
    } else {
      pill.classList.add('is-connecting');
      textEl.textContent = 'Realtime SSE · Đang kết nối';
    }
  }

  function flashKpiCard(cardId) {
    const card = document.getElementById(cardId);
    if (!card) return;
    const prevTimer = state.kpiFlashTimers.get(cardId);
    if (prevTimer) clearTimeout(prevTimer);

    card.classList.remove('is-live-flash');
    void card.offsetWidth;
    card.classList.add('is-live-flash');

    const t = setTimeout(() => {
      card.classList.remove('is-live-flash');
      state.kpiFlashTimers.delete(cardId);
    }, 980);
    state.kpiFlashTimers.set(cardId, t);
  }

  function applyOnlineStats(rawStats, shouldFlash) {
    if (!rawStats || typeof rawStats !== 'object') return;
    const onlineAuthed = Math.max(0, Number(rawStats.onlineAuthed ?? rawStats.authed ?? rawStats.authenticated ?? 0) || 0);
    const onlineGuest = Math.max(0, Number(rawStats.onlineGuest ?? rawStats.guest ?? rawStats.guests ?? 0) || 0);
    const onlineTotal = Math.max(0, Number(rawStats.onlineTotal ?? rawStats.total ?? (onlineAuthed + onlineGuest)) || 0);

    const changed = onlineTotal !== state.lastOnlineTotal
      || onlineAuthed !== state.lastOnlineAuthed
      || onlineGuest !== state.lastOnlineGuest;

    state.lastOnlineTotal = onlineTotal;
    state.lastOnlineAuthed = onlineAuthed;
    state.lastOnlineGuest = onlineGuest;

    setText('tvKpiOnlineTotal', fmtNumber(onlineTotal));
    setText('tvKpiOnlineSub', `${fmtNumber(onlineAuthed)} Thành viên · ${fmtNumber(onlineGuest)} Khách`);

    if (state.sseState === 'live') {
      setRealtimePillState('live', onlineTotal);
    }

    if (typeof getCore().updateSidebarTvBadge === 'function') {
      getCore().updateSidebarTvBadge(onlineTotal);
    }

    if (shouldFlash || changed) {
      flashKpiCard('tvKpiCardOnline');
    }
  }

  function normalizeFeedEvent(raw, fallbackType) {
    if (!raw || typeof raw !== 'object') return null;
    const ts = Number(raw.ts) || Date.now();
    const type = String(raw.type || fallbackType || 'event').trim();
    const title = String(raw.title || 'Sự kiện Smart TV').trim();
    const detail = String(raw.detail || '').trim();
    const brand = String(raw.brand || '').trim();
    const tvId = String(raw.tvId || raw.tv_id || '').trim();
    const userEmail = String(raw.userEmail || raw.user_email || '').trim();
    const level = String(raw.level || 'info').trim().toLowerCase();
    const id = String(raw.id || `${type}:${tvId || ''}:${title}:${ts}`);
    return { id, type, title, detail, brand, tvId, userEmail, level, ts };
  }

  function mapEventTone(evt) {
    const lvl = String(evt?.level || '').toLowerCase();
    const type = String(evt?.type || '').toLowerCase();
    if (lvl === 'danger' || lvl === 'error' || lvl === 'urgent' || type === 'device_banned') return 'rose';
    if (lvl === 'warning' || lvl === 'warn' || type === 'session_revoked') return 'amber';
    if (type === 'pair_event' || type === 'config_updated' || type === 'policy_updated') return 'indigo';
    return 'emerald';
  }

  function mapTimeTagLevelClass(evt) {
    const tone = mapEventTone(evt);
    if (tone === 'rose') return 'level-danger';
    if (tone === 'amber') return 'level-warning';
    if (tone === 'indigo') return 'level-indigo';
    return '';
  }

  function pushLiveFeedEvents(events, pulseStrip) {
    const list = Array.isArray(events) ? events : [events];
    let added = false;

    for (let i = list.length - 1; i >= 0; i--) {
      const norm = normalizeFeedEvent(list[i]);
      if (!norm) continue;
      const existingIdx = state.recentEvents.findIndex((e) => e.id === norm.id);
      if (existingIdx !== -1) {
        state.recentEvents.splice(existingIdx, 1);
      }
      state.recentEvents.unshift(norm);
      added = true;
    }

    if (state.recentEvents.length > MAX_FEED_EVENTS) {
      state.recentEvents.length = MAX_FEED_EVENTS;
    }

    renderLiveFeedStrip();

    if (added && pulseStrip) {
      const strip = document.getElementById('tvLiveFeedStrip');
      if (strip) {
        clearTimeout(state.feedPulseTimer);
        strip.classList.remove('is-pulse');
        void strip.offsetWidth;
        strip.classList.add('is-pulse');
        state.feedPulseTimer = setTimeout(() => {
          strip.classList.remove('is-pulse');
        }, 900);
      }
    }
  }

  function renderLiveFeedStrip() {
    const latestEl = document.getElementById('tvLiveLatestEvent');
    const countEl = document.getElementById('tvLiveFeedCount');
    const chipsListEl = document.getElementById('tvLiveFeedChipsList');
    const events = state.recentEvents;

    if (countEl) {
      countEl.textContent = `${fmtNumber(events.length)} sự kiện`;
    }

    if (latestEl) {
      if (events.length === 0) {
        latestEl.innerHTML = `
          <span class="tv-live-time-tag">Realtime</span>
          <span class="tv-live-msg">Đang lắng nghe sự kiện phát phim, ghép mã QR và đồng bộ cấu hình từ Smart TV...</span>
        `;
      } else {
        const latest = events[0];
        const tagCls = mapTimeTagLevelClass(latest);
        const detailPart = latest.detail ? ` &mdash; ${esc(latest.detail)}` : '';
        latestEl.innerHTML = `
          <span class="tv-live-time-tag ${tagCls}">${esc(fmtRelTime(latest.ts))}</span>
          <span class="tv-live-msg" title="${esc(latest.title + (latest.detail ? ' — ' + latest.detail : ''))}"><strong>${esc(latest.title)}</strong>${detailPart}</span>
        `;
      }
    }

    if (chipsListEl) {
      if (events.length === 0) {
        chipsListEl.innerHTML = '<div class="tv-live-chips-empty">Chưa ghi nhận sự kiện realtime nào trong phiên làm việc hiện tại.</div>';
      } else {
        chipsListEl.innerHTML = events.slice(0, MAX_VISIBLE_FEED_CHIPS).map((evt, idx) => {
          const tone = mapEventTone(evt);
          const sub = [evt.detail, fmtRelTime(evt.ts)].filter(Boolean).join(' · ');
          return `
            <button type="button" class="tv-live-chip" onclick="window.SmartTvAdmin && window.SmartTvAdmin.onLiveFeedChipClick(${idx})" title="${esc(evt.title + (evt.detail ? ' — ' + evt.detail : ''))}">
              <span class="tv-live-chip-dot ${tone}" aria-hidden="true"></span>
              <span class="tv-live-chip-body">
                <span class="tv-live-chip-title">${esc(evt.title)}</span>
                <span class="tv-live-chip-meta">${esc(sub)}</span>
              </span>
            </button>
          `;
        }).join('');
      }
    }
  }

  function toggleLiveFeedTray() {
    state.feedTrayOpen = !state.feedTrayOpen;
    const tray = document.getElementById('tvLiveFeedChipsTray');
    const btn = document.getElementById('btnToggleLiveFeedDrawer');
    const label = document.getElementById('tvLiveExpandLabel');
    if (tray) tray.hidden = !state.feedTrayOpen;
    if (btn) btn.setAttribute('aria-expanded', String(state.feedTrayOpen));
    if (label) label.textContent = state.feedTrayOpen ? 'Thu gọn' : 'Gần đây';
  }

  function onLiveFeedChipClick(index) {
    const evt = state.recentEvents[index];
    if (!evt) return;
    if (evt.type === 'pair_event') {
      switchTab('pair-logs');
    } else if (evt.type === 'config_updated' || evt.type === 'policy_updated') {
      switchTab('config');
    } else if (evt.tvId) {
      state.devSearch = evt.tvId;
      state.devChip = 'all';
      state.devPage = 1;
      const input = document.getElementById('tvDeviceSearchInput');
      if (input) input.value = evt.tvId;
      syncDeviceChipUI();
      switchTab('devices');
    } else {
      switchTab('devices');
    }
  }

  function synthesizeActivity(eventName, payload) {
    if (payload && payload.activity && typeof payload.activity === 'object') {
      return payload.activity;
    }
    const ts = Number(payload?.ts) || Date.now();
    const item = payload?.item || {};
    const label = item.deviceName || [item.brand, item.model].filter(Boolean).join(' ') || payload?.tvId || 'Smart TV';

    if (eventName === 'presence_update') {
      const act = String(payload?.action || '').toLowerCase();
      if (act === 'offline' || act === 'disconnected') {
        return { type: 'presence_update', title: `${label} vừa ngắt kết nối`, detail: item.userEmail || 'Smart TV Offline', tvId: item.tvId || '', level: 'info', ts };
      }
      if (item.state === 'watching') {
        return { type: 'presence_update', title: `${label} vừa bắt đầu xem phim`, detail: item.watchingSlug ? `Phim: ${item.watchingSlug}` : (item.userEmail || 'Đang phát video'), tvId: item.tvId || '', level: 'success', ts };
      }
      return { type: 'presence_update', title: `${label} đang trực tuyến`, detail: item.userEmail || 'Khách chưa đăng nhập', tvId: item.tvId || '', level: 'success', ts };
    }
    if (eventName === 'pair_event') {
      const act = String(payload?.action || payload?.final_status || '').toLowerCase();
      const map = {
        created: 'Tạo mã ghép QR mới',
        scanned: 'Đã quét mã QR trên điện thoại',
        confirmed: 'Đã xác nhận ghép mã QR',
        consumed: 'Hoàn tất đăng nhập TV qua QR',
        rejected: 'Từ chối ghép mã QR',
        blocked: 'Chặn yêu cầu ghép mã QR',
        cancelled: 'Admin đã hủy mã QR'
      };
      return { type: 'pair_event', title: map[act] || 'Cập nhật ghép mã QR', detail: payload?.code_hint ? `Mã ${payload.code_hint}` : '', tvId: payload?.tv_id || payload?.tvId || '', level: (act === 'rejected' || act === 'blocked') ? 'warning' : 'info', ts };
    }
    if (eventName === 'session_revoked') {
      return { type: 'session_revoked', title: 'Thu hồi phiên Smart TV', detail: payload?.deliveredCount ? `Đã ngắt tức thì ${payload.deliveredCount} TV` : (payload?.reason || 'Đăng xuất từ xa'), tvId: payload?.tvId || '', level: 'warning', ts };
    }
    if (eventName === 'device_banned') {
      return { type: 'device_banned', title: `Khóa cứng thiết bị ${payload?.tvId || 'Smart TV'}`, detail: payload?.reason || 'Bị chặn phần cứng', tvId: payload?.tvId || '', level: 'danger', ts };
    }
    if (eventName === 'device_unbanned') {
      return { type: 'device_unbanned', title: `Mở khóa thiết bị ${payload?.tvId || 'Smart TV'}`, detail: 'Cho phép kết nối lại', tvId: payload?.tvId || '', level: 'success', ts };
    }
    if (eventName === 'config_updated') {
      const ver = payload?.configVersion || payload?.remote?.configVersion || '';
      const deliv = Number(payload?.deliveredCount ?? 0);
      return { type: 'config_updated', title: `Đồng bộ cấu hình TV${ver ? ' v' + ver : ''}`, detail: `Đã đẩy tức thì tới ${fmtNumber(deliv)} Smart TV`, level: 'info', ts };
    }
    if (eventName === 'policy_updated') {
      return { type: 'policy_updated', title: 'Cập nhật chính sách giới hạn TV', detail: 'Áp dụng ngay trên toàn hệ thống', level: 'info', ts };
    }
    return null;
  }

  function scheduleOverviewRefresh(delayMs) {
    clearTimeout(state.overviewRefreshTimer);
    state.overviewRefreshTimer = setTimeout(() => {
      if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;
      loadOverview(true);
    }, delayMs || 450);
  }

  function scheduleDevicesRefresh(delayMs) {
    if (state.activeTab !== 'devices') return;
    clearTimeout(state.devicesRefreshTimer);
    state.devicesRefreshTimer = setTimeout(() => {
      if (!state.initialized || state.activeTab !== 'devices') return;
      loadDevices(true);
    }, delayMs || 400);
  }

  function schedulePairLogsRefresh(delayMs) {
    if (state.activeTab !== 'pair-logs') return;
    clearTimeout(state.pairsRefreshTimer);
    state.pairsRefreshTimer = setTimeout(() => {
      if (!state.initialized || state.activeTab !== 'pair-logs') return;
      loadPairLogs(true);
    }, delayMs || 400);
  }

  function maybeRefreshOpenInspector(payload) {
    if (!state.openInspector || !state.openInspector.key) return;
    const drawer = document.getElementById('slideDrawer');
    if (!drawer || !drawer.classList.contains('open')) {
      state.openInspector = null;
      return;
    }

    const matchSid = payload?.sid || payload?.sessionId || payload?.item?.sid || '';
    const matchTvId = payload?.tvId || payload?.tv_id || payload?.item?.tvId || '';
    const matchHw = payload?.hardwareId || payload?.hardware_id || payload?.item?.hardwareId || '';
    const cur = state.openInspector;

    const isMatch = Boolean(
      (matchSid && cur.sid && String(matchSid) === String(cur.sid)) ||
      (matchTvId && cur.tvId && String(matchTvId) === String(cur.tvId)) ||
      (matchHw && cur.hardwareId && String(matchHw) === String(cur.hardwareId))
    );
    if (!isMatch) return;

    clearTimeout(state.inspectorRefreshTimer);
    state.inspectorRefreshTimer = setTimeout(() => {
      if (!state.openInspector || !document.getElementById('slideDrawer')?.classList.contains('open')) return;
      openDeviceInspector(state.openInspector.key, true);
    }, 350);
  }

  function parseSseData(event) {
    if (!event || !event.data) return {};
    try {
      return JSON.parse(event.data);
    } catch (_) {
      return {};
    }
  }

  function buildAdminStreamUrl() {
    const token = getToken();
    if (token && token.length <= 4000) {
      return '/api/admin/tv/stream?token=' + encodeURIComponent(token);
    }
    return '/api/admin/tv/stream';
  }

  function closeSseStream() {
    clearTimeout(state.sseReconnectTimer);
    state.sseReconnectTimer = null;
    if (state.sseSource) {
      try { state.sseSource.close(); } catch (_) {}
      state.sseSource = null;
    }
  }

  function connectSseStream() {
    if (typeof window.EventSource === 'undefined') {
      setRealtimePillState('live', state.lastOnlineTotal);
      return;
    }
    if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;

    closeSseStream();

    // Pause shell-level sidebar badge stream to keep strictly 1 SSE connection per tab
    if (typeof getCore().pauseSidebarTvStream === 'function') {
      getCore().pauseSidebarTvStream();
    }

    setRealtimePillState(state.sseRetryCount > 0 ? 'reconnecting' : 'connecting', state.lastOnlineTotal);

    let es;
    try {
      es = new window.EventSource(buildAdminStreamUrl(), { withCredentials: true });
    } catch (_) {
      setRealtimePillState('reconnecting', state.lastOnlineTotal);
      return;
    }
    state.sseSource = es;

    es.onopen = () => {
      state.sseRetryCount = 0;
    };

    es.addEventListener('init', (ev) => {
      state.sseRetryCount = 0;
      const payload = parseSseData(ev);
      const stats = payload.onlineStats || payload.stats || payload;
      applyOnlineStats(stats, false);
      setRealtimePillState('live', state.lastOnlineTotal);

      if (payload.configVersion) {
        updateConfigVersionOnly(payload.configVersion);
      }
      if (Array.isArray(payload.recentEvents) && payload.recentEvents.length > 0) {
        pushLiveFeedEvents(payload.recentEvents, false);
      }
    });

    es.addEventListener('presence_update', (ev) => {
      const payload = parseSseData(ev);
      const stats = payload.stats || payload.onlineStats || null;
      if (stats) {
        applyOnlineStats(stats, true);
      }
      setRealtimePillState('live', state.lastOnlineTotal);

      const act = synthesizeActivity('presence_update', payload);
      if (act) pushLiveFeedEvents(act, true);

      scheduleDevicesRefresh(400);
      maybeRefreshOpenInspector(payload);
    });

    es.addEventListener('pair_event', (ev) => {
      const payload = parseSseData(ev);
      flashKpiCard('tvKpiCardQr');

      const act = synthesizeActivity('pair_event', payload);
      if (act) pushLiveFeedEvents(act, true);

      scheduleOverviewRefresh(500);
      schedulePairLogsRefresh(400);
    });

    es.addEventListener('session_revoked', (ev) => {
      const payload = parseSseData(ev);
      if (payload.stats || payload.onlineStats) {
        applyOnlineStats(payload.stats || payload.onlineStats, true);
      } else {
        flashKpiCard('tvKpiCardOnline');
      }
      flashKpiCard('tvKpiCardRegistered');

      const act = synthesizeActivity('session_revoked', payload);
      if (act) pushLiveFeedEvents(act, true);

      scheduleOverviewRefresh(450);
      scheduleDevicesRefresh(400);
      maybeRefreshOpenInspector(payload);
    });

    es.addEventListener('device_banned', (ev) => {
      const payload = parseSseData(ev);
      if (payload.stats || payload.onlineStats) {
        applyOnlineStats(payload.stats || payload.onlineStats, true);
      }
      flashKpiCard('tvKpiCardBanned');

      const act = synthesizeActivity('device_banned', payload);
      if (act) pushLiveFeedEvents(act, true);

      scheduleOverviewRefresh(450);
      scheduleDevicesRefresh(400);
      maybeRefreshOpenInspector(payload);
    });

    es.addEventListener('device_unbanned', (ev) => {
      const payload = parseSseData(ev);
      flashKpiCard('tvKpiCardBanned');

      const act = synthesizeActivity('device_unbanned', payload);
      if (act) pushLiveFeedEvents(act, true);

      scheduleOverviewRefresh(450);
      scheduleDevicesRefresh(400);
      maybeRefreshOpenInspector(payload);
    });

    es.addEventListener('config_updated', (ev) => {
      const payload = parseSseData(ev);
      if (payload.remote) {
        if (!state.configCache) state.configCache = {};
        state.configCache.remote = payload.remote;
        updateConfigStatusChip(payload.remote);
      } else if (payload.configVersion) {
        updateConfigVersionOnly(payload.configVersion);
      }

      const act = synthesizeActivity('config_updated', payload);
      if (act) pushLiveFeedEvents(act, true);
    });

    es.addEventListener('policy_updated', (ev) => {
      const payload = parseSseData(ev);
      if (payload.policy) {
        if (!state.configCache) state.configCache = {};
        state.configCache.policy = payload.policy;
      }

      const act = synthesizeActivity('policy_updated', payload);
      if (act) pushLiveFeedEvents(act, true);
    });

    es.onerror = () => {
      if (state.sseSource !== es) return;
      closeSseStream();
      if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;

      setRealtimePillState('reconnecting', state.lastOnlineTotal);
      const idx = Math.min(state.sseRetryCount, SSE_RECONNECT_BACKOFF_MS.length - 1);
      const waitMs = SSE_RECONNECT_BACKOFF_MS[idx];
      state.sseRetryCount++;

      state.sseReconnectTimer = setTimeout(() => {
        if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;
        if (document.hidden) return;
        connectSseStream();
      }, waitMs);
    };
  }

  // ─── LIFECYCLE ─────────────────────────────────────────────────────────────

  function destroyCharts() {
    if (state.doughnutChart) {
      try { state.doughnutChart.destroy(); } catch (_) {}
      state.doughnutChart = null;
    }
    if (state.trendChart) {
      try { state.trendChart.destroy(); } catch (_) {}
      state.trendChart = null;
    }
  }

  function destroy() {
    closeSseStream();
    destroyCharts();
    clearTimeout(state.devSearchTimer);
    clearTimeout(state.pairSearchTimer);
    clearTimeout(state.overviewRefreshTimer);
    clearTimeout(state.devicesRefreshTimer);
    clearTimeout(state.pairsRefreshTimer);
    clearTimeout(state.inspectorRefreshTimer);
    clearTimeout(state.feedPulseTimer);

    state.kpiFlashTimers.forEach((t) => clearTimeout(t));
    state.kpiFlashTimers.clear();

    if (state.liveTimer) {
      clearInterval(state.liveTimer);
      state.liveTimer = null;
    }
    if (state.visibilityHandler) {
      document.removeEventListener('visibilitychange', state.visibilityHandler);
      state.visibilityHandler = null;
    }
    state.devicesById.clear();
    state.openInspector = null;
    state.initialized = false;
  }

  function init() {
    const root = document.getElementById('tvAdminPageRoot');
    if (!root) return;

    destroy();
    state.initialized = true;
    state.activeTab = 'overview';
    state.doughnutMode = 'platform';
    state.devPage = 1;
    state.devChip = 'all';
    state.devSearch = '';
    state.devBrand = '';
    state.devPlatform = '';
    state.pairPage = 1;
    state.pairStatus = 'all';
    state.pairSearch = '';
    state.sseRetryCount = 0;
    state.feedTrayOpen = false;
    state.recentEvents = [];
    state.openInspector = null;
    state.tabLoaded = { overview: false, devices: false, 'pair-logs': false, config: false };

    renderIcons(root);

    // Check query param ?tab=
    let initialTab = 'overview';
    try {
      const sp = new URLSearchParams(window.location.search);
      const t = (sp.get('tab') || '').trim();
      if (['overview', 'devices', 'pair-logs', 'config'].includes(t)) {
        initialTab = t;
      }
    } catch (_) {}

    // Load overview + config version status + open live SSE stream immediately
    loadOverview();
    loadConfig(false);
    connectSseStream();

    if (initialTab !== 'overview') {
      switchTab(initialTab);
    }

    state.visibilityHandler = () => {
      if (!state.initialized || !document.getElementById('tvAdminPageRoot')) return;
      if (!document.hidden && !state.sseSource) {
        state.sseRetryCount = 0;
        connectSseStream();
      }
    };
    document.addEventListener('visibilitychange', state.visibilityHandler);

    // Gentle 45s safety sync (keeps relative timestamps & 7d trend fresh)
    state.liveTimer = setInterval(() => {
      if (document.hidden || !document.getElementById('tvAdminPageRoot')) return;
      renderLiveFeedStrip();
      loadOverview(true);
      if (state.activeTab === 'devices' && (state.devChip === 'online' || state.devChip === 'guest')) {
        loadDevices(true);
      } else if (state.activeTab === 'pair-logs' && state.pairStatus === 'live') {
        loadPairLogs(true);
      }
    }, 45000);
  }

  function switchTab(tabKey, btnEl) {
    if (!['overview', 'devices', 'pair-logs', 'config'].includes(tabKey)) return;
    state.activeTab = tabKey;

    document.querySelectorAll('.tv-zone-tab').forEach((btn) => {
      const isMatch = btnEl ? btn === btnEl : btn.getAttribute('data-tv-tab') === tabKey;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', String(isMatch));
    });

    const paneMap = {
      overview: 'tvPaneOverview',
      devices: 'tvPaneDevices',
      'pair-logs': 'tvPanePairLogs',
      config: 'tvPaneConfig'
    };
    Object.entries(paneMap).forEach(([key, id]) => {
      const pane = document.getElementById(id);
      if (pane) pane.classList.toggle('active', key === tabKey);
    });

    if (tabKey === 'overview') {
      if (!state.tabLoaded.overview) loadOverview();
      else renderCharts();
    } else if (tabKey === 'devices') {
      loadDevices();
    } else if (tabKey === 'pair-logs') {
      loadPairLogs();
    } else if (tabKey === 'config') {
      if (!state.tabLoaded.config) loadConfig(false);
      else updateBroadcastPreview();
    }
  }

  async function refreshAll(showFeedback) {
    const btn = document.getElementById('btnTvRefreshAll');
    if (btn && showFeedback) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang tải...</span>';
      renderIcons(btn);
    }
    try {
      const jobs = [loadOverview()];
      if (state.activeTab === 'devices') jobs.push(loadDevices());
      if (state.activeTab === 'pair-logs') jobs.push(loadPairLogs());
      if (state.activeTab === 'config') jobs.push(loadConfig(false));
      await Promise.all(jobs);
      if (!state.sseSource && state.initialized) {
        state.sseRetryCount = 0;
        connectSseStream();
      }
      if (showFeedback) toast('Đã cập nhật dữ liệu Smart TV mới nhất.', 'success');
    } finally {
      if (btn && showFeedback) {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="refresh-cw"></i><span>Làm Mới</span>';
        renderIcons(btn);
      }
    }
  }

  function jumpToBroadcast() {
    switchTab('config');
    setTimeout(() => {
      const card = document.getElementById('tvBroadcastCard');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const input = document.getElementById('cfgTickerText');
      if (input) input.focus();
    }, 80);
  }

  function quickFilterDevices(chip) {
    state.devChip = chip || 'all';
    state.devPage = 1;
    syncDeviceChipUI();
    switchTab('devices');
  }

  function quickFilterPairs(status) {
    state.pairStatus = status || 'all';
    state.pairPage = 1;
    syncPairChipUI();
    switchTab('pair-logs');
  }

  function scrollToTopUsers() {
    const card = document.getElementById('tvTopUsersCard');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ─── TAB 1: OVERVIEW, CHARTS & TOP USERS ───────────────────────────────────

  async function loadOverview(silent) {
    try {
      const { ok, data } = await tvApi('/overview');
      if (!ok || !data || !data.success) {
        if (!silent) toast(data?.message || 'Không thể tải tổng quan Smart TV.', 'error');
        return;
      }

      state.overviewData = data;
      state.tabLoaded.overview = true;

      const k = data.kpis || data;
      const totalReg = Number(k.totalRegisteredTvs || 0);
      const activeSessions = Number(k.activeSessions || 0);
      const onlineTotal = Number(k.onlineTotal || 0);
      const onlineAuthed = Number(k.onlineAuthed || 0);
      const onlineGuest = Number(k.onlineGuest || 0);
      const qr24h = Number(k.qrPairs24h || 0);
      const qrConfirmed24h = Number(k.qrConfirmed24h || 0);
      const bannedCount = Number(k.bannedDevicesCount || 0);
      const overLimitCount = Number(k.overLimitUsersCount || 0);

      setText('tvKpiTotalRegistered', fmtNumber(totalReg));
      setText('tvKpiActiveSessionsSub', `${fmtNumber(activeSessions)} phiên hoạt động`);
      setText('tvKpiQr24h', fmtNumber(qr24h));
      setText('tvKpiQrConfirmedSub', `${fmtNumber(qrConfirmed24h)} đã xác nhận`);
      setText('tvKpiBannedCount', fmtNumber(bannedCount));
      setText('tvKpiOverLimitCount', fmtNumber(overLimitCount));

      applyOnlineStats({ onlineTotal, onlineAuthed, onlineGuest }, false);

      setText('tvTabBadgeDevices', fmtNumber(activeSessions));
      setText('tvTabBadgePairLogs', fmtNumber(qr24h));

      if (Array.isArray(data.recentEvents) && data.recentEvents.length > 0 && state.recentEvents.length === 0) {
        pushLiveFeedEvents(data.recentEvents, false);
      }

      renderSpamAlerts(Array.isArray(data.qrSpamAlerts) ? data.qrSpamAlerts : []);
      renderTopUsers(Array.isArray(data.topUsers) ? data.topUsers : []);
      renderCharts();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!silent) toast('Lỗi kết nối khi tải dữ liệu tổng quan Smart TV.', 'error');
    }
  }

  function renderSpamAlerts(alerts) {
    const banner = document.getElementById('tvQrSpamBanner');
    if (!banner) return;
    if (!alerts || alerts.length === 0) {
      banner.style.display = 'none';
      banner.innerHTML = '';
      return;
    }

    const chipsHtml = alerts.map((a) => {
      const ipSafe = escAttr(a.ip || '');
      return `
        <button type="button" class="tv-alert-ip-btn" onclick="window.SmartTvAdmin.filterPairsByIp('${ipSafe}')" title="Lọc Nhật Ký QR theo IP này">
          <i data-lucide="search" style="width:11px;height:11px;"></i>
          <span>${esc(a.ip || a.maskedIp || 'Unknown')}</span>
          <strong>(${fmtNumber(a.count)} mã / 10p)</strong>
        </button>
      `;
    }).join('');

    banner.innerHTML = `
      <div class="tv-alert-inner">
        <div class="tv-alert-left">
          <div class="tv-alert-icon">
            <i data-lucide="shield-alert"></i>
          </div>
          <div>
            <div class="tv-alert-title">Cảnh báo bất thường: Phát hiện ${alerts.length} địa chỉ IP tạo mã QR vượt ngưỡng trong 10 phút gần nhất</div>
            <div class="tv-alert-desc">Nhấn vào địa chỉ IP bên dưới để kiểm tra nhật ký ghép mã QR và khóa cứng thiết bị TV nếu có dấu hiệu spam.</div>
            <div class="tv-alert-chips">${chipsHtml}</div>
          </div>
        </div>
        <button type="button" class="btn btn-outline btn-sm" style="border-color:#fca5a5;color:#be123c;background:#ffffff;" onclick="window.SmartTvAdmin.quickFilterPairs('mismatch')">
          <i data-lucide="eye"></i> Kiểm tra QR rủi ro
        </button>
      </div>
    `;
    banner.style.display = '';
    renderIcons(banner);
  }

  function filterPairsByIp(ip) {
    state.pairSearch = String(ip || '').trim();
    state.pairStatus = 'all';
    state.pairPage = 1;
    const input = document.getElementById('tvPairSearchInput');
    if (input) input.value = state.pairSearch;
    syncPairChipUI();
    switchTab('pair-logs');
  }

  function setDoughnutMode(mode, btn) {
    state.doughnutMode = mode === 'brand' ? 'brand' : 'platform';
    document.querySelectorAll('.tv-mini-seg').forEach((b) => {
      const active = btn ? b === btn : b.getAttribute('data-chart-mode') === state.doughnutMode;
      b.classList.toggle('active', active);
    });
    renderDoughnutChart();
  }

  function renderCharts() {
    if (typeof window.Chart === 'undefined' || !state.overviewData) return;
    renderDoughnutChart();
    renderTrendChart();
  }

  function renderDoughnutChart() {
    const canvas = document.getElementById('tvPlatformChart');
    const legendEl = document.getElementById('tvDoughnutLegend');
    if (!canvas || !state.overviewData || typeof window.Chart === 'undefined') return;

    const rawList = state.doughnutMode === 'brand'
      ? (state.overviewData.brandBreakdown || []).map((b) => ({ label: b.brand || 'Unknown', count: Number(b.count || 0) }))
      : (state.overviewData.platformBreakdown || []).map((p) => ({ label: p.label || platformLabel(p.platform), count: Number(p.count || 0) }));

    const nonZero = rawList.filter((x) => x.count > 0);
    const total = nonZero.reduce((sum, x) => sum + x.count, 0);

    if (state.doughnutChart) {
      try { state.doughnutChart.destroy(); } catch (_) {}
      state.doughnutChart = null;
    }

    const labels = nonZero.length > 0 ? nonZero.map((x) => x.label) : ['Chưa có thiết bị'];
    const values = nonZero.length > 0 ? nonZero.map((x) => x.count) : [1];
    const colors = nonZero.length > 0
      ? nonZero.map((_, idx) => CHART_COLORS[idx % CHART_COLORS.length])
      : ['#e7e0d3'];

    state.doughnutChart = new window.Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{
          data: values,
          backgroundColor: colors,
          borderColor: '#ffffff',
          borderWidth: 2,
          hoverOffset: 5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: nonZero.length > 0,
            backgroundColor: '#0f172a',
            titleColor: '#faf7f2',
            bodyColor: '#ffffff',
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              label(ctx) {
                const v = Number(ctx.raw || 0);
                const pct = total > 0 ? Math.round((v / total) * 100) : 0;
                return ` ${ctx.label}: ${fmtNumber(v)} TV (${pct}%)`;
              }
            }
          }
        }
      }
    });

    if (legendEl) {
      if (nonZero.length === 0) {
        legendEl.innerHTML = '<div class="tv-empty-inline">Chưa có thiết bị Smart TV đang hoạt động.</div>';
      } else {
        legendEl.innerHTML = nonZero.slice(0, 7).map((item, idx) => {
          const pct = total > 0 ? Math.round((item.count / total) * 100) : 0;
          const swatch = CHART_COLORS[idx % CHART_COLORS.length];
          return `
            <div class="tv-legend-row">
              <div class="tv-legend-left">
                <span class="tv-legend-swatch" style="background:${swatch};"></span>
                <span class="tv-legend-name" title="${esc(item.label)}">${esc(item.label)}</span>
              </div>
              <div class="tv-legend-val">${fmtNumber(item.count)}<span class="tv-legend-pct">(${pct}%)</span></div>
            </div>
          `;
        }).join('');
      }
    }
  }

  function renderTrendChart() {
    const canvas = document.getElementById('tvQrTrendChart');
    if (!canvas || !state.overviewData || typeof window.Chart === 'undefined') return;

    const trend = Array.isArray(state.overviewData.qrTrend7d) ? state.overviewData.qrTrend7d : [];
    const labels = trend.map((d) => d.label || d.date || '');
    const totals = trend.map((d) => Number(d.total || 0));
    const confirmed = trend.map((d) => Number(d.confirmed || 0));
    const risky = trend.map((d) => Number(d.mismatch || 0) + Number(d.rejected || 0));

    if (state.trendChart) {
      try { state.trendChart.destroy(); } catch (_) {}
      state.trendChart = null;
    }

    state.trendChart = new window.Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            type: 'bar',
            label: 'Tổng mã QR tạo',
            data: totals,
            backgroundColor: 'rgba(79, 70, 229, 0.2)',
            borderColor: '#4f46e5',
            borderWidth: 1.5,
            borderRadius: 6,
            maxBarThickness: 28,
            order: 3
          },
          {
            type: 'line',
            label: 'Đã xác nhận',
            data: confirmed,
            borderColor: '#059669',
            backgroundColor: '#059669',
            borderWidth: 2.5,
            tension: 0.35,
            pointRadius: 3.5,
            pointHoverRadius: 5,
            order: 1
          },
          {
            type: 'line',
            label: 'Khác mạng / Từ chối',
            data: risky,
            borderColor: '#d97706',
            backgroundColor: '#d97706',
            borderWidth: 2,
            borderDash: [5, 4],
            tension: 0.35,
            pointRadius: 3,
            order: 2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              usePointStyle: true,
              boxWidth: 8,
              color: '#44403c',
              font: { size: 11.5, weight: '600' },
              padding: 14
            }
          },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#faf7f2',
            bodyColor: '#ffffff',
            padding: 10,
            cornerRadius: 8
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#78716c', font: { size: 11, weight: '600' } }
          },
          y: {
            beginAtZero: true,
            ticks: { precision: 0, color: '#78716c', font: { size: 11 } },
            grid: { color: '#f0eae0' }
          }
        }
      }
    });
  }

  function renderTopUsers(users) {
    const tbody = document.getElementById('tvTopUsersTableBody');
    const countBadge = document.getElementById('tvTopUsersCountBadge');
    if (!tbody) return;

    if (countBadge) countBadge.textContent = `${users.length} tài khoản`;

    if (!users || users.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="tv-empty-cell">
            <i data-lucide="tv"></i>
            <div style="font-weight:700;color:#44403c;">Chưa có tài khoản nào gắn thiết bị Smart TV</div>
          </td>
        </tr>
      `;
      renderIcons(tbody);
      return;
    }

    tbody.innerHTML = users.map((u, idx) => {
      const uid = String(u.user_id || '');
      const safeUid = escAttr(uid);
      const name = String(u.user_name || u.user_email || uid.slice(0, 8));
      const safeName = escAttr(name);
      const limit = Math.max(1, Number(u.limit || 1));
      const tvCount = Number(u.tvCount || 0);
      const onlineCount = Number(u.onlineCount || 0);
      const pct = Math.min(100, Math.round((tvCount / limit) * 100));
      const fillCls = u.isOverLimit ? 'over' : (pct >= 85 ? 'warn' : '');

      let tierPill = '<span class="tv-method-pill password">FREE</span>';
      if (u.tier === 'admin' || u.role === 'admin') {
        tierPill = '<span class="tv-method-pill code">ADMIN</span>';
      } else if (u.isVip) {
        tierPill = `<span class="tv-method-pill qr">${esc(u.vipPlan || 'VIP')}</span>`;
      }

      return `
        <tr>
          <td style="font-weight:800;color:#78716c;">#${idx + 1}</td>
          <td>
            <button type="button" class="tv-owner-btn" onclick="AdminCore.inspectUser('${safeUid}')" title="Mở Hồ Sơ Thành Viên">
              <span>${esc(name)}</span>
            </button>
            <div class="tv-owner-sub">${esc(u.user_email || uid)}</div>
          </td>
          <td>${tierPill}</td>
          <td>
            <div class="tv-quota-wrap">
              <div class="tv-quota-head">
                <span style="color:${u.isOverLimit ? '#be123c' : '#1c1917'};">${tvCount} / ${limit} TV</span>
                ${u.isOverLimit ? '<span class="tv-state-pill banned" style="padding:1px 6px;font-size:9.5px;">Vượt mức</span>' : ''}
              </div>
              <div class="tv-quota-bar"><div class="tv-quota-fill ${fillCls}" style="width:${pct}%;"></div></div>
            </div>
          </td>
          <td style="text-align:center;">
            ${onlineCount > 0
              ? `<span class="tv-state-pill online"><span class="tv-state-dot"></span> ${onlineCount} Online</span>`
              : '<span class="tv-state-pill offline">0 Online</span>'}
          </td>
          <td style="text-align:right;">
            <div class="tv-row-actions">
              <button type="button" class="tv-act-btn" title="Xem Hồ Sơ Thành Viên" onclick="AdminCore.inspectUser('${safeUid}')">
                <i data-lucide="user-round"></i>
              </button>
              <button type="button" class="tv-act-btn danger" title="Thu hồi toàn bộ Smart TV của tài khoản này" onclick="window.SmartTvAdmin.revokeAllUserTvs('${safeUid}', '${safeName}')">
                <i data-lucide="log-out"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderIcons(tbody);
  }

  function revokeAllUserTvs(userId, userName) {
    const core = getCore();
    if (typeof core.revokeAllUserTvFromInspector === 'function') {
      core.revokeAllUserTvFromInspector(userId, userName, () => {
        loadOverview(true);
        if (state.activeTab === 'devices') loadDevices(true);
      });
    }
  }

  // ─── TAB 2: DEVICES TABLE & INSPECTOR ──────────────────────────────────────

  function syncDeviceChipUI() {
    document.querySelectorAll('#tvDeviceQuickChips .tv-chip-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-dev-chip') === state.devChip);
    });
  }

  function selectDeviceChip(chip, btn) {
    state.devChip = chip || 'all';
    state.devPage = 1;
    if (btn) {
      document.querySelectorAll('#tvDeviceQuickChips .tv-chip-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    } else {
      syncDeviceChipUI();
    }
    loadDevices();
  }

  function onDeviceSearchInput(val) {
    state.devSearch = String(val || '').trim();
    clearTimeout(state.devSearchTimer);
    state.devSearchTimer = setTimeout(() => {
      state.devPage = 1;
      loadDevices();
    }, 240);
  }

  function onDeviceFilterChange() {
    const brandSel = document.getElementById('tvBrandFilter');
    const platSel = document.getElementById('tvPlatformFilter');
    state.devBrand = brandSel ? brandSel.value : '';
    state.devPlatform = platSel ? platSel.value : '';
    state.devPage = 1;
    loadDevices();
  }

  function resetDeviceFilters() {
    state.devSearch = '';
    state.devBrand = '';
    state.devPlatform = '';
    state.devChip = 'all';
    state.devPage = 1;
    const s = document.getElementById('tvDeviceSearchInput');
    const b = document.getElementById('tvBrandFilter');
    const p = document.getElementById('tvPlatformFilter');
    if (s) s.value = '';
    if (b) b.value = '';
    if (p) p.value = '';
    syncDeviceChipUI();
    loadDevices();
  }

  function changeDevicesPageSize(val) {
    state.devLimit = Math.max(10, Math.min(100, parseInt(val, 10) || 25));
    state.devPage = 1;
    loadDevices();
  }

  function goToDevicesPage(page) {
    state.devPage = Math.max(1, parseInt(page, 10) || 1);
    loadDevices();
  }

  function syncBrandDropdown(brands) {
    const sel = document.getElementById('tvBrandFilter');
    if (!sel || !Array.isArray(brands)) return;
    const current = state.devBrand || sel.value || '';
    const opts = ['<option value="">Tất cả Hãng TV</option>'];
    brands.forEach((b) => {
      const clean = String(b || '').trim();
      if (!clean) return;
      opts.push(`<option value="${esc(clean)}" ${clean.toLowerCase() === current.toLowerCase() ? 'selected' : ''}>${esc(clean)}</option>`);
    });
    sel.innerHTML = opts.join('');
  }

  async function loadDevices(silent) {
    const tbody = document.getElementById('tvDevicesTableBody');
    if (!tbody) return;
    if (!silent && typeof getCore().renderTableSkeleton === 'function') {
      tbody.innerHTML = getCore().renderTableSkeleton(8, 6);
    }

    const params = new URLSearchParams();
    params.set('page', String(state.devPage));
    params.set('limit', String(state.devLimit));
    if (state.devSearch) params.set('q', state.devSearch);
    if (state.devBrand) params.set('brand', state.devBrand);
    if (state.devPlatform) params.set('platform', state.devPlatform);

    if (state.devChip === 'qr' || state.devChip === 'password') {
      params.set('status', 'all');
      params.set('loginMethod', state.devChip);
    } else {
      params.set('status', state.devChip || 'all');
    }

    try {
      const reqs = [tvApi('/devices?' + params.toString())];
      if (state.devChip === 'banned') {
        const bp = new URLSearchParams();
        if (state.devSearch) bp.set('q', state.devSearch);
        reqs.push(tvApi('/banned?' + bp.toString()));
      }

      const [devRes, banRes] = await Promise.all(reqs);
      if (!devRes.ok || !devRes.data || !devRes.data.success) {
        if (!silent) toast(devRes.data?.message || 'Không thể tải danh sách thiết bị Smart TV.', 'error');
        return;
      }

      state.tabLoaded.devices = true;
      const data = devRes.data;
      syncBrandDropdown(data.availableBrands || []);

      let rows = [];
      if (state.devChip === 'guest') {
        rows = Array.isArray(data.guestOnlineDevices) ? data.guestOnlineDevices : [];
      } else if (state.devChip === 'online') {
        rows = [
          ...(Array.isArray(data.devices) ? data.devices : []),
          ...(Array.isArray(data.guestOnlineDevices) ? data.guestOnlineDevices : [])
        ];
      } else if (state.devChip === 'banned') {
        const sessionRows = Array.isArray(data.devices) ? data.devices : [];
        const existingTvIds = new Set(sessionRows.map((d) => String(d.tv_id || '')));
        const orphanBans = (banRes && banRes.ok && Array.isArray(banRes.data?.devices) ? banRes.data.devices : [])
          .filter((b) => b.tv_id && !existingTvIds.has(String(b.tv_id)))
          .map((b) => ({
            _id: 'ban:' + String(b._id || b.tv_id),
            isBanRecordOnly: true,
            session_id: '',
            tv_id: b.tv_id,
            hardware_id: b.hardware_id || '',
            device_name: b.device_name || 'Smart TV bị khóa',
            brand: b.brand || 'Unknown',
            model: b.model || '',
            platform: 'unknown',
            platform_label: 'Khóa phần cứng',
            app_version: '',
            ip_address: b.ip_last_seen || '',
            login_method: '',
            revoked: true,
            isOnline: false,
            isBannedDevice: true,
            banReason: b.reason || '',
            banId: String(b._id || ''),
            last_active_at: b.banned_at || b.created_at
          }));
        rows = [...sessionRows, ...orphanBans];
      } else {
        rows = Array.isArray(data.devices) ? data.devices : [];
      }

      state.devicesById.clear();
      rows.forEach((r) => {
        const key = String(r.session_id || r._id || r.tv_id || '');
        if (key) state.devicesById.set(key, r);
      });

      renderDevicesTable(rows);
      renderDevicesPagination(data.pagination || { total: rows.length, page: state.devPage, limit: state.devLimit, totalPages: 1 }, rows.length);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!silent) toast('Lỗi kết nối khi tải danh sách thiết bị TV.', 'error');
    }
  }

  function renderDevicesTable(rows) {
    const tbody = document.getElementById('tvDevicesTableBody');
    if (!tbody) return;

    if (!rows || rows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="tv-empty-cell">
            <i data-lucide="tv"></i>
            <div style="font-weight:700;color:#44403c;">Không tìm thấy thiết bị Smart TV phù hợp bộ lọc</div>
            <div style="font-size:12px;margin-top:3px;">Thử đổi chip lọc nhanh hoặc xóa từ khóa tìm kiếm.</div>
          </td>
        </tr>
      `;
      renderIcons(tbody);
      return;
    }

    tbody.innerHTML = rows.map((dev) => {
      const isGuest = Boolean(dev.isGuest);
      const isBanOnly = Boolean(dev.isBanRecordOnly);
      const sid = String(dev.session_id || '');
      const inspectKey = isGuest ? `guest:${dev.tv_id}` : (sid || String(dev._id || dev.tv_id || ''));
      const tvId = String(dev.tv_id || '');
      const isBanned = Boolean(dev.isBannedDevice || dev.is_banned);
      const isRevoked = Boolean(dev.revoked);
      const isOnline = Boolean(!isRevoked && dev.isOnline);
      const isWatching = isOnline && dev.presenceState === 'watching';
      const brandModel = [dev.brand && dev.brand !== 'Unknown' ? dev.brand : '', dev.model || ''].filter(Boolean).join(' ') || 'Smart TV';

      let statusHtml = '<span class="tv-state-pill offline"><span class="tv-state-dot"></span> Offline</span>';
      if (isBanned) {
        statusHtml = `<span class="tv-state-pill banned" title="${esc(dev.banReason || 'Thiết bị bị khóa cứng')}"><span class="tv-state-dot"></span> Bị khóa</span>`;
      } else if (isRevoked) {
        statusHtml = '<span class="tv-state-pill revoked"><span class="tv-state-dot"></span> Đã đăng xuất</span>';
      } else if (isWatching) {
        statusHtml = `<span class="tv-state-pill watching" title="Đang xem: ${esc(dev.watchingSlug || 'Phim')}"><span class="tv-state-dot"></span> Đang xem</span>`;
      } else if (isOnline) {
        statusHtml = '<span class="tv-state-pill online"><span class="tv-state-dot"></span> Online</span>';
      }

      let methodHtml = '<span class="tv-method-pill password"><i data-lucide="key-round"></i> Mật khẩu</span>';
      if (isGuest) {
        methodHtml = '<span class="tv-method-pill guest"><i data-lucide="user-round"></i> Khách</span>';
      } else if (isBanOnly) {
        methodHtml = '<span class="tv-method-pill guest">—</span>';
      } else if (dev.login_method === 'qr') {
        methodHtml = `<span class="tv-method-pill qr" title="${dev.pair_code_hint ? 'Mã: ' + esc(dev.pair_code_hint) : 'Đăng nhập QR'}"><i data-lucide="qr-code"></i> QR</span>`;
      } else if (dev.login_method === 'activation_code') {
        methodHtml = '<span class="tv-method-pill code"><i data-lucide="ticket"></i> Mã KH</span>';
      }

      const ownerHtml = dev.user_id
        ? `
          <button type="button" class="tv-owner-btn" onclick="AdminCore.inspectUser('${escAttr(dev.user_id)}')" title="Mở Hồ Sơ Thành Viên">
            <span>${esc(dev.user_email || dev.user_name || dev.user_id)}</span>
          </button>
          <div class="tv-owner-sub">${esc(dev.user_name || '')}${dev.user_is_vip ? ' &middot; VIP' : ''}</div>
        `
        : `<span style="color:#78716c;font-weight:600;font-size:12px;">${isGuest ? 'Khách chưa đăng nhập' : 'Chưa liên kết'}</span>`;

      const lastTs = dev.lastPresenceAt || dev.last_heartbeat_at || dev.last_active_at || dev.created_at;
      const safeInspectKey = escAttr(inspectKey);
      const safeSid = escAttr(sid);
      const safeTvId = escAttr(tvId);
      const safeName = escAttr(dev.device_name || 'Smart TV');
      const iconBoxCls = isBanned ? 'is-banned' : (isOnline ? 'is-online' : '');

      return `
        <tr>
          <td>
            <div class="tv-device-cell">
              <div class="tv-device-icon-box ${iconBoxCls}">
                <i data-lucide="${platformIconName(dev.platform)}"></i>
              </div>
              <div class="tv-device-info">
                <div class="tv-device-title-row">
                  <span class="tv-device-name" title="${esc(dev.device_name || 'Smart TV')}">${esc(dev.device_name || 'Smart TV')}</span>
                  ${dev.app_version ? `<span class="tv-apk-pill">v${esc(dev.app_version)}</span>` : ''}
                </div>
                <div class="tv-device-sub" title="${esc(brandModel)} • TV ID: ${esc(tvId)}">${esc(brandModel)} &middot; ${esc(shortId(tvId, 12))}</div>
              </div>
            </div>
          </td>
          <td>${ownerHtml}</td>
          <td>${statusHtml}</td>
          <td>${methodHtml}</td>
          <td>
            <span class="tv-platform-tag">${esc(platformLabel(dev.platform, dev.platform_label))}</span>
            ${dev.os_version ? `<div class="tv-device-sub">OS ${esc(dev.os_version)}</div>` : ''}
          </td>
          <td><span class="tv-ip-code" title="${esc(dev.ip_address || '')}">${esc(dev.ip_address || '—')}</span></td>
          <td title="${esc(fmtDateTime(lastTs))}">
            <div style="font-weight:700;font-size:12px;color:#292524;">${esc(fmtRelTime(lastTs))}</div>
          </td>
          <td style="text-align:right;">
            <div class="tv-row-actions">
              ${!isBanOnly ? `
                <button type="button" class="tv-act-btn" title="Chi tiết thiết bị & phần cứng" onclick="window.SmartTvAdmin.openDeviceInspector('${safeInspectKey}')">
                  <i data-lucide="eye"></i>
                </button>
              ` : ''}
              ${!isGuest && !isBanOnly && !isRevoked && sid ? `
                <button type="button" class="tv-act-btn warn" title="Đăng xuất Smart TV từ xa" onclick="window.SmartTvAdmin.revokeSession('${safeSid}', '${safeName}')">
                  <i data-lucide="log-out"></i>
                </button>
              ` : ''}
              ${tvId ? (isBanned ? `
                <button type="button" class="tv-act-btn success" title="Mở khóa thiết bị Smart TV" onclick="window.SmartTvAdmin.unbanDevice('${safeTvId}', '${safeName}')">
                  <i data-lucide="unlock"></i>
                </button>
              ` : `
                <button type="button" class="tv-act-btn danger" title="Khóa cứng TV ID (xác thực PIN 6 số)" onclick="window.SmartTvAdmin.openBanDeviceModal('${safeInspectKey}', '${safeTvId}', '${safeName}')">
                  <i data-lucide="shield-ban"></i>
                </button>
              `) : ''}
              ${!isGuest && !isBanOnly && sid ? `
                <button type="button" class="tv-act-btn danger" title="Xóa bản ghi phiên TV" onclick="window.SmartTvAdmin.deleteSession('${safeSid}', '${safeName}')">
                  <i data-lucide="trash-2"></i>
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderIcons(tbody);
  }

  function renderDevicesPagination(pg, renderedCount) {
    const info = document.getElementById('tvDevicesPaginationInfo');
    const controls = document.getElementById('tvDevicesPaginationControls');
    const total = Number(pg.total || renderedCount || 0);
    const page = Number(pg.page || 1);
    const totalPages = Math.max(1, Number(pg.totalPages || 1));

    if (info) {
      info.innerHTML = `Hiển thị <strong>${fmtNumber(renderedCount)}</strong> / <strong>${fmtNumber(total)}</strong> thiết bị (Trang <strong>${page}/${totalPages}</strong>)`;
    }
    if (controls) {
      controls.innerHTML = buildPaginationButtons(page, totalPages, 'window.SmartTvAdmin.goToDevicesPage');
    }
  }

  function buildPaginationButtons(page, totalPages, fnName) {
    if (totalPages <= 1) return '';
    const btns = [];
    btns.push(`<button type="button" class="tv-page-btn" ${page <= 1 ? 'disabled' : ''} onclick="${fnName}(${page - 1})">Trước</button>`);
    const start = Math.max(1, page - 2);
    const end = Math.min(totalPages, page + 2);
    for (let p = start; p <= end; p++) {
      btns.push(`<button type="button" class="tv-page-btn ${p === page ? 'active' : ''}" onclick="${fnName}(${p})">${p}</button>`);
    }
    btns.push(`<button type="button" class="tv-page-btn" ${page >= totalPages ? 'disabled' : ''} onclick="${fnName}(${page + 1})">Sau</button>`);
    return btns.join('');
  }

  function revokeSession(sessionId, deviceName) {
    const core = getCore();
    if (typeof core.revokeTvSessionQuick === 'function') {
      core.revokeTvSessionQuick(sessionId, deviceName, () => {
        loadDevices(true);
        loadOverview(true);
      });
    }
  }

  function unbanDevice(tvId, deviceName) {
    const core = getCore();
    if (typeof core.unbanTvDeviceQuick === 'function') {
      core.unbanTvDeviceQuick(tvId, deviceName, () => {
        loadDevices(true);
        loadOverview(true);
      });
    }
  }

  function openBanDeviceModal(rowKey, tvId, fallbackName) {
    const core = getCore();
    if (typeof core.openBanTvDevicePinModal !== 'function') return;
    const row = state.devicesById.get(rowKey) || {};
    core.openBanTvDevicePinModal({
      tvId: tvId || row.tv_id || '',
      hardwareId: row.hardware_id || '',
      deviceName: fallbackName || row.device_name || 'Smart TV',
      brand: row.brand || '',
      model: row.model || '',
      ip: row.ip_address || ''
    }, () => {
      loadDevices(true);
      loadOverview(true);
      if (state.activeTab === 'pair-logs') loadPairLogs(true);
    });
  }

  async function deleteSession(sessionId, deviceName) {
    const core = getCore();
    const ok = typeof core.showConfirmDialog === 'function'
      ? await core.showConfirmDialog({
          title: 'Xóa bản ghi phiên Smart TV',
          message: `Xác nhận xóa vĩnh viễn bản ghi phiên của thiết bị "${deviceName || sessionId}"? Nếu phiên còn hoạt động, TV sẽ bị đăng xuất ngay lập tức.`,
          confirmText: 'Xóa bản ghi',
          cancelText: 'Hủy',
          danger: true
        })
      : true;
    if (!ok) return;

    try {
      const { ok: resOk, data } = await tvApi(`/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        body: { reason: 'admin_deleted_session' }
      });
      if (resOk && data.success) {
        toast(buildRealtimeToast(data.message || 'Đã xóa bản ghi phiên Smart TV.', data.deliveredCount), 'success');
        loadDevices(true);
        loadOverview(true);
      } else {
        toast(data?.message || 'Không thể xóa bản ghi phiên.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ.', 'error');
    }
  }

  // ─── SLIDE-OVER DEVICE INSPECTOR DRAWER ────────────────────────────────────

  async function openDeviceInspector(sessionIdOrKey, silentRefresh) {
    const core = getCore();
    if (typeof core.openDrawer !== 'function') return;

    if (!silentRefresh) {
      core.openDrawer('Chi Tiết Thiết Bị Smart TV', 'Đang truy vấn thông số phần cứng & lịch sử ghép QR...', { icon: 'tv' });
    }
    const primaryBtn = document.getElementById('drawerPrimaryBtn');
    if (primaryBtn) primaryBtn.style.display = 'none';

    const content = document.getElementById('drawerContent');
    if (!content) return;
    if (!silentRefresh) {
      content.innerHTML = `
        <div style="padding:36px 18px;text-align:center;color:#78716c;">
          <div class="spinner-sm" style="margin-bottom:10px;"></div>
          <div style="font-size:13.5px;font-weight:700;color:#44403c;">Đang tải thông số thiết bị Smart TV...</div>
        </div>
      `;
    }

    try {
      const { ok, data } = await tvApi(`/devices/${encodeURIComponent(sessionIdOrKey)}`);
      if (!ok || !data || !data.success || !data.device) {
        if (!silentRefresh) {
          content.innerHTML = `<div class="tv-empty-cell">${esc(data?.message || 'Không tìm thấy dữ liệu thiết bị Smart TV.')}</div>`;
        }
        return;
      }

      const dev = data.device;
      const owner = data.user || null;
      const otherTvs = Array.isArray(data.otherUserDevices) ? data.otherUserDevices : [];
      const pairHistory = Array.isArray(data.pairHistory) ? data.pairHistory : [];
      const banRecord = data.banRecord || null;
      const isBanned = Boolean(dev.isBannedDevice || banRecord);
      const isRevoked = Boolean(dev.revoked);
      const isGuest = Boolean(dev.isGuest);
      const sid = String(dev.session_id || '');
      const tvId = String(dev.tv_id || '');
      const safeName = escAttr(dev.device_name || 'Smart TV');

      state.openInspector = {
        key: String(sessionIdOrKey),
        sid,
        tvId,
        hardwareId: String(dev.hardware_id || '')
      };

      const subtitleEl = document.getElementById('drawerSubtitle');
      if (subtitleEl) {
        subtitleEl.textContent = `${dev.device_name || 'Smart TV'} • ${platformLabel(dev.platform, dev.platform_label)}`;
      }

      const banHtml = isBanned ? `
        <div class="tv-insp-ban-banner">
          <div style="font-weight:800;display:flex;align-items:center;gap:6px;margin-bottom:4px;">
            <i data-lucide="shield-ban" style="width:15px;height:15px;"></i>
            THIẾT BỊ ĐANG BỊ KHÓA CỨNG (BANNED)
          </div>
          <div>Lý do: <strong>${esc(banRecord?.reason || dev.banReason || 'Vi phạm chính sách')}</strong></div>
          ${banRecord?.banned_at ? `<div style="font-size:11.5px;margin-top:2px;">Thời điểm khóa: ${esc(fmtDateTime(banRecord.banned_at))}</div>` : ''}
        </div>
      ` : '';

      const actionsHtml = `
        <div class="tv-insp-actions-bar">
          ${!isGuest && !isRevoked && sid ? `
            <button type="button" class="btn btn-outline btn-sm" onclick="AdminCore.revokeTvSessionQuick('${escAttr(sid)}', '${safeName}', function(){ window.SmartTvAdmin.openDeviceInspector('${escAttr(sessionIdOrKey)}'); window.SmartTvAdmin.refreshAll(false); })">
              <i data-lucide="log-out"></i> Đăng xuất từ xa
            </button>
          ` : ''}
          ${tvId ? (isBanned ? `
            <button type="button" class="btn btn-outline btn-sm" style="color:#047857;border-color:#a7f3d0;background:#ecfdf5;" onclick="AdminCore.unbanTvDeviceQuick('${escAttr(tvId)}', '${safeName}', function(){ window.SmartTvAdmin.openDeviceInspector('${escAttr(sessionIdOrKey)}'); window.SmartTvAdmin.refreshAll(false); })">
              <i data-lucide="unlock"></i> Mở khóa thiết bị
            </button>
          ` : `
            <button type="button" class="btn btn-danger btn-sm" onclick="AdminCore.openBanTvDevicePinModal({ tvId: '${escAttr(tvId)}', hardwareId: '${escAttr(dev.hardware_id || '')}', deviceName: '${safeName}', brand: '${escAttr(dev.brand || '')}', model: '${escAttr(dev.model || '')}', ip: '${escAttr(dev.ip_address || '')}' }, function(){ window.SmartTvAdmin.openDeviceInspector('${escAttr(sessionIdOrKey)}'); window.SmartTvAdmin.refreshAll(false); })">
              <i data-lucide="shield-ban"></i> Khóa cứng TV ID (PIN 6 số)
            </button>
          `) : ''}
        </div>
      `;

      const ownerSectionHtml = owner ? `
        <div class="tv-insp-section">
          <div class="tv-insp-section-title">
            <span>Chủ Tài Khoản Đang Gắn</span>
            <button type="button" class="btn btn-xs btn-outline" onclick="AdminCore.inspectUser('${escAttr(owner.id)}')">
              <i data-lucide="user-round"></i> Mở Hồ Sơ
            </button>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12.5px;">
            <div>
              <div style="font-weight:800;color:#1c1917;">${esc(owner.name || owner.email)}</div>
              <div style="font-size:11.5px;color:#78716c;">${esc(owner.email || owner.id)} &middot; ${owner.isVip ? esc(owner.vipPlan || 'VIP') : 'FREE'}</div>
            </div>
            <span class="tv-mini-pill">Đang gắn ${owner.activeTvCount || 0} / ${owner.limit || 1} TV</span>
          </div>
          ${otherTvs.length > 0 ? `
            <div style="margin-top:10px;padding-top:9px;border-top:1px solid #f0eae0;">
              <div style="font-size:11px;font-weight:700;color:#78716c;margin-bottom:6px;">THIẾT BỊ TV KHÁC CỦA TÀI KHOẢN NÀY (${otherTvs.length})</div>
              <div class="tv-insp-history-list">
                ${otherTvs.slice(0, 5).map((ot) => `
                  <div class="tv-insp-history-item">
                    <div style="min-width:0;">
                      <strong style="color:#1c1917;">${esc(ot.device_name || 'Smart TV')}</strong>
                      <div style="font-size:11px;color:#78716c;">${esc(ot.brand || '')} ${esc(ot.model || '')} &middot; ${esc(ot.ip_address || '—')}</div>
                    </div>
                    <span class="tv-state-pill ${ot.revoked ? 'revoked' : (ot.isOnline ? 'online' : 'offline')}">${ot.revoked ? 'Đã đăng xuất' : (ot.isOnline ? 'Online' : 'Offline')}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      ` : '';

      const historyHtml = `
        <div class="tv-insp-section">
          <div class="tv-insp-section-title">
            <span>10 Lần Ghép Mã QR Gần Nhất Của Máy Này</span>
            <span class="tv-mini-pill">${pairHistory.length} lượt</span>
          </div>
          ${pairHistory.length === 0 ? `
            <div style="font-size:12px;color:#78716c;padding:8px 0;">Chưa ghi nhận lịch sử ghép mã QR nào từ TV ID này.</div>
          ` : `
            <div class="tv-insp-history-list">
              ${pairHistory.map((p) => {
                const st = formatPairStatusBadge(p.effectiveStatus || p.final_status);
                const net = formatNetworkBadge(p);
                return `
                  <div class="tv-insp-history-item">
                    <div style="min-width:0;">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span class="tv-code-hint" style="padding:1px 6px;font-size:11px;">${esc(p.code_hint || '••••')}</span>
                        ${st}
                        ${net}
                      </div>
                      <div style="font-size:11px;color:#78716c;margin-top:4px;">
                        ${esc(p.user_email || 'Chưa xác nhận')} &middot; TV: ${esc(p.tv_ip || '—')} ${p.phone_ip ? '→ ĐT: ' + esc(p.phone_ip) : ''}
                      </div>
                    </div>
                    <div style="font-size:11px;color:#57534e;white-space:nowrap;">${esc(fmtRelTime(p.created_at))}</div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      `;

      content.innerHTML = `
        ${banHtml}
        ${actionsHtml}

        <div class="tv-insp-section">
          <div class="tv-insp-section-title">
            <span>Thông Số Phần Cứng &amp; Ứng Dụng TV</span>
            <span class="tv-state-pill ${isBanned ? 'banned' : (isRevoked ? 'revoked' : (dev.presenceState === 'watching' && dev.isOnline ? 'watching' : (dev.isOnline ? 'online' : 'offline')))}">
              <span class="tv-state-dot"></span>
              ${isBanned ? 'Bị khóa' : (isRevoked ? 'Đã đăng xuất' : (dev.presenceState === 'watching' && dev.isOnline ? 'Đang xem' : (dev.isOnline ? 'Online' : 'Offline')))}
            </span>
          </div>
          <div class="tv-insp-spec-grid">
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">TV ID</div>
              <div class="tv-insp-spec-val mono">${esc(tvId || '—')}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Hardware ID</div>
              <div class="tv-insp-spec-val mono">${esc(dev.hardware_id || 'Chưa có')}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Hãng &amp; Model</div>
              <div class="tv-insp-spec-val">${esc(dev.brand || 'Unknown')} ${esc(dev.model || '')}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Nền tảng &amp; Hệ điều hành</div>
              <div class="tv-insp-spec-val">${esc(platformLabel(dev.platform, dev.platform_label))}${dev.os_version ? ' • OS ' + esc(dev.os_version) : ''}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Phiên bản APK / Build</div>
              <div class="tv-insp-spec-val">v${esc(dev.app_version || '1.1.0')} (Build #${esc(dev.app_build || 1)})</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Độ phân giải / Leanback</div>
              <div class="tv-insp-spec-val">${esc(dev.screen_res || '—')} &middot; ${dev.is_leanback ? 'Leanback TV' : 'Standard'}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">IP TV / IP ghép QR</div>
              <div class="tv-insp-spec-val mono">${esc(dev.ip_address || '—')}${dev.paired_by_ip ? ' / ' + esc(dev.paired_by_ip) : ''}</div>
            </div>
            <div class="tv-insp-spec-item">
              <div class="tv-insp-spec-label">Hoạt động gần nhất</div>
              <div class="tv-insp-spec-val">${esc(fmtDateTime(dev.lastPresenceAt || dev.last_heartbeat_at || dev.last_active_at))}</div>
            </div>
          </div>
          ${dev.tv_user_agent ? `
            <div style="margin-top:10px;">
              <div class="tv-insp-spec-label">TV User-Agent</div>
              <pre style="margin:3px 0 0;padding:8px 10px;border-radius:8px;background:#faf7f2;border:1px solid #f0eae0;font-size:11px;white-space:pre-wrap;word-break:break-all;color:#57534e;">${esc(dev.tv_user_agent)}</pre>
            </div>
          ` : ''}
        </div>

        ${ownerSectionHtml}
        ${historyHtml}
      `;

      renderIcons(content);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!silentRefresh) {
        content.innerHTML = '<div class="tv-empty-cell">Lỗi kết nối máy chủ khi tải chi tiết thiết bị Smart TV.</div>';
      }
    }
  }

  // ─── TAB 3: QR PAIR AUDIT LOGS ─────────────────────────────────────────────

  function syncPairChipUI() {
    document.querySelectorAll('#tvPairStatusChips .tv-chip-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-pair-status') === state.pairStatus);
    });
  }

  function selectPairStatus(status, btn) {
    state.pairStatus = status || 'all';
    state.pairPage = 1;
    if (btn) {
      document.querySelectorAll('#tvPairStatusChips .tv-chip-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    } else {
      syncPairChipUI();
    }
    loadPairLogs();
  }

  function onPairSearchInput(val) {
    state.pairSearch = String(val || '').trim();
    clearTimeout(state.pairSearchTimer);
    state.pairSearchTimer = setTimeout(() => {
      state.pairPage = 1;
      loadPairLogs();
    }, 240);
  }

  function goToPairsPage(page) {
    state.pairPage = Math.max(1, parseInt(page, 10) || 1);
    loadPairLogs();
  }

  function formatPairStatusBadge(status) {
    switch (String(status || '').toLowerCase()) {
      case 'pending':   return '<span class="tv-state-pill pending"><span class="tv-state-dot"></span> Đang chờ</span>';
      case 'scanned':   return '<span class="tv-state-pill watching"><span class="tv-state-dot"></span> Đã quét QR</span>';
      case 'confirmed':
      case 'consumed':  return '<span class="tv-state-pill online"><span class="tv-state-dot"></span> Đã xác nhận</span>';
      case 'rejected':  return '<span class="tv-state-pill banned"><span class="tv-state-dot"></span> Từ chối</span>';
      case 'blocked':   return '<span class="tv-state-pill banned"><span class="tv-state-dot"></span> Bị chặn</span>';
      case 'cancelled': return '<span class="tv-state-pill revoked"><span class="tv-state-dot"></span> Đã hủy</span>';
      case 'expired':   return '<span class="tv-state-pill offline"><span class="tv-state-dot"></span> Hết hạn</span>';
      default:          return `<span class="tv-state-pill offline">${esc(status || '—')}</span>`;
    }
  }

  function formatNetworkBadge(log) {
    if (!log.phone_ip && !log.phone_masked_ip) {
      return '<span class="tv-net-badge none"><i data-lucide="minus"></i> Chưa quét</span>';
    }
    if (log.country_mismatch) {
      return '<span class="tv-net-badge country"><i data-lucide="globe"></i> Khác quốc gia</span>';
    }
    if (log.ip_mismatch || log.subnet_mismatch) {
      return '<span class="tv-net-badge diff"><i data-lucide="alert-triangle"></i> Khác mạng</span>';
    }
    return '<span class="tv-net-badge same"><i data-lucide="wifi"></i> Cùng mạng</span>';
  }

  async function loadPairLogs(silent) {
    const tbody = document.getElementById('tvPairLogsTableBody');
    if (!tbody) return;
    if (!silent && typeof getCore().renderTableSkeleton === 'function') {
      tbody.innerHTML = getCore().renderTableSkeleton(7, 6);
    }

    const params = new URLSearchParams();
    params.set('page', String(state.pairPage));
    params.set('limit', String(state.pairLimit));
    params.set('status', state.pairStatus || 'all');
    if (state.pairSearch) params.set('q', state.pairSearch);

    try {
      const { ok, data } = await tvApi('/pair-logs?' + params.toString());
      if (!ok || !data || !data.success) {
        if (!silent) toast(data?.message || 'Không thể tải nhật ký ghép mã QR.', 'error');
        return;
      }

      state.tabLoaded['pair-logs'] = true;
      setText('tvPairLiveCount', fmtNumber(data.liveCount || 0));
      setText('tvPairMismatchCount', fmtNumber(data.mismatchCount24h || 0));

      const logs = Array.isArray(data.logs) ? data.logs : [];
      renderPairLogsTable(logs);

      const pg = data.pagination || { total: logs.length, page: state.pairPage, totalPages: 1 };
      const info = document.getElementById('tvPairPaginationInfo');
      const controls = document.getElementById('tvPairPaginationControls');
      if (info) {
        info.innerHTML = `Hiển thị <strong>${fmtNumber(logs.length)}</strong> / <strong>${fmtNumber(pg.total || 0)}</strong> lượt ghép QR (Trang <strong>${pg.page || 1}/${pg.totalPages || 1}</strong>)`;
      }
      if (controls) {
        controls.innerHTML = buildPaginationButtons(Number(pg.page || 1), Math.max(1, Number(pg.totalPages || 1)), 'window.SmartTvAdmin.goToPairsPage');
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!silent) toast('Lỗi kết nối khi tải nhật ký ghép mã QR.', 'error');
    }
  }

  function renderPairLogsTable(logs) {
    const tbody = document.getElementById('tvPairLogsTableBody');
    if (!tbody) return;

    if (!logs || logs.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="tv-empty-cell">
            <i data-lucide="qr-code"></i>
            <div style="font-weight:700;color:#44403c;">Chưa có nhật ký ghép mã QR phù hợp</div>
          </td>
        </tr>
      `;
      renderIcons(tbody);
      return;
    }

    tbody.innerHTML = logs.map((log) => {
      const eff = String(log.effectiveStatus || log.final_status || 'pending').toLowerCase();
      const canCancel = eff === 'pending' || eff === 'scanned';
      const brandModel = [log.brand && log.brand !== 'Unknown' ? log.brand : '', log.model || ''].filter(Boolean).join(' ') || platformLabel(log.platform);
      const tvIp = log.tv_ip || log.tv_masked_ip || '—';
      const phoneIp = log.phone_ip || log.phone_masked_ip || '—';
      const safePairId = escAttr(log.pair_id || log._id || '');
      const safeTvId = escAttr(log.tv_id || '');
      const safeName = escAttr(log.device_name || 'Smart TV');

      const ownerHtml = log.user_id
        ? `<button type="button" class="tv-owner-btn" onclick="AdminCore.inspectUser('${escAttr(log.user_id)}')"><span>${esc(log.user_email || log.user_id)}</span></button>`
        : `<span style="color:#78716c;font-size:12px;">${esc(log.user_email || 'Chưa xác nhận')}</span>`;

      return `
        <tr>
          <td>
            <span class="tv-code-hint">${esc(log.code_hint || '••••')}</span>
          </td>
          <td>
            <div class="tv-device-name" title="${esc(log.device_name || 'Smart TV')}">${esc(log.device_name || 'Smart TV')}</div>
            <div class="tv-device-sub">${esc(brandModel)} &middot; ${esc(shortId(log.tv_id, 12))}</div>
          </td>
          <td>${ownerHtml}</td>
          <td>
            <div class="tv-ip-pair-box">
              <div class="tv-ip-pair-row">
                <span class="tv-ip-pair-label">TV:</span>
                <span class="tv-ip-code">${esc(tvIp)}</span>
                ${log.tv_country ? `<span style="font-size:10.5px;font-weight:700;color:#57534e;">(${esc(log.tv_country)})</span>` : ''}
              </div>
              <div class="tv-ip-pair-row">
                <span class="tv-ip-pair-label">ĐT:</span>
                <span class="tv-ip-code" style="background:#f5f0e6;color:#44403c;">${esc(phoneIp)}</span>
                ${log.phone_country ? `<span style="font-size:10.5px;font-weight:700;color:#57534e;">(${esc(log.phone_country)})</span>` : ''}
              </div>
              ${formatNetworkBadge(log)}
            </div>
          </td>
          <td>${formatPairStatusBadge(eff)}</td>
          <td title="${esc(fmtDateTime(log.created_at))}">
            <div style="font-weight:700;font-size:12px;color:#292524;">${esc(fmtRelTime(log.created_at))}</div>
          </td>
          <td style="text-align:right;">
            <div class="tv-row-actions">
              ${canCancel && safePairId ? `
                <button type="button" class="tv-act-btn warn" title="Hủy mã QR đang chờ" onclick="window.SmartTvAdmin.cancelPairCode('${safePairId}')">
                  <i data-lucide="x-circle"></i>
                </button>
              ` : ''}
              ${safeTvId ? `
                <button type="button" class="tv-act-btn danger" title="Khóa cứng thiết bị TV này (PIN 6 số)" onclick="AdminCore.openBanTvDevicePinModal({ tvId: '${safeTvId}', hardwareId: '${escAttr(log.hardware_id || '')}', deviceName: '${safeName}', brand: '${escAttr(log.brand || '')}', model: '${escAttr(log.model || '')}', ip: '${escAttr(log.tv_ip || '')}' }, function(){ window.SmartTvAdmin.refreshAll(false); })">
                  <i data-lucide="shield-ban"></i>
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    renderIcons(tbody);
  }

  async function cancelPairCode(pairId) {
    const core = getCore();
    const ok = typeof core.showConfirmDialog === 'function'
      ? await core.showConfirmDialog({
          title: 'Hủy mã ghép nối QR',
          message: 'Hủy ngay lập tức mã QR đang chờ này? TV sẽ không thể hoàn tất ghép nối với mã cũ.',
          confirmText: 'Hủy mã QR',
          cancelText: 'Giữ lại',
          danger: true
        })
      : true;
    if (!ok) return;

    try {
      const { ok: resOk, data } = await tvApi(`/pair-logs/${encodeURIComponent(pairId)}/cancel`, {
        method: 'POST',
        body: { reason: 'admin_cancelled' }
      });
      if (resOk && data.success) {
        toast(data.message || 'Đã hủy mã QR thành công!', 'success');
        loadPairLogs(true);
      } else {
        toast(data?.message || 'Không thể hủy mã QR.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ.', 'error');
    }
  }

  // ─── TAB 4: CONFIG, POLICY, APK & 3D BROADCAST STAGE ───────────────────────

  function toDatetimeLocalVal(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  async function loadConfig(showToastMsg) {
    try {
      const { ok, data } = await tvApi('/config');
      if (!ok || !data || !data.success) {
        if (showToastMsg) toast(data?.message || 'Không thể tải cấu hình Smart TV.', 'error');
        return;
      }

      state.configCache = data;
      state.tabLoaded.config = true;

      const policy = data.policy || {};
      const remote = data.remote || {};
      const maxReg = policy.maxRegisteredTvs || {};
      const maxStr = policy.maxConcurrentStreams || {};
      const ticker = remote.broadcastTicker || {};

      setInputVal('cfgMaxRegFree', maxReg.free ?? 1);
      setInputVal('cfgMaxRegVip', maxReg.vip ?? 3);
      setInputVal('cfgMaxRegVipYear', maxReg.vip_year ?? 5);
      setInputVal('cfgMaxStreamFree', maxStr.free ?? 1);
      setInputVal('cfgMaxStreamVip', maxStr.vip ?? 2);
      setInputVal('cfgMaxStreamVipYear', maxStr.vip_year ?? 3);
      setInputVal('cfgQrSpamThreshold', policy.qrRatePer10mAlert ?? 10);

      const mode = policy.limitMode === 'auto_kick_oldest' ? 'auto_kick_oldest' : 'strict_block';
      const radioMode = document.querySelector(`input[name="tvLimitMode"][value="${mode}"]`);
      if (radioMode) radioMode.checked = true;

      setInputVal('cfgLatestAppVersion', remote.latestAppVersion || '1.1.0');
      setInputVal('cfgMinAppBuild', remote.minAppBuild ?? 1);
      setInputVal('cfgApkDownloadUrl', remote.apkDownloadUrl || '');
      setInputVal('cfgReleaseNotes', remote.releaseNotes || '');
      setChecked('cfgForceUpdate', Boolean(remote.forceUpdate));
      setChecked('cfgMaintenanceMode', Boolean(remote.maintenanceMode));
      setInputVal('cfgMaintenanceMessage', remote.maintenanceMessage || '');
      setChecked('cfgActivationCodeEnabled', Boolean(remote.activationCodeEnabled));

      setChecked('cfgTickerEnabled', Boolean(ticker.enabled));
      setInputVal('cfgTickerText', ticker.text || '');
      setInputVal('cfgTickerExpiresAt', toDatetimeLocalVal(ticker.expiresAt));

      const rawLvl = String(ticker.level || 'info').toLowerCase();
      const normLvl = (rawLvl === 'danger' || rawLvl === 'critical' || rawLvl === 'urgent')
        ? 'urgent'
        : (rawLvl === 'warning' ? 'warning' : 'info');
      const radioLvl = document.querySelector(`input[name="tvTickerLevel"][value="${normLvl}"]`);
      if (radioLvl) radioLvl.checked = true;

      updateConfigStatusChip(remote);
      updateBroadcastPreview();
      if (showToastMsg) toast('Đã tải lại cấu hình từ máy chủ.', 'info');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (showToastMsg) toast('Lỗi kết nối khi tải cấu hình Smart TV.', 'error');
    }
  }

  function setInputVal(id, val) {
    const el = document.getElementById(id);
    if (el) el.value = val !== undefined && val !== null ? String(val) : '';
  }

  function setChecked(id, checked) {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(checked);
  }

  function updateConfigVersionOnly(version) {
    const v = Math.max(1, Number(version) || 1);
    const verBadge = document.getElementById('tvConfigVersionBadge');
    const readout = document.getElementById('cfgVersionReadout');
    if (verBadge) {
      verBadge.innerHTML = `<i data-lucide="layers"></i> v${v}`;
      renderIcons(verBadge);
    }
    if (readout) readout.textContent = `v${v}`;
  }

  function updateConfigStatusChip(remote) {
    const version = Number(remote?.configVersion || 1);
    const chip = document.getElementById('tvConfigStatusChip');
    const stateLabel = document.getElementById('tvConfigStateLabel');

    updateConfigVersionOnly(version);

    const isMaint = Boolean(remote?.maintenanceMode);
    const isForce = Boolean(remote?.forceUpdate);
    if (chip) chip.classList.toggle('is-maint', isMaint);
    if (stateLabel) {
      if (isMaint) stateLabel.textContent = 'Đang bật Bảo trì TV';
      else if (isForce) stateLabel.textContent = `Ép cập nhật >= Build ${remote.minAppBuild || 1}`;
      else stateLabel.textContent = 'Hoạt động bình thường';
    }
  }

  function updateBroadcastPreview() {
    const enabled = Boolean(document.getElementById('cfgTickerEnabled')?.checked);
    const text = String(document.getElementById('cfgTickerText')?.value || '');
    const levelRadio = document.querySelector('input[name="tvTickerLevel"]:checked');
    const level = levelRadio ? levelRadio.value : 'info';
    const maintEnabled = Boolean(document.getElementById('cfgMaintenanceMode')?.checked);
    const maintMsg = String(document.getElementById('cfgMaintenanceMessage')?.value || '').trim();

    const charCount = document.getElementById('cfgTickerCharCount');
    if (charCount) charCount.textContent = `${text.length} / 280`;

    const maintWrap = document.getElementById('cfgMaintenanceMsgWrap');
    if (maintWrap) maintWrap.style.display = maintEnabled ? '' : 'none';

    const statusTag = document.getElementById('tvPreviewStatusTag');
    if (statusTag) {
      if (maintEnabled) {
        statusTag.textContent = 'Đang bảo trì';
        statusTag.className = 'tv-preview-status-tag maint';
      } else {
        statusTag.textContent = enabled ? 'Đang phát sóng' : 'Đang tắt';
        statusTag.className = 'tv-preview-status-tag ' + (enabled ? 'on' : 'off');
      }
    }

    const stage = document.getElementById('tvPreviewStage3d');
    if (stage) {
      stage.setAttribute('data-glow', maintEnabled ? 'maintenance' : level);
    }

    const tickerBar = document.getElementById('tvPreviewTickerBar');
    const tickerBadge = document.getElementById('tvPreviewTickerBadge');
    const tickerText = document.getElementById('tvPreviewTickerText');
    if (tickerBar) {
      tickerBar.className = `tv-screen-ticker level-${level}${enabled ? '' : ' is-hidden'}`;
    }
    if (tickerBadge) {
      tickerBadge.textContent = level === 'urgent' ? 'KHẨN CẤP' : (level === 'warning' ? 'CẢNH BÁO' : 'THÔNG BÁO');
    }
    if (tickerText) {
      tickerText.textContent = text.trim() || 'Nhập nội dung thông báo để xem trước trực tiếp trên màn hình Smart TV...';
    }

    const maintOverlay = document.getElementById('tvPreviewMaintOverlay');
    const maintOverlayText = document.getElementById('tvPreviewMaintText');
    if (maintOverlay) maintOverlay.style.display = maintEnabled ? 'flex' : 'none';
    if (maintOverlayText) {
      maintOverlayText.textContent = maintMsg || 'Hệ thống Smart TV đang nâng cấp máy chủ, vui lòng quay lại sau ít phút.';
    }
  }

  async function broadcastNow() {
    const btn = document.getElementById('tvBroadcastInstantBtn');
    const toggleEl = document.getElementById('cfgTickerEnabled');
    const textEl = document.getElementById('cfgTickerText');
    const text = String(textEl?.value || '').trim();
    const level = document.querySelector('input[name="tvTickerLevel"]:checked')?.value || 'info';
    const rawExp = String(document.getElementById('cfgTickerExpiresAt')?.value || '').trim();
    const expiresAt = rawExp ? new Date(rawExp).toISOString() : null;

    let enabled = Boolean(toggleEl?.checked);
    const wasSavedEnabled = Boolean(state.configCache?.remote?.broadcastTicker?.enabled);

    // 1-click convenience: if admin typed a fresh ticker message without toggling the switch, auto-enable
    if (!enabled && text && !wasSavedEnabled) {
      enabled = true;
      if (toggleEl) toggleEl.checked = true;
      updateBroadcastPreview();
    }

    if (enabled && !text) {
      toast('Vui lòng nhập nội dung thông báo chạy chữ trước khi phát tức thì lên Smart TV.', 'warning');
      if (textEl) textEl.focus();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang phát sóng...</span>';
      renderIcons(btn);
    }

    try {
      const { ok, data } = await tvApi('/broadcast-now', {
        method: 'POST',
        body: { enabled, text, level, expiresAt }
      });
      if (ok && data.success) {
        if (!state.configCache) state.configCache = {};
        if (data.remote) {
          state.configCache.remote = data.remote;
          updateConfigStatusChip(data.remote);
        } else if (data.configVersion) {
          updateConfigVersionOnly(data.configVersion);
        }
        const delivered = Number(data.deliveredCount ?? 0);
        const fallbackMsg = enabled
          ? `Đã đồng bộ tức thì thông báo tới ${fmtNumber(delivered)} Smart TV đang mở.`
          : `Đã tắt thông báo và đồng bộ tức thì tới ${fmtNumber(delivered)} Smart TV đang mở.`;
        toast(buildRealtimeToast(data.message || fallbackMsg, delivered), 'success');
      } else {
        toast(data?.message || 'Không thể phát thông báo tức thì lên Smart TV.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi phát thông báo Smart TV.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="zap"></i><span>Gửi Tức Thì Lên TV (Realtime)</span>';
        renderIcons(btn);
      }
    }
  }

  async function saveConfig() {
    const btn = document.getElementById('btnSaveTvConfig');
    const apkUrl = String(document.getElementById('cfgApkDownloadUrl')?.value || '').trim();
    if (apkUrl && !/^https?:\/\//i.test(apkUrl)) {
      toast('Link tải APK phải bắt đầu bằng http:// hoặc https://.', 'error');
      return;
    }

    const prevAdminReg = state.configCache?.policy?.maxRegisteredTvs?.admin ?? 20;
    const prevAdminStr = state.configCache?.policy?.maxConcurrentStreams?.admin ?? 10;
    const limitMode = document.querySelector('input[name="tvLimitMode"]:checked')?.value || 'strict_block';
    const tickerLevel = document.querySelector('input[name="tvTickerLevel"]:checked')?.value || 'info';
    const rawExp = String(document.getElementById('cfgTickerExpiresAt')?.value || '').trim();
    const expiresAt = rawExp ? new Date(rawExp).toISOString() : null;

    const payload = {
      policy: {
        maxRegisteredTvs: {
          free: parseInt(document.getElementById('cfgMaxRegFree')?.value, 10) || 1,
          vip: parseInt(document.getElementById('cfgMaxRegVip')?.value, 10) || 3,
          vip_year: parseInt(document.getElementById('cfgMaxRegVipYear')?.value, 10) || 5,
          admin: prevAdminReg
        },
        maxConcurrentStreams: {
          free: parseInt(document.getElementById('cfgMaxStreamFree')?.value, 10) || 1,
          vip: parseInt(document.getElementById('cfgMaxStreamVip')?.value, 10) || 2,
          vip_year: parseInt(document.getElementById('cfgMaxStreamVipYear')?.value, 10) || 3,
          admin: prevAdminStr
        },
        limitMode,
        qrRatePer10mAlert: parseInt(document.getElementById('cfgQrSpamThreshold')?.value, 10) || 10
      },
      remote: {
        latestAppVersion: String(document.getElementById('cfgLatestAppVersion')?.value || '1.1.0').trim(),
        minAppBuild: parseInt(document.getElementById('cfgMinAppBuild')?.value, 10) || 1,
        apkDownloadUrl: apkUrl,
        releaseNotes: String(document.getElementById('cfgReleaseNotes')?.value || '').trim(),
        forceUpdate: Boolean(document.getElementById('cfgForceUpdate')?.checked),
        maintenanceMode: Boolean(document.getElementById('cfgMaintenanceMode')?.checked),
        maintenanceMessage: String(document.getElementById('cfgMaintenanceMessage')?.value || '').trim(),
        activationCodeEnabled: Boolean(document.getElementById('cfgActivationCodeEnabled')?.checked),
        broadcastTicker: {
          enabled: Boolean(document.getElementById('cfgTickerEnabled')?.checked),
          text: String(document.getElementById('cfgTickerText')?.value || '').trim(),
          level: tickerLevel,
          expiresAt
        }
      }
    };

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" class="spin"></i><span>Đang lưu...</span>';
      renderIcons(btn);
    }

    try {
      const { ok, data } = await tvApi('/config', {
        method: 'PUT',
        body: payload
      });
      if (ok && data.success) {
        state.configCache = { policy: data.policy, remote: data.remote };
        updateConfigStatusChip(data.remote);
        toast(buildRealtimeToast(data.message || 'Đã lưu cấu hình Smart TV thành công!', data.deliveredCount), 'success');
      } else {
        toast(data?.message || 'Không thể lưu cấu hình Smart TV.', 'error');
      }
    } catch (_) {
      toast('Lỗi kết nối máy chủ khi lưu cấu hình.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="save"></i><span>Lưu Cấu Hình</span>';
        renderIcons(btn);
      }
    }
  }

  window.SmartTvAdmin = {
    init,
    destroy,
    switchTab,
    refreshAll,
    jumpToBroadcast,
    quickFilterDevices,
    quickFilterPairs,
    scrollToTopUsers,
    setDoughnutMode,
    filterPairsByIp,
    revokeAllUserTvs,
    selectDeviceChip,
    onDeviceSearchInput,
    onDeviceFilterChange,
    resetDeviceFilters,
    changeDevicesPageSize,
    goToDevicesPage,
    revokeSession,
    unbanDevice,
    openBanDeviceModal,
    deleteSession,
    openDeviceInspector,
    selectPairStatus,
    onPairSearchInput,
    goToPairsPage,
    cancelPairCode,
    loadConfig,
    saveConfig,
    broadcastNow,
    updateBroadcastPreview,
    toggleLiveFeedTray,
    onLiveFeedChipClick,
    copyText
  };
})();

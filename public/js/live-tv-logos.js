/* ==========================================================================
   APHIM LIVE TV (/xem-tv) — BROADCAST VECTOR LOGO ARTISAN MODULE (UMD)
   50 Official-Style Transparent Broadcast SVG Logos (Dual-Theme: Light & Dark)
   Runtime: Node.js (SSR EJS) + Browser (window.APhimTvLogos)
   Zero <defs> ID collisions | Adaptive CSS tokens (--tv-logo-halo/ink/sub)
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.APhimTvLogos = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
  'use strict';

  var VIEWBOX = '0 0 180 76';
  var VALID_VARIANTS = { tile: 1, ribbon: 1, list: 1, hud: 1 };

  var FONT_DISPLAY = "'Montserrat','Be Vietnam Pro','Segoe UI',system-ui,-apple-system,sans-serif";
  var FONT_SANS = "'Be Vietnam Pro','Inter','Segoe UI',system-ui,-apple-system,sans-serif";
  var FONT_ROUND = "'Nunito','Montserrat','Be Vietnam Pro',sans-serif";

  var C_HALO = 'var(--tv-logo-halo, rgba(255,255,255,0.90))';
  var C_INK = 'var(--tv-logo-ink, #1e293b)';
  var C_SUB = 'var(--tv-logo-sub, #475569)';

  // Authentic interlocked VTV tri-color vector geometry (local 0..101 x 0..46)
  var VTV_PATH_V1 = 'M2.5 1.5L16.2 1.5Q17.6 1.5 18.2 2.8L26.2 21.8L34.4 2.8Q35.0 1.5 36.4 1.5L49.4 1.5Q51.0 1.5 50.3 3.0L32.0 43.2Q30.8 45.5 28.0 45.5L24.4 45.5Q21.6 45.5 20.4 43.2L1.6 3.0Q0.9 1.5 2.5 1.5Z';
  var VTV_PATH_T = 'M52.8 1.5L68.8 1.5C73.5 1.5 75.2 4.2 74.6 8.2C74.1 11.8 71.8 13.8 68.0 13.8L60.5 13.8Q57.5 13.8 57.5 16.8L57.5 43.0Q57.5 45.5 55.0 45.5L44.6 45.5Q42.2 45.5 42.2 43.0L42.2 25.2Q42.2 23.4 42.9 21.8L51.4 2.8Q51.9 1.5 52.8 1.5Z';
  var VTV_PATH_V2 = 'M60.2 16.5L72.4 16.5Q73.6 16.5 74.1 17.7L76.8 24.0L86.2 2.8Q86.8 1.5 88.2 1.5L99.6 1.5Q101.2 1.5 100.5 3.0L82.2 43.2Q81.0 45.5 78.2 45.5L74.6 45.5Q71.8 45.5 70.6 43.2L59.3 18.0Q58.7 16.5 60.2 16.5Z';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normVariant(variant) {
    var v = String(variant || 'tile').toLowerCase().trim();
    return VALID_VARIANTS[v] ? v : 'tile';
  }

  function extractSlug(channelOrSlug) {
    if (!channelOrSlug) return '';
    if (typeof channelOrSlug === 'string') return channelOrSlug.toLowerCase().trim();
    if (typeof channelOrSlug === 'object' && channelOrSlug.slug) {
      return String(channelOrSlug.slug).toLowerCase().trim();
    }
    return '';
  }

  function wrapSvg(variant, inner) {
    return '<svg class="tv-brand-svg tv-brand-svg--' + variant + '" viewBox="' + VIEWBOX + '" aria-hidden="true" focusable="false">' + inner + '</svg>';
  }

  function vtvMarkGroup(haloWidth) {
    var hw = haloWidth || 4.8;
    return '' +
      '<g fill="none" stroke="' + C_HALO + '" stroke-width="' + hw + '" stroke-linejoin="round" stroke-linecap="round">' +
        '<path d="' + VTV_PATH_V1 + '"/>' +
        '<path d="' + VTV_PATH_T + '"/>' +
        '<path d="' + VTV_PATH_V2 + '"/>' +
      '</g>' +
      '<path d="' + VTV_PATH_V1 + '" fill="#E51923"/>' +
      '<path d="' + VTV_PATH_T + '" fill="#00A651"/>' +
      '<path d="' + VTV_PATH_V2 + '" fill="#154BB0"/>';
  }

  // --------------------------------------------------------------------------
  // 1. VTV FAMILY (11 CHANNELS)
  // --------------------------------------------------------------------------
  function renderVtvNumbered(digit, numColor, variant) {
    var isCompact = (variant === 'hud' || variant === 'ribbon');
    var isNarrowDigit = (digit === '1');
    var showHd = (variant === 'tile' || variant === 'list');

    if (isCompact) {
      var sx = isNarrowDigit ? 24 : 18;
      var numX = isNarrowDigit ? 100 : (digit === '7' ? 101 : 99.5);
      return '<g transform="translate(' + sx + ',12) scale(1.10)">' +
        vtvMarkGroup(4.6) +
        '<text x="' + numX + '" y="45" fill="' + numColor + '" stroke="' + C_HALO + '" stroke-width="4.4" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-style="italic" font-size="55" letter-spacing="-2">' + digit + '</text>' +
      '</g>';
    }

    var txMap = { '1': 18, '2': 10, '3': 10, '4': 8, '5': 10, '7': 10, '8': 9, '9': 10 };
    var dxMap = { '1': 100, '2': 100, '3': 100, '4': 99, '5': 100, '7': 101, '8': 100, '9': 100 };
    var hdMap = { '1': 127, '2': 136, '3': 136, '4': 142, '5': 136, '7': 137, '8': 139, '9': 137 };
    var tx = txMap[digit] || 10;
    var dx = dxMap[digit] || 100;
    var hdX = hdMap[digit] || 137;
    return '<g transform="translate(' + tx + ',15) scale(0.99)">' +
      vtvMarkGroup(4.6) +
      '<text x="' + dx + '" y="45" fill="' + numColor + '" stroke="' + C_HALO + '" stroke-width="4.4" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-style="italic" font-size="54" letter-spacing="-2">' + digit + '</text>' +
      (showHd
        ? '<text x="' + hdX + '" y="44.5" fill="' + C_SUB + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="13.2" letter-spacing="0.2">HD</text>'
        : '') +
    '</g>';
  }

  function renderVtv5Region(regionLabel, shortHudLabel, variant) {
    var isHud = (variant === 'hud');
    var label = isHud ? shortHudLabel : regionLabel;
    var labelSize = isHud ? 13.5 : (regionLabel.length > 9 ? 12.6 : 13.2);
    return '' +
      '<g transform="translate(31,7) scale(0.86)">' +
        vtvMarkGroup(4.8) +
        '<text x="99.5" y="45" fill="#E51923" stroke="' + C_HALO + '" stroke-width="4.4" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-style="italic" font-size="54" letter-spacing="-2">5</text>' +
      '</g>' +
      '<text x="90" y="65" text-anchor="middle" fill="' + C_INK + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="' + labelSize + '" letter-spacing="0.9">' + esc(label) + '</text>';
  }

  function renderVtvCanTho(variant) {
    var isHud = (variant === 'hud');
    return '' +
      '<g transform="translate(46,7) scale(0.87)">' +
        vtvMarkGroup(4.8) +
      '</g>' +
      '<text x="90" y="65.5" text-anchor="middle" fill="#D4A437" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="' + (isHud ? '17.5' : '16.5') + '" letter-spacing="1.4">CẦN THƠ</text>';
  }

  // --------------------------------------------------------------------------
  // 2. HTV FAMILY (4 CHANNELS)
  // --------------------------------------------------------------------------
  function renderHtv(cfg, variant) {
    var hasSub = Boolean(cfg.sub) && variant !== 'hud';
    var showHd = !cfg.sub && (variant === 'tile' || variant === 'list');
    var xShift = showHd ? 0 : 9;
    var yShift = hasSub ? -5 : 0;

    // Dynamic kinetic speed swoosh under HTV
    var swoosh = '' +
      '<path d="M18 54.5C44 48.5 78 47.5 112 52.5C82 52 50 53.5 18 57.5Z" fill="#E11D48"/>' +
      '<path d="M28 58.2C56 54.5 84 54.2 108 57C82 57.5 56 58.6 28 60.5Z" fill="' + cfg.ribbonColor + '"/>';

    return '<g transform="translate(' + xShift + ',' + yShift + ')">' +
      // HTV bold kinetic italic wordmark
      '<text x="17" y="49" fill="#005BAC" stroke="' + C_HALO + '" stroke-width="4.2" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-style="italic" font-size="37" letter-spacing="-1.6">HTV</text>' +
      swoosh +
      // Oversized signature HTV channel numeral
      '<text x="108" y="54" fill="' + cfg.numColor + '" stroke="' + C_HALO + '" stroke-width="4.4" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-style="italic" font-size="52" letter-spacing="-2">' + cfg.digit + '</text>' +
      // Accent bar on HTV7 / playful dot on HTV3
      (cfg.extraMark || '') +
      (showHd
        ? '<text x="147" y="53" fill="' + C_SUB + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="13" letter-spacing="0.2">HD</text>'
        : '') +
    '</g>' +
    (hasSub
      ? '<text x="90" y="68.5" text-anchor="middle" fill="' + (cfg.subColor || C_INK) + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="11.2" letter-spacing="1.8">' + esc(cfg.sub) + '</text>'
      : '');
  }

  // --------------------------------------------------------------------------
  // 3. THVL FAMILY (4 CHANNELS)
  // --------------------------------------------------------------------------
  function renderThvl(digit, numColor, variant) {
    var showHd = (variant === 'tile' || variant === 'list');
    var tx = showHd ? -3 : 7;
    var hdXMap = { '1': 148, '2': 153, '3': 153, '4': 158 };
    var hdX = hdXMap[digit] || 154;

    // Iconic 3-color Vinh Long broadcast wing arcs
    var wingPaths = '' +
      '<path d="M11 49C10 34 19 20 35 15C26 24 22 36 23 48Z" fill="#DC2626"/>' +
      '<path d="M19 52C20 38 28 27 42 23C34 31 30 41 30 51Z" fill="#F59E0B"/>' +
      '<path d="M27 54C29 43 36 35 47 32C40 38 37 46 37 54Z" fill="#0284C7"/>';

    var wingHalo = '' +
      '<g fill="none" stroke="' + C_HALO + '" stroke-width="3.6" stroke-linejoin="round">' +
        '<path d="M11 49C10 34 19 20 35 15C26 24 22 36 23 48Z"/>' +
        '<path d="M19 52C20 38 28 27 42 23C34 31 30 41 30 51Z"/>' +
        '<path d="M27 54C29 43 36 35 47 32C40 38 37 46 37 54Z"/>' +
      '</g>';

    return '<g transform="translate(' + tx + ',0)">' +
      wingHalo +
      wingPaths +
      '<text x="45" y="50" fill="#0369A1" stroke="' + C_HALO + '" stroke-width="3.8" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="26.5" letter-spacing="-0.8">THVL</text>' +
      '<text x="121" y="54" fill="' + numColor + '" stroke="' + C_HALO + '" stroke-width="4.2" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="43" letter-spacing="-1.5">' + digit + '</text>' +
      (showHd
        ? '<text x="' + hdX + '" y="53" fill="' + C_SUB + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="11.5" letter-spacing="0.2">HD</text>'
        : '') +
    '</g>';
  }

  // --------------------------------------------------------------------------
  // 4. SCTV FAMILY (4 CHANNELS)
  // --------------------------------------------------------------------------
  function renderSctv(digit, numColor, tagLabel, variant) {
    var showTag = (variant !== 'hud');
    var yOff = showTag ? -4 : 3;
    var isDouble = digit.length > 1;
    var sctvX = isDouble ? 11 : 20;
    var numX = isDouble ? 116 : 119;
    var numSize = isDouble ? 35 : 43;
    var pillW = tagLabel.length >= 8 ? 88 : 76;
    var pillX = Math.round((180 - pillW) / 2);

    // Broadcast tri-color broadcast ribbon arcs sweeping above SCTV
    var arcs = '' +
      '<path d="M18 22C42 10 74 10 100 18.5C75 14.5 44 15.5 22 25Z" fill="#E11D48"/>' +
      '<path d="M36 22.5C58 14.5 84 15 106 21C84 18.5 60 19 40 24.5Z" fill="#F59E0B"/>' +
      '<path d="M56 23.5C74 18.5 94 19 112 23.5C94 22 76 22 59 25Z" fill="#0284C7"/>';

    return '<g transform="translate(0,' + yOff + ')">' +
      arcs +
      '<text x="' + sctvX + '" y="53" fill="#1E3A8A" stroke="' + C_HALO + '" stroke-width="4" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="33" letter-spacing="-1">SCTV</text>' +
      '<text x="' + numX + '" y="54" fill="' + numColor + '" stroke="' + C_HALO + '" stroke-width="4.2" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-style="italic" font-size="' + numSize + '" letter-spacing="-1.5">' + digit + '</text>' +
    '</g>' +
    (showTag
      ? '<rect x="' + pillX + '" y="56.5" width="' + pillW + '" height="14.5" rx="7.2" fill="' + numColor + '" opacity="0.16"/>' +
        '<rect x="' + pillX + '" y="56.5" width="' + pillW + '" height="14.5" rx="7.2" fill="none" stroke="' + numColor + '" stroke-width="1" opacity="0.55"/>' +
        '<text x="90" y="67.2" text-anchor="middle" fill="' + C_INK + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="9.5" letter-spacing="1.4">' + esc(tagLabel) + '</text>'
      : '');
  }

  // --------------------------------------------------------------------------
  // 5. ESSENTIAL NATIONAL & HANOI CHANNELS (4 CHANNELS)
  // --------------------------------------------------------------------------
  function renderQpvn(variant) {
    var showSub = (variant !== 'hud');
    var shield = 'M36 13L55 19.5V37.5C55 49.5 46.5 58 36 62.5C25.5 58 17 49.5 17 37.5V19.5Z';
    var star = 'M36 24.5L39.1 32.1L47.3 32.7L41.0 38.0L43.0 46.0L36 41.6L29.0 46.0L31.0 38.0L24.7 32.7L32.9 32.1Z';

    return '' +
      '<path d="' + shield + '" fill="none" stroke="' + C_HALO + '" stroke-width="4.2" stroke-linejoin="round"/>' +
      '<path d="' + shield + '" fill="#C81E1E" stroke="#FACC15" stroke-width="2.1" stroke-linejoin="round"/>' +
      '<path d="' + star + '" fill="#FDE047"/>' +
      '<text x="64" y="' + (showSub ? '45' : '50') + '" fill="#DC2626" stroke="' + C_HALO + '" stroke-width="3.8" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="31.5" letter-spacing="-0.5">QPVN</text>' +
      (showSub
        ? '<rect x="65" y="50" width="94" height="2.2" rx="1.1" fill="#EAB308"/>' +
          '<text x="65" y="63.5" fill="' + C_SUB + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="9.6" letter-spacing="1.0">QUỐC PHÒNG VN</text>'
        : '');
  }

  function renderAntv(variant) {
    var showSub = (variant !== 'hud');
    var shield = 'M36 13L55 19.5V37.5C55 49.5 46.5 58 36 62.5C25.5 58 17 49.5 17 37.5V19.5Z';
    var innerShield = 'M36 17.5L50.5 22.5V37.2C50.5 46.5 43.8 53.3 36 57C28.2 53.3 21.5 46.5 21.5 37.2V22.5Z';
    var star = 'M36 25.5L38.7 32.0L45.7 32.6L40.3 37.1L42.0 44.0L36 40.3L30.0 44.0L31.7 37.1L26.3 32.6L33.3 32.0Z';

    return '' +
      '<path d="' + shield + '" fill="none" stroke="' + C_HALO + '" stroke-width="4.2" stroke-linejoin="round"/>' +
      '<path d="' + shield + '" fill="#15803D" stroke="#EAB308" stroke-width="2.2" stroke-linejoin="round"/>' +
      '<path d="' + innerShield + '" fill="none" stroke="#FDE047" stroke-width="0.9" opacity="0.7"/>' +
      '<path d="' + star + '" fill="#FACC15"/>' +
      '<text x="64" y="' + (showSub ? '45' : '50') + '" fill="#15803D" stroke="' + C_HALO + '" stroke-width="3.8" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="32.5" letter-spacing="-0.4">ANTV</text>' +
      (showSub
        ? '<rect x="65" y="50" width="92" height="2.2" rx="1.1" fill="#EAB308"/>' +
          '<text x="65" y="63.5" fill="' + C_SUB + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="9.8" letter-spacing="1.4">AN NINH TV</text>'
        : '');
  }

  function renderHanoi(digit, primaryColor, variant) {
    var showSub = (variant !== 'hud');
    var yShift = showSub ? -3 : 4;
    // Geometric architectural Hanoi "H" emblem
    var hLeft = 'M42 15H54V51H42Z';
    var hRight = 'M72 15H84V51H72Z';
    var hBar = 'M50 28.5H76V37.5H50Z';
    var hCrown = 'M55 15L63 9.5L71 15L63 20.5Z';

    return '<g transform="translate(0,' + yShift + ')">' +
      '<g fill="none" stroke="' + C_HALO + '" stroke-width="4" stroke-linejoin="round">' +
        '<path d="' + hLeft + '"/>' +
        '<path d="' + hRight + '"/>' +
        '<path d="' + hBar + '"/>' +
        '<path d="' + hCrown + '"/>' +
      '</g>' +
      '<path d="' + hLeft + '" fill="' + primaryColor + '"/>' +
      '<path d="' + hRight + '" fill="' + primaryColor + '"/>' +
      '<path d="' + hBar + '" fill="' + primaryColor + '"/>' +
      '<path d="' + hCrown + '" fill="#D49B2A"/>' +
      '<text x="95" y="51" fill="#D49B2A" stroke="' + C_HALO + '" stroke-width="4" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="47" letter-spacing="-1">' + digit + '</text>' +
    '</g>' +
    (showSub
      ? '<text x="90" y="66.5" text-anchor="middle" fill="' + C_INK + '" font-family="' + FONT_DISPLAY + '" font-weight="800" font-size="12.2" letter-spacing="2.6">HÀ NỘI</text>'
      : '');
  }

  // --------------------------------------------------------------------------
  // 6. INTERNATIONAL CHANNELS (5 CHANNELS)
  // --------------------------------------------------------------------------
  function renderTvbVietnam(variant) {
    var showSub = (variant !== 'hud');
    var yShift = showSub ? -2 : 5;
    // Iconic 3 slanted broadcast parallelograms (Red - Green - Blue)
    var b1 = 'M22 46L30 14H48L40 46Z';
    var b2 = 'M46 46L54 14H72L64 46Z';
    var b3 = 'M70 46L78 14H96L88 46Z';

    return '<g transform="translate(0,' + yShift + ')">' +
      '<g fill="none" stroke="' + C_HALO + '" stroke-width="3.6" stroke-linejoin="round">' +
        '<path d="' + b1 + '"/>' +
        '<path d="' + b2 + '"/>' +
        '<path d="' + b3 + '"/>' +
      '</g>' +
      '<path d="' + b1 + '" fill="#E51923"/>' +
      '<path d="' + b2 + '" fill="#00A651"/>' +
      '<path d="' + b3 + '" fill="#0066CC"/>' +
      '<text x="103" y="44.5" fill="' + C_INK + '" font-family="' + FONT_ROUND + '" font-weight="900" font-size="35" letter-spacing="-1.2">tvb</text>' +
    '</g>' +
    (showSub
      ? '<text x="90" y="65.5" text-anchor="middle" fill="' + C_SUB + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="11.5" letter-spacing="2.4">VIỆT NAM</text>'
      : '');
  }

  function renderDw(variant) {
    var showNews = (variant === 'tile' || variant === 'list');
    var tx = showNews ? 0 : 18;
    // Signature Deutsche Welle angled diagonal broadcast slash + DW monogram
    var slashes = '' +
      '<path d="M16 54L30 22H37.5L23.5 54Z" fill="#0098FF"/>' +
      '<path d="M27.5 54L41.5 22H47L33 54Z" fill="#0284C7" opacity="0.88"/>';

    return '<g transform="translate(' + tx + ',0)">' +
      '<g fill="none" stroke="' + C_HALO + '" stroke-width="3.2" stroke-linejoin="round">' +
        '<path d="M16 54L30 22H37.5L23.5 54Z"/>' +
      '</g>' +
      slashes +
      '<text x="48" y="53" fill="#0098FF" stroke="' + C_HALO + '" stroke-width="3.4" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="40" letter-spacing="-1.6">DW</text>' +
      (showNews
        ? '<rect x="123" y="23" width="2" height="30" rx="1" fill="' + C_SUB + '" opacity="0.45"/>' +
          '<text x="131" y="43.5" fill="' + C_INK + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="12.5" letter-spacing="1.2">NEWS</text>'
        : '') +
    '</g>';
  }

  function renderFrance24(variant) {
    var isHud = (variant === 'hud');
    var boxX = isHud ? 22 : 16;
    return '' +
      '<rect x="' + boxX + '" y="14" width="48" height="48" rx="8" fill="#00A7E3" stroke="' + C_HALO + '" stroke-width="2.6"/>' +
      '<path d="M' + (boxX + 34) + ' 14H' + (boxX + 40) + 'Q' + (boxX + 48) + ' 14 ' + (boxX + 48) + ' 22V28Z" fill="#FFFFFF" opacity="0.22"/>' +
      '<text x="' + (boxX + 24) + '" y="46" text-anchor="middle" fill="#FFFFFF" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="22.5" letter-spacing="-0.8">F24</text>' +
      '<text x="' + (boxX + 58) + '" y="36" fill="' + C_INK + '" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="18.5" letter-spacing="0.6">FRANCE</text>' +
      '<text x="' + (boxX + 58) + '" y="58" fill="#00A7E3" stroke="' + C_HALO + '" stroke-width="2.2" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="22" letter-spacing="0.5">24</text>' +
      '<rect x="' + (boxX + 91) + '" y="49" width="24" height="3.2" rx="1.6" fill="#00A7E3"/>';
  }

  function renderAlJazeera(variant) {
    var isHud = (variant === 'hud');
    // Stylized calligraphic golden teardrop flame emblem
    var dropOuter = 'M31 11C36 20.5 45.5 29 45.5 42C45.5 51 39 58 31 58C23 58 16.5 51 16.5 42C16.5 31.5 24.5 22 31 11Z';
    var dropSweep = 'M31 19.5C34.4 26.8 40 33 40 42C40 48 36 52.5 30.8 52.5C26.7 52.5 23.5 49.2 23.5 44.5C23.5 38.5 28 34.5 31.8 29.4C29 36.2 27.8 40.4 29.7 44.3C31.4 47.8 35.8 47 36.3 42.4C36.9 37.8 33.8 31 31 19.5Z';
    var dropDot = 'M29.6 52.4C31.8 52.4 33.4 53.9 33.4 55.7C33.4 57.1 32.2 58 30.8 58C29.1 58 27.8 56.6 27.8 54.9C27.8 53.5 28.6 52.4 29.6 52.4Z';

    return '' +
      '<path d="' + dropOuter + '" fill="none" stroke="' + C_HALO + '" stroke-width="3.6" stroke-linejoin="round"/>' +
      '<path d="' + dropOuter + '" fill="#D97706"/>' +
      '<path d="' + dropSweep + '" fill="#FDE68A"/>' +
      '<path d="' + dropDot + '" fill="#B45309"/>' +
      '<text x="55" y="' + (isHud ? '44' : '41') + '" fill="' + C_INK + '" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="15.8" letter-spacing="0.9">AL JAZEERA</text>' +
      '<rect x="55" y="' + (isHud ? '49' : '47') + '" width="107" height="2.4" rx="1.2" fill="#D97706"/>' +
      (!isHud
        ? '<text x="55" y="61" fill="' + C_SUB + '" font-family="' + FONT_SANS + '" font-weight="700" font-size="9.5" letter-spacing="2.2">ENGLISH</text>'
        : '');
  }

  function renderAbc(variant) {
    var showLive = (variant === 'tile' || variant === 'list');
    return '' +
      '<circle cx="44" cy="38" r="24" fill="#111827" stroke="' + C_HALO + '" stroke-width="2.8"/>' +
      '<text x="44" y="45.5" text-anchor="middle" fill="#FFFFFF" font-family="' + FONT_ROUND + '" font-weight="900" font-size="22.5" letter-spacing="-0.8">abc</text>' +
      '<text x="77" y="' + (showLive ? '41' : '46.5') + '" fill="' + C_INK + '" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="26.5" letter-spacing="0.4">NEWS</text>' +
      (showLive
        ? '<rect x="78" y="46.5" width="32" height="2.5" rx="1.2" fill="#E11D48"/>' +
          '<text x="115" y="56.5" fill="' + C_SUB + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="10.2" letter-spacing="1.8">LIVE</text>'
        : '');
  }

  // --------------------------------------------------------------------------
  // 7. LOCAL PROVINCIAL BROADCASTERS (18 CHANNELS) — 6 DISTINCT MOTIFS
  // --------------------------------------------------------------------------
  function renderLocalMotif(motif, primary, secondary) {
    var halo = ' stroke="' + C_HALO + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke fill"';
    if (motif === 'lotus') {
      return '' +
        '<path d="M16 4C20 11 21 19 16 25C11 19 12 11 16 4Z" fill="' + primary + '"' + halo + '/>' +
        '<path d="M6 12C12 13 15 18 15 25C9 24 6 19 6 12Z" fill="' + secondary + '"' + halo + '/>' +
        '<path d="M26 12C20 13 17 18 17 25C23 24 26 19 26 12Z" fill="' + secondary + '"' + halo + '/>' +
        '<rect x="9" y="26.5" width="14" height="2.6" rx="1.3" fill="' + primary + '"/>';
    }
    if (motif === 'peak') {
      return '' +
        '<circle cx="22.5" cy="9" r="4" fill="' + secondary + '"/>' +
        '<path d="M3 26L12.5 9.5L22 26Z" fill="' + primary + '"' + halo + '/>' +
        '<path d="M13 26L20.5 14L29 26Z" fill="' + secondary + '"' + halo + '/>';
    }
    if (motif === 'sun') {
      return '' +
        '<circle cx="16" cy="16" r="6.5" fill="' + secondary + '"' + halo + '/>' +
        '<path d="M16 3.5V7.5M16 24.5V28.5M3.5 16H7.5M24.5 16H28.5M7.2 7.2L10 10M22 22L24.8 24.8M24.8 7.2L22 10M10 22L7.2 24.8" stroke="' + primary + '" stroke-width="2.6" stroke-linecap="round"/>';
    }
    if (motif === 'anchor') {
      return '' +
        '<path d="M4 17C9 11 16 11 21 17C24 20.5 27 20.5 29 18.5" fill="none" stroke="' + secondary + '" stroke-width="3.2" stroke-linecap="round"/>' +
        '<path d="M4 24C9 18 16 18 21 24C24 27.5 27 27.5 29 25.5" fill="none" stroke="' + primary + '" stroke-width="3.4" stroke-linecap="round"/>' +
        '<path d="M16 4L18.2 9L23.5 9.5L19.5 13L20.6 18L16 15.4L11.4 18L12.5 13L8.5 9.5L13.8 9Z" fill="' + primary + '"' + halo + '/>';
    }
    if (motif === 'crest') {
      return '' +
        '<path d="M5 24C5 13 13 6 24 4C17 10 14 17 15 25Z" fill="' + primary + '"' + halo + '/>' +
        '<path d="M13 26C14 17 20 11 29 10C23 15 21 20 21 26Z" fill="' + secondary + '"' + halo + '/>';
    }
    // Default: 'wave' (classic Vietnam radio-TV transmitter arcs)
    return '' +
      '<circle cx="9" cy="23" r="4.2" fill="' + primary + '"' + halo + '/>' +
      '<path d="M9 14.5A8.5 8.5 0 0 1 17.5 23" fill="none" stroke="' + secondary + '" stroke-width="3.2" stroke-linecap="round"/>' +
      '<path d="M9 7.5A15.5 15.5 0 0 1 24.5 23" fill="none" stroke="' + primary + '" stroke-width="3.2" stroke-linecap="round"/>';
  }

  function renderLocalStation(cfg, variant) {
    var showProvince = (variant !== 'hud');
    var totalChars = cfg.code.length + (cfg.num ? cfg.num.length : 0);
    var codeSize = totalChars >= 6 ? 20.5 : (totalChars === 5 ? 25 : (totalChars === 4 ? 27 : 31));
    var approxTextW = totalChars * (codeSize * 0.68);
    var lockupW = 36 + approxTextW;
    var startX = Math.max(8, Math.round((180 - lockupW) / 2));
    var iconY = showProvince ? 12 : 22;
    var textY = showProvince ? 39 : 48;

    return '' +
      '<g transform="translate(' + startX + ',' + iconY + ')">' +
        renderLocalMotif(cfg.motif, cfg.primary, cfg.secondary) +
      '</g>' +
      '<text x="' + (startX + 36) + '" y="' + textY + '" fill="' + cfg.primary + '" stroke="' + C_HALO + '" stroke-width="3.6" stroke-linejoin="round" paint-order="stroke fill" font-family="' + FONT_DISPLAY + '" font-weight="900" font-size="' + codeSize + '" letter-spacing="-0.6">' +
        esc(cfg.code) +
        (cfg.num ? '<tspan fill="' + cfg.secondary + '" dx="1">' + esc(cfg.num) + '</tspan>' : '') +
      '</text>' +
      (showProvince
        ? '<rect x="' + Math.max(24, startX + 4) + '" y="46.5" width="' + Math.min(132, Math.max(76, lockupW - 6)) + '" height="2" rx="1" fill="' + cfg.secondary + '" opacity="0.85"/>' +
          '<text x="90" y="62.5" text-anchor="middle" fill="' + C_INK + '" font-family="' + FONT_SANS + '" font-weight="800" font-size="11.2" letter-spacing="1.4">' + esc(cfg.province) + '</text>'
        : '');
  }

  // --------------------------------------------------------------------------
  // REGISTRY OF ALL 50 CHANNELS (EXACT SLUG PARITY WITH data/tv_channels.json)
  // --------------------------------------------------------------------------
  var REGISTRY = {
    // --- 11 VTV CHANNELS ---
    'vtv1': { accent: '#E51923', render: function (v) { return renderVtvNumbered('1', '#E51923', v); } },
    'vtv2': { accent: '#00A651', render: function (v) { return renderVtvNumbered('2', '#E51923', v); } },
    'vtv3': { accent: '#2563EB', render: function (v) { return renderVtvNumbered('3', '#E51923', v); } },
    'vtv4': { accent: '#7C3AED', render: function (v) { return renderVtvNumbered('4', '#E51923', v); } },
    'vtv5': { accent: '#0D9488', render: function (v) { return renderVtvNumbered('5', '#E51923', v); } },
    'vtv5-tay-nam-bo': { accent: '#0F766E', render: function (v) { return renderVtv5Region('TÂY NAM BỘ', 'TÂY NAM BỘ', v); } },
    'vtv5-tay-nguyen': { accent: '#059669', render: function (v) { return renderVtv5Region('TÂY NGUYÊN', 'TÂY NGUYÊN', v); } },
    'vtv-can-tho': { accent: '#C59B38', render: function (v) { return renderVtvCanTho(v); } },
    'vtv7': { accent: '#8B95E5', render: function (v) { return renderVtvNumbered('7', '#8B95E5', v); } },
    'vtv8': { accent: '#D97706', render: function (v) { return renderVtvNumbered('8', '#E51923', v); } },
    'vtv9': { accent: '#0284C7', render: function (v) { return renderVtvNumbered('9', '#E51923', v); } },

    // --- 4 ESSENTIAL NATIONAL & HANOI CHANNELS ---
    'qpvn': { accent: '#DC2626', render: function (v) { return renderQpvn(v); } },
    'antv': { accent: '#15803D', render: function (v) { return renderAntv(v); } },
    'hanoi-1': { accent: '#BE123C', render: function (v) { return renderHanoi('1', '#BE123C', v); } },
    'hanoi-2': { accent: '#9F1239', render: function (v) { return renderHanoi('2', '#9F1239', v); } },

    // --- 4 HTV CHANNELS ---
    'htv9': {
      accent: '#E11D48',
      render: function (v) {
        return renderHtv({ digit: '9', numColor: '#E11D48', ribbonColor: '#005BAC' }, v);
      }
    },
    'htv7': {
      accent: '#2563EB',
      render: function (v) {
        return renderHtv({
          digit: '7',
          numColor: '#1D4ED8',
          ribbonColor: '#0EA5E9',
          extraMark: '<path d="M114 34L138 30.5L136.5 34.5L113 38Z" fill="#E11D48"/>'
        }, v);
      }
    },
    'htv2': {
      accent: '#6D28D9',
      render: function (v) {
        return renderHtv({
          digit: '2',
          numColor: '#6D28D9',
          ribbonColor: '#06B6D4',
          sub: 'VIE CHANNEL',
          subColor: C_INK
        }, v);
      }
    },
    'htv3': {
      accent: '#F97316',
      render: function (v) {
        return renderHtv({
          digit: '3',
          numColor: '#F97316',
          ribbonColor: '#14B8A6',
          sub: 'DREAMSTV',
          subColor: '#14B8A6',
          extraMark: '<circle cx="147" cy="22" r="4.2" fill="#14B8A6"/>'
        }, v);
      }
    },

    // --- 4 THVL CHANNELS ---
    'thvl1': { accent: '#DC2626', render: function (v) { return renderThvl('1', '#DC2626', v); } },
    'thvl2': { accent: '#059669', render: function (v) { return renderThvl('2', '#059669', v); } },
    'thvl3': { accent: '#EA580C', render: function (v) { return renderThvl('3', '#EA580C', v); } },
    'thvl4': { accent: '#7C3AED', render: function (v) { return renderThvl('4', '#7C3AED', v); } },

    // --- 4 SCTV CHANNELS ---
    'sctv2': { accent: '#EA580C', render: function (v) { return renderSctv('2', '#EA580C', 'PHIM', v); } },
    'sctv4': { accent: '#D97706', render: function (v) { return renderSctv('4', '#D97706', 'GIẢI TRÍ', v); } },
    'sctv9': { accent: '#DC2626', render: function (v) { return renderSctv('9', '#DC2626', 'PHIM Á', v); } },
    'sctv14': { accent: '#9333EA', render: function (v) { return renderSctv('14', '#9333EA', 'PHIM VIỆT', v); } },

    // --- 18 LOCAL PROVINCIAL STATIONS ---
    'dong-nai-1': {
      accent: '#0F766E',
      render: function (v) { return renderLocalStation({ code: 'ĐN', num: '1', province: 'ĐỒNG NAI', primary: '#0F766E', secondary: '#14B8A6', motif: 'crest' }, v); }
    },
    'dong-nai-2': {
      accent: '#0D9488',
      render: function (v) { return renderLocalStation({ code: 'ĐN', num: '2', province: 'ĐỒNG NAI', primary: '#0D9488', secondary: '#F59E0B', motif: 'wave' }, v); }
    },
    'can-tho-1': {
      accent: '#0284C7',
      render: function (v) { return renderLocalStation({ code: 'THTPCT', num: '', province: 'CẦN THƠ 1', primary: '#0284C7', secondary: '#38BDF8', motif: 'crest' }, v); }
    },
    'can-tho-2': {
      accent: '#1D4ED8',
      render: function (v) { return renderLocalStation({ code: 'CT', num: '2', province: 'CẦN THƠ', primary: '#1D4ED8', secondary: '#38BDF8', motif: 'wave' }, v); }
    },
    'dong-thap-1': {
      accent: '#DB2777',
      render: function (v) { return renderLocalStation({ code: 'THĐT', num: '1', province: 'ĐỒNG THÁP', primary: '#DB2777', secondary: '#F59E0B', motif: 'lotus' }, v); }
    },
    'dong-thap-2': {
      accent: '#BE185D',
      render: function (v) { return renderLocalStation({ code: 'THĐT', num: '2', province: 'ĐỒNG THÁP', primary: '#BE185D', secondary: '#FB7185', motif: 'lotus' }, v); }
    },
    'an-giang-1': {
      accent: '#2563EB',
      render: function (v) { return renderLocalStation({ code: 'ATV', num: '', province: 'AN GIANG', primary: '#2563EB', secondary: '#F59E0B', motif: 'crest' }, v); }
    },
    'tay-ninh': {
      accent: '#16A34A',
      render: function (v) { return renderLocalStation({ code: 'TTV', num: '11', province: 'TÂY NINH', primary: '#16A34A', secondary: '#EAB308', motif: 'peak' }, v); }
    },
    'khanh-hoa': {
      accent: '#0891B2',
      render: function (v) { return renderLocalStation({ code: 'KTV', num: '', province: 'KHÁNH HÒA', primary: '#0891B2', secondary: '#F59E0B', motif: 'anchor' }, v); }
    },
    'dak-lak': {
      accent: '#B45309',
      render: function (v) { return renderLocalStation({ code: 'DRT', num: '', province: 'ĐẮK LẮK', primary: '#B45309', secondary: '#F59E0B', motif: 'sun' }, v); }
    },
    'lam-dong-1': {
      accent: '#059669',
      render: function (v) { return renderLocalStation({ code: 'LTV', num: '', province: 'LÂM ĐỒNG', primary: '#059669', secondary: '#34D399', motif: 'peak' }, v); }
    },
    'nghe-an': {
      accent: '#D97706',
      render: function (v) { return renderLocalStation({ code: 'NTV', num: '', province: 'NGHỆ AN', primary: '#D97706', secondary: '#DC2626', motif: 'lotus' }, v); }
    },
    'ha-tinh': {
      accent: '#4F46E5',
      render: function (v) { return renderLocalStation({ code: 'HTTV', num: '', province: 'HÀ TĨNH', primary: '#4F46E5', secondary: '#06B6D4', motif: 'anchor' }, v); }
    },
    'hai-phong': {
      accent: '#DC2626',
      render: function (v) { return renderLocalStation({ code: 'THP', num: '', province: 'HẢI PHÒNG', primary: '#DC2626', secondary: '#2563EB', motif: 'anchor' }, v); }
    },
    'phu-tho': {
      accent: '#EA580C',
      render: function (v) { return renderLocalStation({ code: 'PTV', num: '', province: 'PHÚ THỌ', primary: '#EA580C', secondary: '#EAB308', motif: 'sun' }, v); }
    },
    'thai-nguyen': {
      accent: '#15803D',
      render: function (v) { return renderLocalStation({ code: 'TNTV', num: '', province: 'THÁI NGUYÊN', primary: '#15803D', secondary: '#22C55E', motif: 'peak' }, v); }
    },
    'cao-bang': {
      accent: '#047857',
      render: function (v) { return renderLocalStation({ code: 'CRTV', num: '', province: 'CAO BẰNG', primary: '#047857', secondary: '#0EA5E9', motif: 'peak' }, v); }
    },
    'lang-son': {
      accent: '#7C3AED',
      render: function (v) { return renderLocalStation({ code: 'LSTV', num: '', province: 'LẠNG SƠN', primary: '#7C3AED', secondary: '#EC4899', motif: 'wave' }, v); }
    },

    // --- 5 INTERNATIONAL CHANNELS ---
    'tvb-viet-nam': { accent: '#1D4ED8', render: function (v) { return renderTvbVietnam(v); } },
    'dw': { accent: '#0098FF', render: function (v) { return renderDw(v); } },
    'france-24': { accent: '#00A7E3', render: function (v) { return renderFrance24(v); } },
    'al-jazeera': { accent: '#D97706', render: function (v) { return renderAlJazeera(v); } },
    'abc': { accent: '#38BDF8', render: function (v) { return renderAbc(v); } }
  };

  function renderFallback(channelOrSlug, variant) {
    var code = 'TV';
    var sub = '';
    var primary = '#2563EB';
    var secondary = '#F59E0B';

    if (channelOrSlug && typeof channelOrSlug === 'object') {
      code = String(
        (channelOrSlug.logo && channelOrSlug.logo.code) ||
        channelOrSlug.shortName ||
        channelOrSlug.slug ||
        'TV'
      ).trim().toUpperCase().slice(0, 8);
      if (channelOrSlug.logo && /^#[0-9a-fA-F]{3,8}$/.test(String(channelOrSlug.logo.from || ''))) {
        primary = String(channelOrSlug.logo.from);
      }
      if (channelOrSlug.provider) {
        sub = String(channelOrSlug.provider).trim().toUpperCase().slice(0, 14);
      }
    } else if (typeof channelOrSlug === 'string' && channelOrSlug.trim()) {
      code = channelOrSlug.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 6) || 'TV';
    }

    return renderLocalStation({
      code: code || 'TV',
      num: '',
      province: sub || 'TRỰC TIẾP',
      primary: primary,
      secondary: secondary,
      motif: 'wave'
    }, variant);
  }

  function renderSvg(channelOrSlug, variant) {
    var v = normVariant(variant);
    var slug = extractSlug(channelOrSlug);
    var entry = slug && REGISTRY[slug] ? REGISTRY[slug] : null;
    var inner = entry ? entry.render(v) : renderFallback(channelOrSlug, v);
    return wrapSvg(v, inner);
  }

  function getAccentColor(channelOrSlug) {
    var slug = extractSlug(channelOrSlug);
    if (slug && REGISTRY[slug]) {
      return REGISTRY[slug].accent;
    }
    if (channelOrSlug && typeof channelOrSlug === 'object' && channelOrSlug.logo && channelOrSlug.logo.from) {
      var hex = String(channelOrSlug.logo.from).trim();
      if (/^#[0-9a-fA-F]{3,8}$/.test(hex)) return hex;
    }
    return '#F59E0B';
  }

  return {
    renderSvg: renderSvg,
    getAccentColor: getAccentColor,
    hasChannel: function (slug) {
      return Boolean(slug && REGISTRY[String(slug).toLowerCase().trim()]);
    },
    CHANNEL_SLUGS: Object.keys(REGISTRY)
  };
}));

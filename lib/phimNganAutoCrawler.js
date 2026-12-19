/**
 * lib/phimNganAutoCrawler.js
 * 🤖 APhim Phim Ngắn Multi-Source Auto Crawler, Strict 100% Vietsub/Dub Gate & Health Pruner
 *
 * Nguồn 1 (Chính): vietshort.com — 1080p HLS Vietsub hardsub chuẩn, không token hết hạn.
 * Nguồn 2 (Phụ):   narto-drama.com — chỉ nhận CDN vĩnh viễn + bắt buộc vượt cổng 100% Vietsub/Lồng tiếng.
 *
 * Lưu trữ Split-Store Atomic (KHÔNG đọc/ghi file 45MB phim_ngan_seeds.json):
 *   - data/phim_ngan_episodes/<safeId>.json  (ghi .tmp -> rename TRƯỚC)
 *   - data/phim_ngan_index.json              (ghi .tmp -> rename SAU)
 *   - data/phim_ngan_quarantine.json         (lưu phim lỗi/chết sau 2 lần kiểm tra liên tiếp)
 *   - data/.pn-crawler-status.json           (trạng thái realtime để server.js đọc 0ms)
 */

const axios = require('axios');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const INDEX_PATH = path.join(DATA_DIR, 'phim_ngan_index.json');
const EPISODES_DIR = path.join(DATA_DIR, 'phim_ngan_episodes');
const QUARANTINE_PATH = path.join(DATA_DIR, 'phim_ngan_quarantine.json');
const STATUS_PATH = path.join(DATA_DIR, '.pn-crawler-status.json');
const LOCK_PATH = path.join(DATA_DIR, '.pn-crawler.lock');

const SEARCH_QUERIES = [
    'cổ trang', 'cung đấu', 'hoàng hậu', 'hoàng thượng', 'vương phi', 'thái tử',
    'tu tiên', 'lão tổ', 'thần y', 'ở rể', 'hệ thống', 'đế vương', 'công chúa',
    'tổng tài', 'hào môn', 'tiểu thư', 'thiếu gia', 'nhà họ', 'niên đại',
    'trọng sinh', 'xuyên không', 'báo thù', 'vả mặt', 'trà xanh', 'bạch nguyệt quang',
    'mẹ chồng', 'con dâu', 'ly hôn', 'cưới trước yêu sau', 'ngọt sủng',
    'lồng tiếng', 'thuyết minh', 'nghịch tập', 'bảo bối', 'phu nhân', 'thế thân'
];

const USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36 Edg/127.0.0.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:130.0) Gecko/20100101 Firefox/130.0'
];

// Ký tự ĐỘC QUYỀN tiếng Việt (không xuất hiện trong tiếng Pháp / Tây Ban Nha / Bồ Đào Nha / Đức)
const VI_EXCLUSIVE_REGEX = /[đĐưƯơƠăĂạẠảẢấẤầẦẩẨẫẪậẬắẮằẰẳẲẵẴặẶẹẸẻẺẽẼếẾềỀểỂễỄệỆịỊỉỈĩĨọỌỏỎốỐồỒổỔỗỖộỘớỚờỜởỞỡỠợỢụỤủỦũŨứỨừỪửỬữỮựỰỵỴỷỶỹỸ]/;
const VI_ANY_ACCENT_REGEX = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
const NON_VI_SCRIPT_OR_CHAR_REGEX = /[¡¿ñÑçÇßäÄöÖüÜ\u4e00-\u9fff\u0600-\u06ff\u0e00-\u0e7f\u0400-\u04ff]/;
const FOREIGN_TAG_REGEX = /[\[\(]\s*(?:doubl[eé]|dubbed|subbed|english|french|spanish|español|espanol|português|portugues|deutsch|arabic|hindi|thai|indo|indonesian)\s*[\]\)]/i;
const FOREIGN_WORDS_REGEX = /\b(?:billionaire|werewolf|venganza|vingança|esposo|esposa|casamento|namorado|namorada|affair|amour|liebe|secret lover|sugar daddy|contract marriage|the bride|dejaron|chama|papai|ignorada|consentida|renacio|renació|pilihan|touche|titans|vengeful|husband|wife|returns|housewife|lawyer|avenger|donbet|casino|gambling)\b/i;
const FOREIGN_STARTERS_REGEX = /^(?:me |moi |eu |el |los |las |un |une |le |la |c'est |ya |por |o |que |d'|l'|de |des |du |the |my |his |her |at the |when |after )/i;
const SPAM_SLUG_REGEX = /(?:donbet|casino|bet88|affiliat|promo-ad)/i;

// Các host/token hết hạn hoặc chết — TỪ CHỐI TUYỆT ĐỐI
const EXPIRING_QUERY_REGEX = /[?&](?:auth_key|Expires|__token__|Signature|X-Amz-Signature|Policy|Key-Pair-Id)=/i;
const BLOCKED_MEDIA_HOSTS = [
    'tiktokcdn.com',
    'shortmax-stream',
    'resources-oss.flextv.cc',
    'app-resources-sgp-auth.flextv.cc',
    'flextv.cc',
    'moboreels-e1',
    'moboreels',
    'dramabox',
    'awscdn.netshort.com',
    'netshort.com',
    'allshorts.net',
    'ffzy-play',
    'ikunzy'
];

// CHỈ CHẤP NHẬN các CDN vĩnh viễn đã xác minh cho nguồn Narto
const PERMANENT_NARTO_CDNS = [
    'mydramawave.com',
    'stardust-tv.com',
    'cdn.nartodrama-api.online',
    'crazymaplestudios.com',
    'cdn.narto-drama.com'
];

// CDN phụ đề vĩnh viễn hợp lệ cho vtt_native
const PERMANENT_SUBTITLE_CDNS = [
    'mydramawave.com',
    'stardust-tv.com',
    'subtitle.stardust-tv.com',
    'cdn.nartodrama-api.online',
    'nartodrama-api.online',
    'cdn.narto-drama.com',
    'sub.narto-drama.com',
    'crazymaplestudios.com'
];

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,80}$/;

function toSafeId(rawId) {
    const cleaned = String(rawId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    return SAFE_ID_REGEX.test(cleaned) ? cleaned : '';
}

function decodeHtmlEntities(str) {
    if (!str) return '';
    return String(str)
        .replace(/&quot;/gi, '"')
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function cleanDramaTitle(rawTitle) {
    return decodeHtmlEntities(rawTitle)
        .replace(/^["'“”«»\s]+|["'“”«»\s]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function stripDubTags(title) {
    return String(title || '')
        .replace(/[\[\(]\s*(?:lồng\s*tiếng|thuyết\s*minh|vietsub|full\s*hd|hd)\s*[\]\)]/gi, ' ')
        .replace(/\b(?:lồng\s*tiếng|thuyết\s*minh|vietsub)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

const VI_COMMON_WORDS_REGEX = /(?:^|[\s,:;!?'"“”()-])(?:không|xuyên|hào|môn|chí|tôn|tổng|tài|tình|yêu|vương|hoàng|phi|thần|chiến|nhân|sinh|thiên|hôn|kiếp|duyên|mộng|công|chúa|thiếu|gia|báo|thù|cô|em|tôi|anh|nàng)(?=$|[\s,:;!?'"“”()-])/i;

function isStrictVietnameseTitle(title) {
    const cleaned = cleanDramaTitle(title);
    if (!cleaned || cleaned.length < 3) return false;
    if (NON_VI_SCRIPT_OR_CHAR_REGEX.test(cleaned)) return false;
    if (FOREIGN_TAG_REGEX.test(cleaned)) return false;
    if (FOREIGN_WORDS_REGEX.test(cleaned)) return false;

    const core = stripDubTags(cleaned);
    if (!core || core.length < 2) return false;
    if (FOREIGN_STARTERS_REGEX.test(core)) return false;
    if (FOREIGN_WORDS_REGEX.test(core)) return false;

    // Ưu tiên ký tự dấu tiếng Việt độc quyền; chấp nhận thêm tiêu đề Hán-Việt ngắn có dấu + từ khóa tiếng Việt chuẩn (vd: "Y Phi Xuyên Không", "Hào Quang Chí Tôn")
    if (VI_EXCLUSIVE_REGEX.test(core)) return true;
    if (VI_ANY_ACCENT_REGEX.test(core) && VI_COMMON_WORDS_REGEX.test(core)) return true;
    return false;
}

function isDubbedVietnameseTitle(title) {
    const cleaned = cleanDramaTitle(title);
    if (!/lồng\s*tiếng|thuyết\s*minh/i.test(cleaned)) return false;
    return isStrictVietnameseTitle(cleaned);
}

function hostMatchesDomain(hostname, domain) {
    const h = String(hostname || '').toLowerCase();
    const d = String(domain || '').toLowerCase();
    return h === d || h.endsWith('.' + d);
}

/**
 * Giải mã wrapper /e/m/<b64> và /e/s/<b64> trên cả narto-drama.com, nartodrama-api.online,
 * cũng như dạng đường dẫn tương đối (/e/s/... hoặc /e/m/...).
 */
function unwrapNartoMediaUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';

    let pathname = '';
    if (trimmed.startsWith('/e/m/') || trimmed.startsWith('/e/s/')) {
        pathname = trimmed;
    } else if (/^https?:\/\//i.test(trimmed)) {
        try {
            const parsed = new URL(trimmed);
            const host = parsed.hostname.toLowerCase();
            const isNartoProxy =
                hostMatchesDomain(host, 'narto-drama.com') ||
                hostMatchesDomain(host, 'nartodrama-api.online');
            if (!isNartoProxy || !parsed.pathname.includes('/e/')) {
                return trimmed;
            }
            pathname = parsed.pathname;
        } catch (_) {
            return trimmed;
        }
    } else {
        return '';
    }

    const tokenMatch = pathname.match(/\/e\/[ms]\/([A-Za-z0-9_-]+)/);
    if (!tokenMatch || !tokenMatch[1]) {
        return trimmed.startsWith('http') ? trimmed : '';
    }
    try {
        const b64 = tokenMatch[1].replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
        if (payload && typeof payload.src === 'string' && /^https?:\/\//i.test(payload.src)) {
            const srcParsed = new URL(payload.src);
            if (srcParsed.protocol === 'http:' || srcParsed.protocol === 'https:') {
                return srcParsed.href;
            }
        }
    } catch (_) {}
    return trimmed.startsWith('http') ? trimmed : '';
}

function isExpiringOrBlockedUrl(url) {
    if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return true;
    if (EXPIRING_QUERY_REGEX.test(url)) return true;
    const lower = url.toLowerCase();
    for (const blocked of BLOCKED_MEDIA_HOSTS) {
        if (lower.includes(blocked)) return true;
    }
    return false;
}

function isPermanentNartoCdn(url) {
    if (isExpiringOrBlockedUrl(url)) return false;
    try {
        const host = new URL(url).hostname.toLowerCase();
        return PERMANENT_NARTO_CDNS.some(d => hostMatchesDomain(host, d));
    } catch (_) {
        return false;
    }
}

function isPermanentSubtitleUrl(url) {
    if (isExpiringOrBlockedUrl(url)) return false;
    try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        const pathname = parsed.pathname.toLowerCase();
        if (!pathname.endsWith('.vtt') && !pathname.endsWith('.srt')) return false;
        return PERMANENT_SUBTITLE_CDNS.some(d => hostMatchesDomain(host, d));
    } catch (_) {
        return false;
    }
}

function isStardustViHardsub(url) {
    if (!url || typeof url !== 'string') return false;
    try {
        const parsed = new URL(url);
        if (!hostMatchesDomain(parsed.hostname, 'stardust-tv.com')) return false;
        const decodedPath = decodeURIComponent(parsed.pathname);
        return decodedPath.includes('/越南语/') || /[_\/-]vi(?:\/|_|\.|$)/i.test(decodedPath);
    } catch (_) {
        return false;
    }
}

function normalizeCoverUrl(rawCover) {
    if (!rawCover || typeof rawCover !== 'string') return '';
    const c = rawCover.trim();
    if (!c) return '';
    if (c.startsWith('/assets/poster/')) {
        return `https://narto-drama.com${c}`;
    }
    if (c.startsWith('/poster/')) {
        const file = c.replace('/poster/', '');
        return `https://narto-drama.com/assets/poster/${file}`;
    }
    if (/^https?:\/\//i.test(c)) {
        if (/tiktokcdn\.com|unsplash\.com/i.test(c)) return '';
        return c;
    }
    return '';
}

function stripVietshortBranding(text) {
    if (!text) return '';
    return String(text)
        .replace(/^\s*Phim\s+Ngắn\s+Miễn\s+Phí\s+VietShort\s*/i, '')
        .replace(/[\s.,…\-—–|]*(?:xem\s+(?:phim|tiếp|trọn\s+bộ(?:\s+miễn\s+phí)?|ngay)?\s*)?(?:tại\s+)+vietshort\.?\s*$/gi, '')
        .replace(/\s*\|\s*vietshort\s*$/gi, '')
        .replace(/\bvietshort\b/gi, 'APhim')
        .replace(/\s+/g, ' ')
        .trim();
}

function isValidMediaSegmentHeader(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 8) return false;
    // Standard MPEG-TS packet sync byte 0x47 at byte 0 (and byte 188 when >= 189 bytes)
    if (buf[0] === 0x47 && (buf.length < 189 || buf[188] === 0x47)) return true;
    // Standard ISO BMFF / fMP4 / CMAF box type at bytes 4..7
    const boxType = buf.slice(4, 8).toString('ascii');
    if (['ftyp', 'styp', 'moof', 'sidx', 'mdat', 'free', 'moov'].includes(boxType)) return true;
    // ID3 tag or ADTS AAC audio frame sync
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
    if (buf[0] === 0xFF && (buf[1] & 0xF0) === 0xF0) return true;
    // WebM / EBML
    if (buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3) return true;
    return false;
}

function readFirstStreamBytes(stream, maxBytes = 512) {
    return new Promise((resolve) => {
        if (!stream || typeof stream.on !== 'function') return resolve(Buffer.alloc(0));
        const chunks = [];
        let total = 0;
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            try { stream.destroy(); } catch (_) {}
            resolve(Buffer.concat(chunks, Math.min(total, maxBytes)));
        };
        stream.on('data', (chunk) => {
            if (settled) return;
            const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            chunks.push(b);
            total += b.length;
            if (total >= maxBytes) finish();
        });
        stream.once('end', finish);
        stream.once('error', finish);
    });
}

function hashCode(str) {
    let hash = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
        hash = ((hash << 5) - hash) + s.charCodeAt(i);
        hash |= 0;
    }
    return hash;
}

function buildDramaStats(id, rawViews = 0) {
    const h = Math.abs(hashCode(id));
    const views = rawViews > 0 ? Math.min(Math.max(450, Math.round(rawViews)), 1500) : (480 + (h % 920));
    const likes = 28 + ((h >> 2) % 62);
    return { views, likes, stars: 5 };
}

function isProcessAlive(pid) {
    const num = parseInt(pid, 10);
    if (!Number.isFinite(num) || num <= 0) return false;
    try {
        process.kill(num, 0);
        return true;
    } catch (e) {
        return e && e.code === 'EPERM';
    }
}

async function writeJsonAtomic(filePath, dataObj) {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
    const jsonString = JSON.stringify(dataObj);
    try {
        await fsp.writeFile(tmpPath, jsonString, 'utf8');
        try {
            await fsp.rename(tmpPath, filePath);
        } catch (renameErr) {
            if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EEXIST' || renameErr.code === 'EXDEV')) {
                await fsp.writeFile(filePath, jsonString, 'utf8');
                await fsp.unlink(tmpPath).catch(() => {});
            } else {
                throw renameErr;
            }
        }
    } catch (err) {
        await fsp.unlink(tmpPath).catch(() => {});
        throw err;
    }
}

async function readJsonSafe(filePath, fallback) {
    try {
        const raw = await fsp.readFile(filePath, 'utf8');
        return JSON.parse(raw);
    } catch (_) {
        return fallback;
    }
}

function pickBestNartoStreamUrl(ep) {
    if (!ep || typeof ep !== 'object') return '';
    const candidates = [];
    if (ep.direct_play_url) candidates.push(ep.direct_play_url);
    if (ep.play_url) candidates.push(ep.play_url);
    if (Array.isArray(ep.multi_resolutions)) {
        const sorted = [...ep.multi_resolutions].sort((a, b) => (Number(b?.resolution) || 0) - (Number(a?.resolution) || 0));
        for (const r of sorted) {
            if (r && r.stream_url) candidates.push(r.stream_url);
        }
    }
    for (const raw of candidates) {
        const unwrapped = unwrapNartoMediaUrl(raw);
        if (unwrapped && isPermanentNartoCdn(unwrapped)) {
            return unwrapped;
        }
    }
    return '';
}

function pickVietnameseSubtitleUrl(ep) {
    if (!ep || typeof ep !== 'object') return '';
    if (Array.isArray(ep.multi_subtitles) && ep.multi_subtitles.length > 0) {
        const viTrack = ep.multi_subtitles.find(s => {
            if (!s) return false;
            const code = String(s.language_code || s.lang || s.code || '').trim();
            const label = String(s.label || s.name || '').trim();
            return /^vi(?:-|_|$)/i.test(code) || /tiếng\s*việt|vietnamese/i.test(label);
        });
        if (viTrack) {
            const rawSub = viTrack.subtitle_url || viTrack.url || viTrack.direct_subtitle_url || '';
            const unwrapped = unwrapNartoMediaUrl(rawSub);
            if (unwrapped && isPermanentSubtitleUrl(unwrapped)) return unwrapped;
        }
    }

    const selLang = String(ep.selected_subtitle_language || '').trim();
    if (!selLang || /^vi(?:-|_|$)/i.test(selLang)) {
        for (const rawSub of [ep.direct_subtitle_url, ep.subtitle_url]) {
            if (!rawSub) continue;
            const unwrapped = unwrapNartoMediaUrl(rawSub);
            if (unwrapped && isPermanentSubtitleUrl(unwrapped)) return unwrapped;
        }
    }
    return '';
}

function countVietnameseSubtitleCues(text) {
    if (!text || typeof text !== 'string') return { totalCues: 0, viCues: 0 };
    const blocks = text.replace(/\r\n/g, '\n').split(/\n{2,}/);
    let totalCues = 0;
    let viCues = 0;
    for (const block of blocks) {
        if (!block.includes('-->')) continue;
        totalCues++;
        const lines = block.split('\n');
        const arrowIdx = lines.findIndex(l => l.includes('-->'));
        const cueText = lines.slice(arrowIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
        if (cueText && (VI_EXCLUSIVE_REGEX.test(cueText) || VI_ANY_ACCENT_REGEX.test(cueText))) {
            viCues++;
        }
    }
    return { totalCues, viCues };
}

class PhimNganAutoCrawler {
    constructor() {
        this.isRunning = false;
        this.isStopped = false;
        this.consecutiveBlocks = 0;
        this.serviceInstance = null;
        this.timer = null;
        this.status = {
            isRunning: false,
            pid: process.pid,
            source: 'all',
            totalFound: 0,
            totalScanned: 0,
            totalAdded: 0,
            totalPlayable: 0,
            rejectedCount: 0,
            addedBySource: { vietshort: 0, narto: 0 },
            pruneStats: { checked: 0, failed: 0, quarantined: 0, cursor: 0, lastPrunedAt: null },
            currentDrama: null,
            lastRunTime: null,
            lastCompletedTime: null,
            lastError: null,
            logs: []
        };
    }

    setService(service) {
        this.serviceInstance = service;
    }

    log(msg) {
        const time = new Date().toLocaleTimeString('vi-VN', { hour12: false });
        const entry = `[${time}] ${msg}`;
        console.log(`[AutoCrawler] ${entry}`);
        this.status.logs.unshift(entry);
        if (this.status.logs.length > 80) this.status.logs.pop();
    }

    stop() {
        this.isStopped = true;
        this.isRunning = false;
        this.status.isRunning = false;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.log('🛑 Đã nhận lệnh dừng tiến trình cào phim.');
    }

    getStatus() {
        return {
            ...this.status,
            isRunning: this.isRunning
        };
    }

    async persistStatus() {
        try {
            const payload = {
                ...this.status,
                isRunning: this.isRunning,
                pid: process.pid,
                updatedAt: new Date().toISOString()
            };
            await writeJsonAtomic(STATUS_PATH, payload);
        } catch (_) {}
    }

    static async readPersistedStatus() {
        const saved = await readJsonSafe(STATUS_PATH, null);
        const lock = await readJsonSafe(LOCK_PATH, null);
        const lockAlive = Boolean(lock && lock.pid && isProcessAlive(lock.pid));
        if (!saved) {
            return {
                isRunning: lockAlive,
                workerPid: lockAlive ? lock.pid : null,
                totalFound: 0,
                totalScanned: 0,
                totalAdded: 0,
                totalPlayable: 0,
                rejectedCount: 0,
                addedBySource: { vietshort: 0, narto: 0 },
                pruneStats: { checked: 0, failed: 0, quarantined: 0, cursor: 0, lastPrunedAt: null },
                currentDrama: null,
                lastRunTime: lockAlive ? lock.startedAt : null,
                lastCompletedTime: null,
                logs: []
            };
        }
        return {
            ...saved,
            isRunning: lockAlive,
            workerPid: lockAlive ? lock.pid : null
        };
    }

    getCookie() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }

    async sleep(minMs = 1200, maxMs = 2600) {
        if (this.isStopped) return;
        const delay = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
        await new Promise(r => setTimeout(r, delay));
    }

    getStealthHeaders({ isJson = false, referer = 'https://narto-drama.com/', withNartoCookie = false } = {}) {
        const ua = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
        const headers = {
            'User-Agent': ua,
            'Accept': isJson
                ? 'application/json, text/plain, */*'
                : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.7,en;q=0.5',
            'Referer': referer
        };
        if (withNartoCookie) {
            headers['Cookie'] = `nd_ck=${this.getCookie()}; lang=vi-VN`;
        }
        return headers;
    }

    /**
     * Kiểm tra luồng HLS hoặc MP4 thực tế có phát được 100% không.
     * Với HLS: verify HTTP 200 #EXTM3U và (khi checkSegment=true) verify phân đoạn .ts/.m4s đầu tiên trả về 200/206.
     */
    async verifyPlayable(streamUrl, { checkSegment = true, timeout = 9000 } = {}) {
        if (!streamUrl || typeof streamUrl !== 'string' || !/^https?:\/\//i.test(streamUrl)) {
            return false;
        }
        if (isExpiringOrBlockedUrl(streamUrl)) return false;

        const ua = USER_AGENTS[0];
        try {
            const parsed = new URL(streamUrl);
            const isHls = parsed.pathname.toLowerCase().includes('.m3u8');

            if (isHls) {
                const res = await axios.get(streamUrl, {
                    headers: { 'User-Agent': ua, 'Accept': '*/*' },
                    responseType: 'text',
                    timeout,
                    maxRedirects: 2,
                    validateStatus: s => s === 200
                });
                const body = typeof res.data === 'string' ? res.data : String(res.data || '');
                if (!body.includes('#EXTM3U')) return false;

                if (!checkSegment) return true;

                // Phân giải master playlist -> sub-playlist (nếu có) -> phân đoạn đầu tiên
                const lines = body.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
                let mediaBody = body;
                let mediaLines = lines;
                let baseForSegment = streamUrl;

                const firstUri = lines.find(l => !l.startsWith('#'));
                if (!firstUri) return false;

                const resolvedFirst = new URL(firstUri, streamUrl).href;
                if (resolvedFirst.toLowerCase().includes('.m3u8') || body.includes('#EXT-X-STREAM-INF')) {
                    const subRes = await axios.get(resolvedFirst, {
                        headers: { 'User-Agent': ua, 'Accept': '*/*' },
                        responseType: 'text',
                        timeout,
                        maxRedirects: 2,
                        validateStatus: s => s === 200
                    });
                    const subBody = typeof subRes.data === 'string' ? subRes.data : String(subRes.data || '');
                    if (!subBody.includes('#EXTM3U')) return false;
                    mediaBody = subBody;
                    mediaLines = subBody.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
                    baseForSegment = resolvedFirst;
                }

                const hasStandardExtXKey = mediaLines.some(l => l.startsWith('#EXT-X-KEY:') && !l.includes('METHOD=NONE'));

                // Nếu playlist dùng #EXT-X-MAP (fMP4 init segment), chấp nhận kiểm tra chính init segment hoặc segment đầu
                const mapLine = mediaLines.find(l => l.startsWith('#EXT-X-MAP:'));
                let segUri = mediaLines.find(l => !l.startsWith('#'));
                if (!segUri && mapLine) {
                    const mm = mapLine.match(/URI=["']([^"']+)["']/i);
                    if (mm) segUri = mm[1];
                }
                if (!segUri) return false;
                const segUrl = new URL(segUri, baseForSegment).href;

                // Đọc tối đa 512 byte đầu của phân đoạn để xác minh MPEG-TS/fMP4 hợp lệ (chặn luồng mã hóa độc quyền không có #EXT-X-KEY như cdn.vietshort.com)
                const segRes = await axios.get(segUrl, {
                    responseType: 'stream',
                    headers: { 'User-Agent': ua, 'Range': 'bytes=0-511' },
                    timeout,
                    maxRedirects: 2,
                    validateStatus: s => s === 200 || s === 206
                });
                if (segRes.status !== 200 && segRes.status !== 206) {
                    try { segRes.data?.destroy?.(); } catch (_) {}
                    return false;
                }
                const segBuf = await readFirstStreamBytes(segRes.data, 512);
                if (segBuf.length < 16) return false;
                if (!hasStandardExtXKey && !isValidMediaSegmentHeader(segBuf)) {
                    return false;
                }
                return true;
            }

            // Direct MP4 / video stream probe (chỉ đọc 512 byte đầu rồi hủy stream ngay)
            const res = await axios.get(streamUrl, {
                responseType: 'stream',
                headers: { 'User-Agent': ua, 'Range': 'bytes=0-511' },
                timeout,
                maxRedirects: 2,
                validateStatus: s => s === 200 || s === 206
            });
            const ct = String(res.headers?.['content-type'] || '').toLowerCase();
            if (ct.includes('text/html')) {
                try { res.data?.destroy?.(); } catch (_) {}
                return false;
            }
            const buf = await readFirstStreamBytes(res.data, 512);
            return (res.status === 200 || res.status === 206) && isValidMediaSegmentHeader(buf);
        } catch (_) {
            return false;
        }
    }

    /**
     * Xác minh trực tiếp file phụ đề VTT/SRT tập 1 trả HTTP 200 và chứa >= 5 câu thoại tiếng Việt thật.
     */
    async verifyVietnameseSubtitleLive(subUrl, timeout = 9000) {
        if (!isPermanentSubtitleUrl(subUrl)) return false;
        try {
            const res = await axios.get(subUrl, {
                headers: { 'User-Agent': USER_AGENTS[0], 'Accept': 'text/vtt,text/plain,*/*' },
                responseType: 'text',
                timeout,
                maxRedirects: 2,
                validateStatus: s => s === 200
            });
            const text = typeof res.data === 'string' ? res.data : String(res.data || '');
            if (!text || text.length < 40) return false;
            const { totalCues, viCues } = countVietnameseSubtitleCues(text);
            return totalCues >= 5 && viCues >= 5;
        } catch (_) {
            return false;
        }
    }

    /**
     * Xác minh ảnh bìa (poster) trả HTTP 200 + content-type image/* thực tế.
     */
    async verifyCoverLive(coverUrl, timeout = 8000) {
        if (!coverUrl || !/^https?:\/\//i.test(coverUrl)) return false;
        try {
            const res = await axios.head(coverUrl, {
                headers: { 'User-Agent': USER_AGENTS[0], 'Accept': 'image/*,*/*;q=0.8' },
                timeout,
                maxRedirects: 2,
                validateStatus: s => s === 200
            });
            const ct = String(res.headers?.['content-type'] || '').toLowerCase();
            return res.status === 200 && ct.startsWith('image/');
        } catch (_) {
            return false;
        }
    }

    /**
     * Chọn URL poster đầu tiên sống (HTTP 200 image/*); tự động dự phòng giữa
     * img.nartodrama-api.online/poster/<file> và narto-drama.com/assets/poster/<file>.
     */
    async resolveWorkingCover(rawCandidates = []) {
        const seen = new Set();
        const expanded = [];
        const addUrl = (u) => {
            const norm = normalizeCoverUrl(u);
            if (norm && !seen.has(norm)) {
                seen.add(norm);
                expanded.push(norm);
            }
        };
        for (const raw of rawCandidates) {
            const norm = normalizeCoverUrl(raw);
            if (!norm) continue;
            addUrl(norm);
            const nartoApiM = norm.match(/^https?:\/\/img\.nartodrama-api\.online\/poster\/([^/?#]+)$/i);
            if (nartoApiM) {
                addUrl(`https://narto-drama.com/assets/poster/${nartoApiM[1]}`);
            }
            const nartoOriginM = norm.match(/^https?:\/\/narto-drama\.com\/assets\/poster\/([^/?#]+)$/i);
            if (nartoOriginM) {
                addUrl(`https://img.nartodrama-api.online/poster/${nartoOriginM[1]}`);
            }
        }
        for (const cand of expanded) {
            if (await this.verifyCoverLive(cand)) {
                return cand;
            }
        }
        return '';
    }

    // =========================================================================
    // SPLIT-STORE LOAD & ATOMIC WRITERS (KHÔNG BAO GIỜ CHẠM phim_ngan_seeds.json)
    // =========================================================================

    async loadIndexStore() {
        const data = await readJsonSafe(INDEX_PATH, null);
        if (data && typeof data === 'object' && Array.isArray(data.catalog)) {
            if (!data.legacyMap || typeof data.legacyMap !== 'object') data.legacyMap = {};
            if (!Array.isArray(data.rankIds)) data.rankIds = [];
            return data;
        }
        return {
            version: 2,
            updatedAt: new Date().toISOString(),
            timestamp: Date.now(),
            legacyMap: {},
            rankIds: [],
            catalog: []
        };
    }

    /**
     * Ghi 1 bộ phim mới vào Split Store theo đúng thứ tự an toàn:
     * 1. Ghi file data/phim_ngan_episodes/<safeId>.json (.tmp -> rename) TRƯỚC
     * 2. Cập nhật và ghi data/phim_ngan_index.json (.tmp -> rename) SAU
     */
    async saveDramaSplitAtomic(indexData, dramaMeta, episodes) {
        const safeId = toSafeId(dramaMeta.id);
        if (!safeId) throw new Error(`Invalid drama id: ${dramaMeta.id}`);
        if (!Array.isArray(episodes) || episodes.length === 0) {
            throw new Error(`Empty episodes for ${safeId}`);
        }

        const nowIso = new Date().toISOString();
        const compactEpisodes = episodes.map((ep, idx) => {
            const row = {
                no: Number(ep.no) || (idx + 1),
                id: String(ep.id || `${safeId}_${idx + 1}`),
                url: String(ep.url || ''),
                duration: Number(ep.duration) || 90
            };
            if (ep.subtitleUrl) row.subtitleUrl = String(ep.subtitleUrl);
            return row;
        }).filter(ep => ep.url);

        if (compactEpisodes.length === 0) {
            throw new Error(`No valid episode URLs for ${safeId}`);
        }

        // Bước 1: Ghi file tập phim riêng lẻ trước
        const epPath = path.join(EPISODES_DIR, `${safeId}.json`);
        await writeJsonAtomic(epPath, {
            id: safeId,
            updatedAt: nowIso,
            episodes: compactEpisodes
        });

        // Bước 2: Cập nhật metadata vào index và ghi atomic
        const cleanMeta = {
            id: safeId,
            slug: String(dramaMeta.slug || safeId),
            title: dramaMeta.title,
            originalTitle: dramaMeta.originalTitle || dramaMeta.title,
            cover: dramaMeta.cover,
            intro: dramaMeta.intro || `${dramaMeta.title} - Phim ngắn Vietsub đặc sắc trọn bộ.`,
            genre: dramaMeta.genre || 'Phim Ngắn',
            labels: Array.isArray(dramaMeta.labels) ? dramaMeta.labels : [],
            tags: Array.isArray(dramaMeta.tags) ? dramaMeta.tags : [],
            totalEpisodes: compactEpisodes.length,
            episodesCount: compactEpisodes.length,
            finished: dramaMeta.finished !== false,
            ep1Url: compactEpisodes[0].url,
            stats: dramaMeta.stats || buildDramaStats(safeId),
            source: dramaMeta.source,
            subMode: dramaMeta.subMode,
            isDubbed: dramaMeta.subMode === 'dub_vi',
            hasDub: dramaMeta.subMode === 'dub_vi',
            hasSub: dramaMeta.subMode === 'hardsub_vi' || dramaMeta.subMode === 'vtt_native',
            hasEmbeddedSub: dramaMeta.subMode === 'hardsub_vi',
            verifiedVttCount: Number(dramaMeta.verifiedVttCount) || 0,
            playableVerified: true,
            updatedAt: nowIso
        };

        const existIdx = indexData.catalog.findIndex(
            d => d && (String(d.id) === safeId || (cleanMeta.slug && String(d.slug) === cleanMeta.slug))
        );
        if (existIdx >= 0) {
            indexData.catalog[existIdx] = cleanMeta;
        } else {
            // Ưu tiên đẩy phim ngắn Trung Quốc mới crawl lên đầu catalog; phim Âu Mỹ chèn sau nhóm Trung Quốc
            const firstNonCnIdx = indexData.catalog.findIndex(d => d && (d.cnScore || 0) === 0);
            const isCnNew = cleanMeta.origin === 'cn' || (cleanMeta.cnScore || 0) >= 1
                || /[\u4e00-\u9fff]/.test(decodeURIComponent(cleanMeta.ep1Url || ''))
                || /(?:cổ\s*trang|cung\s*đấu|hoàng\s*hậu|vương\s*phi|tu\s*tiên|thần\s*y|mẹ\s*chồng|con\s*dâu|tổng\s*tài|hào\s*môn|trọng\s*sinh|xuyên\s*không|trà\s*xanh|bạch\s*nguyệt\s*quang|đế\s*vương|nhà\s*họ)/i.test(`${cleanMeta.title} ${cleanMeta.intro}`);
            if (isCnNew || firstNonCnIdx < 0) {
                indexData.catalog.unshift(cleanMeta);
            } else {
                indexData.catalog.splice(firstNonCnIdx, 0, cleanMeta);
            }
        }

        indexData.version = 2;
        indexData.updatedAt = nowIso;
        indexData.timestamp = Date.now();
        await writeJsonAtomic(INDEX_PATH, indexData);

        if (this.serviceInstance && typeof this.serviceInstance.refreshSeeds === 'function') {
            this.serviceInstance.refreshSeeds();
        }
    }

    // =========================================================================
    // NGUỒN 1 (CHÍNH): VIETSHORT.COM — 1080p HLS VIETSUB HARDSUB
    // =========================================================================

    parseVietshortRscSeries(html) {
        const results = new Map();
        if (!html || typeof html !== 'string') return results;

        const rscChunks = [...html.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)];
        const unescaped = rscChunks.map(m => {
            try { return JSON.parse('"' + m[1] + '"'); } catch (_) { return m[1].replace(/\\"/g, '"'); }
        }).join('\n');

        const objRegex = /\{"id":"([a-z0-9]{15,35})","title":"([^"]+)","slug":"([^"]+)","poster":"([^"]*)"[^}]*"totalEpisodes":(\d+)[^}]*\}/g;
        let m;
        while ((m = objRegex.exec(unescaped)) !== null) {
            try {
                const obj = JSON.parse(m[0]);
                if (obj && obj.id && obj.slug && !results.has(obj.id)) {
                    results.set(obj.id, obj);
                }
            } catch (_) {}
        }
        return results;
    }

    async discoverVietshortDramas({ includeSitemap = true } = {}) {
        const discovered = new Map(); // slug -> metadata object
        const headers = this.getStealthHeaders({ referer: 'https://vietshort.com/' });

        try {
            this.log('🔍 [VietShort] Quét trang chủ https://vietshort.com/ ...');
            const homeRes = await axios.get('https://vietshort.com/', { headers, timeout: 15000 });
            const homeHtml = String(homeRes.data || '');

            const parsedMap = this.parseVietshortRscSeries(homeHtml);
            for (const obj of parsedMap.values()) {
                discovered.set(obj.slug, {
                    seriesId: obj.id,
                    slug: obj.slug,
                    title: cleanDramaTitle(obj.title),
                    cover: normalizeCoverUrl(obj.poster),
                    genresRaw: obj.genres || '',
                    viewCount: Number(obj.viewCount) || 0,
                    totalEpisodes: Number(obj.totalEpisodes) || 0
                });
            }

            // Khám phá thêm danh mục thể loại nếu có trên homepage
            const genreUrls = [...new Set([...homeHtml.matchAll(/href="(\/search\?genre=[^"]+)"/g)].map(m => m[1]))]
                .sort(() => 0.5 - Math.random())
                .slice(0, 3);

            for (const gPath of genreUrls) {
                if (this.isStopped) break;
                try {
                    const gRes = await axios.get(`https://vietshort.com${gPath}`, { headers, timeout: 12000 });
                    const gHtml = String(gRes.data || '');
                    const extraObjs = this.parseVietshortRscSeries(gHtml);
                    for (const obj of extraObjs.values()) {
                        if (!discovered.has(obj.slug)) {
                            discovered.set(obj.slug, {
                                seriesId: obj.id,
                                slug: obj.slug,
                                title: cleanDramaTitle(obj.title),
                                cover: normalizeCoverUrl(obj.poster),
                                genresRaw: obj.genres || '',
                                viewCount: Number(obj.viewCount) || 0,
                                totalEpisodes: Number(obj.totalEpisodes) || 0
                            });
                        }
                    }
                    const watchSlugs = [...gHtml.matchAll(/\/web\/watch\/([a-zA-Z0-9_-]+)/g)].map(x => x[1]);
                    for (const slug of watchSlugs) {
                        if (!discovered.has(slug)) {
                            discovered.set(slug, { slug, seriesId: '', title: '', cover: '', genresRaw: '', viewCount: 0, totalEpisodes: 0 });
                        }
                    }
                    await this.sleep(600, 1100);
                } catch (_) {}
            }

            // Bổ sung slug mới từ sitemap.xml (nếu có phim mới chưa lên trang chủ)
            if (includeSitemap && !this.isStopped) {
                try {
                    const smRes = await axios.get('https://vietshort.com/sitemap.xml', { headers, timeout: 12000 });
                    const smTxt = String(smRes.data || '');
                    const watchMatches = [...smTxt.matchAll(/<loc>https?:\/\/vietshort\.com\/(?:web\/)?watch\/([a-zA-Z0-9_-]+)<\/loc>/g)];
                    for (const wm of watchMatches) {
                        const slug = wm[1];
                        if (slug && !discovered.has(slug)) {
                            discovered.set(slug, { slug, seriesId: '', title: '', cover: '', genresRaw: '', viewCount: 0, totalEpisodes: 0 });
                        }
                    }
                } catch (_) {}
            }
        } catch (err) {
            this.log(`⚠️ [VietShort] Lỗi khi quét danh sách: ${err.message}`);
        }

        const list = Array.from(discovered.values());
        this.log(`✨ [VietShort] Tìm thấy ${list.length} phim tiềm năng.`);
        return list;
    }

    async crawlVietshortDrama(candidate) {
        if (!candidate || !candidate.slug) return null;
        const slug = String(candidate.slug).trim();
        let seriesId = candidate.seriesId || '';
        let title = cleanDramaTitle(candidate.title || '');
        let cover = normalizeCoverUrl(candidate.cover || '');
        let totalEpisodes = Number(candidate.totalEpisodes) || 0;
        let genresRaw = candidate.genresRaw || '';
        let intro = '';

        // Tải trang xem của VietShort để lấy mô tả chuẩn + bổ sung seriesId/totalEpisodes nếu thiếu
        try {
            const watchRes = await axios.get(`https://vietshort.com/web/watch/${encodeURIComponent(slug)}`, {
                headers: this.getStealthHeaders({ referer: 'https://vietshort.com/' }),
                timeout: 15000
            });
            const wHtml = String(watchRes.data || '');

            // Lấy seriesId từ URL poster CDN của chính bộ phim nếu chưa có
            if (!seriesId) {
                const parsedObjs = this.parseVietshortRscSeries(wHtml);
                for (const obj of parsedObjs.values()) {
                    if (obj.slug === slug) {
                        seriesId = obj.id;
                        if (!title) title = cleanDramaTitle(obj.title);
                        if (!cover) cover = normalizeCoverUrl(obj.poster);
                        if (!totalEpisodes) totalEpisodes = Number(obj.totalEpisodes) || 0;
                        if (!genresRaw) genresRaw = obj.genres || '';
                        break;
                    }
                }
            }
            if (!seriesId) {
                const ogImg = wHtml.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i)
                    || wHtml.match(/content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
                const posterUrl = ogImg ? ogImg[1] : '';
                const sidM = posterUrl.match(/\/posters\/([a-z0-9]{15,35})\//i);
                if (sidM) {
                    seriesId = sidM[1];
                    if (!cover) cover = normalizeCoverUrl(posterUrl);
                }
            }

            // Lấy mô tả chi tiết từ JSON-LD VideoObject hoặc meta description
            const ldMatches = [...wHtml.matchAll(/<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
            for (const lm of ldMatches) {
                try {
                    const parsed = JSON.parse(lm[1]);
                    const arr = Array.isArray(parsed) ? parsed : [parsed];
                    const vidObj = arr.find(x => x && (x['@type'] === 'VideoObject' || x['@type'] === 'TVSeries'));
                    if (vidObj) {
                        if (!title && vidObj.name) title = cleanDramaTitle(vidObj.name);
                        if (!cover && vidObj.thumbnailUrl) {
                            const thumb = Array.isArray(vidObj.thumbnailUrl) ? vidObj.thumbnailUrl[0] : vidObj.thumbnailUrl;
                            cover = normalizeCoverUrl(thumb);
                        }
                        if (!intro && vidObj.description) intro = decodeHtmlEntities(vidObj.description);
                    }
                } catch (_) {}
            }
            if (!intro) {
                const metaDesc = wHtml.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i)
                    || wHtml.match(/<meta\s+content=["']([^"']+)["']\s+name=["']description["']/i);
                if (metaDesc) intro = decodeHtmlEntities(metaDesc[1]);
            }
            intro = stripVietshortBranding(intro);

            if (!totalEpisodes) {
                const epHint = wHtml.match(/"totalEpisodes"\s*:\s*(\d+)/);
                if (epHint) totalEpisodes = parseInt(epHint[1], 10) || 0;
            }
        } catch (err) {
            if (!seriesId || !title || !totalEpisodes) return null;
        }

        if (!seriesId || !title || totalEpisodes < 1) return null;
        if (!isStrictVietnameseTitle(title)) return null;
        if (!cover) {
            cover = `https://cdn.vietshort.com/cdn/posters/${seriesId}/poster.webp`;
        }
        const coverAlive = await this.verifyCoverLive(cover);
        if (!coverAlive) return null;

        const buildEpUrl = (epNo) => `https://cdn.vietshort.com/cdn/videos/${seriesId}/ep-${epNo}/master.m3u8`;

        // BẮT BUỘC XÁC MINH TRỰC TIẾP: Tập 1 trả HTTP 200 #EXTM3U + segment .ts đầu tiên trả 200/206
        const ep1Url = buildEpUrl(1);
        const ep1Ok = await this.verifyPlayable(ep1Url, { checkSegment: true });
        if (!ep1Ok) return null;

        // Xác minh tập cuối trả HTTP 200 #EXTM3U (nếu metadata dư 1 tập, lùi kiểm tra ep-1 trước khi loại)
        let verifiedTotal = Math.min(totalEpisodes, 250);
        if (verifiedTotal > 1) {
            const lastOk = await this.verifyPlayable(buildEpUrl(verifiedTotal), { checkSegment: false });
            if (!lastOk) {
                const prevOk = verifiedTotal > 2
                    ? await this.verifyPlayable(buildEpUrl(verifiedTotal - 1), { checkSegment: false })
                    : false;
                if (prevOk) {
                    verifiedTotal = verifiedTotal - 1;
                } else {
                    return null;
                }
            }
        }

        const safeId = toSafeId(`vietshort_${seriesId}`);
        if (!safeId) return null;

        const episodes = [];
        for (let ep = 1; ep <= verifiedTotal; ep++) {
            episodes.push({
                no: ep,
                id: `${safeId}_${ep}`,
                url: buildEpUrl(ep),
                duration: 90
            });
        }

        const tagList = genresRaw
            ? genresRaw.split(',').map(s => s.trim()).filter(Boolean)
            : ['Phim Ngắn Hot', 'Vietsub 1080p'];
        const uniqueTags = [...new Set([...tagList, 'Vietsub'])];
        const genreText = tagList.slice(0, 2).join(' · ') || 'Phim Ngắn · Vietsub';

        return {
            meta: {
                id: safeId,
                slug: slug.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/--+/g, '-'),
                title,
                originalTitle: title,
                cover,
                intro: intro || `${title} - Phim ngắn Vietsub 1080p trọn bộ ${verifiedTotal} tập.`,
                genre: genreText,
                labels: tagList.slice(0, 3),
                tags: uniqueTags,
                totalEpisodes: episodes.length,
                episodesCount: episodes.length,
                finished: true,
                ep1Url: episodes[0].url,
                stats: buildDramaStats(safeId, candidate.viewCount),
                source: 'vietshort',
                subMode: 'hardsub_vi',
                isDubbed: false,
                hasDub: false,
                hasSub: true,
                hasEmbeddedSub: true,
                verifiedVttCount: 0,
                playableVerified: true
            },
            episodes
        };
    }

    // =========================================================================
    // NGUỒN 2 (PHỤ): NARTO-DRAMA.COM — CỔNG CHẶT CDN VĨNH VIỄN + VIETSUB/DUB
    // =========================================================================

    async discoverNartoDramas(sampleCount = 8) {
        const dramaMap = new Map(); // slug -> candidate

        // 1. Lấy các phim nổi bật trên trang chủ https://narto-drama.com/?lang=vi-VN
        try {
            const homeRes = await axios.get('https://narto-drama.com/?lang=vi-VN', {
                headers: this.getStealthHeaders({ isJson: false, withNartoCookie: true }),
                timeout: 15000
            });
            const html = String(homeRes.data || '');
            const hrefMatches = [...html.matchAll(/href=["'](?:https?:\/\/narto-drama\.com)?\/detail\/watch\/([a-zA-Z0-9_-]+)(?:[^"']*)["']/g)];
            const seenHomeSlugs = new Set();
            for (const m of hrefMatches) {
                const rawSlug = m[1];
                if (!rawSlug || seenHomeSlugs.has(rawSlug) || SPAM_SLUG_REGEX.test(rawSlug)) continue;
                seenHomeSlugs.add(rawSlug);
                // Bỏ qua các slug tiếng Anh/Tây rõ rệt từ trang chủ trước khi gọi watch page
                if (/^(?:dubbed-ceo-s|at-the-end|awakened-|avenger-)/i.test(rawSlug)) continue;
                dramaMap.set(rawSlug, {
                    id: '',
                    slug: rawSlug,
                    url: `/detail/watch/${rawSlug}`,
                    title: '',
                    description: '',
                    poster_url: '',
                    tags: []
                });
            }
            this.log(`🔍 [Narto] Trang chủ vi-VN: ${seenHomeSlugs.size} liên kết tiềm năng.`);
            await this.sleep(1000, 1800);
        } catch (err) {
            this.log(`⚠️ [Narto] Không tải được trang chủ vi-VN: ${err.message}`);
        }

        // 2. Xoay vòng tìm kiếm từ khóa tiếng Việt
        const shuffledQueries = [...SEARCH_QUERIES].sort(() => 0.5 - Math.random()).slice(0, sampleCount);
        this.log(`🔍 [Narto] Quét ${shuffledQueries.length} từ khóa tiếng Việt...`);

        for (const query of shuffledQueries) {
            if (this.isStopped) break;
            try {
                const res = await axios.get(
                    `https://narto-drama.com/search?q=${encodeURIComponent(query)}&limit=50&lang=vi-VN`,
                    {
                        headers: this.getStealthHeaders({ isJson: true, withNartoCookie: true }),
                        timeout: 12000
                    }
                );

                if (res.data && Array.isArray(res.data.items)) {
                    for (const item of res.data.items) {
                        if (!item || !item.title) continue;
                        if (!isStrictVietnameseTitle(item.title)) continue;
                        const rawSlug = String(item.url || '')
                            .split('?')[0]
                            .replace(/^https?:\/\/[^/]+/i, '')
                            .replace('/detail/watch/', '')
                            .replace(/\/$/, '') || String(item.id || '');
                        if (!rawSlug || SPAM_SLUG_REGEX.test(rawSlug)) continue;
                        if (!dramaMap.has(rawSlug)) {
                            dramaMap.set(rawSlug, {
                                id: item.id || '',
                                slug: rawSlug,
                                url: `/detail/watch/${rawSlug}`,
                                title: cleanDramaTitle(item.title),
                                description: decodeHtmlEntities(item.description || ''),
                                poster_url: item.poster_url || '',
                                tags: Array.isArray(item.tags) ? item.tags : []
                            });
                        }
                    }
                }
                this.consecutiveBlocks = 0;
                await this.sleep(1500, 2600);
            } catch (err) {
                const status = err.response ? err.response.status : 0;
                if (status === 429 || status === 403) {
                    this.consecutiveBlocks++;
                    this.log(`🛡️ [Narto] Giới hạn HTTP ${status}, tạm nghỉ 35s...`);
                    await this.sleep(30000, 42000);
                    if (this.consecutiveBlocks >= 2) {
                        this.log('⚠️ [Narto] Chạm ngưỡng bảo vệ chống chặn, dừng quét tìm kiếm.');
                        break;
                    }
                } else {
                    await this.sleep(1500, 2500);
                }
            }
        }

        const list = Array.from(dramaMap.values());
        this.log(`✨ [Narto] Thu thập ${list.length} ứng viên tiềm năng.`);
        return list;
    }

    async crawlNartoDramaDetail(item) {
        if (!item) return null;
        const rawSlug = String(item.slug || item.url || '')
            .split('?')[0]
            .replace(/^https?:\/\/[^/]+/i, '')
            .replace('/detail/watch/', '')
            .replace(/\/$/, '') || String(item.id || '');
        if (!rawSlug || SPAM_SLUG_REGEX.test(rawSlug)) return null;

        const watchUrl = `https://narto-drama.com/detail/watch/${encodeURIComponent(rawSlug)}/1?lang=vi-VN`;
        try {
            const res = await axios.get(watchUrl, {
                headers: this.getStealthHeaders({ isJson: false, withNartoCookie: true }),
                timeout: 15000
            });
            const html = String(res.data || '');
            const epMatch = html.match(/episodeItemsRaw\s*=\s*(\[[\s\S]*?\]);/);
            if (!epMatch) return null;

            let rawEpisodes;
            try {
                rawEpisodes = JSON.parse(epMatch[1]);
            } catch (_) {
                return null;
            }
            if (!Array.isArray(rawEpisodes) || rawEpisodes.length === 0) return null;

            // Tiêu đề & kiểm tra tiếng Việt nghiêm ngặt (chặn triệt để FR/ES/PT/EN/Doublé/DUBBED)
            const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
            const pageTitle = h1Match ? cleanDramaTitle(h1Match[1].replace(/<[^>]+>/g, '')) : '';
            const title = cleanDramaTitle(item.title || pageTitle);
            if (!isStrictVietnameseTitle(title)) return null;

            // Poster cover hợp lệ (bắt buộc xác minh HTTP 200 image/* để không bao giờ lọt poster 404)
            const ogImgMatch = html.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i)
                || html.match(/content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
            const cover = await this.resolveWorkingCover([
                item.poster_url,
                ogImgMatch && ogImgMatch[1],
                rawEpisodes[0]?.thumb_url
            ]);
            if (!cover) return null;

            // ID số từ search item hoặc từ poster /poster/<id>.jpg
            const posterIdMatch = cover.match(/\/poster\/(\d+)\./);
            const numericId = item.id || (posterIdMatch ? posterIdMatch[1] : '');
            const cleanSlug = rawSlug.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/--+/g, '-');
            const safeId = toSafeId(`narto_${numericId || cleanSlug}`);
            if (!safeId) return null;

            // Parse toàn bộ danh sách tập + unwrap /e/m/ và /e/s/ (CHỈ CHẤP NHẬN CDN VĨNH VIỄN)
            const episodes = [];
            let vttCount = 0;
            for (let i = 0; i < rawEpisodes.length; i++) {
                const ep = rawEpisodes[i];
                if (!ep) continue;
                const epNo = Number(ep.number) || (i + 1);
                const streamUrl = pickBestNartoStreamUrl(ep);
                if (!streamUrl) continue; // Loại ngay nếu URL hết hạn hoặc không nằm trên permanent CDN
                const subUrl = pickVietnameseSubtitleUrl(ep);
                if (subUrl) vttCount++;
                const row = {
                    no: epNo,
                    id: `${safeId}_${epNo}`,
                    url: streamUrl,
                    duration: Number(ep.duration) || 90
                };
                if (subUrl) row.subtitleUrl = subUrl;
                episodes.push(row);
            }

            // Yêu cầu >= 80% số tập có URL permanent CDN sạch
            if (episodes.length === 0 || (episodes.length / rawEpisodes.length) < 0.8) {
                return null;
            }

            const ep1Url = episodes[0].url;
            const lastEpUrl = episodes[episodes.length - 1].url;

            // Xác định subMode theo CỔNG NGHIÊM NGẶT 100% Vietsub/Lồng tiếng
            let subMode = null;
            let verifiedVttCount = 0;

            if (isDubbedVietnameseTitle(title)) {
                subMode = 'dub_vi';
            } else if (isStardustViHardsub(ep1Url)) {
                subMode = 'hardsub_vi';
            } else {
                const vttRatio = vttCount / episodes.length;
                const ep1SubUrl = episodes[0].subtitleUrl || '';
                if (vttRatio >= 0.8 && ep1SubUrl) {
                    const subOk = await this.verifyVietnameseSubtitleLive(ep1SubUrl);
                    if (subOk) {
                        subMode = 'vtt_native';
                        verifiedVttCount = vttCount;
                    }
                }
            }

            // Không vượt qua cổng dub_vi / hardsub_vi / vtt_native -> TỪ CHỐI NGAY
            if (!subMode) return null;

            // Xác minh luồng video thực tế: Tập 1 (kèm kiểm tra segment đầu) + Tập cuối
            const ep1Playable = await this.verifyPlayable(ep1Url, { checkSegment: true });
            if (!ep1Playable) return null;

            if (episodes.length > 1) {
                const lastPlayable = await this.verifyPlayable(lastEpUrl, { checkSegment: false });
                if (!lastPlayable) return null;
            }

            // Mô tả
            let intro = decodeHtmlEntities(item.description || '');
            if (!intro) {
                const descMatch = html.match(/property=["']og:description["'][^>]*content=["']([^"']+)["']/i)
                    || html.match(/name=["']description["'][^>]*content=["']([^"']+)["']/i);
                intro = descMatch ? decodeHtmlEntities(descMatch[1]) : `${title} - Phim ngắn đặc sắc trọn bộ.`;
            }

            const rawTags = Array.isArray(item.tags) && item.tags.length > 0
                ? item.tags.map(t => cleanDramaTitle(t)).filter(Boolean)
                : ['Phim Ngắn Hot', 'Kịch Tính'];
            if (subMode === 'dub_vi') rawTags.unshift('Lồng Tiếng');
            if (/thuyết\s*minh/i.test(title)) rawTags.unshift('Thuyết Minh');
            if (subMode === 'vtt_native' || subMode === 'hardsub_vi') rawTags.push('Vietsub');
            const uniqueTags = [...new Set(rawTags)];

            return {
                meta: {
                    id: safeId,
                    slug: cleanSlug,
                    title,
                    originalTitle: title,
                    cover,
                    intro,
                    genre: subMode === 'dub_vi' ? 'Lồng Tiếng' : (uniqueTags.slice(0, 2).join(' · ') || 'Phim Ngắn'),
                    labels: uniqueTags.slice(0, 3),
                    tags: uniqueTags,
                    totalEpisodes: episodes.length,
                    episodesCount: episodes.length,
                    finished: true,
                    ep1Url,
                    stats: buildDramaStats(safeId),
                    source: 'narto',
                    subMode,
                    isDubbed: subMode === 'dub_vi',
                    hasDub: subMode === 'dub_vi',
                    hasSub: subMode === 'hardsub_vi' || subMode === 'vtt_native',
                    hasEmbeddedSub: subMode === 'hardsub_vi',
                    verifiedVttCount,
                    playableVerified: true
                },
                episodes
            };
        } catch (err) {
            const status = err.response ? err.response.status : 0;
            if (status === 429 || status === 403) {
                this.log(`⚠️ [Narto] HTTP ${status} khi kiểm tra "${rawSlug}", tạm nghỉ 25s...`);
                await this.sleep(20000, 30000);
            }
            return null;
        }
    }

    // =========================================================================
    // HEALTH PRUNER ĐỊNH KỲ: QUÉT LẠI EP 1 & TỰ ĐỘNG CÁCH LY SAU 2 LẦN LỖI LIÊN TIẾP
    // =========================================================================

    async pruneDeadDramas({ batchSize = 40, concurrency = 4, dryRun = false } = {}) {
        const indexData = await this.loadIndexStore();
        const catalog = indexData.catalog || [];
        if (catalog.length === 0) {
            this.log('🧹 [HealthPruner] Kho index đang trống, bỏ qua bước kiểm tra sức khỏe.');
            return { checked: 0, failed: 0, quarantined: 0, cursor: 0 };
        }

        const prevStatus = await readJsonSafe(STATUS_PATH, null);
        let cursor = Number(prevStatus?.pruneStats?.cursor) || 0;
        if (cursor >= catalog.length || cursor < 0) cursor = 0;

        const actualBatch = Math.min(Math.max(1, batchSize), catalog.length);
        const sliceIndices = [];
        for (let i = 0; i < actualBatch; i++) {
            sliceIndices.push((cursor + i) % catalog.length);
        }
        const nextCursor = (cursor + actualBatch) % catalog.length;

        this.log(`🩺 [HealthPruner] Bắt đầu kiểm tra ${sliceIndices.length}/${catalog.length} phim (cursor=${cursor})...`);

        const toQuarantineIds = new Set();
        const quarantineRecords = [];
        let checked = 0;
        let failed = 0;

        // Chạy theo đợt nhỏ với concurrency thấp để không gây tải mạng
        for (let offset = 0; offset < sliceIndices.length; offset += concurrency) {
            if (this.isStopped) break;
            const chunk = sliceIndices.slice(offset, offset + concurrency);
            await Promise.all(chunk.map(async (idx) => {
                const drama = catalog[idx];
                if (!drama || !drama.id) return;
                checked++;

                let ep1Url = unwrapNartoMediaUrl(drama.ep1Url || '');
                if (!ep1Url) {
                    const epFile = await readJsonSafe(path.join(EPISODES_DIR, `${toSafeId(drama.id)}.json`), null);
                    ep1Url = unwrapNartoMediaUrl(epFile?.episodes?.[0]?.url || '');
                }

                const alive = ep1Url && !isExpiringOrBlockedUrl(ep1Url)
                    ? await this.verifyPlayable(ep1Url, { checkSegment: false, timeout: 9000 })
                    : false;

                if (alive) {
                    if (drama.healthFailCount) delete drama.healthFailCount;
                    if (ep1Url && ep1Url !== drama.ep1Url) drama.ep1Url = ep1Url;
                } else {
                    failed++;
                    drama.healthFailCount = (Number(drama.healthFailCount) || 0) + 1;
                    if (drama.healthFailCount >= 2) {
                        toQuarantineIds.add(String(drama.id));
                        quarantineRecords.push({
                            ...drama,
                            quarantinedAt: new Date().toISOString(),
                            quarantineReason: 'health_check_failed_2x'
                        });
                    }
                }
            }));
            await this.sleep(300, 600);
        }

        if (!dryRun && (failed > 0 || toQuarantineIds.size > 0)) {
            if (toQuarantineIds.size > 0) {
                const qStore = await readJsonSafe(QUARANTINE_PATH, { updatedAt: null, items: [] });
                const existingItems = Array.isArray(qStore.items) ? qStore.items : (Array.isArray(qStore) ? qStore : []);
                const qMap = new Map();
                for (const it of existingItems) {
                    if (it && it.id) qMap.set(String(it.id), it);
                }
                for (const rec of quarantineRecords) {
                    qMap.set(String(rec.id), rec);
                }
                const nextQuarantine = {
                    updatedAt: new Date().toISOString(),
                    count: qMap.size,
                    items: Array.from(qMap.values())
                };
                await writeJsonAtomic(QUARANTINE_PATH, nextQuarantine);

                indexData.catalog = indexData.catalog.filter(d => d && !toQuarantineIds.has(String(d.id)));
                if (Array.isArray(indexData.rankIds)) {
                    indexData.rankIds = indexData.rankIds.filter(id => !toQuarantineIds.has(String(id)));
                }
            }
            indexData.updatedAt = new Date().toISOString();
            indexData.timestamp = Date.now();
            await writeJsonAtomic(INDEX_PATH, indexData);
        }

        const pruneResult = {
            checked,
            failed,
            quarantined: toQuarantineIds.size,
            cursor: nextCursor,
            lastPrunedAt: new Date().toISOString()
        };
        this.status.pruneStats = pruneResult;
        this.log(`🩺 [HealthPruner] Hoàn tất: đã kiểm tra ${checked} | lỗi tạm ${failed} | cách ly (2 lần lỗi) ${toQuarantineIds.size}${dryRun ? ' [DRY-RUN]' : ''}.`);
        if (!dryRun) await this.persistStatus();
        return pruneResult;
    }

    // =========================================================================
    // VÒNG ĐỒNG BỘ MỚI ĐA NGUỒN (ASYNC AWAITABLE — DÙNG CHO WORKER ĐỘC LẬP)
    // =========================================================================

    async runSyncCycle(options = {}) {
        if (this.isRunning) {
            this.log('⚠️ Tiến trình cào phim đang hoạt động, bỏ qua kích hoạt trùng.');
            return { success: false, message: 'Đang chạy' };
        }

        const maxDramas = Math.min(Math.max(parseInt(options.maxDramas, 10) || 20, 1), 100);
        const source = ['all', 'vietshort', 'narto'].includes(options.source) ? options.source : 'all';
        const sampleCount = Math.min(Math.max(parseInt(options.sampleCount, 10) || 8, 1), 20);
        const dryRun = Boolean(options.dryRun);
        const runPrune = Boolean(options.prune);
        const pruneBatchSize = Math.min(Math.max(parseInt(options.pruneBatchSize, 10) || 40, 5), 150);

        this.isRunning = true;
        this.isStopped = false;
        this.consecutiveBlocks = 0;
        this.status.isRunning = true;
        this.status.source = source;
        this.status.lastRunTime = new Date().toISOString();
        this.status.lastError = null;
        this.status.totalFound = 0;
        this.status.totalScanned = 0;
        this.status.totalAdded = 0;
        this.status.totalPlayable = 0;
        this.status.rejectedCount = 0;
        this.status.addedBySource = { vietshort: 0, narto: 0 };
        this.status.currentDrama = null;

        if (!dryRun) await this.persistStatus();

        try {
            this.log(`🚀 [SyncCycle] Bắt đầu đồng bộ (source=${source}, max=${maxDramas}, prune=${runPrune}${dryRun ? ', DRY-RUN' : ''})...`);
            const indexData = await this.loadIndexStore();

            const existingIds = new Set(indexData.catalog.map(d => String(d.id)));
            const existingSlugs = new Set(indexData.catalog.map(d => String(d.slug || '').toLowerCase()));
            const existingTitles = new Set(indexData.catalog.map(d => cleanDramaTitle(d.title).toLowerCase()));

            // ---- NGUỒN VIETSHORT (chỉ chạy khi chỉ định --source=vietshort; sẽ tự động loại mọi luồng .ts mã hóa độc quyền không có #EXT-X-KEY) ----
            if (source === 'vietshort' && !this.isStopped && this.status.totalAdded < maxDramas) {
                const vsList = await this.discoverVietshortDramas({ includeSitemap: true });
                this.status.totalFound += vsList.length;

                for (const item of vsList) {
                    if (this.isStopped || this.status.totalAdded >= maxDramas) break;
                    const candidateId = item.seriesId ? toSafeId(`vietshort_${item.seriesId}`) : '';
                    const candidateSlug = String(item.slug || '').toLowerCase();
                    const candidateTitle = cleanDramaTitle(item.title || '').toLowerCase();

                    if (
                        (candidateId && existingIds.has(candidateId)) ||
                        (candidateSlug && existingSlugs.has(candidateSlug)) ||
                        (candidateTitle && existingTitles.has(candidateTitle))
                    ) {
                        continue;
                    }

                    this.status.totalScanned++;
                    this.status.currentDrama = item.title || item.slug;
                    if (!dryRun && this.status.totalScanned % 3 === 0) await this.persistStatus();

                    const result = await this.crawlVietshortDrama(item);
                    if (result && result.meta && result.episodes.length > 0) {
                        if (existingIds.has(result.meta.id) || existingSlugs.has(result.meta.slug)) {
                            continue;
                        }
                        if (!dryRun) {
                            await this.saveDramaSplitAtomic(indexData, result.meta, result.episodes);
                        }
                        existingIds.add(result.meta.id);
                        existingSlugs.add(result.meta.slug);
                        existingTitles.add(result.meta.title.toLowerCase());

                        this.status.totalPlayable++;
                        this.status.totalAdded++;
                        this.status.addedBySource.vietshort++;
                        this.log(`✅ [VietShort hardsub_vi] + "${result.meta.title}" (${result.episodes.length} tập)${dryRun ? ' [DRY-RUN]' : ''}`);
                        if (!dryRun) await this.persistStatus();
                    } else {
                        this.status.rejectedCount++;
                    }
                    await this.sleep(800, 1500);
                }
            }

            // ---- NGUỒN 2: NARTO-DRAMA.COM (CHỈ CDN VĨNH VIỄN + DUB/HARDSUB/VTT_NATIVE) ----
            if ((source === 'all' || source === 'narto') && !this.isStopped && this.status.totalAdded < maxDramas) {
                const nartoList = await this.discoverNartoDramas(sampleCount);
                this.status.totalFound += nartoList.length;

                let nartoBatch = 0;
                for (const item of nartoList) {
                    if (this.isStopped || this.status.totalAdded >= maxDramas) break;
                    const candidateId = item.id ? toSafeId(`narto_${item.id}`) : '';
                    const candidateSlug = String(item.slug || '').toLowerCase();
                    const candidateTitle = cleanDramaTitle(item.title || '').toLowerCase();

                    if (
                        (candidateId && existingIds.has(candidateId)) ||
                        (candidateSlug && existingSlugs.has(candidateSlug)) ||
                        (candidateTitle && existingTitles.has(candidateTitle))
                    ) {
                        continue;
                    }

                    this.status.totalScanned++;
                    this.status.currentDrama = item.title || item.slug;
                    if (!dryRun && this.status.totalScanned % 5 === 0) await this.persistStatus();

                    const result = await this.crawlNartoDramaDetail(item);
                    if (result && result.meta && result.episodes.length > 0) {
                        if (existingIds.has(result.meta.id) || existingSlugs.has(result.meta.slug)) {
                            continue;
                        }
                        if (!dryRun) {
                            await this.saveDramaSplitAtomic(indexData, result.meta, result.episodes);
                        }
                        existingIds.add(result.meta.id);
                        existingSlugs.add(result.meta.slug);
                        existingTitles.add(result.meta.title.toLowerCase());

                        this.status.totalPlayable++;
                        this.status.totalAdded++;
                        this.status.addedBySource.narto++;
                        nartoBatch++;
                        this.log(`✅ [Narto ${result.meta.subMode}] + "${result.meta.title}" (${result.episodes.length} tập)${dryRun ? ' [DRY-RUN]' : ''}`);
                        if (!dryRun) await this.persistStatus();

                        if (nartoBatch > 0 && nartoBatch % 5 === 0) {
                            await this.sleep(8000, 12000);
                        } else {
                            await this.sleep(1500, 2800);
                        }
                    } else {
                        this.status.rejectedCount++;
                        await this.sleep(1200, 2200);
                    }
                }
            }

            // ---- HEALTH PRUNER (NẾU ĐƯỢC YÊU CẦU) ----
            if (runPrune && !this.isStopped) {
                await this.pruneDeadDramas({ batchSize: pruneBatchSize, dryRun });
            }

            this.log(`🎉 [HOÀN TẤT] Thêm mới: ${this.status.totalAdded} (VietShort: ${this.status.addedBySource.vietshort}, Narto: ${this.status.addedBySource.narto}) | Loại: ${this.status.rejectedCount}`);
            return {
                success: true,
                totalAdded: this.status.totalAdded,
                addedBySource: { ...this.status.addedBySource },
                totalScanned: this.status.totalScanned,
                rejectedCount: this.status.rejectedCount,
                pruneStats: { ...this.status.pruneStats }
            };
        } catch (err) {
            this.status.lastError = err.message;
            this.log(`❌ Lỗi trong phiên đồng bộ: ${err.message}`);
            return { success: false, message: err.message };
        } finally {
            this.isRunning = false;
            this.status.isRunning = false;
            this.status.currentDrama = null;
            this.status.lastCompletedTime = new Date().toISOString();
            if (!dryRun) await this.persistStatus();
        }
    }

    /**
     * Tương thích ngược nếu caller gọi fire-and-forget.
     */
    async startAutoCrawl(options = {}) {
        if (this.isRunning) {
            return { success: false, message: 'Đang chạy' };
        }
        setImmediate(() => {
            this.runSyncCycle(options).catch(err => {
                this.log(`❌ Lỗi startAutoCrawl: ${err.message}`);
            });
        });
        return { success: true, message: 'Đã khởi động tiến trình đồng bộ phim ngắn' };
    }

    startSchedule(intervalHours = 3, options = {}) {
        if (this.timer) clearInterval(this.timer);
        const intervalMs = Math.max(15 * 60 * 1000, Math.round(intervalHours * 3600 * 1000));
        this.log(`⏰ Thiết lập lịch đồng bộ định kỳ mỗi ${intervalHours} giờ.`);
        this.timer = setInterval(() => {
            this.runSyncCycle({ maxDramas: 20, prune: true, ...options }).catch(() => {});
        }, intervalMs);
    }
}

const crawlerInstance = new PhimNganAutoCrawler();
crawlerInstance.PhimNganAutoCrawler = PhimNganAutoCrawler;
crawlerInstance.readPersistedStatus = PhimNganAutoCrawler.readPersistedStatus;
crawlerInstance.unwrapNartoMediaUrl = unwrapNartoMediaUrl;
crawlerInstance.isStrictVietnameseTitle = isStrictVietnameseTitle;
crawlerInstance.isExpiringOrBlockedUrl = isExpiringOrBlockedUrl;
crawlerInstance.isPermanentNartoCdn = isPermanentNartoCdn;
crawlerInstance.isValidMediaSegmentHeader = isValidMediaSegmentHeader;
crawlerInstance.stripVietshortBranding = stripVietshortBranding;
crawlerInstance.PATHS = { INDEX_PATH, EPISODES_DIR, QUARANTINE_PATH, STATUS_PATH, LOCK_PATH };

module.exports = crawlerInstance;

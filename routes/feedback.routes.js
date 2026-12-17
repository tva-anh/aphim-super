/**
 * =========================================================================
 * APHIM SUPER — FEEDBACK & BÁO LỖI PHIM API ROUTE
 * =========================================================================
 * POST /api/feedback  — Nhận dữ liệu từ form báo lỗi / liên hệ
 * GET  /api/feedbacks — Xem danh sách feedback (debug)
 * GET  /api/test-sheet — Test kết nối Google Sheet
 */

const express = require('express');
const router  = express.Router();
const fs      = require('fs');
const path    = require('path');

// Đường dẫn lưu backup local (chia tách Web & Smart TV)
const DATA_DIR     = path.join(__dirname, '..', 'data');
const DATA_FILE    = path.join(DATA_DIR, 'feedbacks.json');
const TV_DATA_FILE = path.join(DATA_DIR, 'tv_feedbacks.json');
const TV_SHEET_TAB_NAME = 'Báo lỗi TV';

function isTvFeedbackPayload(body) {
  if (!body || typeof body !== 'object') return false;
  const plat = String(body.platform || '').trim().toLowerCase();
  const sheet = String(body.sheetName || body.targetSheet || '').trim().toLowerCase();
  const type = String(body.type || '').trim().toLowerCase();
  return (
    plat === 'smart-tv' ||
    plat === 'tv' ||
    sheet === 'báo lỗi tv' ||
    sheet === 'bao loi tv' ||
    type.startsWith('tv_') ||
    type === 'smart_tv'
  );
}

/** Đảm bảo thư mục data tồn tại */
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/** Đọc danh sách feedback */
function readFeedbacks(filePath = DATA_FILE) {
  ensureDataDir();
  try {
    if (!fs.existsSync(filePath)) return [];
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return [];
  }
}

/** Ghi thêm 1 feedback vào file (bất đồng bộ, giới hạn tối đa 500 bản ghi gần nhất) */
function saveFeedback(data, isTv = false) {
  const targetFile = isTv ? TV_DATA_FILE : DATA_FILE;
  const list = readFeedbacks(targetFile);
  list.unshift(data);
  const trimmed = list.slice(0, 500);
  fs.promises.writeFile(targetFile, JSON.stringify(trimmed, null, 2), 'utf-8').catch((err) => {
    console.warn('[Feedback] Lưu backup lỗi:', err.message);
  });
}

/**
 * Gửi dữ liệu tới Google Apps Script Webhook.
 * Hỗ trợ chia luồng riêng Trang tính số 2 ("Báo lỗi TV") cho Smart TV.
 * Thử POST trước, nếu lỗi thì fallback GET.
 */
async function sendToGoogleSheet(data) {
  const isTv = isTvFeedbackPayload(data);
  const WEBHOOK_URL = isTv
    ? (process.env.GOOGLE_SHEET_TV_WEBAPP_URL || process.env.GOOGLE_SHEET_WEBAPP_URL)
    : process.env.GOOGLE_SHEET_WEBAPP_URL;

  if (!WEBHOOK_URL) {
    console.warn('[Feedback] ⚠️  GOOGLE_SHEET_WEBAPP_URL chưa được đặt trong .env');
    return { sent: false, reason: 'No WEBHOOK_URL' };
  }

  const outbound = isTv
    ? {
        ...data,
        platform: 'smart-tv',
        sheetName: data.sheetName || TV_SHEET_TAB_NAME,
        targetSheet: data.targetSheet || TV_SHEET_TAB_NAME
      }
    : data;

  // --- Thử POST ---
  try {
    const res = await fetch(WEBHOOK_URL, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(outbound),
      signal:  AbortSignal.timeout(12000),
      redirect: 'follow',
    });
    const text = await res.text();
    console.log(`[Feedback${isTv ? ':TV' : ''}] POST response:`, res.status, text.substring(0, 200));

    // Nếu trả về HTML nghĩa là bị redirect đăng nhập → thử GET
    if (text.trim().startsWith('<')) {
      throw new Error('Google trả về HTML (bị redirect), thử GET...');
    }
    return { sent: true, method: 'POST', status: res.status, body: text, sheetName: outbound.sheetName || 'Trang tính1' };
  } catch (postErr) {
    console.warn(`[Feedback${isTv ? ':TV' : ''}] POST failed:`, postErr.message);
  }

  // --- Fallback GET ---
  try {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(outbound)) {
      if (v !== null && v !== undefined && typeof v !== 'object') params.set(k, String(v));
    }
    const getUrl = `${WEBHOOK_URL}?${params.toString()}`;
    const res    = await fetch(getUrl, {
      signal:  AbortSignal.timeout(12000),
      redirect: 'follow',
    });
    const text = await res.text();
    console.log(`[Feedback${isTv ? ':TV' : ''}] GET response:`, res.status, text.substring(0, 200));
    return { sent: true, method: 'GET', status: res.status, body: text, sheetName: outbound.sheetName || 'Trang tính1' };
  } catch (getErr) {
    console.error(`[Feedback${isTv ? ':TV' : ''}] GET cũng thất bại:`, getErr.message);
    return { sent: false, reason: getErr.message };
  }
}

// ==========================================
// POST /api/feedback
// ==========================================
router.post('/', (req, res) => {
  try {
    const body = req.body || {};
    const isTv = isTvFeedbackPayload(body);
    console.log(`[Feedback${isTv ? ':TV' : ''}] Nhận dữ liệu:`, body);

    const record = {
      ...body,
      ...(isTv
        ? {
            platform: 'smart-tv',
            sheetName: body.sheetName || TV_SHEET_TAB_NAME,
            targetSheet: body.targetSheet || TV_SHEET_TAB_NAME
          }
        : {}),
      createdAt: new Date().toISOString()
    };
    saveFeedback(record, isTv);

    // Gửi lên Google Sheet bất đồng bộ (không bắt client phải chờ)
    sendToGoogleSheet(record).then(result => {
      console.log(`[Feedback${isTv ? ':TV' : ''}] Kết quả Google Sheet:`, result);
    }).catch(err => {
      console.warn(`[Feedback${isTv ? ':TV' : ''}] Lỗi gửi Sheet nền:`, err.message);
    });

    return res.json({
      success: true,
      sheetName: isTv ? (record.sheetName || TV_SHEET_TAB_NAME) : 'Trang tính1',
      message: 'Đã ghi nhận phản hồi!',
    });
  } catch (err) {
    console.error('[Feedback] Lỗi server:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// GET /api/feedback/list  — xem danh sách (debug)
// ==========================================
router.get('/list', (req, res) => {
  const isTv = String(req.query.platform || '').toLowerCase() === 'tv';
  const list = readFeedbacks(isTv ? TV_DATA_FILE : DATA_FILE);
  res.json({ success: true, platform: isTv ? 'smart-tv' : 'web', count: list.length, data: list });
});

// ==========================================
// GET /api/feedback/test-sheet — kiểm tra kết nối
// ==========================================
router.get('/test-sheet', async (req, res) => {
  const WEBHOOK_URL = process.env.GOOGLE_SHEET_WEBAPP_URL;
  if (!WEBHOOK_URL) {
    return res.json({ success: false, error: 'GOOGLE_SHEET_WEBAPP_URL chưa đặt trong .env' });
  }

  try {
    const r    = await fetch(WEBHOOK_URL, { signal: AbortSignal.timeout(10000) });
    const text = await r.text();
    const isOk = !text.trim().startsWith('<'); // HTML = lỗi redirect
    return res.json({
      success: isOk,
      status:  r.status,
      message: isOk ? text.substring(0, 300) : 'Google trả HTML → script chưa public "Anyone"',
      url:     WEBHOOK_URL,
    });
  } catch (e) {
    return res.json({ success: false, error: e.message });
  }
});

router.sendToGoogleSheet = sendToGoogleSheet;
router.saveFeedback = saveFeedback;
router.TV_SHEET_TAB_NAME = TV_SHEET_TAB_NAME;

module.exports = router;

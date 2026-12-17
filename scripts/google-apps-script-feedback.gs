/**
 * ============================================================================
 * APHIM SUPER — GOOGLE APPS SCRIPT WEBHOOK (WEB + SMART TV 2-TAB ROUTER)
 * ============================================================================
 * Hướng dẫn cập nhật (30 giây):
 *  1. Mở Google Sheet:
 *     https://docs.google.com/spreadsheets/d/1zyCyBZLK0XyMEQ6MM43oWloEmmdq6fVu-mig2XyiLYA/edit
 *  2. Chọn menu: Tiện ích mở rộng (Extensions) -> Apps Script
 *  3. Dán toàn bộ đoạn mã này thay thế nội dung cũ -> Lưu (Ctrl + S)
 *  4. (Tùy chọn) Chọn hàm `setupTvSheet` ở thanh trên -> bấm Chạy (Run) để tạo sẵn
 *     ngay trang tính thứ 2 mang tên "Báo lỗi TV" định dạng đẹp như Trang tính1.
 *     (Nếu bỏ qua bước 4, trang tính "Báo lỗi TV" vẫn tự động được tạo ngay khi có
 *      báo lỗi TV đầu tiên gửi lên!)
 *  5. Bấm Triển khai (Deploy) -> Quản lý các bản triển khai (Manage deployments)
 *     -> Bấm biểu tượng cây bút (Chỉnh sửa) ở bản Web App hiện tại
 *     -> Phiên bản (Version): chọn "Phiên bản mới" (New version) -> Triển khai (Deploy).
 *     (Giữ nguyên URL cũ trong .env, KHÔNG cần đổi GOOGLE_SHEET_WEBAPP_URL!)
 * ============================================================================
 */

var WEB_SHEET_NAME = 'Trang tính1';
var TV_SHEET_NAME = 'Báo lỗi TV';

/**
 * Chạy thủ công 1 lần từ Apps Script Editor để tạo & định dạng sẵn trang tính số 2 "Báo lỗi TV"
 */
function setupTvSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureTvSheet_(ss);
  Logger.log('Đã sẵn sàng trang tính: ' + sheet.getName());
}

/**
 * Nhận POST JSON từ backend APhim (Web + Smart TV)
 */
function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var data = JSON.parse(raw);
    return handleFeedbackPayload_(data);
  } catch (err) {
    return jsonOutput_({
      success: false,
      error: String(err && err.message ? err.message : err)
    });
  }
}

/**
 * Nhận GET fallback hoặc kiểm tra kết nối (/api/feedback/test-sheet)
 */
function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    // Nếu chỉ ping test-sheet không có payload -> trả trạng thái OK, không ghi dòng rác
    if (!params.type && !params.issueType && !params.description && !params.movieName) {
      return jsonOutput_({
        success: true,
        status: 'ready',
        sheets: [WEB_SHEET_NAME, TV_SHEET_NAME],
        timestamp: formatVnTimestamp_(new Date())
      });
    }
    return handleFeedbackPayload_(params);
  } catch (err) {
    return jsonOutput_({
      success: false,
      error: String(err && err.message ? err.message : err)
    });
  }
}

/**
 * Định tuyến dữ liệu:
 * - Smart TV (platform='smart-tv' hoặc sheetName='Báo lỗi TV' hoặc type bắt đầu bằng 'tv_') -> Trang tính số 2 ("Báo lỗi TV")
 * - Website chính (report_movie / contact) -> Trang tính số 1 ("Trang tính1")
 */
function handleFeedbackPayload_(data) {
  var payload = data || {};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    var isTv = isSmartTvPayload_(payload);
    if (isTv) {
      var tvSheet = ensureTvSheet_(ss);
      appendTvRow_(tvSheet, payload);
      return jsonOutput_({
        success: true,
        sheet: tvSheet.getName(),
        platform: 'smart-tv'
      });
    } else {
      var webSheet = ss.getSheetByName(WEB_SHEET_NAME) || ss.getSheets()[0];
      appendWebRow_(webSheet, payload);
      return jsonOutput_({
        success: true,
        sheet: webSheet.getName(),
        platform: 'web'
      });
    }
  } finally {
    lock.releaseLock();
  }
}

function isSmartTvPayload_(p) {
  var platform = String(p.platform || '').toLowerCase().trim();
  var target = String(p.sheetName || p.targetSheet || '').toLowerCase().trim();
  var type = String(p.type || '').toLowerCase().trim();
  return (
    platform === 'smart-tv' ||
    platform === 'tv' ||
    target === 'báo lỗi tv' ||
    target === 'bao loi tv' ||
    type.indexOf('tv_') === 0 ||
    type === 'smart_tv'
  );
}

/**
 * Tự động tạo & định dạng trang tính số 2 "Báo lỗi TV" giống phong cách chuyên nghiệp của Trang tính1
 */
function ensureTvSheet_(ss) {
  var sheet = ss.getSheetByName(TV_SHEET_NAME);
  if (!sheet) {
    // Chèn làm trang tính số 2 (index 1, ngay bên phải Trang tính1)
    var insertIndex = Math.min(1, ss.getSheets().length);
    sheet = ss.insertSheet(TV_SHEET_NAME, insertIndex);
  }

  var headers = [
    'Thời Gian',
    'Phân Loại',
    'Người Gửi / User',
    'Email / Mã TV',
    'Thiết Bị & Phiên Bản',
    'Tên Phim / Mục',
    'Chủ Đề / Loại Lỗi',
    'Mô Tả Chi Tiết',
    'Trạng Thái'
  ];

  // Chỉ khởi tạo tiêu đề nếu dòng 1 đang trống
  var firstCell = String(sheet.getRange(1, 1).getValue() || '').trim();
  if (!firstCell) {
    var headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange
      .setBackground('#2D5A4B')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold')
      .setFontSize(10)
      .setVerticalAlignment('middle')
      .setHorizontalAlignment('left');
    sheet.setRowHeight(1, 34);
    sheet.setFrozenRows(1);

    // Đặt độ rộng cột tối ưu cho màn hình quản trị
    var widths = [155, 135, 160, 210, 200, 220, 260, 320, 135];
    for (var i = 0; i < widths.length; i++) {
      sheet.setColumnWidth(i + 1, widths[i]);
    }

    // Tạo bộ lọc (Filter) giống Trang tính1
    if (!sheet.getFilter()) {
      sheet.getRange(1, 1, 1, headers.length).createFilter();
    }

    // Dropdown chuẩn cho cột Trạng Thái (Cột I)
    var statusRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(['Mới tiếp nhận', 'Đang xử lý', 'Đã khắc phục'], true)
      .setAllowInvalid(true)
      .build();
    sheet.getRange('I2:I1000').setDataValidation(statusRule);
  }

  return sheet;
}

/**
 * Ghi 1 dòng báo lỗi Smart TV vào Trang tính số 2 ("Báo lỗi TV")
 */
function appendTvRow_(sheet, p) {
  var nowStr = formatVnTimestamp_(new Date());
  var rawType = String(p.type || 'tv_report').toLowerCase().trim();
  var categoryLabel = '📺 Báo lỗi TV';
  if (rawType === 'tv_movie_error') categoryLabel = '🎬 Báo lỗi phim TV';
  else if (rawType === 'tv_feedback' || rawType === 'tv_contact') categoryLabel = '💬 Góp ý TV';

  var userName = String(p.userName || '').trim() || 'Khách Smart TV';
  var email = String(p.userEmail || '').trim();
  var tvId = String(p.tvId || '').trim().slice(0, 8).toUpperCase();
  var contactCol = email && tvId
    ? (email + ' | TV: ' + tvId)
    : (email || (tvId ? ('TV: ' + tvId) : 'Không có'));

  var deviceName = String(p.deviceName || 'Smart TV').trim();
  var appVer = String(p.appVersion || '').trim();
  var appBuild = p.appBuild ? ('B' + p.appBuild) : '';
  var webVer = String(p.webVersion || '').trim();
  var resolution = String(p.resolution || '').trim();
  var deviceParts = [deviceName];
  if (appVer) deviceParts.push('v' + appVer + (appBuild ? ' (' + appBuild + ')' : ''));
  if (webVer && webVer !== appVer) deviceParts.push('Web ' + webVer);
  if (resolution) deviceParts.push(resolution);
  var deviceCol = deviceParts.join(' • ');

  var movieName = String(p.movieName || '').trim();
  var episode = String(p.episode || '').trim();
  var targetCol = movieName
    ? (episode ? (movieName + ' (' + episode + ')') : movieName)
    : 'Toàn ứng dụng Smart TV';

  var issueType = String(p.issueType || 'Lỗi Smart TV').trim();
  var desc = String(p.description || '').trim() || 'Không có mô tả thêm';
  var ticketId = String(p.ticketId || '').trim();
  if (ticketId) {
    desc = '[' + ticketId + '] ' + desc;
  }

  var rowValues = [
    nowStr,
    categoryLabel,
    userName,
    contactCol,
    deviceCol,
    targetCol,
    issueType,
    desc,
    'Mới tiếp nhận'
  ];

  var nextRow = sheet.getLastRow() + 1;
  var rowRange = sheet.getRange(nextRow, 1, 1, rowValues.length);
  rowRange.setValues([rowValues]);
  rowRange.setVerticalAlignment('middle').setFontSize(10);
  sheet.setRowHeight(nextRow, 28);

  // Định dạng nhấn màu đồng bộ với Trang tính1
  sheet.getRange(nextRow, 2)
    .setBackground('#991B1B')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setHorizontalAlignment('center');

  sheet.getRange(nextRow, 3)
    .setBackground(userName === 'Khách Smart TV' ? '#DCFCE7' : '#DBEAFE')
    .setFontColor(userName === 'Khách Smart TV' ? '#166534' : '#1E40AF')
    .setFontWeight('bold');

  sheet.getRange(nextRow, 7)
    .setFontColor('#DC2626')
    .setFontWeight('bold');

  sheet.getRange(nextRow, 9)
    .setBackground('#FEF3C7')
    .setFontColor('#92400E')
    .setFontWeight('bold')
    .setHorizontalAlignment('center');
}

/**
 * Giữ nguyên 100% cấu trúc Trang tính1 cho Website chính
 */
function appendWebRow_(sheet, p) {
  var nowStr = formatVnTimestamp_(new Date());
  var isContact = String(p.type || '').toLowerCase() === 'contact';
  var categoryLabel = isContact ? '📩 Liên hệ' : '🎬 Báo lỗi phim';
  var userName = String(p.userName || '').trim() || 'Khách vãng lai';
  var userEmail = String(p.userEmail || '').trim() || 'Không có';

  var movieName = String(p.movieName || '').trim();
  var episode = String(p.episode || '').trim();
  var movieCol = movieName
    ? (episode ? (movieName + ' (' + episode + ')') : movieName)
    : (isContact ? 'Liên hệ chung' : 'Không rõ phim');

  var issueType = String(p.issueType || 'Vấn đề khác').trim();
  var description = String(p.description || '').trim();
  var currentUrl = String(p.currentUrl || '').trim();

  var rowValues = [
    nowStr,
    categoryLabel,
    userName,
    userEmail,
    movieCol,
    issueType,
    description,
    currentUrl
  ];

  sheet.appendRow(rowValues);
}

function formatVnTimestamp_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm:ss');
}

function jsonOutput_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

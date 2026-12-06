/**
 * lib/adminMediaStorage.js
 * Tối ưu ảnh tải lên từ Admin (đặc biệt ảnh PNG xóa phông nặng từ ChatGPT / Canva / Photoshop)
 * sang WebP siêu nhẹ giữ nguyên 100% kênh trong suốt (alpha channel) và đẩy lên Cloudflare R2.
 * Tự động dự phòng sang Supabase Storage nếu R2 chưa cấu hình.
 */
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const sharp = require('sharp');
const { supabaseAdmin } = require('./supabase');

const MAX_RAW_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB raw PNG/JPG/WebP cap
const DEFAULT_MAX_WIDTH = 760;
const DEFAULT_MAX_HEIGHT = 440;
const WEBP_QUALITY = 84;
const WEBP_ALPHA_QUALITY = 92;
const SUPA_MEDIA_BUCKET = 'site-media';

let _r2Client = null;
let _supaMediaBucketReady = false;

function getR2Config() {
    const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
    const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
    const bucket = (process.env.R2_BUCKET_NAME || 'aphim-cam').trim();
    const publicDomain = (process.env.R2_PUBLIC_DOMAIN || '').trim().replace(/\/+$/, '');
    if (!accountId || !accessKeyId || !secretAccessKey || !publicDomain) return null;
    return { accountId, accessKeyId, secretAccessKey, bucket, publicDomain };
}

function getR2Client(cfg) {
    if (_r2Client) return _r2Client;
    _r2Client = new S3Client({
        region: 'auto',
        endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
        credentials: {
            accessKeyId: cfg.accessKeyId,
            secretAccessKey: cfg.secretAccessKey
        }
    });
    return _r2Client;
}

function sanitizeKeySegment(val, fallback = 'card') {
    const clean = String(val || '').toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
    return clean || fallback;
}

async function optimizeAdminMediaBuffer(dataUrl, options = {}) {
    const match = String(dataUrl || '').trim().match(/^data:image\/(png|jpe?g|webp|gif|avif);base64,(.+)$/i);
    if (!match) {
        throw new Error('Định dạng ảnh không hợp lệ. Chỉ hỗ trợ PNG, WebP, JPG hoặc GIF.');
    }

    const rawBuf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (!rawBuf.length) {
        throw new Error('Dữ liệu ảnh trống.');
    }
    if (rawBuf.length > MAX_RAW_UPLOAD_BYTES) {
        throw new Error('Dung lượng ảnh gốc vượt quá giới hạn 20MB.');
    }

    const maxWidth = Math.min(1920, Math.max(240, parseInt(options.maxWidth, 10) || DEFAULT_MAX_WIDTH));
    const maxHeight = Math.min(1080, Math.max(160, parseInt(options.maxHeight, 10) || DEFAULT_MAX_HEIGHT));

    // Phát hiện ảnh có kênh trong suốt thực sự (alpha min < 250) để giữ nền xóa phông & cắt gọn viền thừa
    let hasTransparency = false;
    try {
        const meta = await sharp(rawBuf, { failOn: 'none', limitInputPixels: 80_000_000 }).metadata();
        if (meta && meta.hasAlpha) {
            const stats = await sharp(rawBuf, { failOn: 'none', limitInputPixels: 80_000_000 }).ensureAlpha().stats();
            const alphaChan = stats?.channels?.[3];
            if (alphaChan && typeof alphaChan.min === 'number' && alphaChan.min < 250) {
                hasTransparency = true;
            }
        }
    } catch (_) {}

    let pipeline = sharp(rawBuf, { failOn: 'none', limitInputPixels: 80_000_000 }).rotate();

    // Cắt gọn khoảng trắng trong suốt thừa quanh chủ thể để sticker hiển thị to và đẹp hơn trên thẻ
    if (hasTransparency && options.trimTransparent !== false) {
        try {
            const trimmedBuf = await sharp(rawBuf, { failOn: 'none', limitInputPixels: 80_000_000 })
                .rotate()
                .trim({ threshold: 8 })
                .toBuffer();
            if (trimmedBuf && trimmedBuf.length > 0) {
                pipeline = sharp(trimmedBuf, { failOn: 'none', limitInputPixels: 80_000_000 });
            }
        } catch (_) {
            // Giữ nguyên pipeline nếu ảnh không thể trim
        }
    }

    const { data: webpBuf, info } = await pipeline
        .resize(maxWidth, maxHeight, {
            fit: 'inside',
            withoutEnlargement: true
        })
        .webp({
            quality: WEBP_QUALITY,
            alphaQuality: WEBP_ALPHA_QUALITY,
            effort: 5
        })
        .toBuffer({ resolveWithObject: true });

    const originalBytes = rawBuf.length;
    const optimizedBytes = webpBuf.length;
    const savedPercent = originalBytes > 0
        ? Math.max(0, Math.round(((originalBytes - optimizedBytes) / originalBytes) * 1000) / 10)
        : 0;

    return {
        buffer: webpBuf,
        contentType: 'image/webp',
        ext: 'webp',
        originalBytes,
        optimizedBytes,
        savedPercent,
        hasTransparency,
        width: info?.width || 0,
        height: info?.height || 0
    };
}

async function uploadMediaToR2(folder, fileStem, buffer, contentType, ext) {
    const cfg = getR2Config();
    if (!cfg) return null;

    const client = getR2Client(cfg);
    const safeFolder = sanitizeKeySegment(folder, 'interests');
    const safeStem = sanitizeKeySegment(fileStem, 'card');
    const key = `${safeFolder}/${safeStem}.${ext}`;

    await client.send(new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable'
    }));

    return `${cfg.publicDomain}/${key}?v=${Date.now()}`;
}

async function uploadMediaToSupabase(folder, fileStem, buffer, contentType, ext) {
    if (!supabaseAdmin || !supabaseAdmin.storage) return null;

    if (!_supaMediaBucketReady) {
        try {
            const { data: buckets } = await supabaseAdmin.storage.listBuckets();
            const exists = Array.isArray(buckets) && buckets.some(b => b.name === SUPA_MEDIA_BUCKET);
            if (!exists) {
                await supabaseAdmin.storage.createBucket(SUPA_MEDIA_BUCKET, {
                    public: true,
                    fileSizeLimit: 5 * 1024 * 1024,
                    allowedMimeTypes: ['image/webp', 'image/png', 'image/jpeg', 'image/gif']
                });
            }
            _supaMediaBucketReady = true;
        } catch (err) {
            console.warn('[AdminMediaStorage] Supabase bucket init warning:', err.message);
        }
    }

    const safeFolder = sanitizeKeySegment(folder, 'interests');
    const safeStem = sanitizeKeySegment(fileStem, 'card');
    const filePath = `${safeFolder}/${safeStem}.${ext}`;

    const { error } = await supabaseAdmin.storage
        .from(SUPA_MEDIA_BUCKET)
        .upload(filePath, buffer, {
            upsert: true,
            contentType,
            cacheControl: '31536000'
        });
    if (error) throw error;

    const { data } = supabaseAdmin.storage.from(SUPA_MEDIA_BUCKET).getPublicUrl(filePath);
    if (!data || !data.publicUrl) return null;
    return `${data.publicUrl}?v=${Date.now()}`;
}

/**
 * Nén ảnh Base64 thành WebP siêu nhẹ (giữ nguyên xóa phông) và tải lên Cloudflare R2 (dự phòng Supabase Storage).
 */
async function uploadAdminInterestImage({ dataUrl, slotKey = 'card', trimTransparent = true, maxWidth = DEFAULT_MAX_WIDTH, maxHeight = DEFAULT_MAX_HEIGHT }) {
    const optimized = await optimizeAdminMediaBuffer(dataUrl, { trimTransparent, maxWidth, maxHeight });

    try {
        const r2Url = await uploadMediaToR2('interests', slotKey, optimized.buffer, optimized.contentType, optimized.ext);
        if (r2Url) {
            return {
                url: r2Url,
                provider: 'cloudflare-r2',
                ...optimized,
                buffer: undefined
            };
        }
    } catch (r2Err) {
        console.warn('[AdminMediaStorage] R2 upload failed, falling back to Supabase Storage:', r2Err.message);
    }

    try {
        const supaUrl = await uploadMediaToSupabase('interests', slotKey, optimized.buffer, optimized.contentType, optimized.ext);
        if (supaUrl) {
            return {
                url: supaUrl,
                provider: 'supabase-storage',
                ...optimized,
                buffer: undefined
            };
        }
    } catch (sErr) {
        console.warn('[AdminMediaStorage] Supabase Storage fallback failed:', sErr.message);
    }

    throw new Error('Không thể tải ảnh lên Cloudflare R2 hoặc Supabase Storage. Vui lòng kiểm tra cấu hình lưu trữ.');
}

module.exports = {
    optimizeAdminMediaBuffer,
    uploadAdminInterestImage
};

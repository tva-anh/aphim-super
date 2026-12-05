/**
 * lib/avatarStorage.js
 * Tối ưu ảnh đại diện (WebP 320x320, xóa EXIF) và đẩy lên Cloudflare R2 (10GB free, $0 egress).
 * Tự động dự phòng sang Supabase Storage bucket "avatars" nếu R2 chưa cấu hình.
 * Tuyệt đối tránh lưu chuỗi Base64 lớn trong PostgreSQL hoặc auth.users.user_metadata (JWT).
 */
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const sharp = require('sharp');
const { supabaseAdmin } = require('./supabase');

const MAX_AVATAR_RAW_BYTES = 6 * 1024 * 1024; // 6 MB input cap
const AVATAR_SIZE = 320;
const AVATAR_QUALITY = 82;
const SUPA_AVATAR_BUCKET = 'avatars';

let _r2Client = null;
let _supaBucketReady = false;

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

function isBase64ImageDataUrl(val) {
    return typeof val === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i.test(val.trim());
}

function sanitizeUserId(userId) {
    return String(userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'anon';
}

async function optimizeAvatarBuffer(dataUrl) {
    const match = String(dataUrl).trim().match(/^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/i);
    if (!match) throw new Error('Định dạng ảnh Base64 không hợp lệ');

    const rawBuf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (!rawBuf.length || rawBuf.length > MAX_AVATAR_RAW_BYTES) {
        throw new Error('Dung lượng ảnh vượt quá giới hạn cho phép');
    }

    // Re-encode bằng sharp → WebP 320x320, tự xoay theo EXIF rồi strip toàn bộ metadata EXIF
    const webpBuf = await sharp(rawBuf, { failOn: 'none', limitInputPixels: 40_000_000 })
        .rotate()
        .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'cover', position: 'centre', withoutEnlargement: true })
        .webp({ quality: AVATAR_QUALITY, effort: 4 })
        .toBuffer();

    return {
        buffer: webpBuf,
        contentType: 'image/webp',
        ext: 'webp'
    };
}

async function uploadToR2(safeUid, buffer, contentType, ext) {
    const cfg = getR2Config();
    if (!cfg) return null;

    const client = getR2Client(cfg);
    // Dùng 1 key cố định theo userId → đổi avatar sẽ ghi đè file cũ, không sinh rác lưu trữ
    const key = `avatars/${safeUid}.${ext}`;
    await client.send(new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable'
    }));

    return `${cfg.publicDomain}/${key}?v=${Date.now()}`;
}

async function uploadToSupabaseStorage(safeUid, buffer, contentType, ext) {
    if (!supabaseAdmin || !supabaseAdmin.storage) return null;

    if (!_supaBucketReady) {
        try {
            const { data: buckets } = await supabaseAdmin.storage.listBuckets();
            const exists = Array.isArray(buckets) && buckets.some(b => b.name === SUPA_AVATAR_BUCKET);
            if (!exists) {
                await supabaseAdmin.storage.createBucket(SUPA_AVATAR_BUCKET, {
                    public: true,
                    fileSizeLimit: 2 * 1024 * 1024,
                    allowedMimeTypes: ['image/webp', 'image/jpeg', 'image/png', 'image/gif']
                });
            }
            _supaBucketReady = true;
        } catch (err) {
            console.warn('[AvatarStorage] Supabase bucket init warning:', err.message);
        }
    }

    const filePath = `${safeUid}.${ext}`;
    const { error } = await supabaseAdmin.storage
        .from(SUPA_AVATAR_BUCKET)
        .upload(filePath, buffer, {
            upsert: true,
            contentType,
            cacheControl: '31536000'
        });
    if (error) throw error;

    const { data } = supabaseAdmin.storage.from(SUPA_AVATAR_BUCKET).getPublicUrl(filePath);
    if (!data || !data.publicUrl) return null;
    return `${data.publicUrl}?v=${Date.now()}`;
}

/**
 * Nếu đầu vào là data:image/...;base64,... → nén WebP và tải lên Cloudflare R2 (dự phòng Supabase Storage).
 * Trả về URL công khai CDN (hoặc trả nguyên giá trị đầu vào nếu đã là URL/path thường).
 */
async function uploadAvatarIfBase64(userId, avatarValue) {
    if (!isBase64ImageDataUrl(avatarValue)) {
        return { url: avatarValue, uploaded: false, provider: null, bytes: 0 };
    }

    const safeUid = sanitizeUserId(userId);
    const { buffer, contentType, ext } = await optimizeAvatarBuffer(avatarValue);

    try {
        const r2Url = await uploadToR2(safeUid, buffer, contentType, ext);
        if (r2Url) {
            return { url: r2Url, uploaded: true, provider: 'cloudflare-r2', bytes: buffer.length };
        }
    } catch (r2Err) {
        console.warn('[AvatarStorage] R2 upload failed, falling back to Supabase Storage:', r2Err.message);
    }

    try {
        const supaUrl = await uploadToSupabaseStorage(safeUid, buffer, contentType, ext);
        if (supaUrl) {
            return { url: supaUrl, uploaded: true, provider: 'supabase-storage', bytes: buffer.length };
        }
    } catch (sErr) {
        console.warn('[AvatarStorage] Supabase Storage fallback failed:', sErr.message);
    }

    return { url: avatarValue, uploaded: false, provider: null, bytes: buffer.length };
}

/**
 * Ghi đè null lên mọi key Base64 data:image trong user_metadata để Supabase Auth Admin API
 * thực sự xóa key cũ (vì updateUserById gộp/merge object chứ không xóa key bị omit) → JWT luôn gọn nhẹ.
 */
function stripBase64FromMetadata(metaObj) {
    if (!metaObj || typeof metaObj !== 'object') return {};
    const cleaned = { ...metaObj };
    for (const key of ['avatar', 'avatar_url', 'avatarUrl', 'profileCover', 'profile_cover']) {
        if (typeof cleaned[key] === 'string' && cleaned[key].trim().startsWith('data:image')) {
            cleaned[key] = null;
        }
    }
    return cleaned;
}

module.exports = {
    isBase64ImageDataUrl,
    uploadAvatarIfBase64,
    stripBase64FromMetadata
};

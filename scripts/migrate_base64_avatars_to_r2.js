/**
 * scripts/migrate_base64_avatars_to_r2.js
 * Di chuyển an toàn toàn bộ avatar Base64 cũ từ Supabase (profiles + auth.users) sang Cloudflare R2 (WebP 320x320).
 * Xác minh URL CDN trả HTTP 200 (image/webp) trước khi cập nhật DB để đảm bảo không bao giờ mất ảnh của user.
 */
require('dotenv').config();
const { supabaseAdmin } = require('../lib/supabase');
const { isBase64ImageDataUrl, uploadAvatarIfBase64, stripBase64FromMetadata } = require('../lib/avatarStorage');

async function verifyPublicImage(url) {
    const res = await fetch(url);
    const ct = res.headers.get('content-type') || '';
    const buf = Buffer.from(await res.arrayBuffer());
    return { ok: res.ok && ct.startsWith('image/') && buf.length > 100, status: res.status, ct, bytes: buf.length };
}

async function run() {
    // 1. Tải toàn bộ auth.users và profiles
    let allAuthUsers = [];
    let page = 1;
    while (true) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw error;
        const batch = data?.users || [];
        allAuthUsers = allAuthUsers.concat(batch);
        if (batch.length < 1000) break;
        page++;
    }
    const authById = new Map(allAuthUsers.map(u => [u.id, u]));

    const { data: profiles, error: pErr } = await supabaseAdmin.from('profiles').select('id, avatar_url, profile_cover');
    if (pErr) throw pErr;
    const profileById = new Map((profiles || []).map(p => [p.id, p]));

    const candidateIds = new Set();
    for (const p of (profiles || [])) {
        if (isBase64ImageDataUrl(p.avatar_url)) candidateIds.add(p.id);
    }
    for (const u of allAuthUsers) {
        const m = u.user_metadata || {};
        if (isBase64ImageDataUrl(m.avatar) || isBase64ImageDataUrl(m.avatar_url) || isBase64ImageDataUrl(m.avatarUrl)) {
            candidateIds.add(u.id);
        }
    }

    console.log(`[MigrateAvatars] Found ${candidateIds.size} user(s) with Base64 avatars.`);
    let migrated = 0;

    for (const uid of candidateIds) {
        const prof = profileById.get(uid);
        const authUser = authById.get(uid);
        const meta = (authUser && authUser.user_metadata) || {};

        const sourceDataUrl = [prof?.avatar_url, meta.avatar_url, meta.avatar, meta.avatarUrl]
            .find(v => isBase64ImageDataUrl(v));

        if (!sourceDataUrl) continue;

        const beforeProfileB = Buffer.byteLength(String(prof?.avatar_url || ''), 'utf8');
        const beforeMetaB = Buffer.byteLength(JSON.stringify(meta), 'utf8');

        const uploaded = await uploadAvatarIfBase64(uid, sourceDataUrl);
        if (!uploaded.uploaded || !uploaded.url) {
            throw new Error(`Upload failed for user ${uid.slice(0, 8)}`);
        }

        // Xác minh ảnh đã sống công khai trên CDN trước khi ghi đè DB
        const check = await verifyPublicImage(uploaded.url);
        if (!check.ok) {
            throw new Error(`CDN verify failed for ${uploaded.url}: status=${check.status}, ct=${check.ct}, bytes=${check.bytes}`);
        }

        // Cập nhật profiles.avatar_url
        if (prof) {
            const { error: upErr } = await supabaseAdmin
                .from('profiles')
                .update({ avatar_url: uploaded.url, updated_at: new Date().toISOString() })
                .eq('id', uid);
            if (upErr) throw upErr;
        }

        // Dọn sạch Base64 khỏi auth.users.user_metadata (dùng null để Supabase merge xóa hẳn key cũ)
        if (authUser) {
            const cleanMeta = stripBase64FromMetadata(meta);
            cleanMeta.avatar_url = uploaded.url;
            cleanMeta.avatar = null;
            const { error: mErr } = await supabaseAdmin.auth.admin.updateUserById(uid, {
                user_metadata: cleanMeta
            });
            if (mErr) throw mErr;

            const afterMetaB = Buffer.byteLength(JSON.stringify(cleanMeta), 'utf8');
            console.log(`  ✅ User ${uid.slice(0, 8)}... → ${uploaded.provider} (${check.bytes}B ${check.ct}, HTTP ${check.status})`);
            console.log(`     profiles.avatar_url: ${beforeProfileB}B → ${uploaded.url.length}B | user_metadata: ${beforeMetaB}B → ${afterMetaB}B`);
        }
        migrated++;
    }

    console.log(`[MigrateAvatars] Done. Migrated ${migrated}/${candidateIds.size} account(s).`);
}

run().catch(err => {
    console.error('[MigrateAvatars] ❌ Error:', err);
    process.exit(1);
});

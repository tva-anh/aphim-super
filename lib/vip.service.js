/**
 * lib/vip.service.js
 * Shared helper for granting or stacking VIP subscriptions safely.
 * Preserves privileged roles (admin/mod) and extends from the latest active expiry.
 */

const MIN_VIP_DAYS = 1;
const MAX_VIP_DAYS = 3650;
const DAY_MS = 86400000;

async function grantOrExtendVip(supabaseAdmin, {
    userId,
    plan = 'PREMIUM',
    days,
    paymentRef = '',
    preserveRoles = ['admin', 'mod'],
    currentRole = null,
    startedAtIso = null
} = {}) {
    try {
        if (!supabaseAdmin) {
            return { ok: false, error: new Error('Thiếu kết nối Supabase Admin.') };
        }

        const cleanUserId = String(userId || '').trim();
        if (!cleanUserId) {
            return { ok: false, error: new Error('Thiếu userId.') };
        }

        const parsedDays = Number(days);
        if (!Number.isFinite(parsedDays) || !Number.isInteger(parsedDays) || parsedDays < MIN_VIP_DAYS || parsedDays > MAX_VIP_DAYS) {
            return { ok: false, error: new Error(`Số ngày VIP không hợp lệ (${MIN_VIP_DAYS}-${MAX_VIP_DAYS}).`) };
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();

        // 1. Query latest active subscription row to stack duration cleanly
        const { data: existingSub, error: existingErr } = await supabaseAdmin
            .from('vip_subscriptions')
            .select('id, expires_at, plan, status')
            .eq('user_id', cleanUserId)
            .eq('status', 'active')
            .gt('expires_at', nowIso)
            .order('expires_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (existingErr) {
            return { ok: false, error: existingErr };
        }

        const previousExpiresAtIso = existingSub?.expires_at || null;
        const existingExpiryMs = previousExpiresAtIso ? Date.parse(previousExpiresAtIso) : 0;
        const baseMs = (Number.isFinite(existingExpiryMs) && existingExpiryMs > nowMs) ? existingExpiryMs : nowMs;
        const expiresAt = new Date(baseMs + parsedDays * DAY_MS);
        const expiresAtIso = expiresAt.toISOString();

        const normalizedPlan = String(plan || 'PREMIUM').trim().toUpperCase() || 'PREMIUM';
        const { data: subscription, error: insertErr } = await supabaseAdmin
            .from('vip_subscriptions')
            .insert({
                user_id: cleanUserId,
                plan: normalizedPlan,
                status: 'active',
                started_at: startedAtIso || nowIso,
                expires_at: expiresAtIso,
                payment_ref: String(paymentRef || '').slice(0, 200)
            })
            .select()
            .single();

        if (insertErr) {
            return { ok: false, error: insertErr };
        }

        // 2. Resolve role and promote to 'vip' ONLY if not in preserveRoles
        let resolvedRole = (typeof currentRole === 'string' && currentRole.trim())
            ? currentRole.trim().toLowerCase()
            : '';

        if (!resolvedRole) {
            const { data: prof } = await supabaseAdmin
                .from('profiles')
                .select('role')
                .eq('id', cleanUserId)
                .maybeSingle();
            resolvedRole = String(prof?.role || '').trim().toLowerCase();
        }

        const preserveSet = new Set(
            (Array.isArray(preserveRoles) ? preserveRoles : ['admin', 'mod'])
                .map(r => String(r || '').trim().toLowerCase())
                .filter(Boolean)
        );

        let roleUpdated = false;
        let finalRole = resolvedRole || 'user';
        if (!preserveSet.has(resolvedRole)) {
            const { error: roleErr } = await supabaseAdmin
                .from('profiles')
                .update({ role: 'vip', updated_at: nowIso })
                .eq('id', cleanUserId);
            if (roleErr) {
                console.warn('[VIP Service] Update profile role error:', roleErr.message);
            } else {
                roleUpdated = true;
                finalRole = 'vip';
            }
        }

        return {
            ok: true,
            subscription,
            expiresAt,
            expiresAtIso,
            previousExpiresAtIso,
            roleUpdated,
            role: finalRole
        };
    } catch (err) {
        return { ok: false, error: err };
    }
}

module.exports = { grantOrExtendVip };

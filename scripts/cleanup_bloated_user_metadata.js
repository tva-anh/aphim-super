/**
 * scripts/cleanup_bloated_user_metadata.js
 * Safely removes bloated legacy keys from Supabase auth.users.user_metadata:
 *   watchHistory, watch_history, watchProgress, watch_progress, notifications
 *
 * Defaults to DRY-RUN mode (no writes to Supabase or MongoDB).
 * Flags:
 *   --apply             Perform backup merge to MongoDB + strip keys on Supabase
 *   --email=<email>     Optional filter to target a single account (email is never logged)
 *   --help              Show usage
 *
 * Privacy: Never logs emails, passwords, tokens, names, or personal user data.
 */
'use strict';

require('dotenv').config();
const { supabaseAdmin } = require('../lib/supabase');
const { mongoose, connectMongoDB } = require('../lib/mongodb');
const WatchHistory = require('../models/WatchHistory');
const UserNotification = require('../models/UserNotification');

const LEGACY_KEYS = [
    'watchHistory',
    'watch_history',
    'watchProgress',
    'watch_progress',
    'notifications'
];
const SIZE_THRESHOLD_BYTES = 8000;
const PER_PAGE = 200;
const MAX_HISTORY_ITEMS = 200;
const MAX_NOTIF_ITEMS = 100;

function parseArgs(argv) {
    const opts = { apply: false, email: '', help: false };
    for (const arg of argv) {
        if (arg === '--apply') {
            opts.apply = true;
        } else if (arg === '--help' || arg === '-h') {
            opts.help = true;
        } else if (arg.startsWith('--email=')) {
            opts.email = arg.slice('--email='.length).trim().toLowerCase();
        }
    }
    return opts;
}

function byteLengthJson(obj) {
    return Buffer.byteLength(JSON.stringify(obj || {}), 'utf8');
}

function getPresentLegacyKeys(meta) {
    if (!meta || typeof meta !== 'object') return [];
    return LEGACY_KEYS.filter(k =>
        Object.prototype.hasOwnProperty.call(meta, k) &&
        meta[k] !== undefined &&
        meta[k] !== null
    );
}

function buildSimulatedStrippedMeta(meta) {
    const copy = {};
    if (!meta || typeof meta !== 'object') return copy;
    for (const [k, v] of Object.entries(meta)) {
        if (LEGACY_KEYS.includes(k)) continue;
        copy[k] = v;
    }
    return copy;
}

function getTopKeys(meta, excludeKeys = [], limit = 4) {
    if (!meta || typeof meta !== 'object') return [];
    const excluded = new Set(excludeKeys);
    return Object.entries(meta)
        .filter(([k, v]) => !excluded.has(k) && v !== undefined && v !== null)
        .map(([k, v]) => ({ key: k, bytes: Buffer.byteLength(JSON.stringify(v), 'utf8') }))
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, limit);
}

function safeDate(val) {
    const d = val ? new Date(val) : null;
    return (d && !Number.isNaN(d.getTime())) ? d : new Date();
}

function normalizeHistoryEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const slug = String(raw.slug || '').trim().toLowerCase();
    if (!slug) return null;
    const episode = String(raw.episodeSlug || raw.episode || '').trim();
    const rawProg = Number(raw.progress_seconds ?? raw.currentTime ?? 0);
    const progressSec = Number.isFinite(rawProg) ? Math.max(0, Math.floor(rawProg)) : 0;
    const rawDur = Number(raw.duration_seconds ?? raw.duration ?? 0);
    const durationSec = Number.isFinite(rawDur) ? Math.max(0, Math.floor(rawDur)) : 0;
    const rawPct = Number(raw.progress_percent ?? raw.percentage ?? 0);
    const progressPct = durationSec > 0
        ? Math.min(100, Math.round((progressSec / durationSec) * 100))
        : (Number.isFinite(rawPct) ? Math.min(100, Math.max(0, Math.round(rawPct))) : 0);

    return {
        slug,
        name: String(raw.name || raw.title || slug).trim(),
        thumb_url: String(raw.thumb_url || raw.poster_url || '').trim(),
        episode,
        episode_name: String(raw.episode_name || raw.episode || '').trim(),
        server_name: String(raw.server_name || '').trim(),
        watched_at: safeDate(raw.watched_at || raw.watchedAt),
        progress_seconds: progressSec,
        duration_seconds: durationSec,
        progress_percent: progressPct
    };
}

function buildMergedHistory(existingHistory, meta) {
    const map = new Map();
    let existingCount = 0;

    for (const item of (Array.isArray(existingHistory) ? existingHistory : [])) {
        const norm = normalizeHistoryEntry(item);
        if (!norm) continue;
        const key = `${norm.slug}::${norm.episode}`;
        if (!map.has(key)) {
            map.set(key, norm);
            existingCount++;
        }
    }

    const legacySources = [
        ...(Array.isArray(meta.watchHistory) ? meta.watchHistory : []),
        ...(Array.isArray(meta.watch_history) ? meta.watch_history : [])
    ];

    let addedFromHistory = 0;
    for (const raw of legacySources) {
        const norm = normalizeHistoryEntry(raw);
        if (!norm) continue;
        const key = `${norm.slug}::${norm.episode}`;
        if (!map.has(key)) {
            map.set(key, norm);
            addedFromHistory++;
        }
    }

    // Also inspect watchProgress / watch_progress maps so resume timestamps aren't lost
    const progressSources = [meta.watchProgress, meta.watch_progress]
        .filter(p => p && typeof p === 'object' && !Array.isArray(p));
    let addedOrUpdatedFromProgress = 0;

    for (const progMap of progressSources) {
        for (const [rawKey, prog] of Object.entries(progMap)) {
            if (!prog || typeof prog !== 'object') continue;
            const slug = String(prog.slug || String(rawKey).split('_')[0] || '').trim().toLowerCase();
            if (!slug) continue;
            const episode = String(prog.episode || '').trim();
            const rawSec = Number(prog.currentTime ?? prog.progress_seconds ?? 0);
            const sec = Number.isFinite(rawSec) ? Math.max(0, Math.floor(rawSec)) : 0;
            const rawDur = Number(prog.duration ?? prog.duration_seconds ?? 0);
            const dur = Number.isFinite(rawDur) ? Math.max(0, Math.floor(rawDur)) : 0;
            if (sec <= 0 && dur <= 0) continue;

            const pct = dur > 0 ? Math.min(100, Math.round((sec / dur) * 100)) : 0;
            const key = `${slug}::${episode}`;
            const cur = map.get(key);
            if (!cur) {
                map.set(key, {
                    slug,
                    name: slug,
                    thumb_url: '',
                    episode,
                    episode_name: episode,
                    server_name: '',
                    watched_at: safeDate(prog.updatedAt || prog.watched_at),
                    progress_seconds: sec,
                    duration_seconds: dur,
                    progress_percent: pct
                });
                addedOrUpdatedFromProgress++;
            } else if ((cur.progress_seconds || 0) === 0 && sec > 0) {
                cur.progress_seconds = sec;
                if ((cur.duration_seconds || 0) === 0 && dur > 0) cur.duration_seconds = dur;
                cur.progress_percent = cur.duration_seconds > 0
                    ? Math.min(100, Math.round((cur.progress_seconds / cur.duration_seconds) * 100))
                    : pct;
                addedOrUpdatedFromProgress++;
            }
        }
    }

    const merged = Array.from(map.values())
        .sort((a, b) => new Date(b.watched_at).getTime() - new Date(a.watched_at).getTime())
        .slice(0, MAX_HISTORY_ITEMS);

    return {
        merged,
        existingCount,
        addedFromHistory,
        addedOrUpdatedFromProgress,
        changed: addedFromHistory > 0 || addedOrUpdatedFromProgress > 0
    };
}

function normalizeNotification(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || raw._id || '').trim();
    if (!id) return null;
    const isRead = Boolean(raw.read || raw.isRead);
    const amountNum = Number(raw.amount || 0);
    return {
        id,
        title: String(raw.title || '').trim(),
        message: String(raw.message || '').trim(),
        detail: String(raw.detail || '').trim(),
        type: String(raw.type || 'system').trim(),
        badge_label: String(raw.badge_label || '').trim(),
        cta_label: String(raw.cta_label || '').trim(),
        amount: Number.isFinite(amountNum) ? amountNum : 0,
        link: String(raw.link || '/profile?tab=notifications').trim(),
        is_pinned: Boolean(raw.is_pinned),
        read: isRead,
        isRead,
        createdAt: safeDate(raw.createdAt || raw.created_at)
    };
}

function buildMergedNotifications(existingDoc, meta) {
    const existingList = Array.isArray(existingDoc?.notifications) ? existingDoc.notifications : [];
    const deletedSet = new Set([
        ...(Array.isArray(existingDoc?.deleted_ids) ? existingDoc.deleted_ids.map(String) : []),
        ...(Array.isArray(meta.deleted_notif_ids) ? meta.deleted_notif_ids.map(String) : [])
    ]);

    const map = new Map();
    for (const item of existingList) {
        const norm = normalizeNotification(item);
        if (!norm || deletedSet.has(norm.id)) continue;
        map.set(norm.id, norm);
    }

    let added = 0;
    const legacyList = Array.isArray(meta.notifications) ? meta.notifications : [];
    for (const raw of legacyList) {
        const norm = normalizeNotification(raw);
        if (!norm || deletedSet.has(norm.id)) continue;
        if (!map.has(norm.id)) {
            map.set(norm.id, norm);
            added++;
        }
    }

    const merged = Array.from(map.values())
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, MAX_NOTIF_ITEMS);

    return { merged, added, changed: added > 0 };
}

async function listAllSupabaseUsers(emailFilter) {
    const matched = [];
    let totalScanned = 0;
    let page = 1;

    while (true) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: PER_PAGE });
        if (error) throw error;
        const batch = Array.isArray(data?.users) ? data.users : [];
        if (batch.length === 0) break;
        totalScanned += batch.length;

        for (const u of batch) {
            if (emailFilter) {
                const uEmail = String(u.email || '').trim().toLowerCase();
                if (uEmail !== emailFilter) continue;
            }
            matched.push(u);
        }

        if (batch.length < PER_PAGE) break;
        page++;
    }

    return { users: matched, totalScanned };
}

async function run() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
        console.log('Usage: node scripts/cleanup_bloated_user_metadata.js [--apply] [--email=<email>]');
        return;
    }

    console.log(`[CleanupMetadata] Mode: ${opts.apply ? 'APPLY (MUTATING)' : 'DRY-RUN (READ-ONLY)'}`);
    if (opts.email) {
        console.log('[CleanupMetadata] Filter: single target email enabled (value redacted)');
    }

    let mongoReady = false;
    try {
        await connectMongoDB();
        mongoReady = mongoose.connection.readyState === 1;
    } catch (err) {
        console.warn('[CleanupMetadata] MongoDB connect warn:', err.message);
        mongoReady = false;
    }

    if (opts.apply && !mongoReady) {
        throw new Error('MongoDB connection is required in --apply mode to back up watchHistory/notifications before cleanup.');
    }

    const { users, totalScanned } = await listAllSupabaseUsers(opts.email);

    const keyCounts = Object.fromEntries(LEGACY_KEYS.map(k => [k, 0]));
    const candidates = [];

    for (const u of users) {
        const meta = (u && u.user_metadata && typeof u.user_metadata === 'object' && !Array.isArray(u.user_metadata))
            ? u.user_metadata
            : {};
        const beforeBytes = byteLengthJson(meta);
        const presentLegacyKeys = getPresentLegacyKeys(meta);
        for (const k of presentLegacyKeys) keyCounts[k]++;

        const overThreshold = beforeBytes > SIZE_THRESHOLD_BYTES;
        if (presentLegacyKeys.length > 0 || overThreshold) {
            const simMeta = buildSimulatedStrippedMeta(meta);
            const estAfterBytes = byteLengthJson(simMeta);
            candidates.push({
                id: u.id,
                meta,
                beforeBytes,
                estAfterBytes,
                presentLegacyKeys,
                overThreshold,
                topOtherKeys: getTopKeys(meta, LEGACY_KEYS, 4)
            });
        }
    }

    candidates.sort((a, b) => b.beforeBytes - a.beforeBytes);

    let totalBefore = 0;
    let totalEstAfter = 0;
    let totalActualAfter = 0;
    let over8kCount = 0;
    let withLegacyCount = 0;
    let stillOver8kAfterEst = 0;
    let cleanedCount = 0;
    let failedCount = 0;
    let historyDocsUpdated = 0;
    let historyEntriesAdded = 0;
    let notifDocsUpdated = 0;
    let notifEntriesAdded = 0;
    let mongoHistoryExistsCount = 0;
    let mongoNotifExistsCount = 0;

    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        totalBefore += c.beforeBytes;
        totalEstAfter += c.estAfterBytes;
        if (c.overThreshold) over8kCount++;
        if (c.presentLegacyKeys.length > 0) withLegacyCount++;
        if (c.estAfterBytes > SIZE_THRESHOLD_BYTES) stillOver8kAfterEst++;

        let existingHistDoc = null;
        let existingNotifDoc = null;
        if (mongoReady) {
            const hasHistOrProg = c.presentLegacyKeys.some(k =>
                k === 'watchHistory' || k === 'watch_history' || k === 'watchProgress' || k === 'watch_progress'
            );
            const hasNotifs = c.presentLegacyKeys.includes('notifications');
            if (hasHistOrProg) {
                existingHistDoc = await WatchHistory.findOne({ user_id: c.id }).lean();
                if (existingHistDoc) mongoHistoryExistsCount++;
            }
            if (hasNotifs) {
                existingNotifDoc = await UserNotification.findOne({ user_id: c.id }).lean();
                if (existingNotifDoc) mongoNotifExistsCount++;
            }
        }

        const otherSummary = c.topOtherKeys.length
            ? c.topOtherKeys.map(t => `${t.key}:${t.bytes}B`).join(', ')
            : 'none';

        if (!opts.apply) {
            console.log(
                `  [${i + 1}] id=${String(c.id).slice(0, 8)} before=${c.beforeBytes}B estAfter=${c.estAfterBytes}B ` +
                `legacyKeys=[${c.presentLegacyKeys.join(',')}] topOther=[${otherSummary}]`
            );
            continue;
        }

        // APPLY mode: backup legacy data to MongoDB before stripping Supabase user_metadata
        if (c.presentLegacyKeys.length === 0) {
            totalActualAfter += c.beforeBytes;
            console.log(
                `  [${i + 1}] id=${String(c.id).slice(0, 8)} SKIP (no legacy keys; >${SIZE_THRESHOLD_BYTES}B from other keys: ${otherSummary})`
            );
            continue;
        }

        try {
            const hasHistOrProg = c.presentLegacyKeys.some(k =>
                k === 'watchHistory' || k === 'watch_history' || k === 'watchProgress' || k === 'watch_progress'
            );
            if (hasHistOrProg) {
                const { merged, addedFromHistory, addedOrUpdatedFromProgress, changed } = buildMergedHistory(
                    existingHistDoc?.history,
                    c.meta
                );
                if (changed && merged.length > 0) {
                    await WatchHistory.findOneAndUpdate(
                        { user_id: c.id },
                        { $set: { history: merged, updated_at: new Date() } },
                        { upsert: true }
                    );
                    historyDocsUpdated++;
                    historyEntriesAdded += addedFromHistory + addedOrUpdatedFromProgress;
                }
            }

            if (c.presentLegacyKeys.includes('notifications')) {
                const { merged, added, changed } = buildMergedNotifications(existingNotifDoc, c.meta);
                if (changed && merged.length > 0) {
                    await UserNotification.findOneAndUpdate(
                        { user_id: c.id },
                        { $set: { notifications: merged, updated_at: new Date() } },
                        { upsert: true }
                    );
                    notifDocsUpdated++;
                    notifEntriesAdded += added;
                }
            }

            const cleanMeta = { ...c.meta };
            for (const k of LEGACY_KEYS) cleanMeta[k] = null;

            const { data: updated, error: upErr } = await supabaseAdmin.auth.admin.updateUserById(c.id, {
                user_metadata: cleanMeta
            });
            if (upErr) throw upErr;

            const returnedMeta = updated?.user?.user_metadata || {};
            const actualAfterBytes = byteLengthJson(returnedMeta);
            const remainingKeys = getPresentLegacyKeys(returnedMeta);
            totalActualAfter += actualAfterBytes;
            cleanedCount++;

            console.log(
                `  [${i + 1}] id=${String(c.id).slice(0, 8)} CLEANED before=${c.beforeBytes}B after=${actualAfterBytes}B ` +
                `saved=${c.beforeBytes - actualAfterBytes}B remainingLegacy=[${remainingKeys.join(',')}]`
            );
        } catch (uErr) {
            failedCount++;
            totalActualAfter += c.beforeBytes;
            console.error(`  [${i + 1}] id=${String(c.id).slice(0, 8)} ERROR: ${uErr.message}`);
        }
    }

    console.log('\n[CleanupMetadata] Summary (anonymized):');
    console.log(`  Total auth users scanned:        ${totalScanned}`);
    console.log(`  Users matched filter:            ${users.length}`);
    console.log(`  Candidates (legacy keys or >8KB):${candidates.length}`);
    console.log(`    - With legacy keys:            ${withLegacyCount}`);
    console.log(`    - Over ${SIZE_THRESHOLD_BYTES} bytes:             ${over8kCount}`);
    console.log(`    - Still >${SIZE_THRESHOLD_BYTES}B after strip (est): ${stillOver8kAfterEst}`);
    console.log(`  Legacy key presence:             ${JSON.stringify(keyCounts)}`);
    console.log(`  MongoDB check ready:             ${mongoReady}`);
    if (mongoReady) {
        console.log(`    - Existing WatchHistory docs:  ${mongoHistoryExistsCount}`);
        console.log(`    - Existing UserNotif docs:     ${mongoNotifExistsCount}`);
    }
    console.log(`  Total metadata bytes before:     ${totalBefore}`);
    console.log(`  Estimated bytes after strip:     ${totalEstAfter} (est saved: ${totalBefore - totalEstAfter})`);
    if (opts.apply) {
        console.log(`  Actual bytes after update:       ${totalActualAfter} (actual saved: ${totalBefore - totalActualAfter})`);
        console.log(`  Users cleaned / failed:          ${cleanedCount} / ${failedCount}`);
        console.log(`  WatchHistory docs/items backed:  ${historyDocsUpdated} / ${historyEntriesAdded}`);
        console.log(`  UserNotif docs/items backed:     ${notifDocsUpdated} / ${notifEntriesAdded}`);
    }
}

run()
    .catch((err) => {
        console.error('[CleanupMetadata] Fatal error:', err.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        try {
            if (mongoose.connection.readyState !== 0) {
                await mongoose.disconnect();
            }
        } catch (_) {}
    });

/**
 * scripts/migrate_favs_playlists_to_mongo.js
 * Safely migrates `favorites` and `playlists` from Supabase auth.users.user_metadata
 * into MongoDB (`WatchHistory.favorites` and `Playlist.playlists`), then sets
 * those keys to `null` in Supabase user_metadata ONLY after confirmed MongoDB writes.
 *
 * Defaults to DRY-RUN mode (no writes to Supabase or MongoDB).
 * Flags:
 *   --apply             Perform merge to MongoDB + verify + null keys on Supabase
 *   --email=<email>     Optional filter to target a single account (email is never logged)
 *   --help              Show usage
 *
 * Privacy: Never logs emails, passwords, tokens, names, movie titles, or personal user data.
 */
'use strict';

require('dotenv').config();
const { supabaseAdmin } = require('../lib/supabase');
const { mongoose, connectMongoDB } = require('../lib/mongodb');
const WatchHistory = require('../models/WatchHistory');
const Playlist = require('../models/Playlist');

const TARGET_KEYS = ['favorites', 'playlists'];
const SIZE_THRESHOLD_BYTES = 8000;
const PER_PAGE = 200;
const MAX_FAVORITES = 200;
const MAX_PLAYLISTS = 50;
const MAX_MOVIES_PER_PLAYLIST = 200;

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

function hasNonNullKey(meta, key) {
    return Boolean(
        meta &&
        typeof meta === 'object' &&
        Object.prototype.hasOwnProperty.call(meta, key) &&
        meta[key] !== undefined &&
        meta[key] !== null
    );
}

function getPresentTargetKeys(meta) {
    return TARGET_KEYS.filter(k => hasNonNullKey(meta, k));
}

function buildSimulatedStrippedMeta(meta) {
    const copy = {};
    if (!meta || typeof meta !== 'object') return copy;
    for (const [k, v] of Object.entries(meta)) {
        if (TARGET_KEYS.includes(k)) continue;
        copy[k] = v;
    }
    return copy;
}

function extractSlug(item) {
    if (!item) return '';
    if (typeof item === 'string') return item.trim().toLowerCase();
    if (typeof item === 'object') {
        return String(item.slug || item.id || '').trim().toLowerCase();
    }
    return '';
}

function safeDate(val) {
    const d = val ? new Date(val) : null;
    return (d && !Number.isNaN(d.getTime())) ? d : new Date();
}

function normalizeRichMovie(item, slug) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return slug;
    const clean = { slug };
    const copyStr = (k, max = 300) => {
        if (typeof item[k] === 'string' && item[k].trim()) clean[k] = item[k].trim().slice(0, max);
    };
    copyStr('name', 200);
    copyStr('origin_name', 200);
    copyStr('thumb_url', 500);
    copyStr('poster_url', 500);
    copyStr('quality', 60);
    copyStr('lang', 60);
    copyStr('episode_current', 60);
    copyStr('addedAt', 40);
    if (item.year !== undefined && item.year !== null && item.year !== '') clean.year = item.year;
    return clean;
}

function mergeFavorites(existingFavs, metaFavs) {
    const seen = new Set();
    const merged = [];
    const existingList = Array.isArray(existingFavs) ? existingFavs : [];
    const incomingList = Array.isArray(metaFavs) ? metaFavs : [];

    let existingCount = 0;
    for (const item of existingList) {
        const slug = extractSlug(item);
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);
        merged.push(normalizeRichMovie(item, slug));
        existingCount++;
        if (merged.length >= MAX_FAVORITES) break;
    }

    let addedCount = 0;
    for (const item of incomingList) {
        const slug = extractSlug(item);
        if (!slug) continue;
        const normalized = normalizeRichMovie(item, slug);
        if (seen.has(slug)) {
            // Upgrade plain slug string to rich object if incoming has richer metadata
            if (typeof normalized === 'object') {
                const idx = merged.findIndex(m => extractSlug(m) === slug);
                if (idx >= 0 && typeof merged[idx] === 'string') merged[idx] = normalized;
            }
            continue;
        }
        if (merged.length >= MAX_FAVORITES) break;
        seen.add(slug);
        merged.push(normalized);
        addedCount++;
    }

    return {
        merged,
        existingCount,
        metaCount: incomingList.length,
        addedCount
    };
}

function mergePlaylists(existingPlaylists, metaPlaylists) {
    const byId = new Map();
    const byName = new Map();
    const ordered = [];

    const ingest = (rawList, isIncoming) => {
        if (!Array.isArray(rawList)) return { validCount: 0, addedPlaylists: 0, addedMovies: 0 };
        let validCount = 0;
        let addedPlaylists = 0;
        let addedMovies = 0;

        for (let i = 0; i < rawList.length; i++) {
            const pl = rawList[i];
            if (!pl || typeof pl !== 'object' || Array.isArray(pl)) continue;
            const rawId = String(pl.id || '').trim().slice(0, 120);
            const rawName = String(pl.name || '').trim().slice(0, 160);
            if (!rawId && !rawName) continue;
            validCount++;

            const id = rawId || `pl_mig_${i}`;
            const name = rawName || 'Danh sách phát';
            const description = typeof pl.description === 'string' ? pl.description.trim().slice(0, 500) : '';
            const nameKey = name.toLowerCase();

            const incomingMovies = Array.isArray(pl.movies)
                ? pl.movies.map(m => ({ slug: extractSlug(m), entry: m })).filter(x => x.slug).map(x => ({ slug: x.slug, entry: normalizeRichMovie(x.entry, x.slug) }))
                : [];

            let target = (rawId && byId.get(id)) || byName.get(nameKey) || null;
            if (!target) {
                if (ordered.length >= MAX_PLAYLISTS) continue;
                const seenMovies = new Set();
                const movies = [];
                for (const { slug, entry } of incomingMovies) {
                    if (seenMovies.has(slug)) continue;
                    seenMovies.add(slug);
                    movies.push(entry);
                    if (movies.length >= MAX_MOVIES_PER_PLAYLIST) break;
                }
                target = {
                    id,
                    name,
                    description,
                    movies,
                    created_at: safeDate(pl.created_at || pl.createdAt),
                    _movieSet: seenMovies
                };
                ordered.push(target);
                byId.set(id, target);
                byName.set(nameKey, target);
                if (isIncoming) {
                    addedPlaylists++;
                    addedMovies += movies.length;
                }
            } else {
                if (!target.description && description) target.description = description;
                for (const { slug, entry } of incomingMovies) {
                    if (target._movieSet.has(slug)) {
                        if (typeof entry === 'object') {
                            const idx = target.movies.findIndex(m => extractSlug(m) === slug);
                            if (idx >= 0 && typeof target.movies[idx] === 'string') target.movies[idx] = entry;
                        }
                        continue;
                    }
                    if (target.movies.length >= MAX_MOVIES_PER_PLAYLIST) break;
                    target._movieSet.add(slug);
                    target.movies.push(entry);
                    if (isIncoming) addedMovies++;
                }
            }
        }
        return { validCount, addedPlaylists, addedMovies };
    };

    const exStats = ingest(existingPlaylists, false);
    const inStats = ingest(metaPlaylists, true);

    const merged = ordered.slice(0, MAX_PLAYLISTS).map(pl => ({
        id: pl.id,
        name: pl.name,
        description: pl.description || '',
        movies: pl.movies.slice(0, MAX_MOVIES_PER_PLAYLIST),
        created_at: pl.created_at
    }));

    return {
        merged,
        existingCount: exStats.validCount,
        metaCount: inStats.validCount,
        addedPlaylists: inStats.addedPlaylists,
        addedMovies: inStats.addedMovies
    };
}

function inspectMetaShapes(meta) {
    let favObjectItems = 0;
    let plWithDescription = 0;
    let plObjectMovies = 0;
    if (Array.isArray(meta?.favorites)) {
        for (const f of meta.favorites) {
            if (f && typeof f === 'object' && !Array.isArray(f)) favObjectItems++;
        }
    }
    if (Array.isArray(meta?.playlists)) {
        for (const pl of meta.playlists) {
            if (!pl || typeof pl !== 'object') continue;
            if (typeof pl.description === 'string' && pl.description.trim()) plWithDescription++;
            if (Array.isArray(pl.movies)) {
                for (const m of pl.movies) {
                    if (m && typeof m === 'object' && !Array.isArray(m)) plObjectMovies++;
                }
            }
        }
    }
    return { favObjectItems, plWithDescription, plObjectMovies };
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
        console.log('Usage: node scripts/migrate_favs_playlists_to_mongo.js [--apply] [--email=<email>]');
        return;
    }

    console.log(`[MigrateFavsPlaylists] Mode: ${opts.apply ? 'APPLY (MUTATING)' : 'DRY-RUN (READ-ONLY)'}`);
    if (opts.email) {
        console.log('[MigrateFavsPlaylists] Filter: single target email enabled (value redacted)');
    }

    let mongoReady = false;
    try {
        await connectMongoDB();
        mongoReady = mongoose.connection.readyState === 1;
    } catch (err) {
        console.warn('[MigrateFavsPlaylists] MongoDB connect warn:', err.message);
        mongoReady = false;
    }

    if (opts.apply && !mongoReady) {
        throw new Error('MongoDB connection is required in --apply mode before nulling Supabase user_metadata keys.');
    }

    const { users, totalScanned } = await listAllSupabaseUsers(opts.email);

    const candidates = [];
    let usersWithFavorites = 0;
    let usersWithPlaylists = 0;
    let usersWithBoth = 0;
    let totalFavObjectItems = 0;
    let totalPlWithDescription = 0;
    let totalPlObjectMovies = 0;

    for (const u of users) {
        const meta = (u && u.user_metadata && typeof u.user_metadata === 'object' && !Array.isArray(u.user_metadata))
            ? u.user_metadata
            : {};
        const presentKeys = getPresentTargetKeys(meta);
        const beforeBytes = byteLengthJson(meta);
        const overThreshold = beforeBytes > SIZE_THRESHOLD_BYTES;

        if (presentKeys.includes('favorites')) usersWithFavorites++;
        if (presentKeys.includes('playlists')) usersWithPlaylists++;
        if (presentKeys.includes('favorites') && presentKeys.includes('playlists')) usersWithBoth++;

        if (presentKeys.length > 0 || overThreshold) {
            const simMeta = buildSimulatedStrippedMeta(meta);
            const estAfterBytes = byteLengthJson(simMeta);
            const shapes = inspectMetaShapes(meta);
            totalFavObjectItems += shapes.favObjectItems;
            totalPlWithDescription += shapes.plWithDescription;
            totalPlObjectMovies += shapes.plObjectMovies;

            candidates.push({
                id: u.id,
                meta,
                presentKeys,
                beforeBytes,
                estAfterBytes,
                overThreshold,
                favBytes: hasNonNullKey(meta, 'favorites') ? byteLengthJson(meta.favorites) : 0,
                plBytes: hasNonNullKey(meta, 'playlists') ? byteLengthJson(meta.playlists) : 0,
                favMetaCount: Array.isArray(meta.favorites) ? meta.favorites.length : 0,
                plMetaCount: Array.isArray(meta.playlists) ? meta.playlists.length : 0,
                shapes
            });
        }
    }

    candidates.sort((a, b) => b.beforeBytes - a.beforeBytes);

    let totalBefore = 0;
    let totalEstAfter = 0;
    let totalActualAfter = 0;
    let over8kCount = 0;
    let stillOver8kEst = 0;
    let existingHistDocs = 0;
    let existingPlDocs = 0;
    let migratedUsers = 0;
    let failedUsers = 0;
    let favDocsWritten = 0;
    let plDocsWritten = 0;
    let favItemsAdded = 0;
    let plItemsAdded = 0;
    let plMoviesAdded = 0;

    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        totalBefore += c.beforeBytes;
        totalEstAfter += c.estAfterBytes;
        if (c.overThreshold) over8kCount++;
        if (c.estAfterBytes > SIZE_THRESHOLD_BYTES) stillOver8kEst++;

        let histDoc = null;
        let plDoc = null;
        if (mongoReady) {
            if (c.presentKeys.includes('favorites')) {
                histDoc = await WatchHistory.findOne({ user_id: c.id }).select('favorites').lean();
                if (histDoc) existingHistDocs++;
            }
            if (c.presentKeys.includes('playlists')) {
                plDoc = await Playlist.findOne({ user_id: c.id }).select('playlists').lean();
                if (plDoc) existingPlDocs++;
            }
        }

        const shortId = String(c.id).slice(0, 8);
        if (!opts.apply) {
            const mongoFavLen = Array.isArray(histDoc?.favorites) ? histDoc.favorites.length : 0;
            const mongoPlLen = Array.isArray(plDoc?.playlists) ? plDoc.playlists.length : 0;
            console.log(
                `  [${i + 1}] id=${shortId} before=${c.beforeBytes}B estAfter=${c.estAfterBytes}B ` +
                `keys=[${c.presentKeys.join(',')}] fav(meta=${c.favMetaCount}/${c.favBytes}B,mongo=${mongoFavLen},obj=${c.shapes.favObjectItems}) ` +
                `pl(meta=${c.plMetaCount}/${c.plBytes}B,mongo=${mongoPlLen},desc=${c.shapes.plWithDescription},objMov=${c.shapes.plObjectMovies})`
            );
            continue;
        }

        if (c.presentKeys.length === 0) {
            totalActualAfter += c.beforeBytes;
            console.log(`  [${i + 1}] id=${shortId} SKIP (no favorites/playlists keys; before=${c.beforeBytes}B)`);
            continue;
        }

        try {
            const keysToNull = [];
            let favLog = 'skip';
            let plLog = 'skip';

            if (c.presentKeys.includes('favorites')) {
                const favMerge = mergeFavorites(histDoc?.favorites, c.meta.favorites);
                const savedHist = await WatchHistory.findOneAndUpdate(
                    { user_id: c.id },
                    { $set: { favorites: favMerge.merged, updated_at: new Date() } },
                    { upsert: true, returnDocument: 'after' }
                ).lean();

                if (!savedHist || !Array.isArray(savedHist.favorites)) {
                    throw new Error('WatchHistory favorites write verification failed');
                }
                favDocsWritten++;
                favItemsAdded += favMerge.addedCount;
                keysToNull.push('favorites');
                favLog = `${favMerge.existingCount}+${favMerge.addedCount}->${savedHist.favorites.length}`;
            }

            if (c.presentKeys.includes('playlists')) {
                const plMerge = mergePlaylists(plDoc?.playlists, c.meta.playlists);
                const savedPl = await Playlist.findOneAndUpdate(
                    { user_id: c.id },
                    { $set: { playlists: plMerge.merged, updated_at: new Date() } },
                    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
                ).lean();

                if (!savedPl || !Array.isArray(savedPl.playlists)) {
                    throw new Error('Playlist write verification failed');
                }
                plDocsWritten++;
                plItemsAdded += plMerge.addedPlaylists;
                plMoviesAdded += plMerge.addedMovies;
                keysToNull.push('playlists');
                plLog = `${plMerge.existingCount}+${plMerge.addedPlaylists}->${savedPl.playlists.length}`;
            }

            const cleanMeta = { ...c.meta };
            for (const k of keysToNull) cleanMeta[k] = null;

            const { data: updated, error: upErr } = await supabaseAdmin.auth.admin.updateUserById(c.id, {
                user_metadata: cleanMeta
            });
            if (upErr) throw upErr;

            const returnedMeta = updated?.user?.user_metadata || {};
            const actualAfterBytes = byteLengthJson(returnedMeta);
            const remaining = getPresentTargetKeys(returnedMeta);
            totalActualAfter += actualAfterBytes;
            migratedUsers++;

            console.log(
                `  [${i + 1}] id=${shortId} MIGRATED before=${c.beforeBytes}B after=${actualAfterBytes}B ` +
                `saved=${c.beforeBytes - actualAfterBytes}B fav=${favLog} pl=${plLog} remaining=[${remaining.join(',')}]`
            );
        } catch (uErr) {
            failedUsers++;
            totalActualAfter += c.beforeBytes;
            console.error(`  [${i + 1}] id=${shortId} ERROR: ${uErr.message}`);
        }
    }

    console.log('\n[MigrateFavsPlaylists] Summary (anonymized):');
    console.log(`  Total auth users scanned:          ${totalScanned}`);
    console.log(`  Users matched filter:              ${users.length}`);
    console.log(`  Candidates (target keys or >8KB):  ${candidates.length}`);
    console.log(`    - With favorites key:            ${usersWithFavorites}`);
    console.log(`    - With playlists key:            ${usersWithPlaylists}`);
    console.log(`    - With both keys:                ${usersWithBoth}`);
    console.log(`    - Over ${SIZE_THRESHOLD_BYTES} bytes:               ${over8kCount}`);
    console.log(`    - Still >${SIZE_THRESHOLD_BYTES}B after strip (est):   ${stillOver8kEst}`);
    console.log(`  Schema-shape check (counts only):`);
    console.log(`    - Favorites object items:        ${totalFavObjectItems} (schema stores [String] slugs)`);
    console.log(`    - Playlists with description:    ${totalPlWithDescription} (schema omits description)`);
    console.log(`    - Playlist movie object items:   ${totalPlObjectMovies} (schema stores [String] slugs)`);
    console.log(`  MongoDB check ready:               ${mongoReady}`);
    if (mongoReady) {
        console.log(`    - Existing WatchHistory docs:    ${existingHistDocs}`);
        console.log(`    - Existing Playlist docs:        ${existingPlDocs}`);
    }
    console.log(`  Total metadata bytes before:       ${totalBefore}`);
    console.log(`  Estimated bytes after strip:       ${totalEstAfter} (est saved: ${totalBefore - totalEstAfter})`);
    if (opts.apply) {
        console.log(`  Actual bytes after update:         ${totalActualAfter} (actual saved: ${totalBefore - totalActualAfter})`);
        console.log(`  Users migrated / failed:           ${migratedUsers} / ${failedUsers}`);
        console.log(`  WatchHistory docs / favs added:    ${favDocsWritten} / ${favItemsAdded}`);
        console.log(`  Playlist docs / pl / movies added: ${plDocsWritten} / ${plItemsAdded} / ${plMoviesAdded}`);
    }
}

run()
    .catch((err) => {
        console.error('[MigrateFavsPlaylists] Fatal error:', err.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        try {
            if (mongoose.connection.readyState !== 0) {
                await mongoose.disconnect();
            }
        } catch (_) {}
    });

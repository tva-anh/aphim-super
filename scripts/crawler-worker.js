/**
 * scripts/crawler-worker.js
 * ⚡ Standalone Out-of-Process Phim Ngắn Crawler & Health Pruner Worker
 *
 * Chạy hoàn toàn độc lập với server.js (KHÔNG nạp lib/phimNgan.service.js hay 45MB seeds):
 *   node scripts/crawler-worker.js --once --max=20 --source=all --prune
 *   node scripts/crawler-worker.js --once --source=vietshort --max=25
 *   node scripts/crawler-worker.js --once --prune-only --prune-batch=40
 *   node scripts/crawler-worker.js --once --source=vietshort --max=5 --dry-run
 *
 * Khi dùng với PM2 cron_restart (`ecosystem.config.js`):
 *   Chạy 1 chu kỳ bằng `--once` rồi thoát gọn (code 0) => 0 MB RAM idle giữa các đợt!
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crawler = require('../lib/phimNganAutoCrawler');

const LOCK_PATH = crawler.PATHS.LOCK_PATH;
const STALE_LOCK_MS = 2 * 60 * 60 * 1000; // 2 giờ: lock quá cũ sẽ tự dọn nếu bị treo

function parseCliArgs(argv) {
    const opts = {
        once: false,
        maxDramas: 20,
        source: 'all',
        prune: false,
        pruneOnly: false,
        pruneBatchSize: 40,
        sampleCount: 8,
        dryRun: false
    };

    for (const raw of argv) {
        if (raw === '--once') opts.once = true;
        else if (raw === '--prune') opts.prune = true;
        else if (raw === '--prune-only') { opts.pruneOnly = true; opts.prune = true; }
        else if (raw === '--dry-run') opts.dryRun = true;
        else if (raw.startsWith('--max=')) {
            const n = parseInt(raw.slice('--max='.length), 10);
            if (Number.isFinite(n) && n > 0) opts.maxDramas = Math.min(n, 100);
        } else if (raw.startsWith('--source=')) {
            const s = raw.slice('--source='.length).trim().toLowerCase();
            if (['all', 'vietshort', 'narto'].includes(s)) opts.source = s;
        } else if (raw.startsWith('--prune-batch=')) {
            const n = parseInt(raw.slice('--prune-batch='.length), 10);
            if (Number.isFinite(n) && n > 0) opts.pruneBatchSize = Math.min(n, 150);
        } else if (raw.startsWith('--samples=')) {
            const n = parseInt(raw.slice('--samples='.length), 10);
            if (Number.isFinite(n) && n > 0) opts.sampleCount = Math.min(n, 20);
        }
    }
    return opts;
}

function isPidAlive(pid) {
    const num = parseInt(pid, 10);
    if (!Number.isFinite(num) || num <= 0) return false;
    try {
        process.kill(num, 0);
        return true;
    } catch (err) {
        return Boolean(err && err.code === 'EPERM');
    }
}

function acquireLock(args) {
    fs.mkdirSync(path.dirname(LOCK_PATH), { recursive: true });

    const payload = JSON.stringify({
        pid: process.pid,
        startedAt: new Date().toISOString(),
        args
    });

    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const fd = fs.openSync(LOCK_PATH, 'wx');
            fs.writeFileSync(fd, payload, 'utf8');
            fs.closeSync(fd);
            return true;
        } catch (err) {
            if (!err || err.code !== 'EEXIST') {
                throw err;
            }
            // Kiểm tra lockfile hiện tại có còn PID sống hay đã stale
            let existing = null;
            try {
                existing = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
            } catch (_) {}

            const ageMs = existing?.startedAt ? (Date.now() - new Date(existing.startedAt).getTime()) : STALE_LOCK_MS + 1;
            const alive = existing?.pid ? isPidAlive(existing.pid) : false;

            if (alive && ageMs < STALE_LOCK_MS) {
                console.log(`[Worker-Crawler] ⏭️ Đã có tiến trình crawler khác đang chạy (PID ${existing.pid}, bắt đầu lúc ${existing.startedAt}). Thoát gọn.`);
                return false;
            }

            // Stale lock -> gỡ bỏ và thử lại
            try {
                fs.unlinkSync(LOCK_PATH);
                console.log(`[Worker-Crawler] 🧹 Đã dọn lockfile cũ/stale (PID ${existing?.pid || 'unknown'}).`);
            } catch (_) {}
        }
    }
    return false;
}

let lockOwned = false;
function releaseLock() {
    if (!lockOwned) return;
    lockOwned = false;
    try {
        if (fs.existsSync(LOCK_PATH)) {
            const cur = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
            if (cur && Number(cur.pid) === process.pid) {
                fs.unlinkSync(LOCK_PATH);
            }
        }
    } catch (_) {}
}

function installSignalHandlers() {
    const shutdown = (sig) => {
        console.log(`\n[Worker-Crawler] 🛑 Nhận tín hiệu ${sig}, đang dừng gọn...`);
        crawler.stop();
        releaseLock();
        process.exit(0);
    };

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.on('exit', () => releaseLock());
    process.on('uncaughtException', (err) => {
        console.error('[Worker-Crawler] ❌ Uncaught Exception:', err && err.stack ? err.stack : err);
        releaseLock();
        process.exit(1);
    });
    process.on('unhandledRejection', (reason) => {
        console.error('[Worker-Crawler] ❌ Unhandled Rejection:', reason);
    });
}

async function runSingleCycle(opts) {
    if (opts.pruneOnly) {
        return await crawler.pruneDeadDramas({
            batchSize: opts.pruneBatchSize,
            dryRun: opts.dryRun
        });
    }
    return await crawler.runSyncCycle({
        maxDramas: opts.maxDramas,
        source: opts.source,
        sampleCount: opts.sampleCount,
        prune: opts.prune,
        pruneBatchSize: opts.pruneBatchSize,
        dryRun: opts.dryRun
    });
}

async function main() {
    const opts = parseCliArgs(process.argv.slice(2));
    installSignalHandlers();

    if (!opts.dryRun) {
        lockOwned = acquireLock(process.argv.slice(2));
        if (!lockOwned) {
            process.exit(0);
        }
    }

    console.log('====================================================');
    console.log(`🚀 [Worker-Crawler] PID=${process.pid} | mode=${opts.once ? 'once' : 'daemon'} | source=${opts.source} | max=${opts.maxDramas} | prune=${opts.prune}${opts.dryRun ? ' | DRY-RUN' : ''}`);
    console.log('====================================================');

    if (opts.once) {
        try {
            await runSingleCycle(opts);
        } finally {
            releaseLock();
        }
        process.exit(0);
    }

    // Chế độ daemon (nếu chạy thủ công không kèm --once)
    const intervalHours = Math.max(0.5, parseFloat(process.env.CRAWLER_INTERVAL_HOURS) || 3);
    console.log(`⏰ [Worker-Crawler] Chế độ định kỳ: chạy mỗi ${intervalHours} giờ.`);
    await runSingleCycle(opts);
    crawler.startSchedule(intervalHours, {
        maxDramas: opts.maxDramas,
        source: opts.source,
        sampleCount: opts.sampleCount,
        prune: opts.prune,
        pruneBatchSize: opts.pruneBatchSize
    });
}

main().catch((err) => {
    console.error('[Worker-Crawler] ❌ Fatal error:', err && err.stack ? err.stack : err);
    releaseLock();
    process.exit(1);
});

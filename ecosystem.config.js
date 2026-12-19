/**
 * ecosystem.config.js
 * PM2 Production Configuration — Zero-Burden Architecture
 *
 * - aphim-super:      Main Express web server (ENABLE_AUTO_CRAWLER=false — 0% crawler CPU/RAM burden)
 * - aphim-pn-crawler: Out-of-process cron worker running `--once --max=20 --prune` every 3 hours (0 MB idle RAM)
 */

module.exports = {
    apps: [
        {
            name: 'aphim-super',
            script: 'server.js',
            instances: 1,
            exec_mode: 'fork',
            autorestart: true,
            watch: false,
            max_memory_restart: '900M',
            env: {
                NODE_ENV: 'production',
                ENABLE_AUTO_CRAWLER: 'false'
            }
        },
        {
            name: 'aphim-pn-crawler',
            script: 'scripts/crawler-worker.js',
            args: '--once --max=20 --prune',
            instances: 1,
            exec_mode: 'fork',
            autorestart: false,
            watch: false,
            cron_restart: '0 */3 * * *',
            max_memory_restart: '250M',
            env: {
                NODE_ENV: 'production'
            }
        }
    ]
};

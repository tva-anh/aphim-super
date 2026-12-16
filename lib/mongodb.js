/**
 * lib/mongodb.js
 * MongoDB connection via Mongoose
 */
const mongoose = require('mongoose');
const dns = require('dns');
require('dotenv').config();

// Fix lỗi DNS SRV lookup trên môi trường Windows / mạng chặn SRV
try {
    dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
} catch (e) {
    console.warn('[MongoDB] Không thể set custom DNS servers:', e.message);
}

const MONGODB_URI = process.env.MONGODB_URI;
const _rawMaxPoolSize = Number(process.env.MONGODB_MAX_POOL_SIZE || 35);
const MONGODB_MAX_POOL_SIZE = Number.isFinite(_rawMaxPoolSize) && _rawMaxPoolSize > 0 ? _rawMaxPoolSize : 35;
const _rawTvQueryMaxTime = Number(process.env.TV_QUERY_MAX_TIME_MS || 3000);
const TV_QUERY_MAX_TIME_MS = Number.isFinite(_rawTvQueryMaxTime) && _rawTvQueryMaxTime > 0 ? _rawTvQueryMaxTime : 3000;


if (!MONGODB_URI || MONGODB_URI.includes('<YOUR_MONGODB_PASSWORD>')) {
    console.warn('⚠️ [MongoDB] MONGODB_URI chưa được cấu hình đúng trong .env — hãy thay <YOUR_MONGODB_PASSWORD>');
}

let isConnected = false;

async function connectMongoDB() {
    if (isConnected) return;

    const uri  = process.env.MONGODB_URI;
    const user = process.env.MONGODB_USER;
    const pass = process.env.MONGODB_PASS;
    const db   = process.env.MONGODB_DB_NAME || 'aphim_super';

    try {
        const opts = {
            dbName: db,
            maxPoolSize: MONGODB_MAX_POOL_SIZE,
            minPoolSize: 2,
            serverSelectionTimeoutMS: 5000,
            socketTimeoutMS: 30000,
            connectTimeoutMS: 5000,
        };

        // Nếu có user/pass riêng → dùng option thay vì nhúng vào URI
        // (tránh lỗi URL encoding với ký tự đặc biệt như #, @, $)
        if (user && pass) {
            opts.auth = { username: user, password: pass };
            opts.authSource = 'admin';
        }

        await mongoose.connect(uri, opts);

        isConnected = true;
        console.log('✅ [MongoDB] Đã kết nối thành công tới Atlas cluster: aphim-super-cluster');
        console.log(`   DB: ${mongoose.connection.name} | Host: ${mongoose.connection.host}`);

        // Tự động khôi phục và bảo vệ cấu hình Trends 24h, DMCA/Hidden và Custom R2 Streams từ Cloud Database
        try {
            const trendsControl = require('./trendsControl');
            if (trendsControl && typeof trendsControl.syncWithDatabase === 'function') {
                trendsControl.syncWithDatabase().catch(err => {
                    console.warn('[MongoDB] Sync Trends error:', err.message);
                });
            }
        } catch (_) {}
        try {
            const moviesControl = require('./moviesControl');
            if (moviesControl && typeof moviesControl.syncWithDatabase === 'function') {
                moviesControl.syncWithDatabase().catch(err => {
                    console.warn('[MongoDB] Sync MoviesControl error:', err.message);
                });
            }
        } catch (_) {}
        try {
            const customStreams = require('./customStreams');
            if (customStreams && typeof customStreams.syncWithDatabase === 'function') {
                customStreams.syncWithDatabase().catch(err => {
                    console.warn('[MongoDB] Sync CustomStreams error:', err.message);
                });
            }
        } catch (_) {}


        mongoose.connection.on('disconnected', () => {
            console.warn('⚠️ [MongoDB] Mất kết nối — đang thử lại...');
            isConnected = false;
        });

        mongoose.connection.on('reconnected', () => {
            console.log('✅ [MongoDB] Đã kết nối lại thành công.');
            isConnected = true;
        });

    } catch (err) {
        console.error('❌ [MongoDB] Lỗi kết nối:', err.message);
        isConnected = false;
    }
}

module.exports = { connectMongoDB, mongoose, TV_QUERY_MAX_TIME_MS };

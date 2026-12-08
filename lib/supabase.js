/**
 * lib/supabase.js
 * Supabase client - dùng cho mọi thao tác DB phía server
 */
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabaseUrl  = process.env.SUPABASE_URL;
const supabaseAnon = process.env.SUPABASE_ANON_KEY;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

if (!supabaseUrl || !supabaseAnon) {
    console.error('❌ [Supabase] Thiếu SUPABASE_URL hoặc SUPABASE_ANON_KEY trong .env');
    process.exit(1);
}

const STATELESS_AUTH_OPTIONS = {
    auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false
    }
};

// Factory tạo Supabase anon client hoàn toàn stateless cho mỗi request login/refresh/verify
// Tránh tuyệt đối việc dùng chung in-memory session giữa các user/thiết bị
function createStatelessSupabaseClient() {
    return createClient(supabaseUrl, supabaseAnon, STATELESS_AUTH_OPTIONS);
}

// Client thường — dùng cho public queries (không bypass RLS, stateless)
const supabase = createClient(supabaseUrl, supabaseAnon, STATELESS_AUTH_OPTIONS);

// Admin client — bypass RLS, CHỈ dùng server-side
const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, STATELESS_AUTH_OPTIONS);

module.exports = { supabase, supabaseAdmin, createStatelessSupabaseClient };

/**
 * models/CoinLedger.js
 * Sổ cái Xu / XP / VIP bất biến (append-only audit ledger)
 */
const { mongoose } = require('../lib/mongodb');

const COIN_LEDGER_SOURCES = [
    'claim_streak',
    'mission_claim',
    'watch_reward',
    'achievement',
    'leaderboard_weekly',
    'leaderboard_monthly',
    'shop_purchase',
    'redeem_vip',
    'xu_topup',
    'admin_adjust',
    'admin_gamification',
    'grant_vip',
    'system'
];

const CoinLedgerSchema = new mongoose.Schema({
    user_id:        { type: String, required: true },
    user_name:      { type: String, default: '' },
    user_email:     { type: String, default: '' },
    source:         { type: String, enum: COIN_LEDGER_SOURCES, required: true },
    delta_xu:       { type: Number, default: 0 },
    delta_xp:       { type: Number, default: 0 },
    vip_days:       { type: Number, default: 0 },
    balance_before: { type: Number, default: null },
    balance_after:  { type: Number, default: null },
    season_key:     { type: String, default: '' },
    rank:           { type: Number, default: null },
    reason:         { type: String, default: '' },
    actor_type:     { type: String, enum: ['system', 'admin', 'user'], default: 'system' },
    actor_id:       { type: String, default: '' },
    actor_name:     { type: String, default: '' },
    metadata:       { type: mongoose.Schema.Types.Mixed, default: {} },
    created_at:     { type: Date, default: Date.now }
}, {
    timestamps: false,
    versionKey: false
});

CoinLedgerSchema.index({ created_at: -1 });
CoinLedgerSchema.index({ user_id: 1, created_at: -1 });
CoinLedgerSchema.index({ source: 1, created_at: -1 });
CoinLedgerSchema.index(
    { season_key: 1, source: 1, rank: 1 },
    {
        unique: true,
        partialFilterExpression: {
            rank: { $in: [1, 2, 3] },
            source: { $in: ['leaderboard_weekly', 'leaderboard_monthly'] }
        }
    }
);
CoinLedgerSchema.index(
    { season_key: 1, source: 1, user_id: 1 },
    {
        unique: true,
        partialFilterExpression: {
            source: { $in: ['leaderboard_weekly', 'leaderboard_monthly'] }
        }
    }
);

module.exports = mongoose.models.CoinLedger || mongoose.model('CoinLedger', CoinLedgerSchema);
module.exports.COIN_LEDGER_SOURCES = COIN_LEDGER_SOURCES;

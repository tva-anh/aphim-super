-- ============================================================================
-- Phase 2 Optional Migration: Supabase `public.profiles` Extended SSOT Columns
-- Date: 2026-12-08
-- Notes:
--   - 100% idempotent & non-destructive (ADD COLUMN IF NOT EXISTS only).
--   - Safe to run in Supabase Dashboard -> SQL Editor on production.
--   - Phase 1 works immediately without running this SQL because all extended
--     aesthetics are durably backed by MongoDB `Gamification` + `profiles` core.
--   - Once applied, `PUT /api/auth/profile` automatically persists all extended
--     columns directly into `public.profiles` without falling back to core-only.
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS equipped_frame_url   TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS equipped_frame_class TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS equipped_color       TEXT DEFAULT 'color_default',
  ADD COLUMN IF NOT EXISTS equipped_badge       TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS banner_aura          TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS profile_aura         TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS name_icon            TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS gender               TEXT DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS bio                  TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS birthday             TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_public            BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS profile_version      INTEGER NOT NULL DEFAULT 0;

-- Optional: ensure `public.profiles` is included in the `supabase_realtime`
-- publication so cross-instance `postgres_changes` listeners receive UPDATE events.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'profiles'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
    END IF;
  END IF;
END
$$;

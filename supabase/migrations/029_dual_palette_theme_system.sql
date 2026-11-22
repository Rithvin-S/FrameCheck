-- ============================================================================
-- Migration: 029_dual_palette_theme_system.sql
-- Description: Dual-Palette Theme System (Dark Mode + Light Mode)
-- Target: Supabase PostgreSQL (run after migrations 001 through 028)
-- Status: PREPARED & UNAPPLIED (DO NOT EXECUTE AUTOMATICALLY)
-- Author: FrameCheck Engineering
-- ============================================================================
-- This migration upgrades public.application_themes to store two complete
-- 6-color palettes per saved theme (Dark Mode + Light Mode = 12 HEX colors total).
-- User appearance preferences ('system', 'light', 'dark') remain independent
-- and persist in public.profiles.theme.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Extend public.application_themes with Light Palette Columns
-- ============================================================================

ALTER TABLE public.application_themes
  ADD COLUMN IF NOT EXISTS color_light_background text NOT NULL DEFAULT '#FFFFFF',
  ADD COLUMN IF NOT EXISTS color_light_primary text NOT NULL DEFAULT '#0D99FF',
  ADD COLUMN IF NOT EXISTS color_light_secondary text NOT NULL DEFAULT '#F0F0F0',
  ADD COLUMN IF NOT EXISTS color_light_accent text NOT NULL DEFAULT '#9747FF',
  ADD COLUMN IF NOT EXISTS color_light_accent_secondary text NOT NULL DEFAULT '#14AE5C',
  ADD COLUMN IF NOT EXISTS color_light_foreground text NOT NULL DEFAULT '#242424';

-- ============================================================================
-- 2. Hex Format Constraints for Light Palette Columns
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'application_themes_light_bg_hex'
  ) THEN
    ALTER TABLE public.application_themes
      ADD CONSTRAINT application_themes_light_bg_hex
        CHECK (color_light_background ~* '^#[0-9a-f]{6}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'application_themes_light_primary_hex'
  ) THEN
    ALTER TABLE public.application_themes
      ADD CONSTRAINT application_themes_light_primary_hex
        CHECK (color_light_primary ~* '^#[0-9a-f]{6}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'application_themes_light_secondary_hex'
  ) THEN
    ALTER TABLE public.application_themes
      ADD CONSTRAINT application_themes_light_secondary_hex
        CHECK (color_light_secondary ~* '^#[0-9a-f]{6}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'application_themes_light_accent_hex'
  ) THEN
    ALTER TABLE public.application_themes
      ADD CONSTRAINT application_themes_light_accent_hex
        CHECK (color_light_accent ~* '^#[0-9a-f]{6}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'application_themes_light_accent_sec_hex'
  ) THEN
    ALTER TABLE public.application_themes
      ADD CONSTRAINT application_themes_light_accent_sec_hex
        CHECK (color_light_accent_secondary ~* '^#[0-9a-f]{6}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'application_themes_light_fg_hex'
  ) THEN
    ALTER TABLE public.application_themes
      ADD CONSTRAINT application_themes_light_fg_hex
        CHECK (color_light_foreground ~* '^#[0-9a-f]{6}$');
  END IF;
END;
$$;

-- ============================================================================
-- 3. Upgrade reset_application_theme RPC to Reset Both Palettes
-- ============================================================================

CREATE OR REPLACE FUNCTION public.reset_application_theme(theme_id uuid)
RETURNS public.application_themes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_theme public.application_themes;
BEGIN
  -- Verify caller is an administrator
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied. Administrator privileges are required to reset themes.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.application_themes
  SET
    -- Authoritative Figma-inspired Dark Palette
    color_background = '#1E1E1E',
    color_primary = '#0D99FF',
    color_secondary = '#2C2C2C',
    color_accent = '#9747FF',
    color_accent_secondary = '#14AE5C',
    color_foreground = '#F5F5F5',
    -- Authoritative Figma-inspired Light Palette
    color_light_background = '#FFFFFF',
    color_light_primary = '#0D99FF',
    color_light_secondary = '#F0F0F0',
    color_light_accent = '#9747FF',
    color_light_accent_secondary = '#14AE5C',
    color_light_foreground = '#242424',
    updated_at = now()
  WHERE id = theme_id
  RETURNING * INTO v_theme;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target theme does not exist.'
      USING ERRCODE = 'P0002';
  END IF;

  RETURN v_theme;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_application_theme(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reset_application_theme(uuid) TO authenticated;

-- ============================================================================
-- 4. Backfill Existing Default Themes with Dual-Palette Colors
-- ============================================================================

-- Backfill default theme to modern Figma-inspired standard if present
UPDATE public.application_themes
SET
  color_background = '#1E1E1E',
  color_primary = '#0D99FF',
  color_secondary = '#2C2C2C',
  color_accent = '#9747FF',
  color_accent_secondary = '#14AE5C',
  color_foreground = '#F5F5F5',
  color_light_background = '#FFFFFF',
  color_light_primary = '#0D99FF',
  color_light_secondary = '#F0F0F0',
  color_light_accent = '#9747FF',
  color_light_accent_secondary = '#14AE5C',
  color_light_foreground = '#242424',
  updated_at = now()
WHERE is_default = true;

-- Backfill any row with null/missing light colors
UPDATE public.application_themes
SET
  color_light_background = '#FFFFFF',
  color_light_primary = '#0D99FF',
  color_light_secondary = '#F0F0F0',
  color_light_accent = '#9747FF',
  color_light_accent_secondary = '#14AE5C',
  color_light_foreground = '#242424'
WHERE color_light_background IS NULL;

COMMIT;

-- ============================================================================
-- Migration: 026_global_theme_management.sql
-- Description: Admin-Only Global Application Theme Management System
-- Target: Supabase PostgreSQL (run after migrations 001 through 025)
-- Author: FrameCheck Engineering
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Application Themes Table
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.application_themes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  color_background text NOT NULL,
  color_primary text NOT NULL,
  color_secondary text NOT NULL,
  color_accent text NOT NULL,
  color_accent_secondary text NOT NULL,
  color_foreground text NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  is_default boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- Strict name length constraints
  CONSTRAINT application_themes_name_length 
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),

  -- Strict 6-digit hex color format validation (guards against script/CSS injection)
  CONSTRAINT application_themes_bg_hex 
    CHECK (color_background ~* '^#[0-9a-f]{6}$'),
  CONSTRAINT application_themes_primary_hex 
    CHECK (color_primary ~* '^#[0-9a-f]{6}$'),
  CONSTRAINT application_themes_secondary_hex 
    CHECK (color_secondary ~* '^#[0-9a-f]{6}$'),
  CONSTRAINT application_themes_accent_hex 
    CHECK (color_accent ~* '^#[0-9a-f]{6}$'),
  CONSTRAINT application_themes_accent_sec_hex 
    CHECK (color_accent_secondary ~* '^#[0-9a-f]{6}$'),
  CONSTRAINT application_themes_fg_hex 
    CHECK (color_foreground ~* '^#[0-9a-f]{6}$')
);

-- ============================================================================
-- 2. Indexes & Unique Constraints
-- ============================================================================

-- Enforce strictly that at most ONE theme can be globally active at any time
CREATE UNIQUE INDEX IF NOT EXISTS idx_application_themes_single_active 
  ON public.application_themes (is_active) 
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_application_themes_is_active 
  ON public.application_themes (is_active);

CREATE INDEX IF NOT EXISTS idx_application_themes_created_at 
  ON public.application_themes (created_at DESC);

-- ============================================================================
-- 3. Row Level Security (RLS) & Permissions
-- ============================================================================

ALTER TABLE public.application_themes ENABLE ROW LEVEL SECURITY;

-- Explicit table-level privileges:
-- All authenticated users (and anon for public sign-in pages) can read themes.
-- Direct table modifications are strictly restricted; non-admin modification attempts fail.
REVOKE ALL ON public.application_themes FROM PUBLIC;
REVOKE ALL ON public.application_themes FROM anon;
GRANT SELECT ON public.application_themes TO anon;
GRANT SELECT ON public.application_themes TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.application_themes TO authenticated;

-- Policies:
-- Anyone (including reviewers, uploaders, and unauthenticated public sign-in views) can read active themes
DROP POLICY IF EXISTS "Anyone can view application themes" ON public.application_themes;
CREATE POLICY "Anyone can view application themes"
  ON public.application_themes
  FOR SELECT
  USING (true);

-- Only verified Admins can create new themes
DROP POLICY IF EXISTS "Only Admins can insert themes" ON public.application_themes;
CREATE POLICY "Only Admins can insert themes"
  ON public.application_themes
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

-- Only verified Admins can update theme configurations
DROP POLICY IF EXISTS "Only Admins can update themes" ON public.application_themes;
CREATE POLICY "Only Admins can update themes"
  ON public.application_themes
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Only verified Admins can delete themes, and the active theme cannot be deleted directly
DROP POLICY IF EXISTS "Only Admins can delete inactive themes" ON public.application_themes;
CREATE POLICY "Only Admins can delete inactive themes"
  ON public.application_themes
  FOR DELETE
  TO authenticated
  USING (public.is_admin() AND is_active = false);

-- ============================================================================
-- 4. Atomic Administration RPC Functions
-- ============================================================================

-- RPC 1: Atomically activate a theme globally
CREATE OR REPLACE FUNCTION public.activate_application_theme(theme_id uuid)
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
    RAISE EXCEPTION 'Access denied. Administrator privileges are required to activate themes.'
      USING ERRCODE = '42501';
  END IF;

  -- Ensure target theme exists
  SELECT * INTO v_theme FROM public.application_themes WHERE id = theme_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target theme does not exist.'
      USING ERRCODE = 'P0002';
  END IF;

  -- Deactivate all currently active themes
  UPDATE public.application_themes
  SET is_active = false, updated_at = now()
  WHERE is_active = true AND id <> theme_id;

  -- Activate selected theme
  UPDATE public.application_themes
  SET is_active = true, updated_at = now()
  WHERE id = theme_id
  RETURNING * INTO v_theme;

  RETURN v_theme;
END;
$$;

REVOKE ALL ON FUNCTION public.activate_application_theme(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_application_theme(uuid) TO authenticated;

-- RPC 2: Safely delete an inactive theme
CREATE OR REPLACE FUNCTION public.delete_application_theme(theme_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_active boolean;
  v_theme_count integer;
BEGIN
  -- Verify caller is an administrator
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied. Administrator privileges are required to delete themes.'
      USING ERRCODE = '42501';
  END IF;

  -- Verify theme exists and check active state
  SELECT is_active INTO v_is_active FROM public.application_themes WHERE id = theme_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target theme does not exist.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_is_active THEN
    RAISE EXCEPTION 'Cannot delete the currently active theme. Activate another theme first.'
      USING ERRCODE = '42501';
  END IF;

  -- Ensure at least one theme remains in the system
  SELECT count(*) INTO v_theme_count FROM public.application_themes;
  IF v_theme_count <= 1 THEN
    RAISE EXCEPTION 'Cannot delete the last remaining theme.'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.application_themes WHERE id = theme_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_application_theme(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_application_theme(uuid) TO authenticated;

-- RPC 3: Reset a theme's colors to the default FrameCheck emerald palette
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
    color_background = '#0B2F31',
    color_primary = '#14736E',
    color_secondary = '#5A6B3D',
    color_accent = '#F28C18',
    color_accent_secondary = '#F6823D',
    color_foreground = '#F2E9D8',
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
-- 5. Enable Supabase Realtime Broadcasting
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' 
      AND schemaname = 'public' 
      AND tablename = 'application_themes'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.application_themes;
  END IF;
END;
$$;

-- ============================================================================
-- 6. Initial Seed Data (Default & Curated Presets)
-- ============================================================================

-- Insert authoritative initial default theme if no themes exist yet
INSERT INTO public.application_themes (
  name,
  color_background,
  color_primary,
  color_secondary,
  color_accent,
  color_accent_secondary,
  color_foreground,
  is_active,
  is_default
)
SELECT
  'FrameCheck Emerald (Default)',
  '#0B2F31',
  '#14736E',
  '#5A6B3D',
  '#F28C18',
  '#F6823D',
  '#F2E9D8',
  true,
  true
WHERE NOT EXISTS (
  SELECT 1 FROM public.application_themes WHERE is_default = true OR is_active = true
);

-- Seed additional curated presets for immediate administrator convenience
INSERT INTO public.application_themes (
  name,
  color_background,
  color_primary,
  color_secondary,
  color_accent,
  color_accent_secondary,
  color_foreground,
  is_active,
  is_default
)
SELECT
  'Deep Midnight Plum',
  '#0C0420',
  '#7B4664',
  '#5D3C64',
  '#D39180',
  '#BA6E8F',
  '#FCF9FB',
  false,
  false
WHERE NOT EXISTS (
  SELECT 1 FROM public.application_themes WHERE name = 'Deep Midnight Plum'
);

INSERT INTO public.application_themes (
  name,
  color_background,
  color_primary,
  color_secondary,
  color_accent,
  color_accent_secondary,
  color_foreground,
  is_active,
  is_default
)
SELECT
  'Classic Slate',
  '#0F172A',
  '#2563EB',
  '#1E293B',
  '#38BDF8',
  '#60A5FA',
  '#F8FAFC',
  false,
  false
WHERE NOT EXISTS (
  SELECT 1 FROM public.application_themes WHERE name = 'Classic Slate'
);

COMMIT;

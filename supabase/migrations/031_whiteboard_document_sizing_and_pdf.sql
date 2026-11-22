-- ============================================================================
-- Migration 031: Whiteboard Custom Document Sizing & PDF Export Enhancements
-- Target: Supabase PostgreSQL (run after 001 through 030 migrations)
--
-- Status: PREPARED FOR REVIEW (DO NOT APPLY AUTOMATICALLY)
--
-- Architectural Note:
-- The collaborative batch whiteboard operates on an unrestricted, infinite
-- working canvas. Flowchart elements can be freely created, panned, zoomed, and
-- connected in any direction without fixed spatial limits.
--
-- The width and height columns in public.batch_whiteboards represent the
-- user-selected final document dimensions (artboard/export frame) used for:
-- 1. Document boundary guidelines and layout centering.
-- 2. Sizing and resolution for downloadable PDF flowchart exports.
--
-- This migration updates the width and height CHECK constraints on
-- public.batch_whiteboards to support document dimensions up to 30,000 px,
-- while retaining standard defaults (3840 x 2160).
-- ============================================================================

BEGIN;

-- 1. Relax width and height constraints on public.batch_whiteboards to support up to 30,000 px
DO $$
BEGIN
  -- Drop existing width/height check constraints if present
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'batch_whiteboards_width_check'
  ) THEN
    ALTER TABLE public.batch_whiteboards DROP CONSTRAINT batch_whiteboards_width_check;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'batch_whiteboards_height_check'
  ) THEN
    ALTER TABLE public.batch_whiteboards DROP CONSTRAINT batch_whiteboards_height_check;
  END IF;
END $$;

-- 2. Add upgraded bounds constraints (400 px to 30,000 px)
ALTER TABLE public.batch_whiteboards
  ADD CONSTRAINT batch_whiteboards_width_check
  CHECK (width >= 400 AND width <= 30000);

ALTER TABLE public.batch_whiteboards
  ADD CONSTRAINT batch_whiteboards_height_check
  CHECK (height >= 400 AND height <= 30000);

-- 3. Document architecture in table comments
COMMENT ON COLUMN public.batch_whiteboards.width IS
  'Document export width in pixels. Defines final saved document size and PDF export page width. Working canvas remains infinite.';

COMMENT ON COLUMN public.batch_whiteboards.height IS
  'Document export height in pixels. Defines final saved document size and PDF export page height. Working canvas remains infinite.';

COMMIT;

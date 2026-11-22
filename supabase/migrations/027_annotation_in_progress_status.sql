-- Migration 027: Annotation In-Progress Correction Status (Proposed, Unapplied)
-- ==============================================================================
-- FrameCheck 2.0: 3-State Correction Status Lifecycle Support
-- Target: Supabase PostgreSQL
--
-- PURPOSE:
-- The current public.annotations table enforces:
--   CONSTRAINT annotations_status_valid CHECK (status IN ('open', 'resolved'))
--   CONSTRAINT annotations_resolved_at_consistent CHECK (
--     (status = 'resolved' AND resolved_at IS NOT NULL)
--     OR (status = 'open' AND resolved_at IS NULL)
--   )
--
-- This migration extends the allowed values to include 'in_progress' ('being corrected')
-- so the database layer natively mirrors the UI's 3-state indicator:
--   1. 'open'        -> Newly marked (Red #EF4444)
--   2. 'in_progress' -> Being corrected (Orange #F59E0B)
--   3. 'resolved'    -> Error corrected (Green #22C55E)
--
-- INSTRUCTION COMPLIANCE:
-- This migration is prepared separately for review and has NOT been executed or applied.
-- ==============================================================================

BEGIN;

-- 1. Drop existing 2-state check constraint
ALTER TABLE public.annotations
  DROP CONSTRAINT IF EXISTS annotations_status_valid;

-- 2. Add 3-state check constraint
ALTER TABLE public.annotations
  ADD CONSTRAINT annotations_status_valid
  CHECK (status IN ('open', 'in_progress', 'resolved'));

-- 3. Update consistency check constraint for resolved_at timestamp
ALTER TABLE public.annotations
  DROP CONSTRAINT IF EXISTS annotations_resolved_at_consistent;

ALTER TABLE public.annotations
  ADD CONSTRAINT annotations_resolved_at_consistent
  CHECK (
    (status = 'resolved' AND resolved_at IS NOT NULL)
    OR (status IN ('open', 'in_progress') AND resolved_at IS NULL)
  );

-- 4. Create index on status including in_progress for active filtering
CREATE INDEX IF NOT EXISTS idx_annotations_image_status_extended
  ON public.annotations (image_id, status)
  WHERE deleted_at IS NULL;

COMMIT;

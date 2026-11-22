-- Migration 030: Independent Comment Correction Status Indicator (Proposed, Unapplied)
-- ==============================================================================
-- FrameCheck 2.0: Per-Comment Correction Status Support
-- Target: Supabase PostgreSQL
--
-- PURPOSE:
-- Extend the public.annotation_discussions table to support an independent
-- correction status for every individual comment in an annotation discussion thread:
--   1. 'new'         -> Newly reported issue (Red #EF4444)
--   2. 'in_progress' -> Issue is being worked on (Orange #F59E0B)
--   3. 'corrected'   -> Issue has been corrected (Green #22C55E)
--
-- Each comment retains its own independent lifecycle status without altering or
-- interfering with other comments or the parent annotation's overall status.
--
-- INSTRUCTION COMPLIANCE:
-- This migration is prepared separately for review and has NOT been executed or applied.
-- ==============================================================================

BEGIN;

-- 1. Add status column to annotation_discussions with default 'new'
ALTER TABLE public.annotation_discussions
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'new';

-- 2. Add check constraint for the 3 allowed statuses
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'annotation_discussions_status_check'
  ) THEN
    ALTER TABLE public.annotation_discussions
      ADD CONSTRAINT annotation_discussions_status_check
      CHECK (status IN ('new', 'in_progress', 'corrected'));
  END IF;
END $$;

-- 3. Backfill any existing discussion messages to default 'new' status
UPDATE public.annotation_discussions
SET status = 'new'
WHERE status IS NULL OR status NOT IN ('new', 'in_progress', 'corrected');

-- 4. Create index for fast status filtering and queries
CREATE INDEX IF NOT EXISTS idx_annotation_discussions_status
  ON public.annotation_discussions (annotation_id, status);

-- 5. Document column
COMMENT ON COLUMN public.annotation_discussions.status IS
  'Independent comment correction status: new (Red #EF4444), in_progress (Orange #F59E0B), or corrected (Green #22C55E).';

-- 6. Update discussion activity trigger to record status in metadata
CREATE OR REPLACE FUNCTION public.trg_log_discussion_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_annotation public.annotations%ROWTYPE;
  v_image public.batch_images%ROWTYPE;
  v_actor_name text;
  v_snippet text;
BEGIN
  SELECT * INTO v_annotation
  FROM public.annotations
  WHERE id = NEW.annotation_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_image
  FROM public.batch_images
  WHERE id = v_annotation.image_id;

  SELECT COALESCE(NULLIF(trim(display_name), ''), 'A reviewer') INTO v_actor_name
  FROM public.profiles
  WHERE id = NEW.user_id;

  v_actor_name := COALESCE(v_actor_name, 'A reviewer');
  v_snippet := COALESCE(substring(NEW.message from 1 for 120), '');

  -- 6a. Log activity event if batch_activity_events table exists
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'batch_activity_events'
  ) THEN
    INSERT INTO public.batch_activity_events (
      batch_id,
      event_type,
      occurred_at,
      actor_id,
      image_id,
      annotation_id,
      annotation_number,
      details,
      metadata
    ) VALUES (
      v_image.batch_id,
      'comment_added',
      NEW.created_at,
      NEW.user_id,
      v_annotation.image_id,
      v_annotation.id,
      v_annotation.annotation_number,
      v_actor_name || ' replied to #' || v_annotation.annotation_number || ': "' || v_snippet || '"',
      jsonb_build_object(
        'discussion_id', NEW.id,
        'reply_preview', v_snippet,
        'actor_name', v_actor_name,
        'status', NEW.status
      )
    );
  END IF;

  -- 6b. Notify annotation creator if creator is not the reply author
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'notifications'
  ) AND v_annotation.created_by IS NOT NULL AND v_annotation.created_by <> NEW.user_id THEN
    INSERT INTO public.notifications (
      recipient_id,
      actor_id,
      type,
      title,
      message,
      batch_id,
      image_id,
      annotation_id,
      data
    ) VALUES (
      v_annotation.created_by,
      NEW.user_id,
      'mention',
      v_actor_name || ' replied to your annotation #' || v_annotation.annotation_number,
      v_snippet,
      v_image.batch_id,
      v_annotation.image_id,
      v_annotation.id,
      jsonb_build_object(
        'actorName', v_actor_name,
        'annotationNumber', v_annotation.annotation_number,
        'displayNumber', v_annotation.annotation_number,
        'discussionId', NEW.id,
        'status', NEW.status
      )
    );
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;

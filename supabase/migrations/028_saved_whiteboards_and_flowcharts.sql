-- ============================================================================
-- Migration 028: Saved Whiteboards per Batch & Flowchart Diagram Elements
-- Target: Supabase PostgreSQL (run after 001 through 027 migrations)
--
-- Introduces:
-- 1. public.batch_whiteboards table for multiple saved whiteboards per batch
--    with customizable canvas dimensions (width, height), naming, and audit timestamps.
-- 2. Associates public.batch_whiteboard_elements with batch_whiteboards(id)
--    via whiteboard_id column.
-- 3. Backfills default 'Main Whiteboard' rows for existing batches with elements
--    to guarantee complete data preservation.
-- 4. Expands element type CHECK constraint to support flowchart shapes
--    (rounded_rectangle, diamond, parallelogram, document, cylinder) and
--    connector types (line, elbow_arrow, curved_arrow, connector).
-- 5. Row Level Security policies enforcing batch-level access control:
--    - SELECT: Uploaders, Reviewers, and Admins can view boards for accessible batches.
--    - INSERT/UPDATE/DELETE: Only Reviewers and Admins can create, edit, or delete boards.
-- 6. Supabase Realtime publication configuration for batch_whiteboards.
-- ============================================================================

BEGIN;

-- 1. Create public.batch_whiteboards table
CREATE TABLE IF NOT EXISTS public.batch_whiteboards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT 'Main Whiteboard',
  width integer NOT NULL DEFAULT 3840 CHECK (width >= 400 AND width <= 20000),
  height integer NOT NULL DEFAULT 2160 CHECK (height >= 400 AND height <= 20000),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz DEFAULT NULL
);

-- Indices for performance and filtering active boards per batch
CREATE INDEX IF NOT EXISTS idx_batch_whiteboards_batch
  ON public.batch_whiteboards (batch_id, created_at ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_batch_whiteboards_creator
  ON public.batch_whiteboards (created_by);

-- Automatic updated_at trigger for batch_whiteboards
CREATE OR REPLACE FUNCTION public.set_batch_whiteboard_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_batch_whiteboard_updated_at() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_set_batch_whiteboard_updated_at ON public.batch_whiteboards;
CREATE TRIGGER trg_set_batch_whiteboard_updated_at
  BEFORE UPDATE ON public.batch_whiteboards
  FOR EACH ROW
  EXECUTE FUNCTION public.set_batch_whiteboard_updated_at();

-- 2. Add whiteboard_id column to public.batch_whiteboard_elements
ALTER TABLE public.batch_whiteboard_elements
  ADD COLUMN IF NOT EXISTS whiteboard_id uuid REFERENCES public.batch_whiteboards(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_batch_whiteboard_elements_whiteboard
  ON public.batch_whiteboard_elements (whiteboard_id, z_index ASC);

-- 3. Data Preservation: Backfill default whiteboard row for any existing elements
DO $$
DECLARE
  rec RECORD;
  new_board_id uuid;
BEGIN
  FOR rec IN (
    SELECT DISTINCT b.id AS batch_id, b.owner_id
    FROM public.batches b
    JOIN public.batch_whiteboard_elements bwe ON bwe.batch_id = b.id
    WHERE bwe.whiteboard_id IS NULL
  ) LOOP
    -- Create default whiteboard for this batch
    INSERT INTO public.batch_whiteboards (batch_id, name, width, height, created_by)
    VALUES (rec.batch_id, 'Main Whiteboard', 3840, 2160, rec.owner_id)
    RETURNING id INTO new_board_id;

    -- Update existing elements to reference the new default whiteboard
    UPDATE public.batch_whiteboard_elements
    SET whiteboard_id = new_board_id
    WHERE batch_id = rec.batch_id AND whiteboard_id IS NULL;
  END LOOP;
END $$;

-- 4. Expand element type CHECK constraint for flowchart shapes and connectors
ALTER TABLE public.batch_whiteboard_elements
  DROP CONSTRAINT IF EXISTS batch_whiteboard_elements_type_check;

ALTER TABLE public.batch_whiteboard_elements
  ADD CONSTRAINT batch_whiteboard_elements_type_check
  CHECK (type IN (
    'sticky',
    'text',
    'rectangle',
    'circle',
    'arrow',
    'pencil',
    'rounded_rectangle',
    'diamond',
    'parallelogram',
    'document',
    'cylinder',
    'line',
    'elbow_arrow',
    'curved_arrow',
    'connector'
  ));

-- 5. Enable Row Level Security on batch_whiteboards
ALTER TABLE public.batch_whiteboards ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.batch_whiteboards FROM anon;
REVOKE ALL ON public.batch_whiteboards FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.batch_whiteboards TO authenticated;

-- RLS Policies for batch_whiteboards
-- SELECT: Users authorized to view the batch (Reviewers, Admins, Batch Owners)
DROP POLICY IF EXISTS batch_whiteboards_select_authorized ON public.batch_whiteboards;
CREATE POLICY batch_whiteboards_select_authorized
  ON public.batch_whiteboards
  FOR SELECT
  TO authenticated
  USING (
    deleted_at IS NULL
    AND public.can_view_batch(batch_id)
  );

-- INSERT: Only Reviewers and Admins can create whiteboards
DROP POLICY IF EXISTS batch_whiteboards_insert_authorized ON public.batch_whiteboards;
CREATE POLICY batch_whiteboards_insert_authorized
  ON public.batch_whiteboards
  FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND public.can_collaborate_on_batch_whiteboard(batch_id)
  );

-- UPDATE: Reviewer creators and Admins can update board settings (name, dimensions, soft delete)
DROP POLICY IF EXISTS batch_whiteboards_update_authorized ON public.batch_whiteboards;
CREATE POLICY batch_whiteboards_update_authorized
  ON public.batch_whiteboards
  FOR UPDATE
  TO authenticated
  USING (
    (created_by = auth.uid() OR public.is_reviewer_or_admin())
    AND public.can_collaborate_on_batch_whiteboard(batch_id)
  )
  WITH CHECK (
    (created_by = auth.uid() OR public.is_reviewer_or_admin())
    AND public.can_collaborate_on_batch_whiteboard(batch_id)
  );

-- DELETE: Reviewer creators and Admins can delete boards
DROP POLICY IF EXISTS batch_whiteboards_delete_authorized ON public.batch_whiteboards;
CREATE POLICY batch_whiteboards_delete_authorized
  ON public.batch_whiteboards
  FOR DELETE
  TO authenticated
  USING (
    (created_by = auth.uid() OR public.is_reviewer_or_admin())
    AND public.can_collaborate_on_batch_whiteboard(batch_id)
  );

-- 6. Enable Realtime publication for batch_whiteboards
ALTER TABLE public.batch_whiteboards REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'batch_whiteboards'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.batch_whiteboards;
    END IF;
  END IF;
END $$;

COMMIT;

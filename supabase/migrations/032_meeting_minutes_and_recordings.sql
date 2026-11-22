-- Phase 2: AI Meeting Minutes (M.O.M.) & Review Call Recordings
-- Target: Supabase PostgreSQL (run after migrations 001 through 031)
-- Implements secure storage and data foundation for AI-generated Meeting Minutes:
-- 1. Meeting recordings tracking and WebRTC speaker timeline telemetry (with consent audit)
-- 2. Structured AI Meeting Minutes with discussions, agreements, disagreements, action items, unresolved items, and raw transcript
-- 3. Notification and delivery audit logging with lease-token worker concurrency control and retry bounds
-- 4. Private storage bucket configuration with path-level RLS policies and physical object verification
-- 5. Foundational Security-Definer RPCs with strict authorization, NULL-safe boundaries, state machines, and role scoping

BEGIN;

-- ============================================================================
-- 1. Parent Constraint: Ensure Composite Foreign Key Reference on Calls
-- ============================================================================

-- Ensure public.batch_review_calls has a unique constraint on (id, batch_id)
-- qualified by both table and schema so child tables can enforce composite foreign keys.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'uq_batch_review_calls_id_batch_id'
      AND n.nspname = 'public'
      AND t.relname = 'batch_review_calls'
  ) THEN
    ALTER TABLE public.batch_review_calls
      ADD CONSTRAINT uq_batch_review_calls_id_batch_id UNIQUE (id, batch_id);
  END IF;
END;
$$;


-- ============================================================================
-- 2. Meeting Recordings Table
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.meeting_recordings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_call_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  storage_path text NOT NULL,
  file_size_bytes bigint NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0 AND file_size_bytes <= 262144000),
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0 AND duration_seconds <= 86400),
  mime_type text NOT NULL DEFAULT 'audio/webm' CHECK (
    mime_type IN ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav')
    OR mime_type LIKE 'audio/webm;%'
    OR mime_type LIKE 'audio/ogg;%'
    OR mime_type LIKE 'audio/mp4;%'
    OR mime_type LIKE 'audio/wav;%'
  ),
  speaker_timeline jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'recording' CHECK (status IN ('recording', 'uploaded', 'processing', 'ready', 'failed')),
  recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  consent_recorded boolean NOT NULL DEFAULT true CHECK (consent_recorded = true),
  consent_recorded_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- Relational integrity: recording MUST belong to the exact call and batch
  CONSTRAINT fk_meeting_recordings_call_batch
    FOREIGN KEY (review_call_id, batch_id)
    REFERENCES public.batch_review_calls (id, batch_id)
    ON DELETE CASCADE,

  -- Unique composite constraint for child meeting_minutes foreign key reference
  CONSTRAINT uq_meeting_recordings_composite
    UNIQUE (id, review_call_id, batch_id),

  -- Storage path uniqueness: one file record per physical storage path
  CONSTRAINT uq_meeting_recordings_storage_path
    UNIQUE (storage_path)
);

-- Ensure only one active/ready recording can exist per review call session
CREATE UNIQUE INDEX IF NOT EXISTS uq_meeting_recordings_call
  ON public.meeting_recordings (review_call_id)
  WHERE status <> 'failed';

CREATE INDEX IF NOT EXISTS idx_meeting_recordings_call_id
  ON public.meeting_recordings (review_call_id);

CREATE INDEX IF NOT EXISTS idx_meeting_recordings_batch_id
  ON public.meeting_recordings (batch_id);

CREATE INDEX IF NOT EXISTS idx_meeting_recordings_status
  ON public.meeting_recordings (status);

-- Check trigger for speaker_timeline array format
CREATE OR REPLACE FUNCTION public.check_meeting_recordings_speaker_timeline_is_array()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF jsonb_typeof(NEW.speaker_timeline) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'speaker_timeline must be a JSON array';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_check_meeting_recordings_speaker_timeline ON public.meeting_recordings;
CREATE TRIGGER trg_check_meeting_recordings_speaker_timeline
  BEFORE INSERT OR UPDATE OF speaker_timeline
  ON public.meeting_recordings
  FOR EACH ROW
  EXECUTE FUNCTION public.check_meeting_recordings_speaker_timeline_is_array();


-- ============================================================================
-- 3. Meeting Minutes Table (Structured Discussions, Agreements, Decisions)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.meeting_minutes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_call_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  recording_id uuid,
  overview text NOT NULL DEFAULT '',
  discussions jsonb NOT NULL DEFAULT '[]'::jsonb,
  agreements jsonb NOT NULL DEFAULT '[]'::jsonb,
  disagreements jsonb NOT NULL DEFAULT '[]'::jsonb,
  action_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  unresolved_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  raw_transcript jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'generating' CHECK (status IN ('generating', 'draft', 'approved', 'rejected')),
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  pdf_storage_path text,
  revision_notes text,
  revision_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- Relational integrity: minutes MUST belong to the exact call and batch
  CONSTRAINT fk_meeting_minutes_call_batch
    FOREIGN KEY (review_call_id, batch_id)
    REFERENCES public.batch_review_calls (id, batch_id)
    ON DELETE CASCADE,

  -- Exactly one set of meeting minutes per review call session
  CONSTRAINT uq_meeting_minutes_review_call
    UNIQUE (review_call_id),

  -- Standalone foreign key: Sets recording_id to NULL if recording is deleted
  CONSTRAINT fk_meeting_minutes_recording
    FOREIGN KEY (recording_id)
    REFERENCES public.meeting_recordings (id)
    ON DELETE SET NULL
);

-- At most one meeting minutes record associated per recording
CREATE UNIQUE INDEX IF NOT EXISTS uq_meeting_minutes_recording_id
  ON public.meeting_minutes (recording_id)
  WHERE recording_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_meeting_minutes_call_id
  ON public.meeting_minutes (review_call_id);

CREATE INDEX IF NOT EXISTS idx_meeting_minutes_batch_id
  ON public.meeting_minutes (batch_id);

CREATE INDEX IF NOT EXISTS idx_meeting_minutes_status
  ON public.meeting_minutes (status);

-- Composite foreign key enforcement with PostgreSQL 15+ column-specific ON DELETE SET NULL (recording_id)
DO $$
BEGIN
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'fk_meeting_minutes_recording_composite'
    ) THEN
      ALTER TABLE public.meeting_minutes
        ADD CONSTRAINT fk_meeting_minutes_recording_composite
        FOREIGN KEY (recording_id, review_call_id, batch_id)
        REFERENCES public.meeting_recordings (id, review_call_id, batch_id)
        ON DELETE SET NULL (recording_id);
    END IF;
  EXCEPTION WHEN syntax_error OR feature_not_supported THEN
    -- Graceful fallback for legacy PostgreSQL versions (< 15):
    -- The single-column FK fk_meeting_minutes_recording handles ON DELETE SET NULL,
    -- while trigger trg_validate_meeting_minutes_recording_rel enforces composite integrity.
    NULL;
  END;
END;
$$;

-- Check trigger for structured JSON array columns in meeting_minutes
CREATE OR REPLACE FUNCTION public.check_meeting_minutes_json_arrays()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF jsonb_typeof(NEW.discussions) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'discussions must be a JSON array';
  END IF;
  IF jsonb_typeof(NEW.agreements) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'agreements must be a JSON array';
  END IF;
  IF jsonb_typeof(NEW.disagreements) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'disagreements must be a JSON array';
  END IF;
  IF jsonb_typeof(NEW.action_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'action_items must be a JSON array';
  END IF;
  IF jsonb_typeof(NEW.unresolved_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'unresolved_items must be a JSON array';
  END IF;
  IF jsonb_typeof(NEW.raw_transcript) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'raw_transcript must be a JSON array';
  END IF;
  IF jsonb_typeof(NEW.revision_history) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'revision_history must be a JSON array';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_check_meeting_minutes_json_arrays ON public.meeting_minutes;
CREATE TRIGGER trg_check_meeting_minutes_json_arrays
  BEFORE INSERT OR UPDATE OF discussions, agreements, disagreements, action_items, unresolved_items, raw_transcript, revision_history
  ON public.meeting_minutes
  FOR EACH ROW
  EXECUTE FUNCTION public.check_meeting_minutes_json_arrays();


-- Dual-layer runtime validation for minutes recording relationship
CREATE OR REPLACE FUNCTION public.validate_meeting_minutes_recording_rel()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_rec_call_id uuid;
  v_rec_batch_id uuid;
BEGIN
  IF NEW.recording_id IS NOT NULL THEN
    SELECT review_call_id, batch_id
    INTO v_rec_call_id, v_rec_batch_id
    FROM public.meeting_recordings
    WHERE id = NEW.recording_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Referenced recording does not exist';
    END IF;

    IF v_rec_call_id <> NEW.review_call_id OR v_rec_batch_id <> NEW.batch_id THEN
      RAISE EXCEPTION 'Referenced recording does not belong to the same call and batch';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_meeting_minutes_recording_rel ON public.meeting_minutes;
CREATE TRIGGER trg_validate_meeting_minutes_recording_rel
  BEFORE INSERT OR UPDATE OF recording_id, review_call_id, batch_id
  ON public.meeting_minutes
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_meeting_minutes_recording_rel();


-- ============================================================================
-- 4. Meeting Minutes Email Logs Table (Worker Leases, Idempotency & Retries)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.meeting_minutes_email_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  minutes_id uuid NOT NULL REFERENCES public.meeting_minutes(id) ON DELETE CASCADE,
  recipient_email text NOT NULL,
  recipient_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'delivered', 'failed')),
  failure_details text,
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  sent_at timestamptz,
  claim_token uuid,
  claimed_at timestamptz,
  idempotency_key text NOT NULL DEFAULT gen_random_uuid()::text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_meeting_minutes_email_logs_minutes_id
  ON public.meeting_minutes_email_logs (minutes_id);

CREATE INDEX IF NOT EXISTS idx_meeting_minutes_email_logs_status
  ON public.meeting_minutes_email_logs (status);

CREATE INDEX IF NOT EXISTS idx_meeting_minutes_email_logs_claimed_at
  ON public.meeting_minutes_email_logs (claimed_at);

CREATE INDEX IF NOT EXISTS idx_meeting_minutes_email_logs_retry_count
  ON public.meeting_minutes_email_logs (retry_count);

-- Partial unique index: Only one active pending/processing dispatch per minutes and recipient
CREATE UNIQUE INDEX IF NOT EXISTS uq_meeting_minutes_email_active
  ON public.meeting_minutes_email_logs (minutes_id, lower(recipient_email))
  WHERE status IN ('pending', 'processing');

-- Partial unique index: Successful delivery is unique per minutes and recipient
CREATE UNIQUE INDEX IF NOT EXISTS uq_meeting_minutes_email_delivered
  ON public.meeting_minutes_email_logs (minutes_id, lower(recipient_email))
  WHERE status = 'delivered';


-- Automatically maintain updated_at timestamps
CREATE OR REPLACE FUNCTION public.update_meeting_timestamp()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_update_timestamp_meeting_recordings ON public.meeting_recordings;
CREATE TRIGGER trg_update_timestamp_meeting_recordings
  BEFORE UPDATE ON public.meeting_recordings
  FOR EACH ROW EXECUTE FUNCTION public.update_meeting_timestamp();

DROP TRIGGER IF EXISTS trg_update_timestamp_meeting_minutes ON public.meeting_minutes;
CREATE TRIGGER trg_update_timestamp_meeting_minutes
  BEFORE UPDATE ON public.meeting_minutes
  FOR EACH ROW EXECUTE FUNCTION public.update_meeting_timestamp();

DROP TRIGGER IF EXISTS trg_update_timestamp_meeting_minutes_email_logs ON public.meeting_minutes_email_logs;
CREATE TRIGGER trg_update_timestamp_meeting_minutes_email_logs
  BEFORE UPDATE ON public.meeting_minutes_email_logs
  FOR EACH ROW EXECUTE FUNCTION public.update_meeting_timestamp();


-- ============================================================================
-- 5. Row-Level Security (RLS) Configuration
-- ============================================================================

ALTER TABLE public.meeting_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_minutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_minutes_email_logs ENABLE ROW LEVEL SECURITY;

-- Explicit table privileges: Direct table INSERT, UPDATE, and DELETE are strictly revoked from all client roles;
-- state transitions, recordings, and minutes are mediated exclusively by security-definer RPCs.
REVOKE ALL ON public.meeting_recordings FROM PUBLIC;
REVOKE ALL ON public.meeting_recordings FROM anon;
GRANT SELECT ON public.meeting_recordings TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.meeting_recordings FROM authenticated;

REVOKE ALL ON public.meeting_minutes FROM PUBLIC;
REVOKE ALL ON public.meeting_minutes FROM anon;
GRANT SELECT ON public.meeting_minutes TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.meeting_minutes FROM authenticated;

REVOKE ALL ON public.meeting_minutes_email_logs FROM PUBLIC;
REVOKE ALL ON public.meeting_minutes_email_logs FROM anon;
GRANT SELECT ON public.meeting_minutes_email_logs TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.meeting_minutes_email_logs FROM authenticated;

-- Meeting Recordings RLS: Reviewers and Admins can view recordings for batches they can access
DROP POLICY IF EXISTS "meeting_recordings_select_reviewer_admin" ON public.meeting_recordings;
CREATE POLICY "meeting_recordings_select_reviewer_admin"
  ON public.meeting_recordings
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(public.is_reviewer_or_admin(), false)
    AND public.can_view_batch(batch_id)
  );

-- Meeting Minutes RLS: Reviewers and Admins can view minutes for batches they can access
DROP POLICY IF EXISTS "meeting_minutes_select_reviewer_admin" ON public.meeting_minutes;
CREATE POLICY "meeting_minutes_select_reviewer_admin"
  ON public.meeting_minutes
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(public.is_reviewer_or_admin(), false)
    AND public.can_view_batch(batch_id)
  );

-- Email Logs RLS: Reviewers and Admins can view email logs for minutes they can access
DROP POLICY IF EXISTS "meeting_minutes_email_logs_select_reviewer_admin" ON public.meeting_minutes_email_logs;
CREATE POLICY "meeting_minutes_email_logs_select_reviewer_admin"
  ON public.meeting_minutes_email_logs
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(public.is_reviewer_or_admin(), false)
    AND EXISTS (
      SELECT 1 FROM public.meeting_minutes m
      WHERE m.id = meeting_minutes_email_logs.minutes_id
        AND public.can_view_batch(m.batch_id)
    )
  );


-- ============================================================================
-- 6. Storage Bucket and Storage RLS Policies
-- ============================================================================

-- Ensure the private storage bucket exists
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'review-recordings',
  'review-recordings',
  false,
  262144000, -- 250 MB
  ARRAY[
    'audio/webm',
    'audio/webm;codecs=opus',
    'audio/ogg',
    'audio/ogg;codecs=opus',
    'audio/mp4',
    'audio/wav',
    'application/pdf'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 262144000,
  allowed_mime_types = ARRAY[
    'audio/webm',
    'audio/webm;codecs=opus',
    'audio/ogg',
    'audio/ogg;codecs=opus',
    'audio/mp4',
    'audio/wav',
    'application/pdf'
  ];

-- Storage path access validation helper
CREATE OR REPLACE FUNCTION public.can_access_recording_storage_path(
  object_name text,
  require_write boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_parts text[];
  v_batch_id uuid;
  v_call_id uuid;
  v_caller_id uuid;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN false;
  END IF;

  IF NOT COALESCE(public.is_reviewer_or_admin(), false) THEN
    RETURN false;
  END IF;

  v_parts := storage.foldername(object_name);
  -- Path structure: batches / <batch_id> / calls / <call_id> / (recordings|minutes) / <filename>
  IF array_length(v_parts, 1) < 4 OR v_parts[1] <> 'batches' OR v_parts[3] <> 'calls' THEN
    RETURN false;
  END IF;

  BEGIN
    v_batch_id := v_parts[2]::uuid;
    v_call_id := v_parts[4]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;

  IF NOT public.can_view_batch(v_batch_id) THEN
    RETURN false;
  END IF;

  IF require_write THEN
    -- Write requires call host or system administrator
    RETURN COALESCE(public.is_admin(), false) OR EXISTS (
      SELECT 1 FROM public.batch_review_calls
      WHERE id = v_call_id AND batch_id = v_batch_id AND host_id = v_caller_id
    );
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.can_access_recording_storage_path FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_recording_storage_path FROM anon;
GRANT EXECUTE ON FUNCTION public.can_access_recording_storage_path TO authenticated;

-- Storage SELECT Policy: Path-scoped batch access check
DROP POLICY IF EXISTS "review_recordings_select_policy" ON storage.objects;
CREATE POLICY "review_recordings_select_policy"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'review-recordings'
    AND public.can_access_recording_storage_path(name, false)
  );

-- Storage INSERT Policy: Only authorized call host or admin may upload
DROP POLICY IF EXISTS "review_recordings_insert_policy" ON storage.objects;
CREATE POLICY "review_recordings_insert_policy"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'review-recordings'
    AND public.can_access_recording_storage_path(name, true)
  );

-- Storage DELETE Policy: Admins or the object owner may delete
DROP POLICY IF EXISTS "review_recordings_delete_policy" ON storage.objects;
CREATE POLICY "review_recordings_delete_policy"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'review-recordings'
    AND (
      public.is_admin() IS TRUE
      OR owner::text = (auth.uid())::text
    )
  );


-- ============================================================================
-- 7. Security Definer RPCs (NULL-Safe & Fail-Closed)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 7.1. create_meeting_recording
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_meeting_recording(
  p_review_call_id uuid,
  p_batch_id uuid,
  p_storage_path text,
  p_mime_type text DEFAULT 'audio/webm'
)
RETURNS public.meeting_recordings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_call public.batch_review_calls;
  v_recording public.meeting_recordings;
  v_clean_mime text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT COALESCE(public.is_reviewer_or_admin(), false) THEN
    RAISE EXCEPTION 'Only reviewers and administrators can create recordings';
  END IF;

  IF NOT public.can_view_batch(p_batch_id) THEN
    RAISE EXCEPTION 'Access denied: not authorized for batch %', p_batch_id;
  END IF;

  -- Serialize recording creation per call to eliminate concurrent creation races
  PERFORM pg_advisory_xact_lock(hashtext('recording_create:' || p_review_call_id::text));

  SELECT * INTO v_call
  FROM public.batch_review_calls
  WHERE id = p_review_call_id AND batch_id = p_batch_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review call % not found for batch %', p_review_call_id, p_batch_id;
  END IF;

  -- Fail-closed host authorization: NULL host cannot bypass
  IF NOT (COALESCE(public.is_admin(), false) OR (v_call.host_id IS NOT NULL AND v_call.host_id = v_caller_id)) THEN
    RAISE EXCEPTION 'Only the call host or an administrator can create a recording';
  END IF;

  IF v_call.status IS NULL OR v_call.status <> 'active' THEN
    RAISE EXCEPTION 'Cannot record a review call that is not active. Current call status: %', COALESCE(v_call.status, 'NULL');
  END IF;

  IF p_storage_path IS NULL OR p_storage_path NOT LIKE 'batches/' || p_batch_id::text || '/calls/' || p_review_call_id::text || '/recordings/%' THEN
    RAISE EXCEPTION 'Invalid recording storage path format: %', p_storage_path;
  END IF;

  v_clean_mime := lower(btrim(COALESCE(p_mime_type, 'audio/webm')));
  IF NOT (
    v_clean_mime IN ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav')
    OR v_clean_mime LIKE 'audio/webm;%'
    OR v_clean_mime LIKE 'audio/ogg;%'
    OR v_clean_mime LIKE 'audio/mp4;%'
    OR v_clean_mime LIKE 'audio/wav;%'
  ) THEN
    RAISE EXCEPTION 'Unsupported recording MIME type: %', v_clean_mime;
  END IF;

  -- Return existing active recording if one already exists for this call
  SELECT * INTO v_recording
  FROM public.meeting_recordings
  WHERE review_call_id = p_review_call_id
    AND status IN ('recording', 'uploaded', 'processing', 'ready')
  LIMIT 1;

  IF FOUND THEN
    RETURN v_recording;
  END IF;

  INSERT INTO public.meeting_recordings (
    review_call_id,
    batch_id,
    storage_path,
    mime_type,
    status,
    recorded_by,
    consent_recorded,
    consent_recorded_at,
    created_at,
    updated_at
  ) VALUES (
    p_review_call_id,
    p_batch_id,
    p_storage_path,
    v_clean_mime,
    'recording',
    v_caller_id,
    true,
    now(),
    now(),
    now()
  )
  RETURNING * INTO v_recording;

  RETURN v_recording;
END;
$$;

REVOKE ALL ON FUNCTION public.create_meeting_recording FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_meeting_recording FROM anon;
GRANT EXECUTE ON FUNCTION public.create_meeting_recording TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_meeting_recording TO service_role;


-- ----------------------------------------------------------------------------
-- 7.2. update_meeting_recording_status (Client facing)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_meeting_recording_status(
  p_recording_id uuid,
  p_status text,
  p_file_size_bytes bigint DEFAULT NULL,
  p_duration_seconds integer DEFAULT NULL,
  p_speaker_timeline jsonb DEFAULT NULL
)
RETURNS public.meeting_recordings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_rec public.meeting_recordings;
  v_storage_obj record;
  v_eff_size bigint;
  v_eff_duration integer;
  v_stored_size bigint;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT COALESCE(public.is_reviewer_or_admin(), false) THEN
    RAISE EXCEPTION 'Only reviewers and administrators can update recording status';
  END IF;

  SELECT * INTO v_rec
  FROM public.meeting_recordings
  WHERE id = p_recording_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting recording % not found', p_recording_id;
  END IF;

  -- Fail-closed creator check: NULL recorded_by cannot bypass
  IF NOT (COALESCE(public.is_admin(), false) OR (v_rec.recorded_by IS NOT NULL AND v_rec.recorded_by = v_caller_id)) THEN
    RAISE EXCEPTION 'Only the recording creator or an administrator can update this recording';
  END IF;

  -- Client state transitions are strictly restricted from 'recording' to 'uploaded' or 'failed'
  IF v_rec.status IS NULL OR v_rec.status <> 'recording' THEN
    RAISE EXCEPTION 'Status transition not permitted via client update. Current status: %', COALESCE(v_rec.status, 'NULL');
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('uploaded', 'failed') THEN
    RAISE EXCEPTION 'Invalid target status for client update: %', COALESCE(p_status, 'NULL');
  END IF;

  IF p_speaker_timeline IS NOT NULL AND jsonb_typeof(p_speaker_timeline) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_speaker_timeline must be a JSON array';
  END IF;

  v_eff_size := COALESCE(p_file_size_bytes, v_rec.file_size_bytes);
  v_eff_duration := COALESCE(p_duration_seconds, v_rec.duration_seconds);

  IF p_status = 'uploaded' THEN
    -- Verify physical audio file in storage.objects and cross-validate size
    SELECT id, owner, metadata INTO v_storage_obj
    FROM storage.objects
    WHERE bucket_id = 'review-recordings'
      AND name = v_rec.storage_path;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Recording audio file does not exist in storage: %', v_rec.storage_path;
    END IF;

    -- Inspect actual physical object size if available
    IF v_storage_obj.metadata ? 'size' THEN
      v_stored_size := (v_storage_obj.metadata->>'size')::bigint;
      IF v_stored_size > 0 THEN
        v_eff_size := v_stored_size;
      END IF;
    END IF;

    IF v_eff_size <= 0 OR v_eff_size > 262144000 THEN
      RAISE EXCEPTION 'Recording file size must be between 1 byte and 250MB. Received: %', v_eff_size;
    END IF;

    IF v_eff_duration <= 0 OR v_eff_duration > 86400 THEN
      RAISE EXCEPTION 'Recording duration must be between 1 second and 24 hours. Received: %', v_eff_duration;
    END IF;
  END IF;

  UPDATE public.meeting_recordings
  SET
    status = p_status,
    file_size_bytes = v_eff_size,
    duration_seconds = v_eff_duration,
    speaker_timeline = COALESCE(p_speaker_timeline, speaker_timeline),
    updated_at = now()
  WHERE id = p_recording_id
  RETURNING * INTO v_rec;

  RETURN v_rec;
END;
$$;

REVOKE ALL ON FUNCTION public.update_meeting_recording_status FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_meeting_recording_status FROM anon;
GRANT EXECUTE ON FUNCTION public.update_meeting_recording_status TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_meeting_recording_status TO service_role;


-- ----------------------------------------------------------------------------
-- 7.3. complete_meeting_recording_processing (Service Role Only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_meeting_recording_processing(
  p_recording_id uuid,
  p_status text,
  p_file_size_bytes bigint DEFAULT NULL,
  p_duration_seconds integer DEFAULT NULL,
  p_speaker_timeline jsonb DEFAULT NULL
)
RETURNS public.meeting_recordings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_rec public.meeting_recordings;
  v_storage_obj record;
  v_eff_size bigint;
  v_eff_duration integer;
  v_stored_size bigint;
BEGIN
  -- Defense-in-depth: Verify caller is service_role or database admin session
  IF NOT (
    COALESCE(auth.role(), '') = 'service_role'
    OR session_user IN ('postgres', 'service_role', 'supabase_admin')
  ) THEN
    RAISE EXCEPTION 'Access denied: complete_meeting_recording_processing is restricted to service_role';
  END IF;

  SELECT * INTO v_rec
  FROM public.meeting_recordings
  WHERE id = p_recording_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting recording % not found', p_recording_id;
  END IF;

  IF v_rec.status = 'ready' THEN
    RAISE EXCEPTION 'Recording processing is already marked ready and cannot be reverted';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('processing', 'ready', 'failed') THEN
    RAISE EXCEPTION 'Invalid target processing status: %', COALESCE(p_status, 'NULL');
  END IF;

  IF p_speaker_timeline IS NOT NULL AND jsonb_typeof(p_speaker_timeline) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_speaker_timeline must be a JSON array';
  END IF;

  v_eff_size := COALESCE(p_file_size_bytes, v_rec.file_size_bytes);
  v_eff_duration := COALESCE(p_duration_seconds, v_rec.duration_seconds);

  IF p_status = 'ready' THEN
    SELECT id, owner, metadata INTO v_storage_obj
    FROM storage.objects
    WHERE bucket_id = 'review-recordings'
      AND name = v_rec.storage_path;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Recording audio file does not exist in storage: %', v_rec.storage_path;
    END IF;

    IF v_storage_obj.metadata ? 'size' THEN
      v_stored_size := (v_storage_obj.metadata->>'size')::bigint;
      IF v_stored_size > 0 THEN
        v_eff_size := v_stored_size;
      END IF;
    END IF;

    IF v_eff_size <= 0 OR v_eff_size > 262144000 THEN
      RAISE EXCEPTION 'Ready recording file size must be between 1 byte and 250MB. Received: %', v_eff_size;
    END IF;

    IF v_eff_duration <= 0 OR v_eff_duration > 86400 THEN
      RAISE EXCEPTION 'Ready recording duration must be between 1 second and 24 hours. Received: %', v_eff_duration;
    END IF;
  END IF;

  UPDATE public.meeting_recordings
  SET
    status = p_status,
    file_size_bytes = v_eff_size,
    duration_seconds = v_eff_duration,
    speaker_timeline = COALESCE(p_speaker_timeline, speaker_timeline),
    updated_at = now()
  WHERE id = p_recording_id
  RETURNING * INTO v_rec;

  RETURN v_rec;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_meeting_recording_processing FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_meeting_recording_processing FROM anon;
REVOKE ALL ON FUNCTION public.complete_meeting_recording_processing FROM authenticated;
GRANT EXECUTE ON FUNCTION public.complete_meeting_recording_processing TO service_role;


-- ----------------------------------------------------------------------------
-- 7.4. save_meeting_minutes (Partial-Update Safe & Concurrency Controlled)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_meeting_minutes(
  p_review_call_id uuid,
  p_batch_id uuid,
  p_recording_id uuid DEFAULT NULL,
  p_overview text DEFAULT NULL,
  p_discussions jsonb DEFAULT NULL,
  p_agreements jsonb DEFAULT NULL,
  p_disagreements jsonb DEFAULT NULL,
  p_action_items jsonb DEFAULT NULL,
  p_unresolved_items jsonb DEFAULT NULL,
  p_raw_transcript jsonb DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_pdf_storage_path text DEFAULT NULL
)
RETURNS public.meeting_minutes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_call public.batch_review_calls;
  v_rec record;
  v_minutes public.meeting_minutes;
  v_existing_id uuid;
  v_existing_status text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT COALESCE(public.is_reviewer_or_admin(), false) THEN
    RAISE EXCEPTION 'Only reviewers and administrators can save meeting minutes';
  END IF;

  IF NOT public.can_view_batch(p_batch_id) THEN
    RAISE EXCEPTION 'Access denied: not authorized for batch %', p_batch_id;
  END IF;

  -- Prevent approval bypass: if status is explicitly passed, it only accepts generating or draft status
  IF p_status IS NOT NULL AND p_status NOT IN ('generating', 'draft') THEN
    RAISE EXCEPTION 'save_meeting_minutes only accepts generating or draft status. Received: %', p_status;
  END IF;

  -- Serialize generation/saving per review call
  PERFORM pg_advisory_xact_lock(hashtext('meeting_minutes_call:' || p_review_call_id::text));

  SELECT * INTO v_call
  FROM public.batch_review_calls
  WHERE id = p_review_call_id AND batch_id = p_batch_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review call % not found for batch %', p_review_call_id, p_batch_id;
  END IF;

  -- Fail-closed host authorization
  IF NOT (COALESCE(public.is_admin(), false) OR (v_call.host_id IS NOT NULL AND v_call.host_id = v_caller_id)) THEN
    RAISE EXCEPTION 'Only the review call host or an administrator can save meeting minutes';
  END IF;

  IF p_recording_id IS NOT NULL THEN
    SELECT id, review_call_id, batch_id
    INTO v_rec
    FROM public.meeting_recordings
    WHERE id = p_recording_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Referenced recording does not exist';
    END IF;

    IF v_rec.review_call_id <> p_review_call_id OR v_rec.batch_id <> p_batch_id THEN
      RAISE EXCEPTION 'Referenced recording does not belong to this review call and batch';
    END IF;
  END IF;

  -- Check JSON array types if supplied
  IF p_discussions IS NOT NULL AND jsonb_typeof(p_discussions) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_discussions must be a JSON array';
  END IF;
  IF p_agreements IS NOT NULL AND jsonb_typeof(p_agreements) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_agreements must be a JSON array';
  END IF;
  IF p_disagreements IS NOT NULL AND jsonb_typeof(p_disagreements) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_disagreements must be a JSON array';
  END IF;
  IF p_action_items IS NOT NULL AND jsonb_typeof(p_action_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_action_items must be a JSON array';
  END IF;
  IF p_unresolved_items IS NOT NULL AND jsonb_typeof(p_unresolved_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_unresolved_items must be a JSON array';
  END IF;
  IF p_raw_transcript IS NOT NULL AND jsonb_typeof(p_raw_transcript) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_raw_transcript must be a JSON array';
  END IF;

  SELECT id, status INTO v_existing_id, v_existing_status
  FROM public.meeting_minutes
  WHERE review_call_id = p_review_call_id
  LIMIT 1
  FOR UPDATE;

  IF v_existing_id IS NOT NULL THEN
    IF v_existing_status = 'approved' THEN
      RAISE EXCEPTION 'Cannot update minutes that have already been approved. Approved minutes are immutable';
    END IF;

    -- Partial-update safe: COALESCE preserves existing fields when parameters are omitted/NULL
    UPDATE public.meeting_minutes
    SET
      recording_id = COALESCE(p_recording_id, recording_id),
      overview = COALESCE(p_overview, overview),
      discussions = COALESCE(p_discussions, discussions),
      agreements = COALESCE(p_agreements, agreements),
      disagreements = COALESCE(p_disagreements, disagreements),
      action_items = COALESCE(p_action_items, action_items),
      unresolved_items = COALESCE(p_unresolved_items, unresolved_items),
      raw_transcript = COALESCE(p_raw_transcript, raw_transcript),
      status = COALESCE(p_status, status),
      pdf_storage_path = COALESCE(p_pdf_storage_path, pdf_storage_path),
      updated_at = now()
    WHERE id = v_existing_id
    RETURNING * INTO v_minutes;
  ELSE
    INSERT INTO public.meeting_minutes (
      review_call_id,
      batch_id,
      recording_id,
      overview,
      discussions,
      agreements,
      disagreements,
      action_items,
      unresolved_items,
      raw_transcript,
      status,
      pdf_storage_path,
      created_at,
      updated_at
    ) VALUES (
      p_review_call_id,
      p_batch_id,
      p_recording_id,
      COALESCE(p_overview, ''),
      COALESCE(p_discussions, '[]'::jsonb),
      COALESCE(p_agreements, '[]'::jsonb),
      COALESCE(p_disagreements, '[]'::jsonb),
      COALESCE(p_action_items, '[]'::jsonb),
      COALESCE(p_unresolved_items, '[]'::jsonb),
      COALESCE(p_raw_transcript, '[]'::jsonb),
      COALESCE(p_status, 'draft'),
      p_pdf_storage_path,
      now(),
      now()
    )
    RETURNING * INTO v_minutes;
  END IF;

  RETURN v_minutes;
END;
$$;

REVOKE ALL ON FUNCTION public.save_meeting_minutes FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_meeting_minutes FROM anon;
GRANT EXECUTE ON FUNCTION public.save_meeting_minutes TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_meeting_minutes TO service_role;


-- ----------------------------------------------------------------------------
-- 7.5. approve_meeting_minutes
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_meeting_minutes(
  p_minutes_id uuid,
  p_action text,
  p_pdf_storage_path text DEFAULT NULL
)
RETURNS public.meeting_minutes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_call public.batch_review_calls;
  v_minutes public.meeting_minutes;
  v_pdf_path text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT COALESCE(public.is_reviewer_or_admin(), false) THEN
    RAISE EXCEPTION 'Only reviewers and administrators can approve or reject meeting minutes';
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid approval action: %. Must be approved or rejected', COALESCE(p_action, 'NULL');
  END IF;

  SELECT * INTO v_minutes
  FROM public.meeting_minutes
  WHERE id = p_minutes_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting minutes record % not found', p_minutes_id;
  END IF;

  IF NOT public.can_view_batch(v_minutes.batch_id) THEN
    RAISE EXCEPTION 'Access denied: not authorized for batch %', v_minutes.batch_id;
  END IF;

  SELECT * INTO v_call
  FROM public.batch_review_calls
  WHERE id = v_minutes.review_call_id AND batch_id = v_minutes.batch_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Associated review call % not found in batch %', v_minutes.review_call_id, v_minutes.batch_id;
  END IF;

  -- Fail-closed host authorization
  IF NOT (COALESCE(public.is_admin(), false) OR (v_call.host_id IS NOT NULL AND v_call.host_id = v_caller_id)) THEN
    RAISE EXCEPTION 'Only the review call host or an administrator can approve or reject meeting minutes';
  END IF;

  IF v_minutes.status = 'approved' THEN
    RAISE EXCEPTION 'Meeting minutes % have already been approved and are immutable', p_minutes_id;
  END IF;

  IF v_minutes.status IS NULL OR v_minutes.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft minutes can be approved or rejected. Current status: %', COALESCE(v_minutes.status, 'NULL');
  END IF;

  IF p_action = 'approved' THEN
    v_pdf_path := COALESCE(p_pdf_storage_path, v_minutes.pdf_storage_path);

    IF v_pdf_path IS NULL OR trim(v_pdf_path) = '' THEN
      RAISE EXCEPTION 'Approved meeting minutes require an approved PDF storage path';
    END IF;

    IF v_pdf_path NOT LIKE 'batches/' || v_minutes.batch_id::text || '/calls/' || v_minutes.review_call_id::text || '/minutes/%' THEN
      RAISE EXCEPTION 'PDF storage path does not belong to this batch and review call hierarchy: %', v_pdf_path;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM storage.objects
      WHERE bucket_id = 'review-recordings'
        AND name = v_pdf_path
    ) THEN
      RAISE EXCEPTION 'Approved minutes PDF file does not exist in storage: %', v_pdf_path;
    END IF;

    UPDATE public.meeting_minutes
    SET
      status = 'approved',
      approved_by = v_caller_id,
      approved_at = now(),
      pdf_storage_path = v_pdf_path,
      updated_at = now()
    WHERE id = p_minutes_id
    RETURNING * INTO v_minutes;
  ELSE
    UPDATE public.meeting_minutes
    SET
      status = 'rejected',
      approved_by = NULL,
      approved_at = NULL,
      updated_at = now()
    WHERE id = p_minutes_id
    RETURNING * INTO v_minutes;
  END IF;

  RETURN v_minutes;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_meeting_minutes FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_meeting_minutes FROM anon;
GRANT EXECUTE ON FUNCTION public.approve_meeting_minutes TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_meeting_minutes TO service_role;


-- ----------------------------------------------------------------------------
-- 7.6. revise_meeting_minutes (Complete Unconditional History Auditing)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.revise_meeting_minutes(
  p_minutes_id uuid,
  p_revision_notes text DEFAULT NULL,
  p_overview text DEFAULT NULL,
  p_discussions jsonb DEFAULT NULL,
  p_agreements jsonb DEFAULT NULL,
  p_disagreements jsonb DEFAULT NULL,
  p_action_items jsonb DEFAULT NULL,
  p_unresolved_items jsonb DEFAULT NULL
)
RETURNS public.meeting_minutes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_call public.batch_review_calls;
  v_minutes public.meeting_minutes;
  v_cleaned_notes text;
  v_history_entry jsonb;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT COALESCE(public.is_reviewer_or_admin(), false) THEN
    RAISE EXCEPTION 'Only reviewers and administrators can revise meeting minutes';
  END IF;

  SELECT * INTO v_minutes
  FROM public.meeting_minutes
  WHERE id = p_minutes_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting minutes record % not found', p_minutes_id;
  END IF;

  IF NOT public.can_view_batch(v_minutes.batch_id) THEN
    RAISE EXCEPTION 'Access denied: not authorized for batch %', v_minutes.batch_id;
  END IF;

  SELECT * INTO v_call
  FROM public.batch_review_calls
  WHERE id = v_minutes.review_call_id AND batch_id = v_minutes.batch_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Associated review call % not found in batch %', v_minutes.review_call_id, v_minutes.batch_id;
  END IF;

  -- Fail-closed host authorization
  IF NOT (COALESCE(public.is_admin(), false) OR (v_call.host_id IS NOT NULL AND v_call.host_id = v_caller_id)) THEN
    RAISE EXCEPTION 'Only the review call host or an administrator can revise meeting minutes';
  END IF;

  IF v_minutes.status = 'approved' THEN
    RAISE EXCEPTION 'Approved meeting minutes % are immutable and cannot be revised', p_minutes_id;
  END IF;

  IF v_minutes.status IS NULL OR v_minutes.status <> 'rejected' THEN
    RAISE EXCEPTION 'Cannot revise meeting minutes %: status is % (only rejected minutes can be reopened for revision)',
      p_minutes_id, COALESCE(v_minutes.status, 'NULL');
  END IF;

  v_cleaned_notes := NULLIF(trim(p_revision_notes), '');

  -- Unconditional revision history entry: notes may be null
  v_history_entry := jsonb_build_object(
    'revised_at', now(),
    'revised_by', v_caller_id,
    'notes', v_cleaned_notes,
    'previous_status', v_minutes.status
  );

  UPDATE public.meeting_minutes
  SET
    status = 'draft',
    approved_by = NULL,
    approved_at = NULL,
    revision_notes = v_cleaned_notes,
    revision_history = COALESCE(revision_history, '[]'::jsonb) || jsonb_build_array(v_history_entry),
    overview = COALESCE(p_overview, overview),
    discussions = COALESCE(p_discussions, discussions),
    agreements = COALESCE(p_agreements, agreements),
    disagreements = COALESCE(p_disagreements, disagreements),
    action_items = COALESCE(p_action_items, action_items),
    unresolved_items = COALESCE(p_unresolved_items, unresolved_items),
    updated_at = now()
  WHERE id = p_minutes_id
  RETURNING * INTO v_minutes;

  RETURN v_minutes;
END;
$$;

REVOKE ALL ON FUNCTION public.revise_meeting_minutes FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revise_meeting_minutes FROM anon;
GRANT EXECUTE ON FUNCTION public.revise_meeting_minutes TO authenticated;
GRANT EXECUTE ON FUNCTION public.revise_meeting_minutes TO service_role;


-- ----------------------------------------------------------------------------
-- 7.7. log_meeting_minutes_email (Caller Scoped & Stable Idempotency Retries)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_meeting_minutes_email(
  p_minutes_id uuid,
  p_recipient_email text,
  p_recipient_id uuid DEFAULT NULL
)
RETURNS public.meeting_minutes_email_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, auth, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_minutes public.meeting_minutes;
  v_call public.batch_review_calls;
  v_log public.meeting_minutes_email_logs;
  v_clean_email text;
  v_recipient_id uuid;
  v_recipient_role text;
  v_registered_email text;
  v_storage_obj record;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT COALESCE(public.is_reviewer_or_admin(), false) THEN
    RAISE EXCEPTION 'Only reviewers and administrators can queue email dispatches';
  END IF;

  v_clean_email := lower(btrim(COALESCE(p_recipient_email, '')));
  IF v_clean_email = '' THEN
    RAISE EXCEPTION 'Recipient email is required';
  END IF;

  -- 1. Look up meeting minutes record
  SELECT * INTO v_minutes
  FROM public.meeting_minutes
  WHERE id = p_minutes_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting minutes % not found', p_minutes_id;
  END IF;

  -- 2. Verify caller has access to the batch
  IF NOT public.can_view_batch(v_minutes.batch_id) THEN
    RAISE EXCEPTION 'Access denied: not authorized for batch %', v_minutes.batch_id;
  END IF;

  SELECT * INTO v_call
  FROM public.batch_review_calls
  WHERE id = v_minutes.review_call_id AND batch_id = v_minutes.batch_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Associated review call % not found in batch %', v_minutes.review_call_id, v_minutes.batch_id;
  END IF;

  -- 3. Only approved meeting minutes can be dispatched
  IF v_minutes.status IS NULL OR v_minutes.status <> 'approved' THEN
    RAISE EXCEPTION 'Cannot queue email dispatch for meeting minutes %: status is % (only approved minutes can be dispatched)',
      p_minutes_id, COALESCE(v_minutes.status, 'NULL');
  END IF;

  -- 4. Require valid, existing approved PDF storage path
  IF v_minutes.pdf_storage_path IS NULL OR trim(v_minutes.pdf_storage_path) = '' THEN
    RAISE EXCEPTION 'Cannot dispatch emails for meeting minutes %: approved PDF report storage path is missing', p_minutes_id;
  END IF;

  IF v_minutes.pdf_storage_path NOT LIKE 'batches/' || v_minutes.batch_id::text || '/calls/' || v_minutes.review_call_id::text || '/minutes/%' THEN
    RAISE EXCEPTION 'Approved PDF path does not match batch and review call hierarchy: %', v_minutes.pdf_storage_path;
  END IF;

  SELECT id, owner, metadata INTO v_storage_obj
  FROM storage.objects
  WHERE bucket_id = 'review-recordings'
    AND name = v_minutes.pdf_storage_path;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Approved PDF report file does not exist in storage: %', v_minutes.pdf_storage_path;
  END IF;

  -- 5. Recipient resolution and registered user validation
  IF p_recipient_id IS NOT NULL THEN
    v_recipient_id := p_recipient_id;
  ELSE
    SELECT id INTO v_recipient_id
    FROM auth.users
    WHERE lower(email) = v_clean_email
    LIMIT 1;

    IF NOT FOUND OR v_recipient_id IS NULL THEN
      RAISE EXCEPTION 'Recipient % is not a registered user. Arbitrary external email recipients are not permitted', v_clean_email;
    END IF;
  END IF;

  SELECT role INTO v_recipient_role
  FROM public.profiles
  WHERE id = v_recipient_id;

  IF NOT FOUND OR v_recipient_role IS NULL THEN
    RAISE EXCEPTION 'Recipient profile % not found', v_recipient_id;
  END IF;

  -- Uploaders and external recipients are strictly excluded
  IF v_recipient_role NOT IN ('reviewer', 'admin') THEN
    RAISE EXCEPTION 'Recipient % has role %, which is not authorized to receive meeting minutes for batch %',
      v_clean_email, v_recipient_role, v_minutes.batch_id;
  END IF;

  SELECT lower(email) INTO v_registered_email
  FROM auth.users
  WHERE id = v_recipient_id;

  IF NOT FOUND OR v_registered_email IS NULL THEN
    RAISE EXCEPTION 'Registered user account not found for recipient %', v_recipient_id;
  END IF;

  IF v_registered_email <> v_clean_email THEN
    RAISE EXCEPTION 'Recipient ID % registered email (%) does not match provided email (%)',
      v_recipient_id, v_registered_email, v_clean_email;
  END IF;

  -- 6. Recipient-specific batch authorization:
  -- Global reviewer role alone is insufficient. Historical annotations are NOT accepted as membership.
  -- System administrators possess organization-wide oversight.
  -- For reviewers, verify active involvement in this specific call or batch:
  --   a) Review call host (batch_review_calls.host_id)
  --   b) Meeting recording creator (meeting_recordings.recorded_by)
  --   c) Meeting speaker/participant in WebRTC timeline (speaker_timeline userId)
  --   d) Batch owner (batches.owner_id)
  IF v_recipient_role <> 'admin' THEN
    IF NOT (
      v_call.host_id = v_recipient_id
      OR EXISTS (
        SELECT 1 FROM public.meeting_recordings
        WHERE review_call_id = v_minutes.review_call_id
          AND recorded_by = v_recipient_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.meeting_recordings mr,
             jsonb_array_elements(mr.speaker_timeline) st
        WHERE mr.review_call_id = v_minutes.review_call_id
          AND (
            st->>'userId' = v_recipient_id::text
            OR st->>'identity' = v_recipient_id::text
          )
      )
      OR EXISTS (
        SELECT 1 FROM public.batches
        WHERE id = v_minutes.batch_id AND owner_id = v_recipient_id
      )
    ) THEN
      RAISE EXCEPTION 'Recipient % (role %) is not authorized for batch % (no recorded call participation or batch ownership)',
        v_clean_email, v_recipient_role, v_minutes.batch_id;
    END IF;
  END IF;

  -- Serialize queueing per (minutes_id, recipient_email) using transaction advisory lock
  PERFORM pg_advisory_xact_lock(hashtext('email_dispatch:' || p_minutes_id::text || ':' || v_clean_email));

  -- 7. Deduplication check: if this recipient already received a successful delivery, return existing record
  SELECT * INTO v_log
  FROM public.meeting_minutes_email_logs
  WHERE minutes_id = p_minutes_id
    AND lower(recipient_email) = v_clean_email
    AND status = 'delivered'
  LIMIT 1;

  IF FOUND THEN
    RETURN v_log;
  END IF;

  -- 8. In-flight check: if an active dispatch is already pending or processing, return existing record
  SELECT * INTO v_log
  FROM public.meeting_minutes_email_logs
  WHERE minutes_id = p_minutes_id
    AND lower(recipient_email) = v_clean_email
    AND status IN ('pending', 'processing')
  LIMIT 1;

  IF FOUND THEN
    RETURN v_log;
  END IF;

  -- 9. Retry check: if a previous dispatch failed, re-queue the existing job back to 'pending'.
  -- Reusing the existing record preserves its original database-generated idempotency_key across retries,
  -- ensuring providers supporting stable idempotency keys will not double-send if a previous failure
  -- was caused by an ambiguous provider network timeout after the message was dispatched.
  SELECT * INTO v_log
  FROM public.meeting_minutes_email_logs
  WHERE minutes_id = p_minutes_id
    AND lower(recipient_email) = v_clean_email
    AND status = 'failed'
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.meeting_minutes_email_logs
    SET
      status = 'pending',
      failure_details = NULL,
      claim_token = NULL,
      claimed_at = NULL,
      updated_at = now()
    WHERE id = v_log.id
    RETURNING * INTO v_log;

    RETURN v_log;
  END IF;

  -- 10. Concurrency-safe insert using partial unique index uq_meeting_minutes_email_active
  INSERT INTO public.meeting_minutes_email_logs (
    minutes_id,
    recipient_email,
    recipient_id,
    status,
    claim_token,
    claimed_at,
    idempotency_key,
    retry_count,
    failure_details,
    sent_at,
    created_at,
    updated_at
  ) VALUES (
    p_minutes_id,
    v_clean_email,
    v_recipient_id,
    'pending',
    NULL,
    NULL,
    gen_random_uuid()::text,
    0,
    NULL,
    NULL,
    now(),
    now()
  )
  ON CONFLICT (minutes_id, lower(recipient_email)) WHERE status IN ('pending', 'processing')
  DO UPDATE SET
    recipient_id = EXCLUDED.recipient_id,
    updated_at = now()
  RETURNING * INTO v_log;

  RETURN v_log;
END;
$$;

REVOKE ALL ON FUNCTION public.log_meeting_minutes_email FROM PUBLIC;
REVOKE ALL ON FUNCTION public.log_meeting_minutes_email FROM anon;
GRANT EXECUTE ON FUNCTION public.log_meeting_minutes_email TO authenticated;
GRANT EXECUTE ON FUNCTION public.log_meeting_minutes_email TO service_role;


-- ----------------------------------------------------------------------------
-- 7.8. claim_pending_meeting_minutes_emails (Service Role Only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_pending_meeting_minutes_emails(
  p_batch_size integer DEFAULT 10,
  p_claim_timeout_seconds integer DEFAULT 300
)
RETURNS SETOF public.meeting_minutes_email_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_batch_limit integer;
BEGIN
  -- Defense-in-depth: Verify caller is service_role or database admin session
  IF NOT (
    COALESCE(auth.role(), '') = 'service_role'
    OR session_user IN ('postgres', 'service_role', 'supabase_admin')
  ) THEN
    RAISE EXCEPTION 'Access denied: claim_pending_meeting_minutes_emails is restricted to service_role';
  END IF;

  IF p_claim_timeout_seconds < 30 OR p_claim_timeout_seconds > 3600 THEN
    RAISE EXCEPTION 'Claim timeout must be between 30 and 3600 seconds. Received: %', p_claim_timeout_seconds;
  END IF;

  v_batch_limit := LEAST(GREATEST(COALESCE(p_batch_size, 10), 1), 50);

  -- Terminal failure transition for jobs that exceeded maximum retries (5)
  UPDATE public.meeting_minutes_email_logs
  SET
    status = 'failed',
    failure_details = 'Delivery failed: maximum retry limit (5) exceeded',
    claim_token = NULL,
    updated_at = now()
  WHERE status IN ('pending', 'processing')
    AND retry_count >= 5;

  RETURN QUERY
  WITH claimable AS (
    SELECT l.id
    FROM public.meeting_minutes_email_logs l
    WHERE (l.status = 'pending' AND l.retry_count < 5)
       OR (
         l.status = 'processing'
         AND l.claimed_at < (now() - (p_claim_timeout_seconds || ' seconds')::interval)
         AND l.retry_count < 5
       )
    ORDER BY l.created_at ASC
    LIMIT v_batch_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.meeting_minutes_email_logs u
  SET
    status = 'processing',
    claim_token = gen_random_uuid(),
    claimed_at = now(),
    retry_count = u.retry_count + 1,
    updated_at = now()
  FROM claimable c
  WHERE u.id = c.id
  RETURNING u.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pending_meeting_minutes_emails FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_pending_meeting_minutes_emails FROM anon;
REVOKE ALL ON FUNCTION public.claim_pending_meeting_minutes_emails FROM authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_meeting_minutes_emails TO service_role;


-- ----------------------------------------------------------------------------
-- 7.9. record_meeting_minutes_email_result (Service Role Only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_meeting_minutes_email_result(
  p_log_id uuid,
  p_status text,
  p_claim_token uuid,
  p_failure_details text DEFAULT NULL
)
RETURNS public.meeting_minutes_email_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_log public.meeting_minutes_email_logs;
BEGIN
  -- Defense-in-depth: Verify caller is service_role or database admin session
  IF NOT (
    COALESCE(auth.role(), '') = 'service_role'
    OR session_user IN ('postgres', 'service_role', 'supabase_admin')
  ) THEN
    RAISE EXCEPTION 'Access denied: record_meeting_minutes_email_result is restricted to service_role';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('delivered', 'failed') THEN
    RAISE EXCEPTION 'Invalid email result status: %. Must be delivered or failed', COALESCE(p_status, 'NULL');
  END IF;

  SELECT * INTO v_log
  FROM public.meeting_minutes_email_logs
  WHERE id = p_log_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting minutes email log entry % not found', p_log_id;
  END IF;

  IF v_log.status = 'delivered' THEN
    RETURN v_log;
  END IF;

  -- Worker fencing: Verify that the reporting worker still owns an unexpired lease
  IF p_claim_token IS NULL OR v_log.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'Claim token mismatch or expired. Worker lease is no longer valid';
  END IF;

  IF p_status = 'delivered' THEN
    IF EXISTS (
      SELECT 1 FROM public.meeting_minutes_email_logs
      WHERE minutes_id = v_log.minutes_id
        AND lower(recipient_email) = lower(v_log.recipient_email)
        AND status = 'delivered'
        AND id <> v_log.id
    ) THEN
      UPDATE public.meeting_minutes_email_logs
      SET
        status = 'failed',
        failure_details = 'Duplicate delivery suppressed: already delivered by another worker',
        claim_token = NULL,
        updated_at = now()
      WHERE id = p_log_id
      RETURNING * INTO v_log;

      RETURN v_log;
    END IF;
  END IF;

  UPDATE public.meeting_minutes_email_logs
  SET
    status = p_status,
    failure_details = CASE WHEN p_status = 'failed' THEN COALESCE(p_failure_details, 'Email delivery failed') ELSE NULL END,
    sent_at = CASE WHEN p_status = 'delivered' THEN now() ELSE sent_at END,
    claim_token = NULL,
    updated_at = now()
  WHERE id = p_log_id
  RETURNING * INTO v_log;

  RETURN v_log;
END;
$$;

REVOKE ALL ON FUNCTION public.record_meeting_minutes_email_result FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_meeting_minutes_email_result FROM anon;
REVOKE ALL ON FUNCTION public.record_meeting_minutes_email_result FROM authenticated;
GRANT EXECUTE ON FUNCTION public.record_meeting_minutes_email_result TO service_role;


-- ----------------------------------------------------------------------------
-- 7.10. prune_expired_meeting_recordings (Service Role Maintenance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prune_expired_meeting_recordings(
  p_retention_days integer DEFAULT 30
)
RETURNS TABLE (
  recording_id uuid,
  storage_path text,
  pruned_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_cutoff timestamptz;
BEGIN
  -- Defense-in-depth: Verify caller is service_role or database admin session
  IF NOT (
    COALESCE(auth.role(), '') = 'service_role'
    OR session_user IN ('postgres', 'service_role', 'supabase_admin')
  ) THEN
    RAISE EXCEPTION 'Access denied: prune_expired_meeting_recordings is restricted to service_role';
  END IF;

  IF p_retention_days < 1 OR p_retention_days > 365 THEN
    RAISE EXCEPTION 'Retention days must be between 1 and 365. Received: %', p_retention_days;
  END IF;

  v_cutoff := now() - (p_retention_days || ' days')::interval;

  -- Return paths of ready recordings older than retention window for storage deletion,
  -- while permanently preserving the structured meeting_minutes records.
  RETURN QUERY
  UPDATE public.meeting_recordings r
  SET
    status = 'failed',
    updated_at = now()
  WHERE r.created_at < v_cutoff
    AND r.status = 'ready'
  RETURNING r.id, r.storage_path, now();
END;
$$;

REVOKE ALL ON FUNCTION public.prune_expired_meeting_recordings FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prune_expired_meeting_recordings FROM anon;
REVOKE ALL ON FUNCTION public.prune_expired_meeting_recordings FROM authenticated;
GRANT EXECUTE ON FUNCTION public.prune_expired_meeting_recordings TO service_role;


-- ============================================================================
-- 8. Realtime Broadcast Registration & Full Replica Identity
-- ============================================================================

-- Ensure full row state is emitted on updates and deletes for subscribed clients
ALTER TABLE public.meeting_recordings REPLICA IDENTITY FULL;
ALTER TABLE public.meeting_minutes REPLICA IDENTITY FULL;
ALTER TABLE public.meeting_minutes_email_logs REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) THEN
    -- Register meeting_recordings independently
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'meeting_recordings'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.meeting_recordings;
    END IF;

    -- Register meeting_minutes independently
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'meeting_minutes'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.meeting_minutes;
    END IF;

    -- Register meeting_minutes_email_logs independently
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'meeting_minutes_email_logs'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.meeting_minutes_email_logs;
    END IF;
  END IF;
END;
$$;

COMMIT;

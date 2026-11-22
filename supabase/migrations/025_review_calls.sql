-- Phase 1: Review Call (Core Video & Audio Collaboration)
-- Target: Supabase PostgreSQL (run after migrations 001 through 024)
-- Implements batch review call tracking, atomic room session management,
-- participant presence counts, and role-based access control for reviewers and admins.

BEGIN;

-- ============================================================================
-- 1. Batch Review Calls Table
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.batch_review_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  room_name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  host_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  participant_count integer NOT NULL DEFAULT 1 CHECK (participant_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

-- Ensure only one active call room can exist per batch at any given time
CREATE UNIQUE INDEX IF NOT EXISTS idx_batch_review_calls_active_batch 
  ON public.batch_review_calls (batch_id) 
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_batch_review_calls_batch_id 
  ON public.batch_review_calls (batch_id);

CREATE INDEX IF NOT EXISTS idx_batch_review_calls_status 
  ON public.batch_review_calls (status);

-- ============================================================================
-- 2. Row Level Security Policies & Table Grants
-- ============================================================================

ALTER TABLE public.batch_review_calls ENABLE ROW LEVEL SECURITY;

-- Explicit table privileges:
-- Authenticated users can SELECT calls subject to RLS.
-- Direct table INSERT, UPDATE, and DELETE are strictly revoked from all client roles;
-- call creation, state transitions, and heartbeats are mediated exclusively by security-definer RPCs.
REVOKE ALL ON public.batch_review_calls FROM PUBLIC;
REVOKE ALL ON public.batch_review_calls FROM anon;
GRANT SELECT ON public.batch_review_calls TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.batch_review_calls FROM authenticated;

-- Only reviewers and administrators with batch access can query review call records
DROP POLICY IF EXISTS batch_review_calls_select_authorized ON public.batch_review_calls;
CREATE POLICY batch_review_calls_select_authorized
  ON public.batch_review_calls
  FOR SELECT
  TO authenticated
  USING (
    public.is_reviewer_or_admin()
    AND public.can_view_batch(batch_id)
  );

-- Drop direct INSERT policy if it exists; direct INSERT is revoked so call creation is RPC-only
DROP POLICY IF EXISTS batch_review_calls_insert_authorized ON public.batch_review_calls;

-- Drop direct UPDATE policy if it previously existed; direct UPDATE is permanently revoked
DROP POLICY IF EXISTS batch_review_calls_update_authorized ON public.batch_review_calls;

-- ============================================================================
-- 3. Atomic Review Call Helper Functions (RPCs)
-- ============================================================================

-- Atomically get or create an active review call for a batch with stale session recovery
CREATE OR REPLACE FUNCTION public.get_or_create_active_review_call(p_batch_id uuid)
RETURNS public.batch_review_calls
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_call public.batch_review_calls;
  v_caller_id uuid;
  v_room_name text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_reviewer_or_admin() THEN
    RAISE EXCEPTION 'Only reviewers and administrators can start or join review calls';
  END IF;

  -- Ensure caller is authorized to view this specific batch
  IF NOT public.can_view_batch(p_batch_id) THEN
    RAISE EXCEPTION 'Access denied: caller is not authorized for batch %', p_batch_id;
  END IF;

  -- Serialize concurrent call creation and stale-session recovery per batch
  PERFORM 1
  FROM public.batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Batch % not found', p_batch_id;
  END IF;

  -- Look for an existing active call
  SELECT * INTO v_call
  FROM public.batch_review_calls
  WHERE batch_id = p_batch_id AND status = 'active'
  LIMIT 1;

  IF FOUND THEN
    -- Stale session recovery: if no heartbeat received for > 3 minutes, automatically end stale session
    IF v_call.updated_at < (now() - interval '3 minutes') THEN
      UPDATE public.batch_review_calls
      SET
        status = 'ended',
        ended_at = now(),
        updated_at = now()
      WHERE id = v_call.id AND status = 'active';
    ELSE
      -- Active, healthy call session
      RETURN v_call;
    END IF;
  END IF;

  -- Create a new active call session atomically
  v_room_name := 'batch-' || p_batch_id::text;

  BEGIN
    INSERT INTO public.batch_review_calls (
      batch_id,
      room_name,
      status,
      host_id,
      participant_count,
      created_at,
      updated_at
    ) VALUES (
      p_batch_id,
      v_room_name,
      'active',
      v_caller_id,
      1,
      now(),
      now()
    )
    RETURNING * INTO v_call;

    RETURN v_call;
  EXCEPTION
    -- In case of concurrent call creation race, return the winning active call
    WHEN unique_violation THEN
      SELECT * INTO v_call
      FROM public.batch_review_calls
      WHERE batch_id = p_batch_id AND status = 'active'
      LIMIT 1;

      IF FOUND THEN
        RETURN v_call;
      END IF;
      RAISE;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_active_review_call(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_or_create_active_review_call(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_active_review_call(uuid) TO authenticated;

-- End an active review call
CREATE OR REPLACE FUNCTION public.end_review_call(p_call_id uuid)
RETURNS public.batch_review_calls
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_call public.batch_review_calls;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_reviewer_or_admin() THEN
    RAISE EXCEPTION 'Only reviewers and administrators can end review calls';
  END IF;

  SELECT * INTO v_call
  FROM public.batch_review_calls
  WHERE id = p_call_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Verify caller has access to the batch for this call
  IF NOT public.can_view_batch(v_call.batch_id) THEN
    RAISE EXCEPTION 'Access denied: not authorized for batch %', v_call.batch_id;
  END IF;

  -- Only the call host or an administrator can end this call
  IF v_call.host_id <> auth.uid() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the call host or an administrator can end this review call'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.batch_review_calls
  SET
    status = 'ended',
    ended_at = now(),
    updated_at = now()
  WHERE id = p_call_id AND status = 'active'
  RETURNING * INTO v_call;

  RETURN v_call;
END;
$$;

REVOKE ALL ON FUNCTION public.end_review_call(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.end_review_call(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.end_review_call(uuid) TO authenticated;

-- Update participant count & heartbeat timestamp on active calls only.
-- Heartbeats refresh updated_at and participant count; they NEVER terminate calls.
CREATE OR REPLACE FUNCTION public.touch_review_call(p_call_id uuid, p_participant_count integer)
RETURNS public.batch_review_calls
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_call public.batch_review_calls;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_reviewer_or_admin() THEN
    RAISE EXCEPTION 'Only reviewers and administrators can update review calls';
  END IF;

  SELECT * INTO v_call
  FROM public.batch_review_calls
  WHERE id = p_call_id AND status = 'active';

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Verify caller has access to the batch for this call
  IF NOT public.can_view_batch(v_call.batch_id) THEN
    RAISE EXCEPTION 'Access denied: not authorized for batch %', v_call.batch_id;
  END IF;

  -- Refresh heartbeat and update participant count (safely clamped to >= 1).
  -- A heartbeat NEVER terminates a call, ensuring one client's count error cannot affect the room.
  UPDATE public.batch_review_calls
  SET
    participant_count = GREATEST(1, COALESCE(p_participant_count, 1)),
    updated_at = now()
  WHERE id = p_call_id AND status = 'active'
  RETURNING * INTO v_call;

  RETURN v_call;
END;
$$;

REVOKE ALL ON FUNCTION public.touch_review_call(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.touch_review_call(uuid, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.touch_review_call(uuid, integer) TO authenticated;

-- ============================================================================
-- 4. Enable Realtime Broadcasting
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.batch_review_calls;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN
    -- Table already added to publication
    NULL;
END;
$$;

COMMIT;

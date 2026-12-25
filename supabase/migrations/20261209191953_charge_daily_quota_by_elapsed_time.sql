-- Replace the fixed per-model minute charge with the elapsed time of each
-- successfully completed assistant response. Keep legacy minute columns for
-- compatibility while all new accounting is stored at millisecond precision.

ALTER TABLE public.bloudia_daily_chat_quota_usage
  ADD COLUMN used_milliseconds bigint NOT NULL DEFAULT 0
    CHECK (used_milliseconds >= 0);

-- Preserve quota already consumed under the previous fixed-minute rule.
UPDATE public.bloudia_daily_chat_quota_usage
SET used_milliseconds = used_minutes::bigint * 60000;

ALTER TABLE public.bloudia_daily_chat_quota_reservations
  ALTER COLUMN cost_minutes DROP NOT NULL,
  ADD COLUMN reserved_milliseconds bigint NOT NULL DEFAULT 0
    CHECK (reserved_milliseconds >= 0 AND reserved_milliseconds <= 18000000);

-- Active requests from the old edge function keep their existing reservation
-- until they finish or expire; completed/released rows do not reserve time.
UPDATE public.bloudia_daily_chat_quota_reservations
SET reserved_milliseconds = CASE
  WHEN state = 'reserved' THEN cost_minutes::bigint * 60000
  ELSE 0
END;

COMMENT ON COLUMN public.bloudia_daily_chat_quota_usage.used_milliseconds IS
  'Actual elapsed milliseconds charged for completed responses; 18,000,000 ms is the five-hour daily limit.';
COMMENT ON COLUMN public.bloudia_daily_chat_quota_reservations.reserved_milliseconds IS
  'Millisecond lease held for an in-flight response; only the measured duration is charged on completion.';

-- Drop quota RPCs whose table return shape and accounting units are changing.
DROP FUNCTION IF EXISTS public.bloudia_get_own_daily_chat_quota_status();
DROP FUNCTION IF EXISTS public.bloudia_release_daily_chat_quota(uuid, text, text);
DROP FUNCTION IF EXISTS public.bloudia_reserve_daily_chat_quota(uuid, text, text);
DROP FUNCTION IF EXISTS public.bloudia_complete_daily_chat_quota(uuid, text, bigint);
DROP FUNCTION IF EXISTS public.bloudia_complete_daily_chat_quota(uuid, text);
DROP FUNCTION IF EXISTS public.bloudia_get_daily_chat_quota_status(uuid);

CREATE FUNCTION public.bloudia_get_daily_chat_quota_status(p_user_id uuid)
RETURNS TABLE (
  daily_limit_milliseconds bigint,
  used_milliseconds bigint,
  reserved_milliseconds bigint,
  remaining_milliseconds bigint,
  request_reservation_milliseconds bigint,
  daily_limit_minutes integer,
  used_minutes integer,
  reserved_minutes integer,
  remaining_minutes integer,
  request_cost_minutes integer,
  reset_at timestamptz,
  usage_day date
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit_ms bigint := 18000000;
  v_usage_day date := (now() AT TIME ZONE 'UTC')::date;
  v_used_ms bigint := 0;
  v_reserved_ms bigint := 0;
  v_used_minutes integer := 0;
  v_reserved_minutes integer := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.bloudia_daily_chat_quota_usage (
    user_id, usage_day, used_minutes, used_milliseconds
  ) VALUES (p_user_id, v_usage_day, 0, 0)
  ON CONFLICT ON CONSTRAINT bloudia_daily_chat_quota_usage_pkey DO NOTHING;

  UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
  SET state = 'released', reserved_milliseconds = 0, updated_at = now()
  WHERE reservation.user_id = p_user_id
    AND reservation.state = 'reserved'
    AND reservation.updated_at < now() - interval '10 minutes';

  SELECT usage.used_milliseconds INTO v_used_ms
  FROM public.bloudia_daily_chat_quota_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day;

  SELECT COALESCE(sum(reservation.reserved_milliseconds), 0)::bigint INTO v_reserved_ms
  FROM public.bloudia_daily_chat_quota_reservations AS reservation
  WHERE reservation.user_id = p_user_id
    AND reservation.usage_day = v_usage_day
    AND reservation.state = 'reserved';

  v_used_minutes := floor(COALESCE(v_used_ms, 0)::numeric / 60000)::integer;
  v_reserved_minutes := ceil(COALESCE(v_reserved_ms, 0)::numeric / 60000)::integer;

  RETURN QUERY SELECT
    v_limit_ms,
    COALESCE(v_used_ms, 0),
    COALESCE(v_reserved_ms, 0),
    GREATEST(v_limit_ms - COALESCE(v_used_ms, 0) - COALESCE(v_reserved_ms, 0), 0),
    0::bigint,
    300,
    v_used_minutes,
    v_reserved_minutes,
    GREATEST(300 - v_used_minutes - v_reserved_minutes, 0),
    0,
    ((v_usage_day + 1)::timestamp AT TIME ZONE 'UTC'),
    v_usage_day;
END;
$$;

CREATE FUNCTION public.bloudia_reserve_daily_chat_quota(
  p_user_id uuid,
  p_model_id text,
  p_request_id text
)
RETURNS TABLE (
  allowed boolean,
  daily_limit_milliseconds bigint,
  used_milliseconds bigint,
  reserved_milliseconds bigint,
  remaining_milliseconds bigint,
  request_reservation_milliseconds bigint,
  daily_limit_minutes integer,
  used_minutes integer,
  reserved_minutes integer,
  remaining_minutes integer,
  request_cost_minutes integer,
  reset_at timestamptz,
  usage_day date
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit_ms bigint := 18000000;
  v_initial_lease_ms bigint;
  v_used_ms bigint := 0;
  v_reserved_ms bigint := 0;
  v_available_ms bigint := 0;
  v_usage_day date := (now() AT TIME ZONE 'UTC')::date;
  v_allowed boolean := false;
BEGIN
  IF p_user_id IS NULL
    OR p_request_id IS NULL
    OR p_request_id !~ '^[A-Za-z0-9_-]{1,80}$' THEN
    RAISE EXCEPTION 'invalid daily quota reservation' USING ERRCODE = '22023';
  END IF;
  IF p_model_id IS NULL OR p_model_id NOT IN ('openai/gpt-oss-20b', 'gemini-3.5-flash-lite', 'gemma-4-31b-it') THEN
    RAISE EXCEPTION 'unsupported model for daily quota' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.bloudia_daily_chat_quota_usage (
    user_id, usage_day, used_minutes, used_milliseconds
  ) VALUES (p_user_id, v_usage_day, 0, 0)
  ON CONFLICT ON CONSTRAINT bloudia_daily_chat_quota_usage_pkey DO NOTHING;

  -- Serialize all reservations and completions for this user/day.
  SELECT usage.used_milliseconds INTO v_used_ms
  FROM public.bloudia_daily_chat_quota_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day
  FOR UPDATE;

  UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
  SET state = 'released', reserved_milliseconds = 0, updated_at = now()
  WHERE reservation.user_id = p_user_id
    AND reservation.state = 'reserved'
    AND reservation.updated_at < now() - interval '10 minutes';

  SELECT COALESCE(sum(reservation.reserved_milliseconds), 0)::bigint INTO v_reserved_ms
  FROM public.bloudia_daily_chat_quota_reservations AS reservation
  WHERE reservation.user_id = p_user_id
    AND reservation.usage_day = v_usage_day
    AND reservation.state = 'reserved';

  v_available_ms := GREATEST(v_limit_ms - COALESCE(v_used_ms, 0) - COALESCE(v_reserved_ms, 0), 0);
  v_initial_lease_ms := LEAST(v_available_ms, 60000);
  v_allowed := v_initial_lease_ms > 0;

  IF v_allowed THEN
    INSERT INTO public.bloudia_daily_chat_quota_reservations (
      request_id,
      user_id,
      model_id,
      cost_minutes,
      reserved_milliseconds,
      usage_day
    ) VALUES (
      p_request_id,
      p_user_id,
      p_model_id,
      NULL,
      v_initial_lease_ms,
      v_usage_day
    );
  END IF;

  RETURN QUERY
  SELECT
    v_allowed,
    status.daily_limit_milliseconds,
    status.used_milliseconds,
    status.reserved_milliseconds,
    status.remaining_milliseconds,
    CASE WHEN v_allowed THEN v_initial_lease_ms ELSE 0 END,
    status.daily_limit_minutes,
    status.used_minutes,
    status.reserved_minutes,
    status.remaining_minutes,
    CASE WHEN v_allowed THEN ceil(v_initial_lease_ms::numeric / 60000)::integer ELSE 0 END,
    status.reset_at,
    status.usage_day
  FROM public.bloudia_get_daily_chat_quota_status(p_user_id) AS status;
END;
$$;

CREATE FUNCTION public.bloudia_extend_daily_chat_quota_reservation(
  p_user_id uuid,
  p_request_id text,
  p_target_reserved_milliseconds bigint
)
RETURNS TABLE (
  allowed boolean,
  daily_limit_milliseconds bigint,
  used_milliseconds bigint,
  reserved_milliseconds bigint,
  remaining_milliseconds bigint,
  request_reservation_milliseconds bigint,
  daily_limit_minutes integer,
  used_minutes integer,
  reserved_minutes integer,
  remaining_minutes integer,
  request_cost_minutes integer,
  reset_at timestamptz,
  usage_day date
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit_ms bigint := 18000000;
  v_usage_day date;
  v_current_reserved_ms bigint := 0;
  v_target_ms bigint;
  v_other_reserved_ms bigint := 0;
  v_used_ms bigint := 0;
  v_state text;
  v_allowed boolean := false;
BEGIN
  IF p_user_id IS NULL
    OR p_request_id IS NULL
    OR p_request_id !~ '^[A-Za-z0-9_-]{1,80}$'
    OR p_target_reserved_milliseconds IS NULL
    OR p_target_reserved_milliseconds < 1
    OR p_target_reserved_milliseconds > v_limit_ms THEN
    RAISE EXCEPTION 'invalid daily quota reservation extension' USING ERRCODE = '22023';
  END IF;

  SELECT reservation.usage_day INTO v_usage_day
  FROM public.bloudia_daily_chat_quota_reservations AS reservation
  WHERE reservation.request_id = p_request_id AND reservation.user_id = p_user_id;

  IF NOT FOUND THEN
    RETURN QUERY
    SELECT false, status.daily_limit_milliseconds, status.used_milliseconds,
      status.reserved_milliseconds, status.remaining_milliseconds, 0::bigint,
      status.daily_limit_minutes, status.used_minutes, status.reserved_minutes,
      status.remaining_minutes, 0, status.reset_at, status.usage_day
    FROM public.bloudia_get_daily_chat_quota_status(p_user_id) AS status;
    RETURN;
  END IF;

  PERFORM 1
  FROM public.bloudia_daily_chat_quota_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day
  FOR UPDATE;

  UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
  SET state = 'released', reserved_milliseconds = 0, updated_at = now()
  WHERE reservation.user_id = p_user_id
    AND reservation.state = 'reserved'
    AND reservation.updated_at < now() - interval '10 minutes';

  SELECT reservation.reserved_milliseconds, reservation.state
  INTO v_current_reserved_ms, v_state
  FROM public.bloudia_daily_chat_quota_reservations AS reservation
  WHERE reservation.request_id = p_request_id AND reservation.user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_state <> 'reserved' THEN
    RETURN QUERY
    SELECT false, status.daily_limit_milliseconds, status.used_milliseconds,
      status.reserved_milliseconds, status.remaining_milliseconds, 0::bigint,
      status.daily_limit_minutes, status.used_minutes, status.reserved_minutes,
      status.remaining_minutes, 0, status.reset_at, status.usage_day
    FROM public.bloudia_get_daily_chat_quota_status(p_user_id) AS status;
    RETURN;
  END IF;

  SELECT usage.used_milliseconds INTO v_used_ms
  FROM public.bloudia_daily_chat_quota_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day;

  SELECT COALESCE(sum(reservation.reserved_milliseconds), 0)::bigint INTO v_other_reserved_ms
  FROM public.bloudia_daily_chat_quota_reservations AS reservation
  WHERE reservation.user_id = p_user_id
    AND reservation.usage_day = v_usage_day
    AND reservation.state = 'reserved'
    AND reservation.request_id <> p_request_id;

  v_target_ms := GREATEST(v_current_reserved_ms, p_target_reserved_milliseconds);
  v_allowed := COALESCE(v_used_ms, 0) + v_other_reserved_ms + v_target_ms <= v_limit_ms;

  IF v_allowed THEN
    UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
    SET reserved_milliseconds = v_target_ms, updated_at = now()
    WHERE reservation.request_id = p_request_id
      AND reservation.user_id = p_user_id
      AND reservation.state = 'reserved';
  END IF;

  RETURN QUERY
  SELECT
    v_allowed,
    status.daily_limit_milliseconds,
    status.used_milliseconds,
    status.reserved_milliseconds,
    status.remaining_milliseconds,
    CASE WHEN v_state = 'reserved' THEN
      CASE WHEN v_allowed THEN v_target_ms ELSE v_current_reserved_ms END
      ELSE 0 END,
    status.daily_limit_minutes,
    status.used_minutes,
    status.reserved_minutes,
    status.remaining_minutes,
    CASE WHEN v_state = 'reserved'
      THEN ceil((CASE WHEN v_allowed THEN v_target_ms ELSE v_current_reserved_ms END)::numeric / 60000)::integer
      ELSE 0 END,
    status.reset_at,
    status.usage_day
  FROM public.bloudia_get_daily_chat_quota_status(p_user_id) AS status;
END;
$$;

CREATE FUNCTION public.bloudia_complete_daily_chat_quota(
  p_user_id uuid,
  p_request_id text,
  p_duration_ms bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_usage_day date;
  v_model_id text;
  v_reserved_ms bigint;
  v_used_ms bigint;
  v_state text;
  v_updated integer;
  v_response_day date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF p_user_id IS NULL
    OR p_request_id IS NULL
    OR p_request_id !~ '^[A-Za-z0-9_-]{1,80}$'
    OR p_duration_ms IS NULL
    OR p_duration_ms < 0
    OR p_duration_ms > 18000000 THEN
    RAISE EXCEPTION 'invalid daily chat quota completion' USING ERRCODE = '22023';
  END IF;

  SELECT reservation.usage_day, reservation.model_id,
    reservation.reserved_milliseconds, reservation.state
  INTO v_usage_day, v_model_id, v_reserved_ms, v_state
  FROM public.bloudia_daily_chat_quota_reservations AS reservation
  WHERE reservation.request_id = p_request_id
    AND reservation.user_id = p_user_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_state = 'completed' THEN
    RETURN true;
  END IF;
  IF v_state <> 'reserved' THEN
    RETURN false;
  END IF;

  -- Match reserve/extend's usage-row -> reservation lock order.
  PERFORM 1
  FROM public.bloudia_daily_chat_quota_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day
  FOR UPDATE;

  SELECT reservation.reserved_milliseconds, reservation.state
  INTO v_reserved_ms, v_state
  FROM public.bloudia_daily_chat_quota_reservations AS reservation
  WHERE reservation.request_id = p_request_id
    AND reservation.user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_state = 'completed' THEN
    RETURN true;
  END IF;
  IF v_state <> 'reserved' OR p_duration_ms > v_reserved_ms THEN
    RETURN false;
  END IF;

  SELECT usage.used_milliseconds INTO v_used_ms
  FROM public.bloudia_daily_chat_quota_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day;
  IF COALESCE(v_used_ms, 0) + p_duration_ms > 18000000 THEN
    RETURN false;
  END IF;

  UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
  SET state = 'completed', reserved_milliseconds = 0, updated_at = now()
  WHERE reservation.request_id = p_request_id
    AND reservation.user_id = p_user_id
    AND reservation.state = 'reserved';
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 0 THEN
    SELECT reservation.state INTO v_state
    FROM public.bloudia_daily_chat_quota_reservations AS reservation
    WHERE reservation.request_id = p_request_id AND reservation.user_id = p_user_id;
    RETURN v_state = 'completed';
  END IF;

  UPDATE public.bloudia_daily_chat_quota_usage AS usage
  SET used_milliseconds = usage.used_milliseconds + p_duration_ms,
      updated_at = now()
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day;

  INSERT INTO public.bloudia_daily_model_response_usage AS usage (
    user_id,
    model_id,
    usage_day,
    response_count,
    total_duration_ms,
    updated_at
  ) VALUES (
    p_user_id,
    v_model_id,
    v_response_day,
    1,
    p_duration_ms,
    now()
  )
  ON CONFLICT ON CONSTRAINT bloudia_daily_model_response_usage_pkey DO UPDATE
  SET usage_day = EXCLUDED.usage_day,
      response_count = CASE
        WHEN usage.usage_day = EXCLUDED.usage_day THEN usage.response_count + 1
        ELSE 1
      END,
      total_duration_ms = CASE
        WHEN usage.usage_day = EXCLUDED.usage_day THEN usage.total_duration_ms + EXCLUDED.total_duration_ms
        ELSE EXCLUDED.total_duration_ms
      END,
      updated_at = now();

  RETURN true;
END;
$$;

CREATE FUNCTION public.bloudia_release_daily_chat_quota(
  p_user_id uuid,
  p_model_id text,
  p_request_id text
)
RETURNS TABLE (
  daily_limit_milliseconds bigint,
  used_milliseconds bigint,
  reserved_milliseconds bigint,
  remaining_milliseconds bigint,
  request_reservation_milliseconds bigint,
  daily_limit_minutes integer,
  used_minutes integer,
  reserved_minutes integer,
  remaining_minutes integer,
  request_cost_minutes integer,
  reset_at timestamptz,
  usage_day date
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_user_id IS NULL
    OR p_request_id IS NULL
    OR p_model_id IS NULL
    OR p_model_id NOT IN ('openai/gpt-oss-20b', 'gemini-3.5-flash-lite', 'gemma-4-31b-it') THEN
    RAISE EXCEPTION 'invalid daily quota release' USING ERRCODE = '22023';
  END IF;

  UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
  SET state = 'released', reserved_milliseconds = 0, updated_at = now()
  WHERE reservation.request_id = p_request_id
    AND reservation.user_id = p_user_id
    AND reservation.model_id = p_model_id
    AND reservation.state = 'reserved';

  RETURN QUERY
  SELECT
    status.daily_limit_milliseconds,
    status.used_milliseconds,
    status.reserved_milliseconds,
    status.remaining_milliseconds,
    0::bigint,
    status.daily_limit_minutes,
    status.used_minutes,
    status.reserved_minutes,
    status.remaining_minutes,
    0,
    status.reset_at,
    status.usage_day
  FROM public.bloudia_get_daily_chat_quota_status(p_user_id) AS status;
END;
$$;

CREATE FUNCTION public.bloudia_get_own_daily_chat_quota_status()
RETURNS TABLE (
  daily_limit_milliseconds bigint,
  used_milliseconds bigint,
  reserved_milliseconds bigint,
  remaining_milliseconds bigint,
  request_reservation_milliseconds bigint,
  daily_limit_minutes integer,
  used_minutes integer,
  reserved_minutes integer,
  remaining_minutes integer,
  request_cost_minutes integer,
  reset_at timestamptz,
  usage_day date
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    status.daily_limit_milliseconds,
    status.used_milliseconds,
    status.reserved_milliseconds,
    status.remaining_milliseconds,
    status.request_reservation_milliseconds,
    status.daily_limit_minutes,
    status.used_minutes,
    status.reserved_minutes,
    status.remaining_minutes,
    status.request_cost_minutes,
    status.reset_at,
    status.usage_day
  FROM public.bloudia_get_daily_chat_quota_status(auth.uid()) AS status;
$$;

REVOKE ALL ON FUNCTION public.bloudia_get_daily_chat_quota_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_reserve_daily_chat_quota(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_extend_daily_chat_quota_reservation(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_complete_daily_chat_quota(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_release_daily_chat_quota(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_get_own_daily_chat_quota_status() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.bloudia_get_daily_chat_quota_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_reserve_daily_chat_quota(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_extend_daily_chat_quota_reservation(uuid, text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_complete_daily_chat_quota(uuid, text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_release_daily_chat_quota(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_get_own_daily_chat_quota_status() TO authenticated;

NOTIFY pgrst, 'reload schema';

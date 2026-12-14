-- Add Ollama Cloud's glm-5.3-flash to the elapsed-time quota allowlist.
-- Keep prior reservation IDs and historical usage labels intact.
ALTER TABLE public.bloudia_daily_chat_quota_reservations
  DROP CONSTRAINT IF EXISTS bloudia_daily_chat_quota_reservations_model_id_check;

ALTER TABLE public.bloudia_daily_chat_quota_reservations
  ADD CONSTRAINT bloudia_daily_chat_quota_reservations_model_id_check
  CHECK (model_id IN (
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'qwen/qwen3.8-27b',
    'meta/muse-ember-1.1:free',
    'gemini-2.5-flash',
    'gemini-3.5-flash-lite',
    'gemma-4-31b-it',
    'glm-5.3-flash'
  ));

ALTER TABLE public.bloudia_daily_model_response_usage
  DROP CONSTRAINT IF EXISTS bloudia_daily_model_response_usage_model_id_check;

ALTER TABLE public.bloudia_daily_model_response_usage
  ADD CONSTRAINT bloudia_daily_model_response_usage_model_id_check
  CHECK (model_id IN (
    'openai/gpt-oss-20b',
    'gemini-3.5-flash-lite',
    'gemma-4-31b-it',
    'glm-5.3-flash'
  ));

CREATE OR REPLACE FUNCTION public.bloudia_reserve_daily_chat_quota(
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
  IF p_model_id IS NULL OR p_model_id NOT IN ('openai/gpt-oss-20b', 'gemini-3.5-flash-lite', 'gemma-4-31b-it', 'glm-5.3-flash') THEN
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

CREATE OR REPLACE FUNCTION public.bloudia_release_daily_chat_quota(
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
    OR p_model_id NOT IN ('openai/gpt-oss-20b', 'gemini-3.5-flash-lite', 'gemma-4-31b-it', 'glm-5.3-flash') THEN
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

NOTIFY pgrst, 'reload schema';

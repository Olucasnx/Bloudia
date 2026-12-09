-- Track elapsed response time by user, day, and model without storing prompts
-- or individual request history. The durations include provider/network latency.
CREATE TABLE public.bloudia_daily_model_response_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  model_id text NOT NULL CHECK (model_id IN (
    'openai/gpt-oss-20b',
    'gemini-3.5-flash-lite',
    'deepseek-flash'
  )),
  usage_day date NOT NULL,
  response_count bigint NOT NULL DEFAULT 0 CHECK (response_count >= 0),
  total_duration_ms bigint NOT NULL DEFAULT 0 CHECK (total_duration_ms >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, model_id)
);

ALTER TABLE public.bloudia_daily_model_response_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bloudia_daily_model_response_usage FROM PUBLIC, anon, authenticated;

-- The overload records duration atomically with the existing quota completion.
-- Retrying after a lost PostgREST response is idempotent because completed
-- reservations return before either daily aggregate is incremented again.
CREATE OR REPLACE FUNCTION public.bloudia_complete_daily_chat_quota(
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
  v_cost integer;
  v_state text;
  v_updated integer;
  v_response_day date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF p_user_id IS NULL
    OR p_request_id IS NULL
    OR p_request_id !~ '^[A-Za-z0-9_-]{1,80}$'
    OR p_duration_ms IS NULL
    OR p_duration_ms < 0
    OR p_duration_ms > 86400000 THEN
    RAISE EXCEPTION 'invalid daily chat quota completion' USING ERRCODE = '22023';
  END IF;

  SELECT reservation.usage_day, reservation.model_id, reservation.cost_minutes, reservation.state
  INTO v_usage_day, v_model_id, v_cost, v_state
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

  -- Preserve the daily usage row -> reservation lock order used by reserve.
  PERFORM 1
  FROM public.bloudia_daily_chat_quota_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day
  FOR UPDATE;

  UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
  SET state = 'completed', updated_at = now()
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
  SET used_minutes = usage.used_minutes + v_cost,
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

CREATE OR REPLACE FUNCTION public.bloudia_get_daily_model_response_usage(p_user_id uuid)
RETURNS TABLE (
  model_id text,
  response_count bigint,
  total_duration_ms bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_usage_day date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT usage.model_id, usage.response_count, usage.total_duration_ms
  FROM public.bloudia_daily_model_response_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day
  ORDER BY usage.model_id;
END;
$$;

REVOKE ALL ON FUNCTION public.bloudia_complete_daily_chat_quota(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_get_daily_model_response_usage(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloudia_complete_daily_chat_quota(uuid, text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_get_daily_model_response_usage(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

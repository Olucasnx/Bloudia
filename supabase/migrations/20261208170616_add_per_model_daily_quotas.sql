-- Server-side daily model quotas. Only aggregate message counts are stored; chat content is never recorded.
CREATE TABLE public.bloudia_chat_model_daily_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  model_id text NOT NULL CHECK (model_id IN (
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'qwen/qwen3.8-27b'
  )),
  usage_day date NOT NULL,
  message_count integer NOT NULL DEFAULT 0 CHECK (message_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, model_id, usage_day)
);

CREATE INDEX bloudia_chat_model_daily_usage_day_idx
  ON public.bloudia_chat_model_daily_usage (usage_day);

CREATE TABLE public.bloudia_chat_quota_reservations (
  request_id text PRIMARY KEY CHECK (request_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  user_id uuid NOT NULL,
  model_id text NOT NULL CHECK (model_id IN (
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'qwen/qwen3.8-27b'
  )),
  usage_day date NOT NULL,
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'completed', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, model_id, usage_day)
    REFERENCES public.bloudia_chat_model_daily_usage (user_id, model_id, usage_day)
    ON DELETE CASCADE
);

CREATE INDEX bloudia_chat_quota_reservations_user_state_idx
  ON public.bloudia_chat_quota_reservations (user_id, state, created_at);

ALTER TABLE public.bloudia_chat_model_daily_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bloudia_chat_quota_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bloudia_chat_model_daily_usage FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.bloudia_chat_quota_reservations FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.bloudia_reserve_chat_quota(
  p_user_id uuid,
  p_model_id text,
  p_request_id text
)
RETURNS TABLE (
  allowed boolean,
  daily_limit integer,
  used integer,
  remaining integer,
  reset_at timestamptz,
  usage_day date
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer;
  v_used integer;
  v_usage_day date := (now() AT TIME ZONE 'UTC')::date;
  v_reset_at timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9_-]{1,80}$' THEN
    RAISE EXCEPTION 'invalid quota reservation' USING ERRCODE = '22023';
  END IF;

  v_limit := CASE p_model_id
    WHEN 'openai/gpt-oss-120b' THEN 5
    WHEN 'openai/gpt-oss-20b' THEN 20
    WHEN 'qwen/qwen3.8-27b' THEN 10
    ELSE NULL
  END;
  IF v_limit IS NULL THEN
    RAISE EXCEPTION 'unsupported model for quota' USING ERRCODE = '22023';
  END IF;

  v_reset_at := ((v_usage_day + 1)::timestamp AT TIME ZONE 'UTC');

  INSERT INTO public.bloudia_chat_model_daily_usage (user_id, model_id, usage_day, message_count)
  VALUES (p_user_id, p_model_id, v_usage_day, 0)
  ON CONFLICT (user_id, model_id, usage_day) DO NOTHING;

  UPDATE public.bloudia_chat_model_daily_usage AS usage
  SET message_count = usage.message_count + 1,
      updated_at = now()
  WHERE usage.user_id = p_user_id
    AND usage.model_id = p_model_id
    AND usage.usage_day = v_usage_day
    AND usage.message_count < v_limit
  RETURNING usage.message_count INTO v_used;

  IF NOT FOUND THEN
    SELECT usage.message_count INTO v_used
    FROM public.bloudia_chat_model_daily_usage AS usage
    WHERE usage.user_id = p_user_id
      AND usage.model_id = p_model_id
      AND usage.usage_day = v_usage_day;
    RETURN QUERY SELECT false, v_limit, COALESCE(v_used, v_limit), 0, v_reset_at, v_usage_day;
    RETURN;
  END IF;

  INSERT INTO public.bloudia_chat_quota_reservations (request_id, user_id, model_id, usage_day)
  VALUES (p_request_id, p_user_id, p_model_id, v_usage_day);

  RETURN QUERY SELECT true, v_limit, v_used, GREATEST(v_limit - v_used, 0), v_reset_at, v_usage_day;
END;
$$;

CREATE OR REPLACE FUNCTION public.bloudia_complete_chat_quota(
  p_user_id uuid,
  p_request_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated integer;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.bloudia_chat_quota_reservations AS reservation
  SET state = 'completed',
      updated_at = now()
  WHERE reservation.request_id = p_request_id
    AND reservation.user_id = p_user_id
    AND reservation.state = 'reserved';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.bloudia_release_chat_quota(
  p_user_id uuid,
  p_model_id text,
  p_request_id text
)
RETURNS TABLE (
  daily_limit integer,
  used integer,
  remaining integer,
  reset_at timestamptz,
  usage_day date
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer;
  v_current_day date := (now() AT TIME ZONE 'UTC')::date;
  v_reserved_day date;
  v_used integer;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'invalid quota release' USING ERRCODE = '22023';
  END IF;

  v_limit := CASE p_model_id
    WHEN 'openai/gpt-oss-120b' THEN 5
    WHEN 'openai/gpt-oss-20b' THEN 20
    WHEN 'qwen/qwen3.8-27b' THEN 10
    ELSE NULL
  END;
  IF v_limit IS NULL THEN
    RAISE EXCEPTION 'unsupported model for quota release' USING ERRCODE = '22023';
  END IF;

  UPDATE public.bloudia_chat_quota_reservations AS reservation
  SET state = 'released',
      updated_at = now()
  WHERE reservation.request_id = p_request_id
    AND reservation.user_id = p_user_id
    AND reservation.model_id = p_model_id
    AND reservation.state = 'reserved'
  RETURNING reservation.usage_day INTO v_reserved_day;

  IF FOUND THEN
    UPDATE public.bloudia_chat_model_daily_usage AS usage
    SET message_count = GREATEST(usage.message_count - 1, 0),
        updated_at = now()
    WHERE usage.user_id = p_user_id
      AND usage.model_id = p_model_id
      AND usage.usage_day = v_reserved_day;
  END IF;

  SELECT usage.message_count INTO v_used
  FROM public.bloudia_chat_model_daily_usage AS usage
  WHERE usage.user_id = p_user_id
    AND usage.model_id = p_model_id
    AND usage.usage_day = v_current_day;

  RETURN QUERY SELECT
    v_limit,
    COALESCE(v_used, 0),
    GREATEST(v_limit - COALESCE(v_used, 0), 0),
    ((v_current_day + 1)::timestamp AT TIME ZONE 'UTC'),
    v_current_day;
END;
$$;

CREATE OR REPLACE FUNCTION public.bloudia_get_chat_quota_status(p_user_id uuid)
RETURNS TABLE (
  model_id text,
  daily_limit integer,
  used integer,
  remaining integer,
  reset_at timestamptz,
  usage_day date
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH model_limits(model_id, daily_limit, sort_order) AS (
    VALUES
      ('openai/gpt-oss-120b'::text, 5, 1),
      ('openai/gpt-oss-20b'::text, 20, 2),
      ('qwen/qwen3.8-27b'::text, 10, 3)
  ), current_day AS (
    SELECT (now() AT TIME ZONE 'UTC')::date AS usage_day
  )
  SELECT
    model_limits.model_id,
    model_limits.daily_limit,
    COALESCE(usage.message_count, 0)::integer AS used,
    GREATEST(model_limits.daily_limit - COALESCE(usage.message_count, 0), 0)::integer AS remaining,
    ((current_day.usage_day + 1)::timestamp AT TIME ZONE 'UTC') AS reset_at,
    current_day.usage_day
  FROM model_limits
  CROSS JOIN current_day
  LEFT JOIN public.bloudia_chat_model_daily_usage AS usage
    ON usage.user_id = p_user_id
   AND usage.model_id = model_limits.model_id
   AND usage.usage_day = current_day.usage_day
  WHERE p_user_id IS NOT NULL
  ORDER BY model_limits.sort_order;
$$;

REVOKE ALL ON FUNCTION public.bloudia_reserve_chat_quota(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_complete_chat_quota(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_release_chat_quota(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_get_chat_quota_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloudia_reserve_chat_quota(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_complete_chat_quota(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_release_chat_quota(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_get_chat_quota_status(uuid) TO service_role;

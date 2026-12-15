-- Avoid PL/pgSQL output-parameter ambiguity in ON CONFLICT targets.
-- The reservation model slug and fixed cost must both be persisted.
CREATE OR REPLACE FUNCTION public.bloudia_get_daily_chat_quota_status(p_user_id uuid)
RETURNS TABLE (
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
  v_limit integer := 300;
  v_usage_day date := (now() AT TIME ZONE 'UTC')::date;
  v_used integer;
  v_reserved integer;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.bloudia_daily_chat_quota_usage (user_id, usage_day, used_minutes)
  VALUES (p_user_id, v_usage_day, 0)
  ON CONFLICT ON CONSTRAINT bloudia_daily_chat_quota_usage_pkey DO NOTHING;

  UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
  SET state = 'released', updated_at = now()
  WHERE reservation.user_id = p_user_id
    AND reservation.state = 'reserved'
    AND reservation.created_at < now() - interval '10 minutes';

  SELECT usage.used_minutes INTO v_used
  FROM public.bloudia_daily_chat_quota_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day;

  SELECT COALESCE(sum(reservation.cost_minutes), 0)::integer INTO v_reserved
  FROM public.bloudia_daily_chat_quota_reservations AS reservation
  WHERE reservation.user_id = p_user_id
    AND reservation.usage_day = v_usage_day
    AND reservation.state = 'reserved';

  RETURN QUERY SELECT
    v_limit,
    COALESCE(v_used, 0),
    COALESCE(v_reserved, 0),
    GREATEST(v_limit - COALESCE(v_used, 0) - COALESCE(v_reserved, 0), 0),
    0,
    ((v_usage_day + 1)::timestamp AT TIME ZONE 'UTC'),
    v_usage_day;
END;
$$;

CREATE OR REPLACE FUNCTION public.bloudia_reserve_daily_chat_quota(
  p_user_id uuid,
  p_model_id text,
  p_request_id text
)
RETURNS TABLE (
  allowed boolean,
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
  v_limit integer := 300;
  v_cost integer;
  v_used integer;
  v_reserved integer;
  v_usage_day date := (now() AT TIME ZONE 'UTC')::date;
  v_reset_at timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9_-]{1,80}$' THEN
    RAISE EXCEPTION 'invalid daily quota reservation' USING ERRCODE = '22023';
  END IF;

  v_cost := CASE p_model_id
    WHEN 'openai/gpt-oss-120b' THEN 60
    WHEN 'openai/gpt-oss-20b' THEN 15
    WHEN 'qwen/qwen3.8-27b' THEN 30
    WHEN 'meta/muse-ember-1.1:free' THEN 15
    ELSE NULL
  END;
  IF v_cost IS NULL THEN
    RAISE EXCEPTION 'unsupported model for daily quota' USING ERRCODE = '22023';
  END IF;

  v_reset_at := ((v_usage_day + 1)::timestamp AT TIME ZONE 'UTC');

  INSERT INTO public.bloudia_daily_chat_quota_usage (user_id, usage_day, used_minutes)
  VALUES (p_user_id, v_usage_day, 0)
  ON CONFLICT ON CONSTRAINT bloudia_daily_chat_quota_usage_pkey DO NOTHING;

  SELECT usage.used_minutes INTO v_used
  FROM public.bloudia_daily_chat_quota_usage AS usage
  WHERE usage.user_id = p_user_id AND usage.usage_day = v_usage_day
  FOR UPDATE;

  UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
  SET state = 'released', updated_at = now()
  WHERE reservation.user_id = p_user_id
    AND reservation.state = 'reserved'
    AND reservation.created_at < now() - interval '10 minutes';

  SELECT COALESCE(sum(reservation.cost_minutes), 0)::integer INTO v_reserved
  FROM public.bloudia_daily_chat_quota_reservations AS reservation
  WHERE reservation.user_id = p_user_id
    AND reservation.usage_day = v_usage_day
    AND reservation.state = 'reserved';

  IF COALESCE(v_used, 0) + COALESCE(v_reserved, 0) + v_cost > v_limit THEN
    RETURN QUERY SELECT
      false,
      v_limit,
      COALESCE(v_used, 0),
      COALESCE(v_reserved, 0),
      GREATEST(v_limit - COALESCE(v_used, 0) - COALESCE(v_reserved, 0), 0),
      v_cost,
      v_reset_at,
      v_usage_day;
    RETURN;
  END IF;

  INSERT INTO public.bloudia_daily_chat_quota_reservations (
    request_id, user_id, model_id, cost_minutes, usage_day
  ) VALUES (p_request_id, p_user_id, p_model_id, v_cost, v_usage_day);

  v_reserved := COALESCE(v_reserved, 0) + v_cost;
  RETURN QUERY SELECT
    true,
    v_limit,
    COALESCE(v_used, 0),
    v_reserved,
    GREATEST(v_limit - COALESCE(v_used, 0) - v_reserved, 0),
    v_cost,
    v_reset_at,
    v_usage_day;
END;
$$;

REVOKE ALL ON FUNCTION public.bloudia_get_daily_chat_quota_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_reserve_daily_chat_quota(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloudia_get_daily_chat_quota_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_reserve_daily_chat_quota(uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

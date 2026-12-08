-- Shared daily chat budget charged in fixed minute units only after a complete
-- assistant stream. Legacy per-model usage remains isolated for rollback/backfill.
CREATE TABLE public.bloudia_daily_chat_quota_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  usage_day date NOT NULL,
  used_minutes integer NOT NULL DEFAULT 0 CHECK (used_minutes >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, usage_day)
);

CREATE TABLE public.bloudia_daily_chat_quota_reservations (
  request_id text PRIMARY KEY CHECK (request_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  user_id uuid NOT NULL,
  model_id text NOT NULL CHECK (model_id IN (
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'qwen/qwen3.8-27b',
    'meta/muse-ember-1.1:free'
  )),
  cost_minutes integer NOT NULL CHECK (cost_minutes IN (15, 30, 60)),
  usage_day date NOT NULL,
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'completed', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, usage_day)
    REFERENCES public.bloudia_daily_chat_quota_usage (user_id, usage_day)
    ON DELETE CASCADE
);

CREATE INDEX bloudia_daily_chat_quota_reservations_user_day_state_idx
  ON public.bloudia_daily_chat_quota_reservations (user_id, usage_day, state, created_at);

ALTER TABLE public.bloudia_daily_chat_quota_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bloudia_daily_chat_quota_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bloudia_daily_chat_quota_usage FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.bloudia_daily_chat_quota_reservations FROM PUBLIC, anon, authenticated;

-- Convert completed legacy messages to their approved fixed-minute cost. Old
-- pending requests are excluded from the new budget; no chat text is stored here.
WITH model_costs(model_id, cost_minutes) AS (
  VALUES
    ('openai/gpt-oss-120b'::text, 60),
    ('openai/gpt-oss-20b'::text, 15),
    ('qwen/qwen3.8-27b'::text, 30)
), legacy_reservation_counts AS (
  SELECT
    user_id,
    model_id,
    usage_day,
    count(*) FILTER (WHERE state = 'reserved')::integer AS reserved_count
  FROM public.bloudia_chat_quota_reservations
  GROUP BY user_id, model_id, usage_day
), converted_usage AS (
  SELECT
    usage.user_id,
    usage.usage_day,
    LEAST(300::bigint, SUM(
      GREATEST(usage.message_count - COALESCE(legacy.reserved_count, 0), 0)::bigint
        * costs.cost_minutes
    ))::integer AS used_minutes
  FROM public.bloudia_chat_model_daily_usage AS usage
  JOIN model_costs AS costs ON costs.model_id = usage.model_id
  LEFT JOIN legacy_reservation_counts AS legacy
    ON legacy.user_id = usage.user_id
   AND legacy.model_id = usage.model_id
   AND legacy.usage_day = usage.usage_day
  GROUP BY usage.user_id, usage.usage_day
)
INSERT INTO public.bloudia_daily_chat_quota_usage (user_id, usage_day, used_minutes)
SELECT user_id, usage_day, used_minutes
FROM converted_usage
ON CONFLICT (user_id, usage_day) DO UPDATE
SET used_minutes = EXCLUDED.used_minutes,
    updated_at = now();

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

  -- Serialize reservations for one user and UTC day before checking their shared balance.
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

CREATE OR REPLACE FUNCTION public.bloudia_complete_daily_chat_quota(
  p_user_id uuid,
  p_request_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_usage_day date;
  v_cost integer;
  v_state text;
  v_updated integer;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT reservation.usage_day, reservation.cost_minutes, reservation.state
  INTO v_usage_day, v_cost, v_state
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

  -- Match reserve's lock order (daily usage row before reservation) to avoid deadlocks.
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

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.bloudia_release_daily_chat_quota(
  p_user_id uuid,
  p_model_id text,
  p_request_id text
)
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
  v_cost integer;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'invalid daily quota release' USING ERRCODE = '22023';
  END IF;

  v_cost := CASE p_model_id
    WHEN 'openai/gpt-oss-120b' THEN 60
    WHEN 'openai/gpt-oss-20b' THEN 15
    WHEN 'qwen/qwen3.8-27b' THEN 30
    WHEN 'meta/muse-ember-1.1:free' THEN 15
    ELSE NULL
  END;
  IF v_cost IS NULL THEN
    RAISE EXCEPTION 'unsupported model for daily quota release' USING ERRCODE = '22023';
  END IF;

  UPDATE public.bloudia_daily_chat_quota_reservations AS reservation
  SET state = 'released', updated_at = now()
  WHERE reservation.request_id = p_request_id
    AND reservation.user_id = p_user_id
    AND reservation.model_id = p_model_id
    AND reservation.state = 'reserved';

  RETURN QUERY
  SELECT
    status.daily_limit_minutes,
    status.used_minutes,
    status.reserved_minutes,
    status.remaining_minutes,
    v_cost,
    status.reset_at,
    status.usage_day
  FROM public.bloudia_get_daily_chat_quota_status(p_user_id) AS status;
END;
$$;

REVOKE ALL ON FUNCTION public.bloudia_reserve_daily_chat_quota(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_complete_daily_chat_quota(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_release_daily_chat_quota(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bloudia_get_daily_chat_quota_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloudia_reserve_daily_chat_quota(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_complete_daily_chat_quota(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_release_daily_chat_quota(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bloudia_get_daily_chat_quota_status(uuid) TO service_role;

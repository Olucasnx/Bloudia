-- Expose only the caller's daily quota through PostgREST. The user ID comes
-- exclusively from the verified Supabase JWT, never from a client parameter.
CREATE OR REPLACE FUNCTION public.bloudia_get_own_daily_chat_quota_status()
RETURNS TABLE (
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
    status.daily_limit_minutes,
    status.used_minutes,
    status.reserved_minutes,
    status.remaining_minutes,
    status.request_cost_minutes,
    status.reset_at,
    status.usage_day
  FROM public.bloudia_get_daily_chat_quota_status(auth.uid()) AS status;
$$;

REVOKE ALL ON FUNCTION public.bloudia_get_own_daily_chat_quota_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloudia_get_own_daily_chat_quota_status() TO authenticated;

NOTIFY pgrst, 'reload schema';

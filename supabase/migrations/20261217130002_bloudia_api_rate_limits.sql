-- Atomic per-minute API-key rate limiting. Only the server role can consume a slot.
create table if not exists public.bloudia_api_rate_windows (
  api_key_id uuid primary key references public.bloudia_api_keys(id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null check (request_count >= 0),
  updated_at timestamptz not null default now()
);
alter table public.bloudia_api_rate_windows enable row level security;
revoke all on table public.bloudia_api_rate_windows from public, anon, authenticated;
grant select, insert, update, delete on table public.bloudia_api_rate_windows to service_role;

create or replace function public.bloudia_consume_api_rate_limit(
  p_api_key_id uuid,
  p_limit integer
)
returns table (allowed boolean, remaining integer, reset_at timestamptz)
language sql
security invoker
set search_path = public
as $$
  with current_window as (
    select date_trunc('minute', now()) as starts_at
  ),
  consumed as (
    insert into public.bloudia_api_rate_windows as rate_window
      (api_key_id, window_start, request_count, updated_at)
    select p_api_key_id, current_window.starts_at, 1, now()
      from current_window
    on conflict (api_key_id) do update
      set window_start = excluded.window_start,
          request_count = case
            when rate_window.window_start < excluded.window_start then 1
            else rate_window.request_count + 1
          end,
          updated_at = now()
    returning rate_window.window_start, rate_window.request_count
  )
  select consumed.request_count <= greatest(1, least(600, p_limit)),
         greatest(0, greatest(1, least(600, p_limit)) - consumed.request_count),
         consumed.window_start + interval '1 minute'
    from consumed;
$$;
revoke all on function public.bloudia_consume_api_rate_limit(uuid, integer) from public, anon, authenticated;
grant execute on function public.bloudia_consume_api_rate_limit(uuid, integer) to service_role;

-- Claude stays disabled until an administrator configures explicit token and request limits.
-- No prices, monetary defaults, or provider credentials are stored in these tables.

create table if not exists public.bloudia_claude_usage_policies (
  provider_id text primary key check (provider_id = 'claude'),
  enabled boolean not null default false,
  window_seconds integer,
  max_requests_per_window integer,
  max_tokens_per_window bigint,
  max_concurrent_requests integer,
  max_output_tokens_per_request integer,
  reservation_lease_seconds integer,
  updated_at timestamptz not null default now(),
  check (window_seconds is null or window_seconds > 0),
  check (max_requests_per_window is null or max_requests_per_window > 0),
  check (max_tokens_per_window is null or max_tokens_per_window > 0),
  check (max_concurrent_requests is null or max_concurrent_requests > 0),
  check (max_output_tokens_per_request is null or max_output_tokens_per_request between 1 and 16384),
  check (reservation_lease_seconds is null or reservation_lease_seconds > 0),
  check (not enabled or (
    window_seconds is not null and max_requests_per_window is not null
    and max_tokens_per_window is not null and max_concurrent_requests is not null
    and max_output_tokens_per_request is not null and reservation_lease_seconds is not null
  ))
);

insert into public.bloudia_claude_usage_policies (provider_id, enabled)
values ('claude', false)
on conflict (provider_id) do nothing;

create table if not exists public.bloudia_claude_usage_accounts (
  provider_id text not null default 'claude' check (provider_id = 'claude'),
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (provider_id, user_id)
);

create table if not exists public.bloudia_claude_usage_reservations (
  id uuid primary key default gen_random_uuid(),
  provider_id text not null default 'claude' check (provider_id = 'claude'),
  user_id uuid not null,
  request_id text not null check (request_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  reserved_input_tokens bigint not null check (reserved_input_tokens >= 0),
  reserved_output_tokens integer not null check (reserved_output_tokens > 0),
  actual_input_tokens bigint,
  actual_output_tokens bigint,
  status text not null check (status in ('reserved', 'completed', 'failed')),
  created_at timestamptz not null default now(),
  lease_expires_at timestamptz not null,
  finished_at timestamptz,
  unique (provider_id, user_id, request_id),
  check (actual_input_tokens is null or actual_input_tokens >= 0),
  check (actual_output_tokens is null or actual_output_tokens >= 0),
  check ((status = 'completed') = (actual_input_tokens is not null and actual_output_tokens is not null))
);
create index if not exists bloudia_claude_usage_window_idx
  on public.bloudia_claude_usage_reservations (provider_id, user_id, created_at desc);
create index if not exists bloudia_claude_usage_active_idx
  on public.bloudia_claude_usage_reservations (provider_id, user_id, lease_expires_at)
  where status = 'reserved';

alter table public.bloudia_claude_usage_policies enable row level security;
alter table public.bloudia_claude_usage_accounts enable row level security;
alter table public.bloudia_claude_usage_reservations enable row level security;
revoke all on public.bloudia_claude_usage_policies from public, anon, authenticated;
revoke all on public.bloudia_claude_usage_accounts from public, anon, authenticated;
revoke all on public.bloudia_claude_usage_reservations from public, anon, authenticated;
grant select on public.bloudia_claude_usage_policies to service_role;
grant insert, select, update, delete on public.bloudia_claude_usage_policies to service_role;
grant select, insert, update on public.bloudia_claude_usage_accounts to service_role;
grant select, insert, update on public.bloudia_claude_usage_reservations to service_role;
create or replace function public.bloudia_reserve_claude_usage(
  p_user_id uuid,
  p_request_id text,
  p_input_tokens bigint,
  p_requested_output_tokens integer
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  policy public.bloudia_claude_usage_policies%rowtype;
  existing public.bloudia_claude_usage_reservations%rowtype;
  used_requests bigint;
  used_tokens bigint;
  active_requests bigint;
  output_reservation integer;
  reservation_id uuid;
  now_at timestamptz := clock_timestamp();
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_user_id is null or p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{1,80}$'
    or p_input_tokens is null or p_input_tokens < 0
    or p_requested_output_tokens is null or p_requested_output_tokens < 1 then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_reservation');
  end if;

  select * into policy from public.bloudia_claude_usage_policies
    where provider_id = 'claude' for share;
  if not found or not policy.enabled then
    return jsonb_build_object('allowed', false, 'reason', 'policy_disabled');
  end if;
  output_reservation := least(p_requested_output_tokens, policy.max_output_tokens_per_request);

  insert into public.bloudia_claude_usage_accounts (provider_id, user_id)
    values ('claude', p_user_id) on conflict do nothing;
  perform 1 from public.bloudia_claude_usage_accounts
    where provider_id = 'claude' and user_id = p_user_id for update;

  select * into existing from public.bloudia_claude_usage_reservations
    where provider_id = 'claude' and user_id = p_user_id and request_id = p_request_id;
  if found then
    return jsonb_build_object('allowed', false, 'reason', 'duplicate_request');
  end if;

  -- Expired in-flight attempts release concurrency but consume the full reservation.
  update public.bloudia_claude_usage_reservations
    set status = 'failed', finished_at = now_at
    where provider_id = 'claude' and user_id = p_user_id
      and status = 'reserved' and lease_expires_at <= now_at;

  select count(*),
    coalesce(sum(case when status = 'completed'
      then actual_input_tokens + actual_output_tokens
      else reserved_input_tokens + reserved_output_tokens end), 0),
    count(*) filter (where status = 'reserved' and lease_expires_at > now_at)
    into used_requests, used_tokens, active_requests
    from public.bloudia_claude_usage_reservations
    where provider_id = 'claude' and user_id = p_user_id
      and created_at > now_at - make_interval(secs => policy.window_seconds);

  if used_requests >= policy.max_requests_per_window then
    return jsonb_build_object('allowed', false, 'reason', 'request_limit');
  end if;
  if active_requests >= policy.max_concurrent_requests then
    return jsonb_build_object('allowed', false, 'reason', 'concurrency_limit');
  end if;
  if p_input_tokens + output_reservation > policy.max_tokens_per_window
    or used_tokens + p_input_tokens + output_reservation > policy.max_tokens_per_window then
    return jsonb_build_object('allowed', false, 'reason', 'token_budget_exceeded');
  end if;

  insert into public.bloudia_claude_usage_reservations (
    provider_id, user_id, request_id, reserved_input_tokens, reserved_output_tokens,
    status, created_at, lease_expires_at
  ) values (
    'claude', p_user_id, p_request_id, p_input_tokens, output_reservation,
    'reserved', now_at, now_at + make_interval(secs => policy.reservation_lease_seconds)
  ) returning id into reservation_id;

  return jsonb_build_object(
    'allowed', true, 'reason', 'reserved', 'reservation_id', reservation_id,
    'input_tokens_reserved', p_input_tokens, 'output_tokens_reserved', output_reservation
  );
end;
$$;

create or replace function public.bloudia_settle_claude_usage(
  p_user_id uuid,
  p_request_id text,
  p_success boolean,
  p_actual_input_tokens bigint,
  p_actual_output_tokens bigint
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  reservation public.bloudia_claude_usage_reservations%rowtype;
  valid_actual boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  select * into reservation from public.bloudia_claude_usage_reservations
    where provider_id = 'claude' and user_id = p_user_id and request_id = p_request_id
    for update;
  if not found then return jsonb_build_object('settled', false, 'reason', 'reservation_not_found'); end if;
  if reservation.status <> 'reserved' then
    return jsonb_build_object('settled', true, 'duplicate', true, 'status', reservation.status);
  end if;

  valid_actual := coalesce(p_success, false)
    and p_actual_input_tokens is not null and p_actual_output_tokens is not null
    and p_actual_input_tokens >= 0 and p_actual_output_tokens >= 0
    and p_actual_input_tokens <= reservation.reserved_input_tokens
    and p_actual_output_tokens <= reservation.reserved_output_tokens;
  if valid_actual then
    update public.bloudia_claude_usage_reservations
      set status = 'completed', actual_input_tokens = p_actual_input_tokens,
        actual_output_tokens = p_actual_output_tokens, finished_at = clock_timestamp()
      where id = reservation.id;
    return jsonb_build_object('settled', true, 'status', 'completed');
  end if;

  -- An uncertain/failed request keeps the full token reservation; only its concurrency slot ends.
  update public.bloudia_claude_usage_reservations
    set status = 'failed',
      reserved_input_tokens = greatest(reserved_input_tokens, coalesce(p_actual_input_tokens, 0)),
      reserved_output_tokens = greatest(reserved_output_tokens, least(coalesce(p_actual_output_tokens, 0), 2147483647)::integer),
      finished_at = clock_timestamp()
    where id = reservation.id;
  return jsonb_build_object('settled', true, 'status', 'failed', 'charged_reserved_tokens', true);
end;
$$;

revoke all on function public.bloudia_reserve_claude_usage(uuid, text, bigint, integer) from public, anon, authenticated;
revoke all on function public.bloudia_settle_claude_usage(uuid, text, boolean, bigint, bigint) from public, anon, authenticated;
grant execute on function public.bloudia_reserve_claude_usage(uuid, text, bigint, integer) to service_role;
grant execute on function public.bloudia_settle_claude_usage(uuid, text, boolean, bigint, bigint) to service_role;

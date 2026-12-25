-- Bloudia API v1 foundation: hashed developer keys and private usage records.
-- No public API endpoint is enabled by this migration.

create table if not exists public.bloudia_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 64),
  key_prefix text not null check (char_length(key_prefix) between 8 and 32),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'active' check (status in ('active', 'revoked')),
  rate_limit_per_minute integer not null default 30 check (rate_limit_per_minute between 1 and 600),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  constraint bloudia_api_keys_revocation_consistency
    check ((status = 'active' and revoked_at is null) or status = 'revoked')
);

create index if not exists bloudia_api_keys_user_created_idx
  on public.bloudia_api_keys (user_id, created_at desc);
create index if not exists bloudia_api_keys_active_prefix_idx
  on public.bloudia_api_keys (key_prefix) where status = 'active';

create table if not exists public.bloudia_api_usage (
  id bigint generated always as identity primary key,
  api_key_id uuid not null references public.bloudia_api_keys(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id text not null check (char_length(request_id) between 1 and 100),
  endpoint text not null check (endpoint in ('/v1/chat/completions')),
  status_code integer not null check (status_code between 100 and 599),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  latency_ms integer not null default 0 check (latency_ms >= 0),
  created_at timestamptz not null default now()
);

create index if not exists bloudia_api_usage_key_created_idx
  on public.bloudia_api_usage (api_key_id, created_at desc);
create index if not exists bloudia_api_usage_user_created_idx
  on public.bloudia_api_usage (user_id, created_at desc);

alter table public.bloudia_api_keys enable row level security;
alter table public.bloudia_api_usage enable row level security;

revoke all on table public.bloudia_api_keys from public, anon, authenticated;
revoke all on table public.bloudia_api_usage from public, anon, authenticated;
grant select, insert, update, delete on table public.bloudia_api_keys to service_role;
grant select, insert, update, delete on table public.bloudia_api_usage to service_role;
grant usage, select on sequence public.bloudia_api_usage_id_seq to service_role;

-- The API gateway sends only the SHA-256 digest. The raw key is never persisted.
-- SECURITY INVOKER plus service_role-only EXECUTE keeps validation inside the server.
create or replace function public.bloudia_validate_api_key(p_key_hash text)
returns table (
  api_key_id uuid,
  user_id uuid,
  rate_limit_per_minute integer
)
language sql
security invoker
set search_path = public
as $$
  update public.bloudia_api_keys as key_record
     set last_used_at = now()
   where key_record.key_hash = p_key_hash
     and key_record.status = 'active'
     and (key_record.expires_at is null or key_record.expires_at > now())
   returning key_record.id, key_record.user_id, key_record.rate_limit_per_minute;
$$;

revoke all on function public.bloudia_validate_api_key(text) from public, anon, authenticated;
grant execute on function public.bloudia_validate_api_key(text) to service_role;

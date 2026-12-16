-- One-time, user-bound approval for switching the Bloudia Agent provider.
-- The raw approval token is only returned to the authenticated caller; only its
-- SHA-256 hash is persisted. Consumption is atomic to prevent replay/races.

create table if not exists public.bloudia_model_fallback_approvals (
  token_hash text primary key
    check (token_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gemini', 'groq')),
  task text not null check (task in ('agent', 'site')),
  request_hash text not null
    check (request_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists bloudia_model_fallback_approvals_user_expiry_idx
  on public.bloudia_model_fallback_approvals (user_id, expires_at)
  where consumed_at is null;

alter table public.bloudia_model_fallback_approvals enable row level security;
revoke all on table public.bloudia_model_fallback_approvals from anon, authenticated;
grant select, insert, update, delete
  on table public.bloudia_model_fallback_approvals to service_role;

create or replace function public.bloudia_consume_model_fallback_approval(
  p_user_id uuid,
  p_token_hash text,
  p_request_hash text,
  p_task text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_provider text;
begin
  if p_user_id is null
    or p_token_hash !~ '^[a-f0-9]{64}$'
    or p_request_hash !~ '^[a-f0-9]{64}$'
    or p_task not in ('agent', 'site')
  then
    return null;
  end if;

  update public.bloudia_model_fallback_approvals
     set consumed_at = now()
   where token_hash = p_token_hash
     and user_id = p_user_id
     and request_hash = p_request_hash
     and task = p_task
     and consumed_at is null
     and expires_at > now()
  returning provider into v_provider;

  return v_provider;
end;
$$;

revoke all on function public.bloudia_consume_model_fallback_approval(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.bloudia_consume_model_fallback_approval(uuid, text, text, text)
  to service_role;

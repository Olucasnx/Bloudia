-- Per-user app connections are only read or changed by the trusted Edge Functions.
-- OAuth tokens are encrypted before they reach this table; the browser never queries it.

create table if not exists public.bloudia_user_integrations (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gmail', 'github')),
  account_id text not null default '',
  account_label text not null default '',
  access_token_ciphertext text,
  refresh_token_ciphertext text,
  token_expires_at timestamptz,
  installation_id bigint,
  scopes text[] not null default '{}',
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider),
  constraint bloudia_user_integrations_provider_data_check check (
    (provider = 'gmail'
      and access_token_ciphertext is not null
      and refresh_token_ciphertext is not null
      and installation_id is null)
    or
    (provider = 'github'
      and access_token_ciphertext is null
      and refresh_token_ciphertext is null
      and installation_id is not null)
  )
);

create index if not exists bloudia_user_integrations_provider_idx
  on public.bloudia_user_integrations (provider, updated_at desc);

alter table public.bloudia_user_integrations enable row level security;
revoke all on table public.bloudia_user_integrations from anon, authenticated;
grant select, insert, update, delete on table public.bloudia_user_integrations to service_role;

create table if not exists public.bloudia_integration_oauth_states (
  state_hash text primary key check (state_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gmail', 'github')),
  return_origin text not null,
  code_verifier text,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists bloudia_integration_oauth_states_expiry_idx
  on public.bloudia_integration_oauth_states (expires_at);

alter table public.bloudia_integration_oauth_states enable row level security;
revoke all on table public.bloudia_integration_oauth_states from anon, authenticated;
grant select, insert, update, delete on table public.bloudia_integration_oauth_states to service_role;

create table if not exists public.bloudia_pending_agent_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gmail', 'github')),
  action_type text not null check (action_type in ('gmail_send_email', 'github_create_issue', 'github_add_issue_comment')),
  payload jsonb not null,
  preview jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'executing', 'executed', 'rejected', 'failed', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  finished_at timestamptz
);

create index if not exists bloudia_pending_agent_actions_user_status_idx
  on public.bloudia_pending_agent_actions (user_id, status, expires_at);

alter table public.bloudia_pending_agent_actions enable row level security;
revoke all on table public.bloudia_pending_agent_actions from anon, authenticated;
grant select, insert, update, delete on table public.bloudia_pending_agent_actions to service_role;

-- Persistent memory is opt-in, private to one account, and managed only by the
-- authenticated Edge Function using the service-role credential.
create table if not exists public.bloudia_user_memory_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  consented_at timestamptz,
  disabled_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint bloudia_memory_consent_state_check check (
    (enabled = false) or (enabled = true and consented_at is not null)
  )
);

create table if not exists public.bloudia_user_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('preference', 'project', 'learning_goal', 'workflow')),
  content text not null check (char_length(content) between 1 and 1200),
  consented_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bloudia_user_memories_user_status_created_idx
  on public.bloudia_user_memories (user_id, status, created_at desc);

alter table public.bloudia_user_memory_settings enable row level security;
alter table public.bloudia_user_memories enable row level security;

-- No browser role can read or write memory rows, even if a client is modified.
revoke all on table public.bloudia_user_memory_settings from anon, authenticated;
revoke all on table public.bloudia_user_memories from anon, authenticated;
grant select, insert, update, delete on table public.bloudia_user_memory_settings to service_role;
grant select, insert, update, delete on table public.bloudia_user_memories to service_role;

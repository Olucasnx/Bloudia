-- Bloud companion memory is separate from the main assistant memory.
create table if not exists public.bloud_companion_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  learning_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.bloud_companion_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 180),
  created_at timestamptz not null default now(),
  constraint bloud_companion_memories_user_content_unique unique (user_id, content)
);

create index if not exists bloud_companion_memories_user_created_idx
  on public.bloud_companion_memories (user_id, created_at desc);

alter table public.bloud_companion_settings enable row level security;
alter table public.bloud_companion_memories enable row level security;

revoke all on public.bloud_companion_settings from anon;
revoke all on public.bloud_companion_memories from anon;
grant select, insert, update, delete on public.bloud_companion_settings to authenticated;
grant select, insert, update, delete on public.bloud_companion_memories to authenticated;

drop policy if exists "Users manage own Bloud companion settings" on public.bloud_companion_settings;
create policy "Users manage own Bloud companion settings"
  on public.bloud_companion_settings for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage own Bloud companion memories" on public.bloud_companion_memories;
create policy "Users manage own Bloud companion memories"
  on public.bloud_companion_memories for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.blou_states (
  user_id uuid primary key references auth.users (id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  constraint blou_states_object_check check (jsonb_typeof(state) = 'object'),
  constraint blou_states_size_check check (octet_length(state::text) <= 262144)
);

alter table public.blou_states enable row level security;

create policy "Users can read their own Blou state"
  on public.blou_states for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can create their own Blou state"
  on public.blou_states for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own Blou state"
  on public.blou_states for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their own Blou state"
  on public.blou_states for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.blou_states to authenticated;
revoke all on public.blou_states from anon;

create or replace function public.blou_touch_state()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.blou_touch_state() from public, anon, authenticated;

create trigger blou_states_touch_updated_at
  before update on public.blou_states
  for each row execute function public.blou_touch_state();

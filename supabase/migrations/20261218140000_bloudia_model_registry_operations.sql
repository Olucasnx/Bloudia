-- Safe Registry read/admin API backing tables and transactional audit operations.
-- Administrative identity is verified by the Edge Function and allowlist; SQL RPCs
-- are executable only by service_role and write immutable before/after snapshots.

create table if not exists public.bloudia_model_verifications (
  id uuid primary key default gen_random_uuid(),
  model_id text not null references public.bloudia_models(id) on delete cascade,
  verified_by uuid not null references auth.users(id) on delete restrict,
  method text not null check (method in ('provider_smoke_test', 'benchmark_gate', 'deployment_health')),
  result text not null check (result in ('passed', 'failed')),
  evidence_ref text not null check (char_length(evidence_ref) between 1 and 512),
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists bloudia_model_verifications_model_latest_idx
  on public.bloudia_model_verifications (model_id, verified_at desc);

create table if not exists public.bloudia_model_registry_history (
  id bigint generated always as identity primary key,
  model_id text not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('created', 'metadata_updated', 'status_changed')),
  old_record jsonb,
  new_record jsonb,
  created_at timestamptz not null default now(),
  check ((event_type = 'created' and old_record is null and new_record is not null)
      or (event_type = 'metadata_updated' and old_record is not null and new_record is not null)
      or (event_type = 'status_changed' and old_record is not null and new_record is not null))
);
create index if not exists bloudia_model_registry_history_model_created_idx
  on public.bloudia_model_registry_history (model_id, created_at desc);

alter table public.bloudia_model_verifications enable row level security;
alter table public.bloudia_model_registry_history enable row level security;
revoke all on table public.bloudia_model_verifications from public, anon, authenticated;
revoke all on table public.bloudia_model_registry_history from public, anon, authenticated;
grant select, insert, update, delete on table public.bloudia_model_verifications to service_role;
grant select, insert, update, delete on table public.bloudia_model_registry_history to service_role;
grant usage, select on sequence public.bloudia_model_registry_history_id_seq to service_role;

grant select, insert, update, delete on table public.bloudia_models to service_role;
grant select, insert, update, delete on table public.bloudia_model_versions to service_role;
grant select, insert, update, delete on table public.bloudia_model_capabilities to service_role;

create or replace function public.bloudia_registry_actor_exists(p_actor_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select p_actor_user_id is not null
     and exists (select 1 from auth.users where id = p_actor_user_id);
$$;
revoke all on function public.bloudia_registry_actor_exists(uuid) from public, anon, authenticated;
grant execute on function public.bloudia_registry_actor_exists(uuid) to service_role;

create or replace function public.bloudia_capture_model_registry_history()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  actor_text text := current_setting('bloudia.registry_actor_user_id', true);
  actor_id uuid;
begin
  if actor_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    actor_id := actor_text::uuid;
  end if;
  if tg_op = 'INSERT' then
    insert into public.bloudia_model_registry_history (model_id, actor_user_id, event_type, new_record)
    values (new.id, actor_id, 'created', to_jsonb(new));
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.bloudia_model_registry_history (model_id, actor_user_id, event_type, old_record, new_record)
    values (new.id, actor_id,
      case when old.status is distinct from new.status then 'status_changed' else 'metadata_updated' end,
      to_jsonb(old), to_jsonb(new));
    return new;
  end if;
  return null;
end;
$$;
revoke all on function public.bloudia_capture_model_registry_history() from public, anon, authenticated;
grant execute on function public.bloudia_capture_model_registry_history() to service_role;
drop trigger if exists bloudia_model_registry_history_capture on public.bloudia_models;
create trigger bloudia_model_registry_history_capture
  after insert or update on public.bloudia_models
  for each row execute function public.bloudia_capture_model_registry_history();

create or replace function public.bloudia_registry_create_model(p_actor_user_id uuid, p_model jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  model_row public.bloudia_models%rowtype;
begin
  if not public.bloudia_registry_actor_exists(p_actor_user_id) then
    raise exception 'valid actor required';
  end if;
  if jsonb_typeof(p_model) <> 'object' then
    raise exception 'model metadata must be a JSON object';
  end if;
  perform set_config('bloudia.registry_actor_user_id', p_actor_user_id::text, true);
  insert into public.bloudia_models (
    id, provider_id, display_name, description, family, category, model_type,
    status, upstream_model_id, context_window, max_output_tokens, inference_config
  ) values (
    p_model->>'id', p_model->>'provider_id', p_model->>'display_name',
    coalesce(p_model->>'description', ''), p_model->>'family', p_model->>'category',
    p_model->>'model_type', 'registered', p_model->>'upstream_model_id',
    nullif(p_model->>'context_window', '')::integer,
    nullif(p_model->>'max_output_tokens', '')::integer,
    coalesce(p_model->'inference_config', '{}'::jsonb)
  ) returning * into model_row;
  return to_jsonb(model_row);
end;
$$;
revoke all on function public.bloudia_registry_create_model(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.bloudia_registry_create_model(uuid, jsonb) to service_role;

create or replace function public.bloudia_registry_update_model(p_actor_user_id uuid, p_model_id text, p_patch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  model_row public.bloudia_models%rowtype;
  allowed_keys text[] := array['display_name','description','family','category','model_type','upstream_model_id','context_window','max_output_tokens','inference_config'];
begin
  if not public.bloudia_registry_actor_exists(p_actor_user_id) then
    raise exception 'valid actor required';
  end if;
  if jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'a non-empty JSON object patch is required';
  end if;
  if (p_patch - allowed_keys) <> '{}'::jsonb then
    raise exception 'patch contains unsupported fields';
  end if;
  if p_patch ? 'inference_config' and jsonb_typeof(p_patch->'inference_config') <> 'object' then
    raise exception 'inference_config must be a JSON object';
  end if;
  perform set_config('bloudia.registry_actor_user_id', p_actor_user_id::text, true);
  update public.bloudia_models as model set
    display_name = case when p_patch ? 'display_name' then p_patch->>'display_name' else model.display_name end,
    description = case when p_patch ? 'description' then p_patch->>'description' else model.description end,
    family = case when p_patch ? 'family' then p_patch->>'family' else model.family end,
    category = case when p_patch ? 'category' then p_patch->>'category' else model.category end,
    model_type = case when p_patch ? 'model_type' then p_patch->>'model_type' else model.model_type end,
    upstream_model_id = case when p_patch ? 'upstream_model_id' then p_patch->>'upstream_model_id' else model.upstream_model_id end,
    context_window = case when p_patch ? 'context_window' then nullif(p_patch->>'context_window', '')::integer else model.context_window end,
    max_output_tokens = case when p_patch ? 'max_output_tokens' then nullif(p_patch->>'max_output_tokens', '')::integer else model.max_output_tokens end,
    inference_config = case when p_patch ? 'inference_config' then p_patch->'inference_config' else model.inference_config end,
    updated_at = now()
  where model.id = p_model_id
  returning model.* into model_row;
  if not found then return null; end if;
  return to_jsonb(model_row);
end;
$$;
revoke all on function public.bloudia_registry_update_model(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.bloudia_registry_update_model(uuid, text, jsonb) to service_role;

create or replace function public.bloudia_registry_set_model_status(p_actor_user_id uuid, p_model_id text, p_status text)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  model_row public.bloudia_models%rowtype;
begin
  if not public.bloudia_registry_actor_exists(p_actor_user_id) then
    raise exception 'valid actor required';
  end if;
  if p_status not in ('registered', 'available', 'disabled', 'retired', 'planned') then
    raise exception 'unsupported model status';
  end if;
  perform set_config('bloudia.registry_actor_user_id', p_actor_user_id::text, true);
  select * into model_row from public.bloudia_models where id = p_model_id for update;
  if not found then return null; end if;
  if p_status = 'available' then
    if not exists (
      select 1 from public.bloudia_model_verifications verification
       where verification.model_id = p_model_id and verification.result = 'passed'
         and verification.method in ('provider_smoke_test', 'deployment_health')
         and verification.verified_at > now() - interval '30 days'
    ) then
      raise exception 'model requires a passing operational verification less than 30 days old';
    end if;
    if model_row.category in ('native', 'adapted') and not exists (
      select 1
        from public.bloudia_model_versions version_record
        join public.bloudia_model_deployments deployment
          on deployment.model_id = version_record.model_id
         and deployment.model_version = version_record.version
       where version_record.model_id = p_model_id
         and version_record.status = 'stable'
         and deployment.state = 'stable'
    ) then
      raise exception 'native or adapted model requires a stable checkpoint and deployment';
    end if;
  end if;
  update public.bloudia_models set status = p_status, updated_at = now()
   where id = p_model_id returning * into model_row;
  return to_jsonb(model_row);
end;
$$;
revoke all on function public.bloudia_registry_set_model_status(uuid, text, text) from public, anon, authenticated;
grant execute on function public.bloudia_registry_set_model_status(uuid, text, text) to service_role;

create or replace function public.bloudia_registry_record_verification(
  p_actor_user_id uuid, p_model_id text, p_method text, p_result text, p_evidence_ref text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  verification_row public.bloudia_model_verifications%rowtype;
begin
  if not public.bloudia_registry_actor_exists(p_actor_user_id) then
    raise exception 'valid actor required';
  end if;
  perform set_config('bloudia.registry_actor_user_id', p_actor_user_id::text, true);
  insert into public.bloudia_model_verifications (model_id, verified_by, method, result, evidence_ref)
  values (p_model_id, p_actor_user_id, p_method, p_result, p_evidence_ref)
  returning * into verification_row;
  return to_jsonb(verification_row);
end;
$$;
revoke all on function public.bloudia_registry_record_verification(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.bloudia_registry_record_verification(uuid, text, text, text, text) to service_role;

-- Bloudia Benchmark/Training/Evolution metadata foundation.
-- All large datasets and model weights live in object storage, never PostgreSQL.
-- This migration creates schemas only; it does not execute training or publish models.

create table if not exists public.bloudia_datasets (
  id uuid primary key default gen_random_uuid(),
  dataset_key text not null,
  version text not null,
  format text not null check (format in ('sft', 'dpo', 'benchmark', 'other')),
  rights_status text not null check (rights_status in ('synthetic', 'licensed', 'consented', 'public_domain', 'pending_review')),
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  row_count bigint not null check (row_count >= 0),
  storage_uri text not null,
  split_manifest jsonb not null default '{}'::jsonb check (jsonb_typeof(split_manifest) = 'object'),
  status text not null default 'draft' check (status in ('draft', 'validated', 'approved', 'rejected', 'retired')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (dataset_key, version),
  check (status <> 'approved' or rights_status <> 'pending_review')
);
create index if not exists bloudia_datasets_status_created_idx
  on public.bloudia_datasets (status, created_at desc);

create table if not exists public.bloudia_benchmark_runs (
  id uuid primary key default gen_random_uuid(),
  run_key text not null unique,
  dataset_id uuid not null references public.bloudia_datasets(id) on delete restrict,
  dataset_sha256 text not null check (dataset_sha256 ~ '^[0-9a-f]{64}$'),
  code_revision text check (code_revision is null or code_revision ~ '^[0-9a-f]{7,64}$'),
  harness_version text not null,
  seed bigint not null,
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  expected_samples integer not null check (expected_samples > 0),
  completed_samples integer not null default 0 check (completed_samples >= 0),
  started_at timestamptz,
  completed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (completed_samples <= expected_samples),
  check (status <> 'completed' or completed_samples = expected_samples),
  check (completed_at is null or started_at is null or completed_at >= started_at)
);
create index if not exists bloudia_benchmark_runs_dataset_created_idx
  on public.bloudia_benchmark_runs (dataset_id, created_at desc);
create index if not exists bloudia_benchmark_runs_status_idx
  on public.bloudia_benchmark_runs (status, created_at desc);

create table if not exists public.bloudia_benchmark_results (
  id bigint generated always as identity primary key,
  run_id uuid not null references public.bloudia_benchmark_runs(id) on delete cascade,
  model_id text not null references public.bloudia_models(id) on delete restrict,
  model_version text,
  category_metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(category_metrics) = 'object'),
  aggregate_metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(aggregate_metrics) = 'object'),
  sample_count integer not null check (sample_count >= 0),
  failure_count integer not null default 0 check (failure_count >= 0),
  latency_summary jsonb not null default '{}'::jsonb check (jsonb_typeof(latency_summary) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (model_id, model_version)
    references public.bloudia_model_versions(model_id, version) on delete restrict,
  check (failure_count <= sample_count)
);
create unique index if not exists bloudia_benchmark_results_run_model_version_idx
  on public.bloudia_benchmark_results (run_id, model_id, coalesce(model_version, ''));
create index if not exists bloudia_benchmark_results_model_created_idx
  on public.bloudia_benchmark_results (model_id, created_at desc);

create table if not exists public.bloudia_training_runs (
  id uuid primary key default gen_random_uuid(),
  run_key text not null unique,
  base_model_id text not null references public.bloudia_models(id) on delete restrict,
  dataset_id uuid not null references public.bloudia_datasets(id) on delete restrict,
  method text not null check (method in ('sft', 'dpo', 'lora', 'qlora', 'distillation', 'continued_pretraining', 'other')),
  config jsonb not null check (jsonb_typeof(config) = 'object'),
  hardware_manifest jsonb not null default '{}'::jsonb check (jsonb_typeof(hardware_manifest) = 'object'),
  seed bigint not null,
  status text not null default 'queued' check (status in ('queued', 'preflight_failed', 'running', 'completed', 'failed', 'cancelled')),
  checkpoint_uri text,
  checkpoint_sha256 text check (checkpoint_sha256 is null or checkpoint_sha256 ~ '^[0-9a-f]{64}$'),
  metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(metrics) = 'object'),
  started_at timestamptz,
  completed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (completed_at is null or started_at is null or completed_at >= started_at),
  check (status <> 'completed' or (checkpoint_uri is not null and checkpoint_sha256 is not null))
);
create index if not exists bloudia_training_runs_model_created_idx
  on public.bloudia_training_runs (base_model_id, created_at desc);
create index if not exists bloudia_training_runs_status_idx
  on public.bloudia_training_runs (status, created_at desc);

alter table public.bloudia_model_versions
  add column if not exists training_run_id uuid
  references public.bloudia_training_runs(id) on delete set null;
create index if not exists bloudia_model_versions_training_run_idx
  on public.bloudia_model_versions (training_run_id) where training_run_id is not null;

create table if not exists public.bloudia_model_evaluations (
  id uuid primary key default gen_random_uuid(),
  model_id text not null,
  model_version text not null,
  benchmark_run_id uuid not null references public.bloudia_benchmark_runs(id) on delete restrict,
  decision text not null default 'pending' check (decision in ('pending', 'approved', 'rejected')),
  gate_report jsonb not null default '{}'::jsonb check (jsonb_typeof(gate_report) = 'object'),
  reviewer_notes text not null default '',
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (model_id, model_version)
    references public.bloudia_model_versions(model_id, version) on delete restrict,
  check (decision = 'pending' or (reviewed_by is not null and reviewed_at is not null)),
  check (decision <> 'approved' or coalesce(gate_report ->> 'passed', 'false') = 'true')
);
create index if not exists bloudia_model_evaluations_version_created_idx
  on public.bloudia_model_evaluations (model_id, model_version, created_at desc);

create table if not exists public.bloudia_model_deployments (
  id uuid primary key default gen_random_uuid(),
  model_id text not null,
  model_version text not null,
  environment text not null check (environment in ('development', 'staging', 'production')),
  state text not null default 'candidate' check (state in ('candidate', 'canary', 'stable', 'rolled_back', 'disabled')),
  traffic_percent numeric(5,2) not null default 0 check (traffic_percent between 0 and 100),
  health_summary jsonb not null default '{}'::jsonb check (jsonb_typeof(health_summary) = 'object'),
  deployed_at timestamptz,
  ended_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (model_id, model_version)
    references public.bloudia_model_versions(model_id, version) on delete restrict,
  check (ended_at is null or deployed_at is null or ended_at >= deployed_at)
);
create unique index if not exists bloudia_one_stable_deployment_per_model_environment_idx
  on public.bloudia_model_deployments (model_id, environment)
  where state = 'stable';
create index if not exists bloudia_model_deployments_environment_state_idx
  on public.bloudia_model_deployments (environment, state, created_at desc);

-- Database-level promotion guards: a version/deployment cannot become stable
-- without a completed benchmark and an explicit human-approved passing gate.
create or replace function public.bloudia_guard_model_version_promotion()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.status = 'stable' and not exists (
    select 1
      from public.bloudia_model_evaluations evaluation
      join public.bloudia_benchmark_runs benchmark
        on benchmark.id = evaluation.benchmark_run_id
     where evaluation.model_id = new.model_id
       and evaluation.model_version = new.version
       and evaluation.decision = 'approved'
       and evaluation.gate_report ->> 'passed' = 'true'
       and evaluation.reviewed_by is not null
       and benchmark.status = 'completed'
  ) then
    raise exception 'model version requires a completed benchmark and explicit passing approval before stable promotion';
  end if;
  return new;
end;
$$;
drop trigger if exists bloudia_model_version_promotion_guard on public.bloudia_model_versions;
create trigger bloudia_model_version_promotion_guard
  before insert or update on public.bloudia_model_versions
  for each row execute function public.bloudia_guard_model_version_promotion();

create or replace function public.bloudia_guard_model_deployment_promotion()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.state = 'stable' and not exists (
    select 1
      from public.bloudia_model_versions version_record
      join public.bloudia_model_evaluations evaluation
        on evaluation.model_id = version_record.model_id
       and evaluation.model_version = version_record.version
      join public.bloudia_benchmark_runs benchmark
        on benchmark.id = evaluation.benchmark_run_id
     where version_record.model_id = new.model_id
       and version_record.version = new.model_version
       and version_record.status = 'stable'
       and evaluation.decision = 'approved'
       and evaluation.gate_report ->> 'passed' = 'true'
       and evaluation.reviewed_by is not null
       and benchmark.status = 'completed'
  ) then
    raise exception 'stable deployment requires a stable model version with a completed passing approval';
  end if;
  return new;
end;
$$;
drop trigger if exists bloudia_model_deployment_promotion_guard on public.bloudia_model_deployments;
create trigger bloudia_model_deployment_promotion_guard
  before insert or update on public.bloudia_model_deployments
  for each row execute function public.bloudia_guard_model_deployment_promotion();

create table if not exists public.bloudia_evolution_events (
  id bigint generated always as identity primary key,
  training_run_id uuid references public.bloudia_training_runs(id) on delete set null,
  evaluation_id uuid references public.bloudia_model_evaluations(id) on delete set null,
  deployment_id uuid references public.bloudia_model_deployments(id) on delete set null,
  stage text not null check (stage in (
    'failure_detected', 'example_reviewed', 'dataset_validated', 'training_started',
    'benchmark_completed', 'candidate_approved', 'candidate_rejected', 'canary_started',
    'rollback', 'monitoring'
  )),
  outcome text not null check (outcome in ('pending', 'passed', 'failed', 'skipped')),
  reason_code text not null check (char_length(reason_code) between 1 and 120),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists bloudia_evolution_events_created_idx
  on public.bloudia_evolution_events (created_at desc);

alter table public.bloudia_datasets enable row level security;
alter table public.bloudia_benchmark_runs enable row level security;
alter table public.bloudia_benchmark_results enable row level security;
alter table public.bloudia_training_runs enable row level security;
alter table public.bloudia_model_evaluations enable row level security;
alter table public.bloudia_model_deployments enable row level security;
alter table public.bloudia_evolution_events enable row level security;

revoke all on table public.bloudia_datasets from public, anon, authenticated;
revoke all on table public.bloudia_benchmark_runs from public, anon, authenticated;
revoke all on table public.bloudia_benchmark_results from public, anon, authenticated;
revoke all on table public.bloudia_training_runs from public, anon, authenticated;
revoke all on table public.bloudia_model_evaluations from public, anon, authenticated;
revoke all on table public.bloudia_model_deployments from public, anon, authenticated;
revoke all on table public.bloudia_evolution_events from public, anon, authenticated;
grant select, insert, update, delete on table public.bloudia_datasets to service_role;
grant select, insert, update, delete on table public.bloudia_benchmark_runs to service_role;
grant select, insert, update, delete on table public.bloudia_benchmark_results to service_role;
grant select, insert, update, delete on table public.bloudia_training_runs to service_role;
grant select, insert, update, delete on table public.bloudia_model_evaluations to service_role;
grant select, insert, update, delete on table public.bloudia_model_deployments to service_role;
grant select, insert, update, delete on table public.bloudia_evolution_events to service_role;
grant usage, select on sequence public.bloudia_benchmark_results_id_seq to service_role;
grant usage, select on sequence public.bloudia_evolution_events_id_seq to service_role;
revoke all on function public.bloudia_guard_model_version_promotion() from public, anon, authenticated;
revoke all on function public.bloudia_guard_model_deployment_promotion() from public, anon, authenticated;
grant execute on function public.bloudia_guard_model_version_promotion() to service_role;
grant execute on function public.bloudia_guard_model_deployment_promotion() to service_role;

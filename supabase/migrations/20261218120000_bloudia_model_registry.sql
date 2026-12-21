-- Bloudia Model Registry v1.
-- Registry metadata only: checkpoints and provider credentials are never stored here.
-- The seed contains only adapters already present in bloudia-provider-chat.

create table if not exists public.bloudia_model_providers (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9_-]{1,31}$'),
  display_name text not null check (char_length(display_name) between 1 and 80),
  provider_kind text not null check (provider_kind in ('external', 'bloudia_hosted')),
  integration_status text not null default 'registered'
    check (integration_status in ('registered', 'disabled', 'planned')),
  endpoint text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bloudia_models (
  id text primary key check (char_length(id) between 1 and 160),
  provider_id text not null references public.bloudia_model_providers(id) on update cascade,
  display_name text not null check (char_length(display_name) between 1 and 120),
  description text not null default '',
  family text not null check (char_length(family) between 1 and 80),
  category text not null check (category in ('native', 'connect', 'adapted')),
  model_type text not null check (model_type in ('chat_completion', 'embedding', 'reranker', 'speech', 'other')),
  status text not null default 'registered'
    check (status in ('registered', 'available', 'disabled', 'retired', 'planned')),
  upstream_model_id text not null check (char_length(upstream_model_id) between 1 and 160),
  context_window integer check (context_window is null or context_window > 0),
  max_output_tokens integer check (max_output_tokens is null or max_output_tokens > 0),
  inference_config jsonb not null default '{}'::jsonb check (jsonb_typeof(inference_config) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bloudia_models_provider_status_idx
  on public.bloudia_models (provider_id, status, category);

create table if not exists public.bloudia_model_versions (
  id bigint generated always as identity primary key,
  model_id text not null references public.bloudia_models(id) on delete cascade,
  version text not null check (char_length(version) between 1 and 160),
  source_checkpoint text,
  artifact_uri text,
  artifact_sha256 text check (artifact_sha256 is null or artifact_sha256 ~ '^[0-9a-f]{64}$'),
  license text,
  provenance jsonb not null default '{}'::jsonb check (jsonb_typeof(provenance) = 'object'),
  status text not null default 'registered'
    check (status in ('registered', 'candidate', 'stable', 'rejected', 'retired')),
  created_at timestamptz not null default now(),
  unique (model_id, version)
);
create index if not exists bloudia_model_versions_model_created_idx
  on public.bloudia_model_versions (model_id, created_at desc);

create table if not exists public.bloudia_model_capabilities (
  model_id text not null references public.bloudia_models(id) on delete cascade,
  capability text not null check (capability in (
    'chat_completions', 'streaming', 'tool_calling', 'json_schema',
    'vision', 'audio_input', 'audio_output', 'embeddings'
  )),
  supported boolean not null,
  evidence text not null check (char_length(evidence) between 1 and 300),
  verified_at timestamptz,
  primary key (model_id, capability)
);

alter table public.bloudia_model_providers enable row level security;
alter table public.bloudia_models enable row level security;
alter table public.bloudia_model_versions enable row level security;
alter table public.bloudia_model_capabilities enable row level security;

revoke all on table public.bloudia_model_providers from public, anon, authenticated;
revoke all on table public.bloudia_models from public, anon, authenticated;
revoke all on table public.bloudia_model_versions from public, anon, authenticated;
revoke all on table public.bloudia_model_capabilities from public, anon, authenticated;
grant select, insert, update, delete on table public.bloudia_model_providers to service_role;
grant select, insert, update, delete on table public.bloudia_models to service_role;
grant select, insert, update, delete on table public.bloudia_model_versions to service_role;
grant select, insert, update, delete on table public.bloudia_model_capabilities to service_role;
grant usage, select on sequence public.bloudia_model_versions_id_seq to service_role;

insert into public.bloudia_model_providers (id, display_name, provider_kind, integration_status, endpoint)
values
  ('nvidia', 'NVIDIA NIM', 'external', 'registered', 'https://integrate.api.nvidia.com/v1/chat/completions'),
  ('groq', 'Groq', 'external', 'registered', 'https://api.groq.com/openai/v1/chat/completions'),
  ('gemini', 'Google Gemini', 'external', 'registered', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'),
  ('kimi', 'Kimi (Moonshot AI)', 'external', 'registered', 'https://api.moonshot.ai/v1/chat/completions'),
  ('claude', 'Anthropic Claude', 'external', 'registered', 'https://api.anthropic.com/v1/messages')
on conflict (id) do update set
  display_name = excluded.display_name,
  provider_kind = excluded.provider_kind,
  endpoint = excluded.endpoint,
  updated_at = now();

insert into public.bloudia_models
  (id, provider_id, display_name, description, family, category, model_type, status, upstream_model_id)
values
  ('nvidia/nemotron-3-ultra-550b-a55b', 'nvidia', 'Nemotron 3 Ultra 550B A55B', 'External chat model routed through the NVIDIA NIM adapter.', 'Nemotron', 'connect', 'chat_completion', 'registered', 'nvidia/nemotron-3-ultra-550b-a55b'),
  ('groq/llama-3.3-70b-versatile', 'groq', 'Llama 3.3 70B Versatile', 'External chat model routed through the Groq adapter.', 'Llama', 'connect', 'chat_completion', 'registered', 'llama-3.3-70b-versatile'),
  ('gemini/gemini-3.5-flash-lite', 'gemini', 'Gemini 3.5 Flash-Lite', 'External chat model routed through the Gemini OpenAI-compatible adapter.', 'Gemini', 'connect', 'chat_completion', 'registered', 'gemini-3.5-flash-lite'),
  ('kimi/kimi-k3.1-pro', 'kimi', 'Kimi K3.1 Pro', 'External chat model routed through the Kimi OpenAI-compatible adapter.', 'Kimi K3.1', 'connect', 'chat_completion', 'registered', 'kimi-k3.1-pro'),
  ('claude/claude-sonnet-5-5', 'claude', 'Claude Sonnet 5.5', 'External chat model routed through the Anthropic Messages API adapter.', 'Claude Sonnet 5.5', 'connect', 'chat_completion', 'registered', 'claude-sonnet-5-5')
on conflict (id) do update set
  provider_id = excluded.provider_id,
  display_name = excluded.display_name,
  description = excluded.description,
  family = excluded.family,
  category = excluded.category,
  model_type = excluded.model_type,
  status = excluded.status,
  upstream_model_id = excluded.upstream_model_id,
  updated_at = now();

-- These are external upstream references, not Bloudia-owned checkpoints.
insert into public.bloudia_model_versions (model_id, version, source_checkpoint, license, provenance)
values
  ('nvidia/nemotron-3-ultra-550b-a55b', 'nvidia/nemotron-3-ultra-550b-a55b', 'nvidia/nemotron-3-ultra-550b-a55b', null, '{"kind":"external_upstream_reference","adapter":"nvidia"}'::jsonb),
  ('groq/llama-3.3-70b-versatile', 'llama-3.3-70b-versatile', 'llama-3.3-70b-versatile', null, '{"kind":"external_upstream_reference","adapter":"groq"}'::jsonb),
  ('gemini/gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', null, '{"kind":"external_upstream_reference","adapter":"gemini"}'::jsonb),
  ('kimi/kimi-k3.1-pro', 'kimi-k3.1-pro', 'kimi-k3.1-pro', null, '{"kind":"external_upstream_reference","adapter":"kimi"}'::jsonb),
  ('claude/claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5', null, '{"kind":"external_upstream_reference","adapter":"claude"}'::jsonb)
on conflict (model_id, version) do nothing;

insert into public.bloudia_model_capabilities (model_id, capability, supported, evidence)
values
  ('nvidia/nemotron-3-ultra-550b-a55b', 'chat_completions', true, 'Adapter sends OpenAI-style chat-completion requests.'),
  ('nvidia/nemotron-3-ultra-550b-a55b', 'streaming', true, 'Adapter requests and parses server-sent event streams.'),
  ('groq/llama-3.3-70b-versatile', 'chat_completions', true, 'Adapter sends OpenAI-style chat-completion requests.'),
  ('groq/llama-3.3-70b-versatile', 'streaming', true, 'Adapter requests and parses server-sent event streams.'),
  ('gemini/gemini-3.5-flash-lite', 'chat_completions', true, 'Adapter uses the provider OpenAI-compatible chat-completions endpoint.'),
  ('gemini/gemini-3.5-flash-lite', 'streaming', true, 'Adapter requests and parses server-sent event streams.'),
  ('kimi/kimi-k3.1-pro', 'chat_completions', true, 'Adapter sends OpenAI-compatible Kimi chat-completion requests.'),
  ('kimi/kimi-k3.1-pro', 'streaming', true, 'Adapter requests and parses Kimi server-sent event streams.'),
  ('claude/claude-sonnet-5-5', 'chat_completions', true, 'Adapter translates chat messages to the Anthropic Messages API.'),
  ('claude/claude-sonnet-5-5', 'streaming', true, 'Adapter normalizes Anthropic text-delta events into Bloudia SSE.')
on conflict (model_id, capability) do update set
  supported = excluded.supported,
  evidence = excluded.evidence;

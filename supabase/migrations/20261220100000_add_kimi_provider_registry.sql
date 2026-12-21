-- Register Kimi K3.1 Pro through NVIDIA NIM in existing Staging databases.
-- Credentials remain in Supabase Edge Function secrets, never in registry tables.
insert into public.bloudia_model_providers (id, display_name, provider_kind, integration_status, endpoint)
values ('kimi', 'Kimi', 'external', 'registered', 'https://integrate.api.nvidia.com/v1/chat/completions')
on conflict (id) do update set
  display_name = excluded.display_name,
  provider_kind = excluded.provider_kind,
  integration_status = excluded.integration_status,
  endpoint = excluded.endpoint,
  updated_at = now();

insert into public.bloudia_models
  (id, provider_id, display_name, description, family, category, model_type, status, upstream_model_id)
values
  ('kimi/kimi-k3.1-pro', 'kimi', 'Kimi K3.1 Pro', 'Kimi K3.1 Pro routed through NVIDIA NIM using NVIDIA_API_KEY.', 'Kimi K3.1', 'connect', 'chat_completion', 'registered', 'moonshotai/kimi-k3.1-pro')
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

insert into public.bloudia_model_versions (model_id, version, source_checkpoint, license, provenance)
values ('kimi/kimi-k3.1-pro', 'moonshotai/kimi-k3.1-pro', 'moonshotai/kimi-k3.1-pro', null, '{"kind":"external_upstream_reference","adapter":"kimi-via-nvidia"}'::jsonb)
on conflict (model_id, version) do nothing;

insert into public.bloudia_model_capabilities (model_id, capability, supported, evidence)
values
  ('kimi/kimi-k3.1-pro', 'chat_completions', true, 'Adapter sends OpenAI-compatible Kimi chat-completion requests to NVIDIA NIM.'),
  ('kimi/kimi-k3.1-pro', 'streaming', true, 'Adapter requests and parses NVIDIA NIM server-sent event streams for Kimi.')
on conflict (model_id, capability) do update set
  supported = excluded.supported,
  evidence = excluded.evidence;

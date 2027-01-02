-- Register the Claude adapter as metadata only. Never store provider credentials in the Registry.
-- This migration is intentionally not applied by the implementation task.

insert into public.bloudia_model_providers (id, display_name, provider_kind, integration_status, endpoint)
values ('claude', 'Anthropic Claude', 'external', 'registered', 'https://api.anthropic.com/v1/messages')
on conflict (id) do update set
  display_name = excluded.display_name,
  provider_kind = excluded.provider_kind,
  endpoint = excluded.endpoint,
  updated_at = now();

insert into public.bloudia_models
  (id, provider_id, display_name, description, family, category, model_type, status, upstream_model_id)
values
  ('anthropic/claude-sonnet-4-5', 'claude', 'Claude Sonnet 4.5', 'External Anthropic Messages adapter; registration does not assert credential validity or upstream verification.', 'Claude', 'connect', 'chat_completion', 'registered', 'claude-sonnet-4-5')
on conflict (id) do update set
  provider_id = excluded.provider_id,
  display_name = excluded.display_name,
  description = excluded.description,
  family = excluded.family,
  category = excluded.category,
  model_type = excluded.model_type,
  upstream_model_id = excluded.upstream_model_id,
  updated_at = now();

insert into public.bloudia_model_versions (model_id, version, source_checkpoint, license, provenance)
values
  ('anthropic/claude-sonnet-4-5', 'claude-sonnet-4-5', 'claude-sonnet-4-5', null,
   '{"kind":"external_upstream_reference","adapter":"claude","verification":"pending"}'::jsonb)
on conflict (model_id, version) do nothing;

insert into public.bloudia_model_capabilities (model_id, capability, supported, evidence)
values
  ('anthropic/claude-sonnet-4-5', 'chat_completions', true, 'Adapter maps the Bloudia gateway contract to the Anthropic Messages API.'),
  ('anthropic/claude-sonnet-4-5', 'streaming', true, 'Adapter normalizes Anthropic server-sent events into Bloudia gateway events.')
on conflict (model_id, capability) do update set
  supported = excluded.supported,
  evidence = excluded.evidence;

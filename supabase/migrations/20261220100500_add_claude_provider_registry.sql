-- Register Claude Sonnet 5.5 in existing Staging databases.
-- The Anthropic credential remains in Supabase Edge Function secrets.
insert into public.bloudia_model_providers (id, display_name, provider_kind, integration_status, endpoint)
values ('claude', 'Anthropic Claude', 'external', 'registered', 'https://api.anthropic.com/v1/messages')
on conflict (id) do update set
  display_name = excluded.display_name,
  provider_kind = excluded.provider_kind,
  integration_status = excluded.integration_status,
  endpoint = excluded.endpoint,
  updated_at = now();

insert into public.bloudia_models
  (id, provider_id, display_name, description, family, category, model_type, status, upstream_model_id)
values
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

insert into public.bloudia_model_versions (model_id, version, source_checkpoint, license, provenance)
values ('claude/claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5', null, '{"kind":"external_upstream_reference","adapter":"claude"}'::jsonb)
on conflict (model_id, version) do nothing;

insert into public.bloudia_model_capabilities (model_id, capability, supported, evidence)
values
  ('claude/claude-sonnet-5-5', 'chat_completions', true, 'Adapter translates chat messages to the Anthropic Messages API.'),
  ('claude/claude-sonnet-5-5', 'streaming', true, 'Adapter normalizes Anthropic text-delta events into Bloudia SSE.')
on conflict (model_id, capability) do update set
  supported = excluded.supported,
  evidence = excluded.evidence;

-- Align the Kimi catalog record with the NVIDIA-hosted Kimi endpoint.
-- The NVIDIA credential is stored as the existing KIMI_API_KEY Edge Function secret.
update public.bloudia_model_providers
set display_name = 'Kimi',
    endpoint = 'https://integrate.api.nvidia.com/v1/chat/completions',
    updated_at = now()
where id = 'kimi';

update public.bloudia_models
set description = 'Kimi K3.1 Pro routed through NVIDIA NIM using the KIMI_API_KEY secret.',
    upstream_model_id = 'moonshotai/kimi-k3.1-pro',
    updated_at = now()
where id = 'kimi/kimi-k3.1-pro';

update public.bloudia_model_versions
set version = 'moonshotai/kimi-k3.1-pro',
    source_checkpoint = 'moonshotai/kimi-k3.1-pro',
    provenance = jsonb_build_object('kind','external_upstream_reference','adapter','kimi-via-nvidia')
where model_id = 'kimi/kimi-k3.1-pro';

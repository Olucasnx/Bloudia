-- Keep catalog metadata independent of the Edge Function secret's name.
update public.bloudia_models
set description = 'Kimi K3.1 Pro routed through NVIDIA NIM.',
    updated_at = now()
where id = 'kimi/kimi-k3.1-pro';

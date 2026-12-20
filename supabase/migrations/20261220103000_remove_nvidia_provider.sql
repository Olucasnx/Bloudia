-- Remove NVIDIA from the Bloudia model catalog.
-- This migration affects only projects where this migration is explicitly applied.
delete from public.bloudia_model_capabilities
where model_id = 'nvidia/nemotron-3-ultra-550b-a55b';

delete from public.bloudia_model_versions
where model_id = 'nvidia/nemotron-3-ultra-550b-a55b';

delete from public.bloudia_models
where id = 'nvidia/nemotron-3-ultra-550b-a55b';

delete from public.bloudia_model_providers
where id = 'nvidia';

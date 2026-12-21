-- Use the product name Claude in the provider catalog.
update public.bloudia_model_providers
set display_name = 'Claude',
    updated_at = now()
where id = 'claude';

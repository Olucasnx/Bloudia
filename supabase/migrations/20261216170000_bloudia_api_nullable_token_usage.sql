-- Token counts stay NULL until the provider adapter returns authoritative usage.
-- NULL means "not measured"; zero is reserved for a measured request with zero tokens.
alter table public.bloudia_api_usage
  alter column input_tokens drop not null,
  alter column input_tokens drop default,
  alter column output_tokens drop not null,
  alter column output_tokens drop default;

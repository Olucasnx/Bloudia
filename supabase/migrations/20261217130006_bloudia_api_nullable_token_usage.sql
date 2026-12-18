-- Token counts stay NULL until the provider adapter returns authoritative usage.
-- NULL means "not measured"; zero is reserved for a measured request with zero tokens.
alter table public.bloudia_api_usage
  alter column input_tokens drop not null,
  alter column input_tokens drop default,
  alter column output_tokens drop not null,
  alter column output_tokens drop default;


-- Preserve the provider's authoritative total separately from visible input/output
-- counts because reasoning-token accounting can make total_tokens differ from their sum.
alter table public.bloudia_api_usage
  add column if not exists total_tokens integer
  check (total_tokens is null or total_tokens >= 0);

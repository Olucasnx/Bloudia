-- Distinguish catalog requests from chat completions in API usage telemetry.
-- Existing chat endpoint values remain valid. Review and apply this migration
-- only through the separately authorized isolated-validation workflow.
alter table public.bloudia_api_usage
  drop constraint if exists bloudia_api_usage_endpoint_check;

alter table public.bloudia_api_usage
  add constraint bloudia_api_usage_endpoint_check
  check (endpoint in ('/v1/chat/completions', '/v1/models'));

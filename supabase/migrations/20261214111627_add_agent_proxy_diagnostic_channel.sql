ALTER TABLE public.bloudia_agent_failure_diagnostics
  ADD COLUMN source text NOT NULL DEFAULT 'agent'
  CHECK (source IN ('agent', 'proxy'));

ALTER TABLE public.bloudia_agent_failure_diagnostics
  DROP CONSTRAINT IF EXISTS bloudia_agent_failure_diagnostics_pkey;

ALTER TABLE public.bloudia_agent_failure_diagnostics
  ADD CONSTRAINT bloudia_agent_failure_diagnostics_pkey PRIMARY KEY (singleton, source);

NOTIFY pgrst, 'reload schema';

CREATE TABLE public.bloudia_agent_failure_diagnostics (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  occurred_at timestamptz NOT NULL,
  action text NOT NULL CHECK (action IN ('run', 'approve', 'reject', 'status', 'unknown')),
  failure_code text NOT NULL CHECK (failure_code ~ '^[A-Z_]{3,64}$'),
  stage text NOT NULL CHECK (char_length(stage) BETWEEN 1 AND 80),
  provider text CHECK (provider IS NULL OR provider IN ('gemini', 'groq')),
  error_type text NOT NULL CHECK (error_type ~ '^[A-Za-z][A-Za-z0-9]{0,31}$'),
  error_kind text NOT NULL CHECK (error_kind ~ '^[a-z_]{1,40}$'),
  http_status smallint CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599)
);

ALTER TABLE public.bloudia_agent_failure_diagnostics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bloudia_agent_failure_diagnostics FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.bloudia_agent_failure_diagnostics TO service_role;

NOTIFY pgrst, 'reload schema';

# Supabase environments and isolated deployments

## Runtime-bound configuration

The static build contains no Supabase URL or key. `services/supabaseBootstrap.js` requests `GET /api/runtime-config` with `cache: no-store`; the Vercel function reads its own runtime environment, validates the request Host against the expected Vercel deployment host/environment, then returns only environment, project ref, URL, and publishable/anon key. The browser validates those fields before importing `app.js`. Missing or mismatched values fail closed; there is no production fallback.

`VERCEL_ENV` selects `development`, `preview`, or `production`. Production requests are accepted only on `bloudia.vercel.app` or explicitly configured production hosts (`BLOUDIA_PRODUCTION_HOSTS` / `VERCEL_PROJECT_PRODUCTION_URL`). Preview requests must arrive on that deployment's `VERCEL_URL` or `VERCEL_BRANCH_URL` and cannot use a production host. Local `npm start` accepts only Development and loopback hosts. A Preview artifact served on the Production host, or a Production artifact served on a Preview host, is rejected by the runtime endpoint and the Vercel relay.

The build command copies environment-neutral files to `vercel-output/`; it does not generate or copy runtime credentials. Vercel publishes only this new output directory. The old ignored `dist/` directory is not the Vercel output and must never be used as a deployment artifact. Build jobs may run concurrently without racing on an environment-specific config file because no such file is emitted at build time.

The runtime function requires the following variables from its own Vercel environment:

- `SUPABASE_PROJECT_REF`
- `SUPABASE_URL`, exactly `https://<ref>.supabase.co` (Development can use `http://127.0.0.1:54321` with ref `local`)
- `SUPABASE_PUBLISHABLE_KEY` (or legacy `SUPABASE_ANON_KEY` whose JWT role is `anon`)

The Vercel runtime `VERCEL_ENV`, deployment URL, and request Host must agree. Production requires the explicit main project ref; Development and Preview reject it. If there are custom Production domains, list them in `BLOUDIA_PRODUCTION_HOSTS` for the Production Vercel environment. Do not use a team-shared Supabase variable across targets.

## Vercel variable targets (configure manually only after approval)

| Variable | Development | Preview | Production |
|---|---|---|---|
| `SUPABASE_PROJECT_REF` | Local or dedicated Development project | New isolated staging ref; never the main ref | Main Bloudia ref |
| `SUPABASE_URL` | URL matching the Development ref | URL matching the staging ref | URL matching the main ref |
| `SUPABASE_PUBLISHABLE_KEY` | Public key from that Development project | Public key from staging | Public key from the main project |
| `BLOUDIA_PRODUCTION_HOSTS` | Not used | Not used | Optional comma-separated Production hostnames only |
| `BLOUDIA_ENV` | `development` for local `npm start` | Not a substitute for Vercel's `preview` | Not a substitute for Vercel's `production` |

Never configure `SUPABASE_SERVICE_ROLE_KEY` or provider keys as browser/build variables. If Edge Functions require service-role, configure it only as a secret in the matching Supabase project. Keep `CLAUDE_API_KEY`, `CLAUDE_API_ENABLED`, `CLAUDE_MODEL_ID`, and `CLAUDE_MODEL_NAME` only in the isolated Supabase Edge Function Secrets. Claude calls use Anthropic's server-side `messages/count_tokens` endpoint before the atomic per-user quota reservation and fail closed if counting or policy loading fails. Claude still requires an administrator-approved, enabled quota policy; do not enable it or add provider secrets to Production without separate approval. Never copy a Production service-role or provider key into staging.

`vercel.json` runs `npm run build`, publishes `vercel-output/`, and marks `/api/runtime-config` no-store. The function also sets `Cache-Control: no-store, max-age=0` itself; verify the effective response header on a separately approved deployment before publication. Vercel deployment promotion may reuse serverless code, but the runtime Host/environment check must succeed before the browser receives configuration. Do not bypass it by publishing the ignored `dist/` directory or copying the config response into static assets.

## Local development

1. Use Node.js 20 or newer.
2. Copy `.env.example` to `.env` (ignored by Git) and fill in a dedicated Development Supabase project's ref, URL, and publishable key. For Supabase local, use ref `local` and URL `http://127.0.0.1:54321`.
3. Run `npm start`. It loads `.env`, validates Development configuration before listening, and serves `/api/runtime-config` without cache. Missing values, a Production ref, or non-Development mode stop startup. The local static server still does not implement `/api/agent`; use `vercel dev` for that relay only after setting appropriate local variables.

### Claude local/Preview setup

Claude settings are intentionally not Vercel/browser variables. For a local Supabase Development stack, keep `CLAUDE_API_KEY`, `CLAUDE_API_ENABLED`, `CLAUDE_MODEL_ID`, and `CLAUDE_MODEL_NAME` in an ignored file such as `supabase/.env.claude.local` (the key goes only in this Edge Function env file, not the app's root `.env`). Run `supabase start`, then `supabase functions serve bloudia-provider-chat --env-file supabase/.env.claude.local`. `npm start` alone does not run `/api/agent`; use `vercel dev` with the app's local variables pointing to that Development Supabase stack when testing the complete browser-to-Edge flow. Never commit the secret file.

For a Vercel Preview, add those four settings to **Supabase Edge Function Secrets in the staging project used by that Preview** (via the Supabase Dashboard or `supabase secrets set --project-ref <staging-ref> --env-file <ignored-secrets-file>`), then deploy `bloudia-provider-chat` there. Keep Vercel Preview variables limited to that staging project's Supabase ref, URL, and publishable key; Vercel forwards authenticated requests and does not need the Anthropic credential. Before enabling Claude, apply the Claude usage migration only to the authorized isolated project and explicitly configure all per-user request/token/concurrency/output limits. The UI lists Claude only when the secret, enable flag, and active quota policy are all available. The default model is `claude-sonnet-4-5`; `CLAUDE_MODEL_ID` and `CLAUDE_MODEL_NAME` can be changed per isolated server environment.

## OAuth: separate callbacks and credentials per project

OAuth callback URLs are project-specific. Do not reuse the Production callback for staging.

- Google Supabase Auth callback: `<SUPABASE_URL>/auth/v1/callback`
- Bloudia Google integration callback: `<SUPABASE_URL>/functions/v1/bloudia-oauth-callback`
- GitHub App Setup URL for the Bloudia integration: `<SUPABASE_URL>/functions/v1/bloudia-oauth-callback`

For a new staging project, register its exact callback URLs with the OAuth providers, use a staging-only Google OAuth client/secret and a dedicated GitHub App/credentials (with its Setup URL set to the staging callback), and set Auth Site URL/redirect allowlists to the staging Preview origin and any explicitly approved local origin. Keep Production OAuth clients, GitHub App, and redirect configuration separate; never change the Production callback to make staging work. Use synthetic staging users; do not copy Production users or provider grants. The production origin `https://bloudia.vercel.app` is not a generic staging redirect.

## Creating isolated staging (not performed here)

1. Create a separate Supabase project with a new ref and an independent empty database. Do not restore Production data or invite Production users.
2. Configure staging-only Auth redirects and OAuth credentials. Leave optional OAuth providers disabled until staging credentials and callbacks are separately approved.
3. Configure staging-only Edge Function secrets. Keep Claude's key and enable flag unset until a trusted token counter and audited input bound are implemented; never transfer Production service-role or provider keys.
4. Set Vercel Preview variables to the staging ref, URL, and publishable key. Keep Production variables separately scoped to Production. Do not use shared/team-wide Supabase values.
5. Verify `GET /api/runtime-config` on the exact Preview deployment Host: confirm environment/ref metadata without logging the publishable key. Confirm the Host/environment mismatch returns 503 for a simulated Production/Preview mismatch. Do not promote an artifact whose runtime check fails.
6. Confirm the Vercel response has `Cache-Control: no-store, max-age=0` before any approved live test.

## Registry and migration workflow (not performed here)

Claude metadata can be registered in the local model catalog, but new Registry rows remain `registered` until the pending Registry migration is applied and the model passes approved verification. This change adds a local-only Claude Registry migration; it has not been applied.

Review pending migrations against the target project's history first. Target only a new isolated project by ref, inspect the SQL and dry-run before separately approved execution, and apply migrations in version order. Never link or push migrations to Production as a shortcut. The local telemetry migration `20261218150000_bloudia_api_models_usage_endpoint.sql` remains unapplied.

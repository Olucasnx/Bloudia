# Persistent memory staging smoke test

This test validates the deployed `bloudia-agent` memory actions against a **staging Supabase project** using two dedicated, disposable test accounts.

It checks:

- Memory is disabled by default.
- Explicit opt-in enables storage.
- A user can add and retrieve their own memory.
- A second account cannot see the first account's memory.
- Single-item deletion and clear-all work.
- Disabling memory leaves it disabled and removes active records.

## Safety requirements

- Do not use real personal accounts or production user tokens.
- Create two disposable test users in the staging Auth project.
- Both accounts must start with memory disabled and no saved records.
- The script clears memory and disables memory for both test accounts when it finishes, including after a failed assertion.
- Run only after the migration `20261216100354_bloudia_persistent_memory.sql` has been applied and the updated `bloudia-agent` Edge Function has been deployed to staging.
- The script never prints or writes access tokens.

## Run

Use Node.js 20+ from the repository root:

```bash
VERCEL_ENV=preview \
SUPABASE_PROJECT_REF="YOUR_STAGING_PROJECT_REF" \
SUPABASE_URL="https://YOUR-STAGING_PROJECT_REF.supabase.co" \
SUPABASE_PUBLISHABLE_KEY="YOUR_STAGING_PUBLISHABLE_OR_ANON_KEY" \
BLOUDIA_TEST_USER_A_JWT="JWT_FOR_TEST_USER_A" \
BLOUDIA_TEST_USER_B_JWT="JWT_FOR_TEST_USER_B" \
node scripts/smoke-test-persistent-memory.mjs
```

A successful run prints `Bloudia persistent memory smoke test: PASS`.

If the script reports that either account already has memory enabled, it stops before changing either account. Use fresh disposable test users instead.

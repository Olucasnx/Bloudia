# Provider adapter integration smoke test

The default regression suite uses simulated fetch responses; it does not prove that a provider accepts credentials or serves a stream. This opt-in script performs one real streaming chat request to exactly one selected provider. It is intentionally not part of CI or `npm test` because it can incur provider charges.

## Safety gates

- Run only after an operator has explicitly authorized the selected credential and possible usage charges.
- Supply the key in the environment for this process only; do not paste it into a command, commit it, or print it.
- Select one provider per invocation: `nvidia`, `groq`, or `gemini`.
- The script makes one request, does not retry, caps locally consumed output at 128 KB, never prints response text/body or key material, and reports only status, byte count, and stream flags.
- `stream` verifies a successful SSE response reaches `[DONE]` without a sanitized stream error. `cancel` verifies a real SSE chunk arrives and then aborts/cancels the client stream.
- A non-2xx result is reported by status only; the provider error body is discarded. Timeout, malformed-stream, connection failure, and upstream HTTP error branches remain covered by deterministic adapter tests, not claimed as live-provider results.

## Run

```sh
BLOUDIA_LIVE_PROVIDER_TESTS=I_ACKNOWLEDGE_THIS_CAN_INCUR_PROVIDER_CHARGES \
BLOUDIA_TEST_PROVIDER=groq \
BLOUDIA_PROVIDER_TEST_MODE=stream \
GROQ_API_KEY='<operator-supplied authorized key>' \
npm run integration:provider-smoke
```

Use the corresponding `NVIDIA_API_KEY` or `GEMINI_API_KEY` for the other providers. The value in this example is a placeholder; do not store real keys in shell history or files. Use a protected environment/secret manager and clear it after the test. To test interruption, change the mode to `cancel`; that mode also starts a real request and may incur usage.

## Local safety-gate check

`npm test` includes a subprocess check that invokes the script without the acknowledgement and verifies it exits before loading the adapter or making a network request. No live invocation has been performed as part of this PR.

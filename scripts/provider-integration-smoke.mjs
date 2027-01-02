#!/usr/bin/env node

const LIVE_ACK = "I_ACKNOWLEDGE_THIS_CAN_INCUR_PROVIDER_CHARGES";
if (process.env.BLOUDIA_LIVE_PROVIDER_TESTS !== LIVE_ACK) {
  console.error("Live provider test blocked. Explicitly set BLOUDIA_LIVE_PROVIDER_TESTS to the documented acknowledgement before running.");
  process.exitCode = 2;
} else {
  const providerId = process.env.BLOUDIA_TEST_PROVIDER;
  const mode = process.env.BLOUDIA_PROVIDER_TEST_MODE ?? "stream";
  if (!new Set(["nvidia", "groq", "gemini"]).has(providerId)) {
    console.error("Set BLOUDIA_TEST_PROVIDER to exactly one supported provider: nvidia, groq, or gemini.");
    process.exitCode = 2;
  } else if (!new Set(["stream", "cancel"]).has(mode)) {
    console.error("BLOUDIA_PROVIDER_TEST_MODE must be stream or cancel.");
    process.exitCode = 2;
  } else {
    globalThis.Deno = {
      env: { get: (name) => process.env[name] },
      serve: () => {},
    };
    const { BLOUDIA_EXTERNAL_MODELS } = await import("../supabase/functions/_shared/bloudia-model-registry.js");
    const provider = BLOUDIA_EXTERNAL_MODELS.find((entry) => entry.providerId === providerId);
    const apiKey = process.env[provider.credentialName]?.trim();
    if (!apiKey) {
      console.error(`No explicitly supplied credential is available for the selected provider (${providerId}).`);
      process.exitCode = 2;
    } else {
      try {
        const { fetchProviderHeaders, filterProviderStream } = await import("../supabase/functions/bloudia-provider-chat/index.ts");
        const abortController = new AbortController();
        const request = new Request("https://bloudia-provider-smoke.invalid/", { signal: abortController.signal });
        const upstream = await fetchProviderHeaders(
          request,
          provider,
          apiKey,
          [{ role: "user", content: "Reply with OK only." }],
          0,
          false,
          16,
        );
        if (!upstream.ok) {
          await upstream.body?.cancel();
          console.log(JSON.stringify({ provider: providerId, mode, status: upstream.status, success: false }));
          process.exitCode = 1;
        } else if (!upstream.body || !upstream.headers.get("content-type")?.toLowerCase().includes("text/event-stream")) {
          await upstream.body?.cancel();
          console.log(JSON.stringify({ provider: providerId, mode, status: upstream.status, streaming: false, success: false }));
          process.exitCode = 1;
        } else {
          const safeStream = filterProviderStream(upstream.body, abortController.signal);
          const reader = safeStream.getReader();
          const decoder = new TextDecoder();
          let doneMarker = false;
          let errorEvent = false;
          let firstChunkObserved = false;
          let totalBytes = 0;
          const maxBytes = 128_000;
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              firstChunkObserved = true;
              totalBytes += value.byteLength;
              const frame = decoder.decode(value, { stream: true });
              if (frame.includes("event: error")) errorEvent = true;
              if (frame.includes("data: [DONE]")) doneMarker = true;
              if (mode === "cancel" && firstChunkObserved) {
                abortController.abort();
                await reader.cancel();
                break;
              }
              if (totalBytes > maxBytes) {
                await reader.cancel();
                throw new Error("stream_output_limit");
              }
            }
          } finally {
            reader.releaseLock();
          }
          const success = mode === "cancel"
            ? firstChunkObserved
            : firstChunkObserved && doneMarker && !errorEvent;
          console.log(JSON.stringify({
            provider: providerId,
            mode,
            status: upstream.status,
            streaming: true,
            firstChunkObserved,
            completionObserved: doneMarker,
            sanitizedStreamErrorObserved: errorEvent,
            bytesConsumed: totalBytes,
            success,
          }));
          if (!success) process.exitCode = 1;
        }
      } catch (error) {
        // Never print upstream response bodies, error messages, request headers, or credentials.
        console.error(JSON.stringify({ provider: providerId, mode, success: false, errorType: error instanceof Error ? error.name : "UnknownError" }));
        process.exitCode = 1;
      }
    }
  }
}

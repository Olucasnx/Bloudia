import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const settings = readFileSync(new URL("../components/SettingsModal.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const client = readFileSync(new URL("../services/supabaseClient.js", import.meta.url), "utf8");

test("developer API settings provide one-time key reveal and revocation", () => {
  assert.ok(settings.includes('id: "api", label: "API"'));
  assert.ok(settings.includes("createdApiKey"));
  assert.ok(settings.includes('data-action="api-copy-key"'));
  assert.ok(settings.includes('data-action="api-revoke"'));
  assert.ok(settings.includes('data-action="api-delete"'));
  assert.ok(settings.includes("deleteSettingsApiKey"));
  assert.ok(settings.includes("apiKeyDeletionAvailable"));
  assert.ok(settings.includes("O histórico de uso vinculado também será apagado"));
  assert.ok(settings.includes("Por segurança, ela não será exibida novamente"));
});

test("developer API settings show usage without inventing token counts", () => {
  assert.ok(settings.includes("token_counts_measured_requests"));
  assert.ok(settings.includes("Contagem de tokens ainda indisponível"));
  assert.ok(settings.includes("onLoadApiUsage"));
});

test("API management uses the authenticated Supabase session and server endpoints", () => {
  assert.ok(client.includes("/functions/v1/bloudia-api-keys"));
  assert.ok(client.includes("Authorization: `Bearer ${accessToken}`"));
  assert.ok(app.includes("this.supabaseClient.manageApiKeys"));
  assert.ok(app.includes('manageApiKeys({ method: "DELETE", id: keyId, permanent: true })'));
  assert.ok(app.includes('manageApiKeys({ method: "GET", view: "features" })'));
});

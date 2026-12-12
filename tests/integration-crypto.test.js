import assert from "node:assert/strict";
import { generateKeyPairSync, verify as verifySignature } from "node:crypto";
import test from "node:test";

const environment = new Map();
globalThis.Deno = {
  env: { get: (name) => environment.get(name) },
};
const { createGitHubAppJwt, decryptIntegrationSecret, encryptIntegrationSecret } = await import(
  "../supabase/functions/_shared/integrations.ts"
);

test("OAuth tokens are encrypted with AES-GCM and require the server key to decrypt", async () => {
  environment.set("BLOUDIA_INTEGRATION_ENCRYPTION_KEY", Buffer.alloc(32, 17).toString("base64"));
  const encrypted = await encryptIntegrationSecret("provider-access-token-value");
  assert.notEqual(encrypted, "provider-access-token-value");
  assert.equal(await decryptIntegrationSecret(encrypted), "provider-access-token-value");

  environment.set("BLOUDIA_INTEGRATION_ENCRYPTION_KEY", Buffer.alloc(32, 18).toString("base64"));
  await assert.rejects(() => decryptIntegrationSecret(encrypted));
});

test("GitHub App JWT supports the PKCS#1 private keys downloaded from GitHub", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  const token = await createGitHubAppJwt("123456", privateKeyPem);
  const [encodedHeader, encodedPayload, encodedSignature] = token.split(".");
  const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`);
  const signature = Buffer.from(encodedSignature, "base64url");
  const claims = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));

  assert.equal(claims.iss, "123456");
  assert.equal(claims.exp - claims.iat, 9 * 60);
  assert.equal(verifySignature("RSA-SHA256", signingInput, publicKey, signature), true);
});

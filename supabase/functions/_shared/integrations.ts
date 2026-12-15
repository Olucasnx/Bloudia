export type IntegrationProvider = "gmail" | "github";

export const INTEGRATION_SCOPES = Object.freeze({
  gmail: [
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
  ],
  github: ["metadata:read", "issues:write", "pull_requests:read"],
});

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-client-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Access-Control-Expose-Headers": "X-Bloudia-Handler",
};

export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Bloudia-Handler": "bloudia-integrations",
    },
  });
}

export function getAuthenticatedUserId(request: Request): string | null {
  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const payloadSegment = token?.split(".")[1];
  if (!payloadSegment) return null;
  try {
    const base64 = payloadSegment.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const bytes = Uint8Array.from(
      binary,
      (character) => character.charCodeAt(0),
    );
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return typeof payload?.sub === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
          .test(payload.sub)
      ? payload.sub
      : null;
  } catch {
    return null;
  }
}

export function asIntegrationProvider(
  value: unknown,
): IntegrationProvider | null {
  return value === "gmail" || value === "github" ? value : null;
}

export function supabaseRestUrl(path: string): string {
  const baseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  if (!baseUrl) throw new Error("SUPABASE_URL is not configured");
  return `${baseUrl}/rest/v1/${path.replace(/^\/+/, "")}`;
}

export function supabaseHeaders(extra: Record<string, string> = {}): Headers {
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!serviceRoleKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured");
  }
  const headers = new Headers({
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
    ...extra,
  });
  // Keep database responses uncompressed too; Deno's streaming decoder has
  // produced corrupt gzip/deflate errors in this Edge Function.
  headers.set("Accept-Encoding", "identity");
  return headers;
}

export async function supabaseRequest<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(supabaseRestUrl(path), {
    ...init,
    headers: supabaseHeaders(
      Object.fromEntries(new Headers(init.headers).entries()),
    ),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`supabase_rest_${response.status}:${body.slice(0, 300)}`);
  }
  if (!body) return null as T;
  return JSON.parse(body) as T;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(
    /=+$/g,
    "",
  );
}

function copyToArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeBase64(value: string): Uint8Array {
  const normalized = value.replace(/\s+/g, "").replace(/-/g, "+").replace(
    /_/g,
    "/",
  );
  const binary = atob(
    normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="),
  );
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function cryptoKeyBytes(): Uint8Array {
  const encoded = Deno.env.get("BLOUDIA_INTEGRATION_ENCRYPTION_KEY")?.trim() ??
    "";
  if (!encoded) {
    throw new Error("BLOUDIA_INTEGRATION_ENCRYPTION_KEY is not configured");
  }
  const raw = decodeBase64(encoded);
  if (raw.byteLength !== 32) {
    throw new Error(
      "BLOUDIA_INTEGRATION_ENCRYPTION_KEY must decode to 32 bytes",
    );
  }
  return raw;
}

export async function encryptIntegrationSecret(value: string): Promise<string> {
  if (!value) throw new Error("Cannot encrypt an empty integration secret");
  const key = await crypto.subtle.importKey(
    "raw",
    copyToArrayBufferBytes(cryptoKeyBytes()),
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(value),
  );
  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.byteLength);
  return encodeBase64Url(combined);
}

export async function decryptIntegrationSecret(value: string): Promise<string> {
  const combined = decodeBase64Url(value);
  if (combined.byteLength <= 12) {
    throw new Error("Encrypted integration secret is invalid");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    copyToArrayBufferBytes(cryptoKeyBytes()),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: combined.slice(0, 12) },
    key,
    combined.slice(12),
  );
  return new TextDecoder().decode(plaintext);
}

export function integrationCallbackUrl(): string {
  const baseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  if (!baseUrl) throw new Error("SUPABASE_URL is not configured");
  return `${baseUrl}/functions/v1/bloudia-oauth-callback`;
}

export function allowedReturnOrigin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let origin = "";
  try {
    const url = new URL(value);
    if (url.origin !== value.replace(/\/$/, "")) return null;
    origin = url.origin;
  } catch {
    return null;
  }

  const configured = (Deno.env.get("BLOUDIA_ALLOWED_ORIGINS") ??
    "https://bloudia.vercel.app,http://localhost:4173")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return configured.includes(origin) ? origin : null;
}

export function randomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return encodeBase64Url(bytes);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function createGooglePkce(): Promise<
  { verifier: string; challenge: string }
> {
  const verifier = randomToken(48);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return { verifier, challenge: encodeBase64Url(new Uint8Array(digest)) };
}

function derLength(length: number): Uint8Array {
  if (length < 0x80) return new Uint8Array([length]);
  const bytes: number[] = [];
  let remainder = length;
  while (remainder > 0) {
    bytes.unshift(remainder & 0xff);
    remainder >>>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function derElement(tag: number, value: Uint8Array): Uint8Array {
  const length = derLength(value.byteLength);
  const result = new Uint8Array(1 + length.byteLength + value.byteLength);
  result[0] = tag;
  result.set(length, 1);
  result.set(value, 1 + length.byteLength);
  return result;
}

function concatenateBytes(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(
    parts.reduce((total, part) => total + part.byteLength, 0),
  );
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

export function githubPrivateKeyDer(pemValue: string): Uint8Array {
  const pem = pemValue.replace(/\\n/g, "\n").trim();
  const header = pem.match(/^-----BEGIN ([A-Z ]+)-----/m)?.[1] ?? "";
  const body = pem.replace(/-----BEGIN [A-Z ]+-----/g, "").replace(
    /-----END [A-Z ]+-----/g,
    "",
  );
  const key = decodeBase64(body);
  if (header === "PRIVATE KEY") return key;
  if (header !== "RSA PRIVATE KEY") {
    throw new Error("GitHub App key must be an RSA private key");
  }

  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const algorithmIdentifier = new Uint8Array([
    0x30,
    0x0d,
    0x06,
    0x09,
    0x2a,
    0x86,
    0x48,
    0x86,
    0xf7,
    0x0d,
    0x01,
    0x01,
    0x01,
    0x05,
    0x00,
  ]);
  const privateKeyOctetString = derElement(0x04, key);
  return derElement(
    0x30,
    concatenateBytes(version, algorithmIdentifier, privateKeyOctetString),
  );
}

export async function createGitHubAppJwt(
  appId: string,
  privateKeyPem: string,
): Promise<string> {
  if (!appId || !privateKeyPem) {
    throw new Error("GitHub App credentials are not configured");
  }
  const header = encodeBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })),
  );
  const nowSeconds = Math.floor(Date.now() / 1000);
  const payload = encodeBase64Url(new TextEncoder().encode(JSON.stringify({
    iat: nowSeconds - 60,
    exp: nowSeconds + 8 * 60,
    iss: appId,
  })));
  const message = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    copyToArrayBufferBytes(githubPrivateKeyDer(privateKeyPem)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(message),
  );
  return `${message}.${encodeBase64Url(new Uint8Array(signature))}`;
}

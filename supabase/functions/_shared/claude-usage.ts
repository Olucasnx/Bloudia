// Claude usage is counted through Anthropic's server-side token-count endpoint before
// the existing per-user reservation. If counting or policy loading fails, fail closed.
const CLAUDE_TOKEN_COUNT_ENDPOINT = "https://api.anthropic.com/v1/messages/count_tokens";
const CLAUDE_TOKEN_COUNT_TIMEOUT_MS = 12_000;

export type ClaudeUsagePolicy = Readonly<{
  enabled: true;
  windowSeconds: number;
  maxRequestsPerWindow: number;
  maxTokensPerWindow: number;
  maxConcurrentRequests: number;
  maxOutputTokensPerRequest: number;
  reservationLeaseSeconds: number;
}>;

export type ClaudeReservation = Readonly<{
  allowed: boolean;
  reason: string;
  reservationId?: string;
  inputTokensReserved?: number;
  outputTokensReserved?: number;
}>;

const POLICY_FIELDS = [
  "window_seconds",
  "max_requests_per_window",
  "max_tokens_per_window",
  "max_concurrent_requests",
  "max_output_tokens_per_request",
  "reservation_lease_seconds",
] as const;

function nonnegativeSafeInteger(value: unknown): number | null {
  const parsed = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(parsed) && (parsed as number) >= 0 ? parsed as number : null;
}

function positiveSafeInteger(value: unknown): number | null {
  const parsed = nonnegativeSafeInteger(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function serverConfig(env: { get(name: string): string | undefined }) {
  const baseUrl = env.get("SUPABASE_URL")?.trim().replace(/\/+$/, "") ?? "";
  const serviceRoleKey = env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim() ?? "";
  let parsed: URL;
  try { parsed = new URL(baseUrl); } catch { return null; }
  const local = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname.toLowerCase());
  if ((!local && parsed.protocol !== "https:") || !serviceRoleKey) return null;
  return { baseUrl, serviceRoleKey };
}

function serviceHeaders(serviceRoleKey: string) {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

async function safeJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { return null; }
}

export async function loadClaudeUsagePolicy(
  env: { get(name: string): string | undefined },
  fetchImpl: typeof fetch = fetch,
): Promise<ClaudeUsagePolicy | null> {
  const config = serverConfig(env);
  if (!config) return null;
  const query = new URLSearchParams({
    select: POLICY_FIELDS.join(","),
    provider_id: "eq.claude",
    enabled: "eq.true",
    limit: "1",
  });
  try {
    const response = await fetchImpl(`${config.baseUrl}/rest/v1/bloudia_claude_usage_policies?${query}`, {
      method: "GET",
      headers: serviceHeaders(config.serviceRoleKey),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const result = await safeJson(response);
    const row = Array.isArray(result) && result.length === 1 ? result[0] : null;
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const values = POLICY_FIELDS.map((field) => positiveSafeInteger((row as Record<string, unknown>)[field]));
    if (values.some((value) => value === null)) return null;
    const [windowSeconds, maxRequestsPerWindow, maxTokensPerWindow, maxConcurrentRequests, maxOutputTokensPerRequest, reservationLeaseSeconds] = values as number[];
    if (maxOutputTokensPerRequest > 16_384) return null;
    return Object.freeze({
      enabled: true,
      windowSeconds,
      maxRequestsPerWindow,
      maxTokensPerWindow,
      maxConcurrentRequests,
      maxOutputTokensPerRequest,
      reservationLeaseSeconds,
    });
  } catch {
    return null;
  }
}

export async function countClaudeInputTokens(
  env: { get(name: string): string | undefined },
  fetchImpl: typeof fetch,
  input: {
    modelId: string;
    messages: ReadonlyArray<{ role?: string; content: string }>;
    signal?: AbortSignal;
  },
): Promise<number | null> {
  const apiKey = env.get("CLAUDE_API_KEY")?.trim() ?? "";
  const modelId = input.modelId.trim();
  const messages = input.messages
    .filter((message) => (message.role === "user" || message.role === "assistant") && typeof message.content === "string")
    .map(({ role, content }) => ({ role, content }));
  const system = input.messages
    .filter((message) => message.role === "system" && typeof message.content === "string")
    .map((message) => message.content)
    .join("\n\n");
  if (!/^[\x21-\x7E]{1,4096}$/.test(apiKey)
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(modelId)
    || messages.length === 0 || !messages.some((message) => message.role === "user")) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CLAUDE_TOKEN_COUNT_TIMEOUT_MS);
  const abortForRequest = () => controller.abort();
  if (input.signal?.aborted) controller.abort();
  else input.signal?.addEventListener("abort", abortForRequest, { once: true });
  try {
    const response = await fetchImpl(CLAUDE_TOKEN_COUNT_ENDPOINT, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        model: modelId,
        messages,
        ...(system ? { system } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = await safeJson(response);
    const inputTokens = payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>).input_tokens
      : null;
    return Number.isSafeInteger(inputTokens) && (inputTokens as number) > 0 && (inputTokens as number) <= 2_000_000
      ? inputTokens as number
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", abortForRequest);
  }
}

export async function reserveClaudeUsage(
  env: { get(name: string): string | undefined },
  fetchImpl: typeof fetch,
  input: { userId: string; requestId: string; inputTokens: number; requestedOutputTokens: number },
): Promise<ClaudeReservation> {
  const config = serverConfig(env);
  if (!config || !Number.isSafeInteger(input.inputTokens) || input.inputTokens < 0
    || !Number.isSafeInteger(input.requestedOutputTokens) || input.requestedOutputTokens < 1) {
    return { allowed: false, reason: "quota_service_unavailable" };
  }
  try {
    const response = await fetchImpl(`${config.baseUrl}/rest/v1/rpc/bloudia_reserve_claude_usage`, {
      method: "POST",
      headers: serviceHeaders(config.serviceRoleKey),
      body: JSON.stringify({
        p_user_id: input.userId,
        p_request_id: input.requestId,
        p_input_tokens: input.inputTokens,
        p_requested_output_tokens: input.requestedOutputTokens,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return { allowed: false, reason: "quota_service_unavailable" };
    const raw = await safeJson(response);
    const result = Array.isArray(raw) ? raw[0] : raw;
    if (!result || typeof result !== "object" || Array.isArray(result)) return { allowed: false, reason: "quota_service_unavailable" };
    const record = result as Record<string, unknown>;
    if (record.allowed !== true) {
      const reason = typeof record.reason === "string" && /^[a-z_]{1,64}$/.test(record.reason) ? record.reason : "quota_denied";
      return { allowed: false, reason };
    }
    const outputTokensReserved = positiveSafeInteger(record.output_tokens_reserved);
    const inputTokensReserved = nonnegativeSafeInteger(record.input_tokens_reserved ?? 0);
    if (typeof record.reservation_id !== "string" || !/^[0-9a-f-]{36}$/i.test(record.reservation_id)
      || outputTokensReserved === null || inputTokensReserved === null) {
      return { allowed: false, reason: "quota_service_unavailable" };
    }
    return {
      allowed: true,
      reason: "reserved",
      reservationId: record.reservation_id,
      inputTokensReserved: inputTokensReserved ?? 0,
      outputTokensReserved,
    };
  } catch {
    return { allowed: false, reason: "quota_service_unavailable" };
  }
}

export async function settleClaudeUsage(
  env: { get(name: string): string | undefined },
  fetchImpl: typeof fetch,
  input: { userId: string; requestId: string; success: boolean; inputTokens: number; outputTokens: number },
): Promise<boolean> {
  const config = serverConfig(env);
  if (!config) return false;
  try {
    const response = await fetchImpl(`${config.baseUrl}/rest/v1/rpc/bloudia_settle_claude_usage`, {
      method: "POST",
      headers: serviceHeaders(config.serviceRoleKey),
      body: JSON.stringify({
        p_user_id: input.userId,
        p_request_id: input.requestId,
        p_success: input.success,
        p_actual_input_tokens: input.inputTokens,
        p_actual_output_tokens: input.outputTokens,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const raw = await safeJson(response);
    const result = Array.isArray(raw) ? raw[0] : raw;
    return Boolean(result && typeof result === "object" && (result as Record<string, unknown>).settled === true);
  } catch {
    return false;
  }
}

#!/usr/bin/env node
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomInt } from "node:crypto";
import { performance } from "node:perf_hooks";

const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
const GROQ_MODEL = process.env.GROQ_MODEL ?? "openai/gpt-oss-20b";
const requestedRuns = Number(process.env.BENCHMARK_RUNS ?? 3);
if (!Number.isInteger(requestedRuns) || requestedRuns < 1 || requestedRuns > 5) {
  throw new Error("BENCHMARK_RUNS must be an integer from 1 to 5.");
}
const RUNS = requestedRuns;
const MAX_ATTEMPTS = 5;
const MIN_REQUEST_GAP_MS = { gemini: 3000, groq: 16000 };
const CASES_PATH = new URL("../evaluation/bloudia-core-cases.json", import.meta.url);
const OUT_DIR = new URL("../evaluation/output/", import.meta.url);
const systemPrompt = "Você é um assistente técnico do Bloudia. Responda em português brasileiro, cumpra exatamente o pedido, priorize precisão, clareza e utilidade. Não invente fatos. Para pedidos de especificação de produto ou interface, dê uma resposta estruturada, concreta e implementável.";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function retryAfterMs(response, payload) {
  const header = response.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  const googleDelay = payload?.error?.details?.find?.((item) => item.retryDelay)?.retryDelay;
  if (typeof googleDelay === "string") {
    const match = googleDelay.match(/^(\d+(?:\.\d+)?)s$/);
    if (match) return Number(match[1]) * 1000;
  }
  const groqReset = response.headers.get("x-ratelimit-reset-tokens");
  if (groqReset) {
    const match = groqReset.match(/^(\d+(?:\.\d+)?)(ms|s|m)$/);
    if (match) return Number(match[1]) * ({ ms: 1, s: 1000, m: 60000 }[match[2]]);
  }
  return null;
}
function providerError(provider, response, payload) {
  const error = new Error(`${provider} HTTP ${response.status}: ${JSON.stringify(payload).slice(0, 500)}`);
  error.retryable = [408, 429, 500, 502, 503, 504].includes(response.status);
  error.retryAfterMs = retryAfterMs(response, payload);
  return error;
}
const lastRequestAt = { gemini: 0, groq: 0 };
async function withRetries(label, provider, operation) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const elapsed = Date.now() - lastRequestAt[provider];
    if (lastRequestAt[provider] && elapsed < MIN_REQUEST_GAP_MS[provider]) {
      await sleep(MIN_REQUEST_GAP_MS[provider] - elapsed);
    }
    lastRequestAt[provider] = Date.now();
    try {
      return await operation();
    } catch (error) {
      const retryable = error?.retryable === true
        || error?.name === "TimeoutError"
        || error?.name === "AbortError"
        || error instanceof TypeError;
      if (!retryable || attempt === MAX_ATTEMPTS) throw error;
      const backoff = Math.min(45000, 2500 * (2 ** (attempt - 1)));
      const waitMs = Math.min(60000, Math.max(error.retryAfterMs ?? 0, backoff) + randomInt(150, 900));
      console.warn(`Retry ${attempt}/${MAX_ATTEMPTS - 1} for ${label} after ${Math.ceil(waitMs / 1000)}s: ${error.message}`);
      await sleep(waitMs);
    }
  }
  throw new Error(`Retry loop exhausted for ${label}`);
}
function costUsd(provider, inputTokens, outputTokens) {
  const prefix = provider === "gemini" ? "GEMINI" : "GROQ";
  const inputRate = Number(process.env[`${prefix}_INPUT_USD_PER_MILLION`]);
  const outputRate = Number(process.env[`${prefix}_OUTPUT_USD_PER_MILLION`]);
  if (!Number.isFinite(inputRate) || !Number.isFinite(outputRate) || inputRate < 0 || outputRate < 0) return null;
  return inputTokens / 1e6 * inputRate + outputTokens / 1e6 * outputRate;
}
async function askGemini(prompt, key) {
  const started = performance.now();
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
    }),
    signal: AbortSignal.timeout(90000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw providerError("Gemini", response, payload);
  const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
  if (!text) {
    const error = new Error("Gemini returned an empty response.");
    error.retryable = true;
    throw error;
  }
  return {
    text, latencyMs: Math.round(performance.now() - started),
    inputTokens: payload?.usageMetadata?.promptTokenCount ?? null,
    outputTokens: payload?.usageMetadata?.candidatesTokenCount ?? null,
  };
}
async function askGroq(prompt, key) {
  const started = performance.now();
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [{ role: "system", content: systemPrompt }, { role: "user", content: prompt }],
      temperature: 0.2,
      max_completion_tokens: 2048,
      reasoning_effort: "low",
      include_reasoning: false,
    }),
    signal: AbortSignal.timeout(90000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw providerError("Groq", response, payload);
  const text = payload?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    const error = new Error("Groq returned an empty response.");
    error.retryable = true;
    throw error;
  }
  return {
    text, latencyMs: Math.round(performance.now() - started),
    inputTokens: payload?.usage?.prompt_tokens ?? null,
    outputTokens: payload?.usage?.completion_tokens ?? null,
  };
}

const geminiKey = required("GEMINI_API_KEY");
const groqKey = required("GROQ_API_KEY");
const { cases } = JSON.parse(await readFile(CASES_PATH, "utf8"));
if (!Array.isArray(cases) || cases.length === 0) throw new Error("Benchmark cases are missing or invalid.");
await mkdir(OUT_DIR, { recursive: true });

const aliasOrder = randomInt(0, 2) === 0
  ? [{ alias: "Modelo A", provider: "gemini" }, { alias: "Modelo B", provider: "groq" }]
  : [{ alias: "Modelo A", provider: "groq" }, { alias: "Modelo B", provider: "gemini" }];
const keys = { gemini: geminiKey, groq: groqKey };
const ask = { gemini: askGemini, groq: askGroq };
const responses = [];
const measurements = [];
const errors = [];
const totalExpected = cases.length * RUNS * 2;

for (const item of cases) {
  for (let run = 1; run <= RUNS; run++) {
    const providers = run % 2 === 1 ? aliasOrder : [...aliasOrder].reverse();
    for (const entry of providers) {
      try {
        const result = await withRetries(`${item.id} run ${run} ${entry.alias}`, entry.provider, () => ask[entry.provider](item.prompt, keys[entry.provider]));
        const cost = result.inputTokens == null || result.outputTokens == null
          ? null : costUsd(entry.provider, result.inputTokens, result.outputTokens);
        responses.push({
          caseId: item.id, task: item.task, runId: String(run),
          modelAlias: entry.alias, prompt: item.prompt, response: result.text,
        });
        measurements.push({
          modelId: entry.alias, caseId: item.id, runId: String(run),
          latencyMs: result.latencyMs, inputTokens: result.inputTokens, outputTokens: result.outputTokens,
          ...(cost == null ? {} : { costUsd: cost }),
        });
        console.log(`Completed ${item.id} run ${run} ${entry.alias} (${result.latencyMs}ms)`);
      } catch (error) {
        errors.push({ caseId: item.id, runId: String(run), modelAlias: entry.alias, error: error.message });
        console.error(`Failed ${item.id} run ${run} ${entry.alias} after retries: ${error.message}`);
      }
    }
  }
}

// Always persist partial results so Actions can upload them even if providers are degraded.
await writeFile(new URL("blinded-responses.json", OUT_DIR), JSON.stringify({
  note: "Avalie sem abrir provider-key.json. As respostas usam aliases aleatórios por execução.",
  runsPerCase: RUNS, expectedResponses: totalExpected, completedResponses: responses.length, responses,
}, null, 2) + "\n");
await writeFile(new URL("measurements.json", OUT_DIR), JSON.stringify({
  expected: totalExpected, completed: responses.length, failed: errors.length,
  results: measurements, errors,
}, null, 2) + "\n");
await writeFile(new URL("provider-key.json", OUT_DIR), JSON.stringify({
  warning: "Abra somente depois de concluir e salvar as notas cegas.",
  models: Object.fromEntries(aliasOrder.map((entry) => [entry.alias, {
    provider: entry.provider,
    model: entry.provider === "gemini" ? GEMINI_MODEL : GROQ_MODEL,
  }])),
}, null, 2) + "\n");

console.log(`Finished: ${responses.length}/${totalExpected} responses, ${errors.length} failures. Partial artifacts were saved.`);
if (responses.length === 0) process.exitCode = 1;

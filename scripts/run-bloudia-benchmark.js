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
const CASES_PATH = new URL("../evaluation/bloudia-core-cases.json", import.meta.url);
const OUT_DIR = new URL("../evaluation/output/", import.meta.url);
const systemPrompt = "Você é um assistente técnico do Bloudia. Responda em português brasileiro, cumpra exatamente o pedido, priorize precisão, clareza e utilidade. Não invente fatos. Para pedidos de especificação de produto ou interface, dê uma resposta estruturada, concreta e implementável.";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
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
  if (!response.ok) throw new Error(`Gemini HTTP ${response.status}: ${JSON.stringify(payload).slice(0, 500)}`);
  const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
  if (!text) throw new Error("Gemini returned an empty response.");
  const inputTokens = payload?.usageMetadata?.promptTokenCount ?? null;
  const outputTokens = payload?.usageMetadata?.candidatesTokenCount ?? null;
  return { text, latencyMs: Math.round(performance.now() - started), inputTokens, outputTokens };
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
  if (!response.ok) throw new Error(`Groq HTTP ${response.status}: ${JSON.stringify(payload).slice(0, 500)}`);
  const text = payload?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("Groq returned an empty response.");
  const inputTokens = payload?.usage?.prompt_tokens ?? null;
  const outputTokens = payload?.usage?.completion_tokens ?? null;
  return { text, latencyMs: Math.round(performance.now() - started), inputTokens, outputTokens };
}

const geminiKey = required("GEMINI_API_KEY");
const groqKey = required("GROQ_API_KEY");
const { cases } = JSON.parse(await readFile(CASES_PATH, "utf8"));
const aliasOrder = randomInt(0, 2) === 0
  ? [{ alias: "Modelo A", provider: "gemini" }, { alias: "Modelo B", provider: "groq" }]
  : [{ alias: "Modelo A", provider: "groq" }, { alias: "Modelo B", provider: "gemini" }];
const keys = { gemini: geminiKey, groq: groqKey };
const ask = { gemini: askGemini, groq: askGroq };
const responses = [];
const measurements = [];
const errors = [];

for (const item of cases) {
  for (let run = 1; run <= RUNS; run++) {
    // Alternate provider order to reduce order-related bias.
    const providers = run % 2 === 1 ? aliasOrder : [...aliasOrder].reverse();
    for (const entry of providers) {
      try {
        const result = await ask[entry.provider](item.prompt, keys[entry.provider]);
        const inputTokens = result.inputTokens;
        const outputTokens = result.outputTokens;
        const cost = result.inputTokens == null || result.outputTokens == null
          ? null : costUsd(entry.provider, inputTokens, outputTokens);
        responses.push({
          caseId: item.id, task: item.task, runId: String(run),
          modelAlias: entry.alias, prompt: item.prompt, response: result.text,
        });
        measurements.push({
          modelId: entry.alias, caseId: item.id, runId: String(run),
          latencyMs: result.latencyMs, inputTokens, outputTokens,
          ...(cost == null ? {} : { costUsd: cost }),
        });
        console.log(`Completed ${item.id} run ${run} ${entry.alias} (${result.latencyMs}ms)`);
      } catch (error) {
        errors.push({ caseId: item.id, runId: String(run), modelAlias: entry.alias, error: error.message });
        console.error(`Failed ${item.id} run ${run} ${entry.alias}: ${error.message}`);
      }
    }
  }
}
await mkdir(OUT_DIR, { recursive: true });
await writeFile(new URL("blinded-responses.json", OUT_DIR), JSON.stringify({
  note: "Avalie sem abrir provider-key.json. As respostas usam aliases aleatórios por execução.",
  runsPerCase: RUNS, responses,
}, null, 2) + "\n");
await writeFile(new URL("measurements.json", OUT_DIR), JSON.stringify({ results: measurements, errors }, null, 2) + "\n");
await writeFile(new URL("provider-key.json", OUT_DIR), JSON.stringify({
  warning: "Abra somente depois de concluir e salvar as notas cegas.",
  models: Object.fromEntries(aliasOrder.map((entry) => [entry.alias, {
    provider: entry.provider,
    model: entry.provider === "gemini" ? GEMINI_MODEL : GROQ_MODEL,
  }])),
}, null, 2) + "\n");
console.log(`Finished: ${responses.length} responses, ${errors.length} errors. Review blinded-responses.json before opening provider-key.json.`);
if (errors.length || responses.length !== cases.length * RUNS * 2) process.exitCode = 1;

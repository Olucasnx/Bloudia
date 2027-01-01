import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTO_MODEL_ID,
  formatModelCompanyName,
  getAvailableModelOptions,
  getNightRouterModelOptions,
  getModelOption,
  isSelectableModelId,
  modelIdForProvider,
  normalizeModelId,
} from "../services/modelCatalog.js";

test("NightRouter picker options exclude BeatAPI and other provider chat models", () => {
  const options = getNightRouterModelOptions([
    { id: "anthropic/claude-sonnet", providerId: "nightrouter", displayName: "Claude Sonnet", providerName: "Anthropic" },
    { id: "beat/limited-chat", providerId: "beatapi", displayName: "Beat Chat" },
    { id: "gemini/gemini-3.5-flash-lite", providerId: "gemini" },
  ]);

  assert.deepEqual(options.map(({ id }) => id), [AUTO_MODEL_ID, "anthropic/claude-sonnet"]);
  assert.equal(options[1].provider, "Anthropic");
});

test("provider labels use model-company metadata instead of gateway names", () => {
  assert.equal(formatModelCompanyName("NightRouter · Anthropic"), "Anthropic");
  assert.equal(formatModelCompanyName("BeatAPI · Google Gemini"), "Google");
  assert.equal(formatModelCompanyName("Qwen"), "Alibaba Cloud");
  assert.equal(formatModelCompanyName("MoonshotAI"), "Moonshot AI");
  assert.equal(formatModelCompanyName("NightRouter"), "Empresa do modelo");
  assert.equal(formatModelCompanyName("Unknown Vendor"), "Empresa do modelo");
  assert.equal(formatModelCompanyName("Custom"), "Fabricante não identificado");
});

test("only models advertised by the configured providers are selectable", () => {
  const options = getAvailableModelOptions(["gemini", "groq", "unknown", "gemini"]);
  assert.deepEqual(options.map(({ id }) => id), [
    AUTO_MODEL_ID,
    "gemini/gemini-3.5-flash-lite",
    "groq/llama-3.3-70b-versatile",
  ]);
  assert.equal(options.some(({ id }) => id.startsWith("nvidia/")), false);
  assert.deepEqual(getAvailableModelOptions([
    { id: "groq/llama-3.3-70b-versatile", providerId: "unknown" },
    { id: "unknown/model", providerId: "gemini" },
    { id: "gemini/gemini-3.5-flash-lite", providerId: "gemini" },
  ]).map(({ id }) => id), [AUTO_MODEL_ID, "gemini/gemini-3.5-flash-lite"]);
});

test("static and dynamic model IDs are preserved while malformed values fall back to automatic", () => {
  assert.equal(isSelectableModelId("claude/sonnet"), true);
  assert.equal(isSelectableModelId("gemini/gemini-3.5-flash-lite"), true);
  assert.equal(normalizeModelId("glm-5.3-flash"), "glm-5.3-flash");
  assert.equal(normalizeModelId("openai/gpt-oss-20b"), "openai/gpt-oss-20b");
  assert.equal(normalizeModelId("bad model id"), AUTO_MODEL_ID);
  assert.equal(getModelOption("auto").label, "Automático");
  assert.equal(modelIdForProvider("groq"), "groq/llama-3.3-70b-versatile");
});

test("registered model display metadata can be configured by the server", () => {
  const options = getAvailableModelOptions([{
    id: "anthropic/claude-sonnet-4-5",
    displayName: "Claude Sonnet personalizado",
    providerId: "claude",
    providerName: "Anthropic Claude",
  }]);
  assert.equal(options[1].id, "anthropic/claude-sonnet-4-5");
  assert.equal(options[1].label, "Claude Sonnet personalizado");
  assert.equal(options[1].provider, "Anthropic");
  assert.equal(options[1].description, "Escrita e análise aprofundadas");
});

test("generic Custom provider labels resolve from recognized model namespaces or families", () => {
  const options = getAvailableModelOptions([
    { id: "meta-llama/llama-3.3-70b", displayName: "Llama 3.3 70B", providerId: "nightrouter", providerName: "Custom" },
    { id: "gpt-4o-mini", displayName: "GPT-4o Mini", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/qwen3-32b", displayName: "Qwen3 32B", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/gemma3-12b", displayName: "Gemma3 12B", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/nova-micro", displayName: "Nova Micro", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/phi-4-mini", displayName: "Phi-4 Mini", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/arctic-instruct", displayName: "Arctic Instruct", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/hyperclova-x", displayName: "HyperCLOVA X", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/exaone-4", displayName: "EXAONE 4", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/hunyuan-turbo", displayName: "Hunyuan Turbo", providerId: "beatapi", providerName: "Custom" },
    { id: "mystery/model-v2", displayName: "Custom Engine", providerId: "beatapi", providerName: "Custom" },
  ]);
  assert.deepEqual(options.slice(1).map(({ provider }) => provider), [
    "OpenAI", "Google", "Meta", "Alibaba Cloud", "Amazon", "Microsoft", "Tencent", "Snowflake", "Naver", "LG AI Research", "Fabricante não identificado",
  ]);
  assert.equal(getModelOption("anthropic/claude-3-7-sonnet").provider, "Anthropic");
});

test("chat models are ordered from premium Claude to OpenAI then lighter model families", () => {
  const options = getAvailableModelOptions([
    { id: "custom/claude-3.5-haiku", displayName: "Claude 3.5 Haiku", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/claude-sonnet-4.5", displayName: "Claude Sonnet 4.5", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/claude-opus-4.5", displayName: "Claude Opus 4.5", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/gpt-4.1-mini", displayName: "GPT-4.1 Mini", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/gpt-4.1", displayName: "GPT-4.1", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/gemini-2.5-flash", displayName: "Gemini 2.5 Flash", providerId: "beatapi", providerName: "Custom" },
    { id: "custom/gemini-2.5-pro", displayName: "Gemini 2.5 Pro", providerId: "beatapi", providerName: "Custom" },
  ]);

  assert.deepEqual(options.slice(1).map(({ id }) => id), [
    "custom/claude-opus-4.5",
    "custom/claude-sonnet-4.5",
    "custom/claude-3.5-haiku",
    "custom/gpt-4.1",
    "custom/gpt-4.1-mini",
    "custom/gemini-2.5-pro",
    "custom/gemini-2.5-flash",
  ]);
});

test("NightRouter and BeatAPI discovery expose sanitized dynamic chat models without trusting other providers", () => {
  const options = getAvailableModelOptions([
    { id: "anthropic/claude-fable-5", displayName: "Claude Fable 5", providerId: "nightrouter", providerName: "Anthropic" },
    { id: "gpt-next-mini", displayName: "GPT Next Mini", providerId: "nightrouter", providerName: "NightRouter" },
    { id: "bad model", displayName: "Bad", providerId: "nightrouter" },
    { id: "other/model", displayName: "Not trusted", providerId: "unknown" },
    { id: "claude-4.5-sonnet", displayName: "Claude 4.5 Sonnet", providerId: "beatapi", providerName: "Anthropic" },
  ]);
  assert.deepEqual(options.map(({ id }) => id), ["auto", "anthropic/claude-fable-5", "claude-4.5-sonnet", "gpt-next-mini"]);
  assert.equal(options[1].label, "Claude Fable 5");
  assert.equal(options[1].provider, "Anthropic");
  assert.equal(normalizeModelId("anthropic/claude-fable-5"), "anthropic/claude-fable-5");
  assert.equal(getModelOption("gpt-next-mini").provider, "OpenAI");
  assert.equal(options[2].provider, "Anthropic");
  assert.equal(options[2].label, "Claude 4.5 Sonnet");
  assert.equal(options[3].provider, "OpenAI");
});

const MODEL_OPTIONS = Object.freeze([
  Object.freeze({
    id: "nvidia/nemotron-3-ultra-550b-a55b",
    providerId: "nvidia",
    label: "Nemotron 3 Ultra",
    provider: "NVIDIA NIM",
    description: "Raciocínio amplo e tarefas complexas",
  }),
  Object.freeze({
    id: "groq/llama-3.3-70b-versatile",
    providerId: "groq",
    label: "Llama 3.3 70B",
    provider: "Groq",
    description: "Respostas rápidas e versáteis",
  }),
  Object.freeze({
    id: "gemini/gemini-3.5-flash-lite",
    providerId: "gemini",
    label: "Gemini 3.5 Flash-Lite",
    provider: "Google Gemini",
    description: "Agilidade para conversas do dia a dia",
  }),
  Object.freeze({
    id: "anthropic/claude-sonnet-4-5",
    providerId: "claude",
    label: "Claude Sonnet 4.5",
    provider: "Anthropic",
    description: "Escrita e análise aprofundadas",
  }),
]);

const COMPANY_DISPLAY_NAMES = new Map([
  ["anthropic", "Anthropic"], ["openai", "OpenAI"], ["google", "Google"], ["google ai", "Google"], ["google gemini", "Google"], ["google deepmind", "Google DeepMind"],
  ["meta", "Meta"], ["meta-llama", "Meta"], ["meta llama", "Meta"], ["mistral", "Mistral AI"], ["mistralai", "Mistral AI"], ["deepseek", "DeepSeek"], ["deepseek ai", "DeepSeek"], ["nvidia", "NVIDIA"], ["nvidia nim", "NVIDIA"],
  ["groq", "Groq"], ["xai", "xAI"], ["x.ai", "xAI"], ["x-ai", "xAI"], ["cohere", "Cohere"], ["amazon", "Amazon"], ["amazon bedrock", "Amazon"], ["amazon web services", "Amazon"], ["microsoft", "Microsoft"], ["microsoft azure", "Microsoft"], ["azure", "Microsoft"],
  ["alibaba", "Alibaba Cloud"], ["alibaba cloud", "Alibaba Cloud"], ["qwen", "Alibaba Cloud"],
  ["moonshot", "Moonshot AI"], ["moonshot ai", "Moonshot AI"], ["moonshotai", "Moonshot AI"],
  ["meta ai", "Meta"], ["tencent", "Tencent"], ["bytedance", "ByteDance"], ["zhipu", "Zhipu AI"], ["zhipu ai", "Zhipu AI"], ["z.ai", "Zhipu AI"], ["01.ai", "01.AI"], ["01-ai", "01.AI"],
  ["baidu", "Baidu"], ["minimax", "MiniMax"], ["perplexity", "Perplexity"], ["xiaomi", "Xiaomi"], ["huawei", "Huawei"], ["databricks", "Databricks"], ["hugging face", "Hugging Face"], ["huggingface", "Hugging Face"],
  ["snowflake", "Snowflake"], ["naver", "Naver"], ["lg", "LG"], ["lg ai research", "LG AI Research"], ["stepfun", "StepFun"], ["step fun", "StepFun"], ["upstage", "Upstage"],
  ["ibm", "IBM"], ["ai21", "AI21 Labs"], ["ai21 labs", "AI21 Labs"], ["tii", "TII"], ["technology innovation institute", "TII"], ["allen ai", "Allen Institute for AI"], ["allen institute for ai", "Allen Institute for AI"],
  ["anthropic claude", "Anthropic"], ["empresa do modelo", "Empresa do modelo"], ["fabricante não identificado", "Fabricante não identificado"],
]);

const GENERIC_COMPANY_NAMES = new Set([
  "", "custom", "unknown", "other", "unspecified", "unlisted", "n/a", "na", "none", "null", "provider",
  "empresa do modelo", "nightrouter", "beatapi", "unknown vendor", "custom engine", "unidentified company",
]);
const MODEL_NAMESPACE_COMPANIES = new Map([
  ["anthropic", "Anthropic"], ["openai", "OpenAI"], ["google", "Google"], ["google-deepmind", "Google DeepMind"], ["meta", "Meta"], ["meta-llama", "Meta"],
  ["mistral", "Mistral AI"], ["mistralai", "Mistral AI"], ["deepseek", "DeepSeek"], ["nvidia", "NVIDIA"], ["groq", "Groq"], ["x-ai", "xAI"], ["xai", "xAI"], ["cohere", "Cohere"],
  ["alibaba", "Alibaba Cloud"], ["qwen", "Alibaba Cloud"], ["moonshotai", "Moonshot AI"], ["moonshot", "Moonshot AI"], ["bytedance", "ByteDance"], ["baidu", "Baidu"],
  ["huawei", "Huawei"], ["minimax", "MiniMax"], ["perplexity", "Perplexity"], ["xiaomi", "Xiaomi"], ["databricks", "Databricks"], ["huggingface", "Hugging Face"],
  ["amazon", "Amazon"], ["microsoft", "Microsoft"], ["tencent", "Tencent"], ["zhipu", "Zhipu AI"], ["z-ai", "Zhipu AI"], ["01-ai", "01.AI"],
  ["snowflake", "Snowflake"], ["naver", "Naver"], ["lg", "LG"], ["stepfun", "StepFun"], ["stepfun-ai", "StepFun"], ["upstage", "Upstage"], ["ibm", "IBM"], ["ai21", "AI21 Labs"], ["tii", "TII"], ["allenai", "Allen Institute for AI"],
]);
const MODEL_FAMILY_COMPANIES = [
  [/\bclaude(?=$|[-_.\s]|\d)/i, "Anthropic"], [/\b(?:gpt[-\w]*|o[134](?:[-.][\w]+)?)\b/i, "OpenAI"],
  [/\b(?:gemini|gemma)(?=$|[-_.\s]|\d)/i, "Google"], [/\bllama(?=$|[-_.\s]|\d)/i, "Meta"], [/\b(?:mistral|codestral|pixtral|devstral|magistral)\b/i, "Mistral AI"],
  [/\bdeepseek(?=$|[-_.\s]|[rv]\d)/i, "DeepSeek"], [/\bgrok(?=$|[-_.\s]|\d)/i, "xAI"], [/\bcommand(?:[-\s]?r|[-\s]?a)?(?:[-\s]|$)/i, "Cohere"], [/\bqwen(?=$|[-_.\s]|\d)/i, "Alibaba Cloud"],
  [/\b(?:kimi|moonshot)(?=$|[-_.\s]|\d)/i, "Moonshot AI"], [/\bnemotron\b/i, "NVIDIA"], [/\bhunyuan/i, "Tencent"], [/\bglm[-\s]?\d/i, "Zhipu AI"],
  [/\byi(?:[-_ ]?\d|[-_ ](?:large|medium|lightning|vision))/i, "01.AI"], [/\bphi[-\s]?\d/i, "Microsoft"], [/\bnova[-\s]?\w/i, "Amazon"], [/\bernie\b/i, "Baidu"],
  [/\bminimax(?:[-_.\s]|\d)/i, "MiniMax"], [/\bpangu\b/i, "Huawei"], [/\bperplexity\b/i, "Perplexity"], [/\barctic(?=$|[-_.\s]|\d)/i, "Snowflake"],
  [/\bhyperclova/i, "Naver"], [/\bexaone/i, "LG AI Research"], [/\bgranite(?=$|[-_.\s]|\d)/i, "IBM"],
  [/\bjamba(?=$|[-_.\s]|\d)/i, "AI21 Labs"], [/\bsolar(?=$|[-_.\s]|\d)/i, "Upstage"], [/\bstep[-_ ]?\d/i, "StepFun"], [/\bfalcon(?=$|[-_.\s]|\d)/i, "TII"], [/\bolmo(?=$|[-_.\s]|\d)/i, "Allen Institute for AI"],
  [/\b(?:aya|command)(?=$|[-_.\s]|\d)/i, "Cohere"], [/\bseed[-_ ]?\d/i, "ByteDance"],
];

export function formatModelCompanyName(value) {
  let company = typeof value === "string" ? value.trim() : "";
  company = company.replace(/^(?:NightRouter|BeatAPI)\s*[·:]\s*/i, "").trim();
  const normalized = company.toLowerCase();
  if (GENERIC_COMPANY_NAMES.has(normalized)) {
    return normalized === "custom" ? "Fabricante não identificado" : "Empresa do modelo";
  }
  const known = COMPANY_DISPLAY_NAMES.get(normalized);
  if (known) return known;
  return company.replace(/\b([a-z])/g, (letter) => letter.toUpperCase());
}

function resolveModelCompanyName(providerName, modelId, modelLabel) {
  const normalizedProvider = formatModelCompanyName(providerName);
  if (!["Empresa do modelo", "Fabricante não identificado"].includes(normalizedProvider)) return normalizedProvider;

  const namespace = String(modelId ?? "").split("/")[0].trim().toLowerCase();
  const namespaceCompany = MODEL_NAMESPACE_COMPANIES.get(namespace);
  if (namespaceCompany) return namespaceCompany;

  const modelDescription = `${String(modelLabel ?? "")} ${String(modelId ?? "")}`;
  const family = MODEL_FAMILY_COMPANIES.find(([pattern]) => pattern.test(modelDescription));
  return family?.[1] ?? "Fabricante não identificado";
}
export const AUTO_MODEL_ID = "auto";
export const AUTO_MODEL_OPTION = Object.freeze({
  id: AUTO_MODEL_ID,
  providerId: "",
  label: "Automático",
  provider: "Bloudia",
  description: "Bloudia escolhe um modelo disponível para a tarefa e tenta outra opção se preciso",
});

const MODELS_BY_ID = new Map(MODEL_OPTIONS.map((model) => [model.id, model]));
const SAFE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
const isSafeModelId = (modelId) => typeof modelId === "string" && SAFE_MODEL_ID.test(modelId) && !modelId.includes("://");

export function isSelectableModelId(modelId) {
  return modelId === AUTO_MODEL_ID || (typeof modelId === "string" && (MODELS_BY_ID.has(modelId) || isSafeModelId(modelId)));
}

export function normalizeModelId(modelId) {
  return isSelectableModelId(modelId) ? modelId : AUTO_MODEL_ID;
}

export function getModelOption(modelId) {
  if (modelId === AUTO_MODEL_ID) return AUTO_MODEL_OPTION;
  const registered = MODELS_BY_ID.get(modelId);
  if (registered) return registered;
  if (!isSelectableModelId(modelId)) return null;
  return Object.freeze({
    id: modelId,
    providerId: "nightrouter",
    label: modelId,
    provider: resolveModelCompanyName("Empresa do modelo", modelId, modelId),
    description: "Modelo de conversa e criação disponível",
  });
}

export function modelIdForProvider(providerId) {
  return MODEL_OPTIONS.find((model) => model.providerId === providerId)?.id ?? "";
}

const MODEL_FAMILY_ORDER = [
  /\bclaude\b|anthropic/i,
  /\bchatgpt\b|\bopenai\b|\bgpt[-\w]*\b|\bo[134](?:[-.][\w]+)?\b/i,
  /\bgemini\b|\bgemma\b|google/i,
  /\bgrok\b|\bxai\b|x\.ai/i,
  /\bdeepseek\b/i,
  /\bllama\b|\bmeta\b/i,
  /\bmistral\b|\bmagistral\b|\bdevstral\b|\bcodestral\b|\bpixtral\b/i,
  /\bqwen\b|\balibaba\b/i,
  /\bcohere\b|\bcommand(?:[- ]?r|[- ]?a)?\b/i,
  /\bnemotron\b|\bnvidia\b/i,
  /\bkimi\b|\bmoonshot\b/i,
  /\bperplexity\b/i,
  /\b(?:nova|titan)\b|\bamazon\b/i,
  /\bphi[- ]?\d|\bmicrosoft\b/i,
  /\bminimax\b/i,
  /\bhunyuan\b|\btencent\b/i,
  /\bglm[- ]?\d|\bzhipu\b/i,
  /\barctic\b|snowflake/i,
  /hyperclova|\bnaver\b/i,
  /exaone|\blg\b/i,
  /\bstepfun\b|\bstep[- ]?\d/i,
  /\bsolar\b|\bupstage\b/i,
  /\bgranite\b|\bibm\b/i,
  /\bjamba\b|\bai21\b/i,
  /\bfalcon\b|\btii\b/i,
  /\bolmo\b|allen institute for ai|allenai/i,
  /\bseed[- ]?\d|bytedance/i,
  /\bernie\b|\bbaidu\b/i,
  /\bpangu\b|\bhuawei\b/i,
  /\bxiaomi\b/i,
  /\bdatabricks\b/i,
  /hugging ?face/i,
];
const MODEL_LIGHTWEIGHT_HINT = /\b(?:haiku|mini|nano|lite|flash|instant|fast|small|\d{1,2}b)\b/i;
const MODEL_PREMIUM_HINT = /\b(?:opus|pro|ultra|reasoning|thinking|large|\d{2,3}b)\b/i;

function modelVersionParts(model) {
  return `${model.label} ${model.id}`.match(/\d+(?:\.\d+)*/g)?.map(Number) ?? [];
}

function compareModelOptions(left, right) {
  const leftText = `${left.label} ${left.provider} ${left.id}`;
  const rightText = `${right.label} ${right.provider} ${right.id}`;
  const leftFamily = MODEL_FAMILY_ORDER.findIndex((pattern) => pattern.test(leftText));
  const rightFamily = MODEL_FAMILY_ORDER.findIndex((pattern) => pattern.test(rightText));
  const leftRank = leftFamily < 0 ? MODEL_FAMILY_ORDER.length : leftFamily;
  const rightRank = rightFamily < 0 ? MODEL_FAMILY_ORDER.length : rightFamily;
  if (leftRank !== rightRank) return leftRank - rightRank;

  const capabilityRank = (text) => MODEL_PREMIUM_HINT.test(text) ? 0 : MODEL_LIGHTWEIGHT_HINT.test(text) ? 2 : 1;
  const tierDifference = capabilityRank(leftText) - capabilityRank(rightText);
  if (tierDifference) return tierDifference;

  const leftVersions = modelVersionParts(left);
  const rightVersions = modelVersionParts(right);
  for (let index = 0; index < Math.max(leftVersions.length, rightVersions.length); index += 1) {
    const difference = (rightVersions[index] ?? 0) - (leftVersions[index] ?? 0);
    if (difference) return difference;
  }
  const companyDifference = String(left.provider ?? "").localeCompare(String(right.provider ?? ""), "pt-BR", { sensitivity: "base" });
  if (companyDifference) return companyDifference;
  return String(left.label ?? left.id).localeCompare(String(right.label ?? right.id), "pt-BR", { numeric: true, sensitivity: "base" });
}

export function sortModelOptions(options = []) {
  return Array.isArray(options)
    ? [...options].filter((option) => option && typeof option === "object" && typeof option.id === "string").sort(compareModelOptions)
    : [];
}

export function getNightRouterModelOptions(modelData = []) {
  const nightRouterModels = Array.isArray(modelData)
    ? modelData.filter((entry) => entry && typeof entry === "object" && entry.providerId === "nightrouter")
    : [];
  return getAvailableModelOptions(nightRouterModels);
}

export function getAvailableModelOptions(providerData = []) {
  const providers = new Set();
  const registeredMetadata = new Map();
  const dynamicModels = new Map();
  if (Array.isArray(providerData)) {
    for (const entry of providerData) {
      if (typeof entry === "string") {
        providers.add(entry);
        continue;
      }
      if (!entry || typeof entry !== "object") continue;
      const id = typeof entry.id === "string" ? entry.id : "";
      const registeredModel = MODELS_BY_ID.get(id);
      const providerId = typeof entry.providerId === "string" ? entry.providerId : registeredModel?.providerId;
      if (registeredModel && providerId === registeredModel.providerId) {
        providers.add(providerId);
        registeredMetadata.set(id, {
          label: typeof entry.displayName === "string" && entry.displayName.trim() ? entry.displayName.trim().slice(0, 96) : registeredModel.label,
          provider: typeof entry.providerName === "string" && entry.providerName.trim() ? resolveModelCompanyName(entry.providerName, id, entry.displayName).slice(0, 96) : registeredModel.provider,
          description: typeof entry.description === "string" && entry.description.trim() ? entry.description.trim().slice(0, 180) : registeredModel.description,
        });
      }
      if (!["nightrouter", "beatapi"].includes(providerId) || !isSafeModelId(id) || MODELS_BY_ID.has(id)) continue;
      if (!dynamicModels.has(id)) {
        dynamicModels.set(id, Object.freeze({
          id,
          providerId,
          label: typeof entry.displayName === "string" && entry.displayName.trim() ? entry.displayName.trim().slice(0, 160) : id,
          provider: resolveModelCompanyName(entry.providerName, id, entry.displayName),
          description: typeof entry.description === "string" && entry.description.trim() ? entry.description.trim().slice(0, 180) : "Modelo de conversa e criação disponível",
        }));
      }
    }
  }
  const registeredModels = MODEL_OPTIONS
    .filter((model) => providers.has(model.providerId))
    .map((model) => {
      const metadata = registeredMetadata.get(model.id);
      return metadata ? Object.freeze({ ...model, ...metadata }) : model;
    });
  const selectableModels = sortModelOptions([...registeredModels, ...dynamicModels.values()]);
  return [AUTO_MODEL_OPTION, ...selectableModels];
}

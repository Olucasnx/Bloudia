const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
const SUPPORTED_PROVIDERS = new Set(["arena", "nightrouter", "beatapi", "nvidia", "groq", "gemini", "claude"]);
const LIGHTWEIGHT_HINT = /\b(?:flash(?:[- ]?lite)?|mini|nano|haiku|small|fast|instant|lite)\b/i;
const PREMIUM_HINT = /\b(?:opus|sonnet|gpt[- ]?(?:5|4(?:\.1)?)(?:[- ]?(?:pro|thinking))?|o[134](?:[-.][\w]+)?|gemini[- ]?pro|deepseek[- ]?r1|reasoning|thinking|ultra|large|max)\b/i;
const CODING_HINT = /\b(?:code|coder|codex|codestral|devstral)\b/i;
const COMPLEX_TASK_HINT = /\b(?:anal\w*|compar\w*|debug\w*|bug\w*|erro\w*|códig\w*|codig\w*|program\w*|implement\w*|arquitet\w*|projet\w*|sistem\w*|algorit\w*|matem\w*|prov\w*|detalhad\w*|passo a passo|pesquis\w*|investig\w*|evidênci\w*|evidenci\w*|relatóri\w*|relatori\w*|estratég\w*|estrateg\w*|planej\w*|contrat\w*|revisão\w*|revisao\w*|refator\w*|raciocíni\w*|raciocini\w*)/i;

function modelText(model) {
  const features = [model?.capabilities, model?.supported_parameters, model?.modalities]
    .flatMap((value) => Array.isArray(value) ? value : value && typeof value === "object" ? Object.values(value).flatMap((entry) => Array.isArray(entry) ? entry : []) : [])
    .filter((value) => typeof value === "string")
    .join(" ");
  return `${model?.id ?? ""} ${model?.displayName ?? model?.name ?? ""} ${model?.description ?? ""} ${model?.providerName ?? ""} ${features}`.toLowerCase();
}

function taskText(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => message?.role === "user" && typeof message.content === "string")
    .slice(-3)
    .map((message) => message.content)
    .join("\n")
    .slice(0, 12_000);
}

function isComplexTask(text) {
  return text.length > 450 || COMPLEX_TASK_HINT.test(text) || /```|\b(function|class|const|import)\s+\w+/i.test(text);
}

function scoreModel(model, { complex, coding }) {
  const text = modelText(model);
  let score = 0;

  if (complex) {
    if (/claude.*opus|opus.*claude/i.test(text)) score += 140;
    else if (/claude.*sonnet|sonnet.*claude/i.test(text)) score += 132;
    else if (/\bclaude\b/i.test(text)) score += 120;
    if (/\bgpt[- ]?5\b|\bgpt[- ]?4(?:\.1)?\b|\bo[134](?:[-.][\w]+)?\b/i.test(text)) score += 125;
    if (/gemini[- ]?pro|\bpro\b/i.test(text) && /gemini|google/i.test(text)) score += 118;
    if (/deepseek[- ]?r1|reasoning|thinking/i.test(text)) score += 112;
    if (/\b(?:ultra|large|max)\b/i.test(text)) score += 24;
    if (LIGHTWEIGHT_HINT.test(text)) score -= 42;
  } else {
    if (/flash[- ]?lite|nano|haiku/i.test(text)) score += 135;
    else if (/\b(?:flash|mini|small|fast|instant|lite)\b/i.test(text)) score += 120;
    else score += 60;
    if (PREMIUM_HINT.test(text)) score -= 28;
  }

  if (coding && CODING_HINT.test(text)) score += complex ? 145 : 38;
  if (/\b(?:vision|multimodal)\b/i.test(text) && /imagem|foto|vídeo|video|visual/i.test(text)) score += 10;
  const promptPrice = Number(model?.pricing?.prompt);
  if (!complex && Number.isFinite(promptPrice) && promptPrice > 0) score -= Math.min(30, Math.log10(promptPrice + 1) * 10);
  return score;
}

/** Ranks only discovered/configured chat models; selection is local and never calls a second model. */
export function rankModelsForTask(models, messages) {
  const available = (Array.isArray(models) ? models : []).filter((model) => (
    model && typeof model === "object"
      && typeof model.id === "string" && MODEL_ID_PATTERN.test(model.id)
      && SUPPORTED_PROVIDERS.has(model.providerId)
  ));
  const text = taskText(messages);
  const complex = isComplexTask(text);
  const coding = /\b(?:code|coder|codex|program|código|codigo|script|debug|bug|função|funcao|classe|terminal|sql|html|css|javascript|typescript|python|java|rust)\b/i.test(text)
    || /```|\b(function|class|const|import)\s+\w+/i.test(text);
  return available
    .map((model, index) => ({ model, index, score: scoreModel(model, { complex, coding }) }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ model }) => model);
}

export function selectModelForTask(models, messages) {
  return rankModelsForTask(models, messages)[0] ?? null;
}

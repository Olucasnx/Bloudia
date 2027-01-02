const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
const LIGHTWEIGHT_HINT = /\b(?:flash(?:[- ]?lite)?|mini|nano|haiku|small|fast|instant|lite)\b/i;
const PREMIUM_HINT = /\b(?:opus|sonnet|gpt[- ]?(?:5|4(?:\.1)?)(?:[- ]?(?:pro|thinking))?|o[134](?:[-.][\w]+)?|gemini[- ]?pro|deepseek[- ]?r1|reasoning|thinking|ultra|large|max)\b/i;
const CODING_HINT = /\b(?:code|coder|codex|codestral|devstral)\b/i;
const COMPLEX_TASK_HINT = /\b(?:analy[sz]|compare|compar|debug|bug|erro|código|codigo|program|implement|arquitet|projeto|sistema|algorit|matem|prova|detalhad|passo a passo|pesquis|relatório|relatorio|estratég|estrateg|planej|contrato|revisão|revisao|refator)\b/i;

function modelText(model) {
  return `${model?.id ?? ""} ${model?.displayName ?? ""} ${model?.description ?? ""}`.toLowerCase();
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
    else score += 30;
    if (PREMIUM_HINT.test(text)) score -= 18;
  }

  if (coding && CODING_HINT.test(text)) score += complex ? 145 : 38;
  if (/\b(?:vision|multimodal)\b/i.test(text) && /imagem|foto|vídeo|video|visual/i.test(text)) score += 10;
  return score;
}

/** Picks a discovered NightRouter model using local task hints; no prompt is sent to a second model. */
export function selectNightRouterModelForTask(models, messages) {
  const available = (Array.isArray(models) ? models : []).filter((model) => (
    model && typeof model === "object" && typeof model.id === "string" && MODEL_ID_PATTERN.test(model.id)
  ));
  if (!available.length) return null;
  if (available.length === 1) return available[0];

  const text = taskText(messages);
  const complex = isComplexTask(text);
  const coding = /\b(?:code|coder|codex|program|código|codigo|script|debug|bug|função|funcao|classe|terminal|sql|html|css|javascript|typescript|python|java|rust)\b/i.test(text)
    || /```|\b(function|class|const|import)\s+\w+/i.test(text);
  let selected = available[0];
  let selectedScore = scoreModel(selected, { complex, coding });
  for (const model of available.slice(1)) {
    const score = scoreModel(model, { complex, coding });
    if (score > selectedScore) {
      selected = model;
      selectedScore = score;
    }
  }
  return selected;
}

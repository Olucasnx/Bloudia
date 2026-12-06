import { isSupportedModelId } from "./groqModels.js";

export function isAssistantConfigured(status) {
  if (typeof status === "boolean") return status;
  return Boolean(status && typeof status === "object" && status.configured === true);
}

export function canAttemptChat(session) {
  return Boolean(session);
}

export function shouldDisableModelPicker({ demoMode = false, canAttemptChat: canTry = false, isGenerating = false, availableModelCount = 0 } = {}) {
  return Boolean(demoMode || !canTry || isGenerating || availableModelCount < 2);
}

export function normalizeAssistantStatus(responseOk, payload) {
  const modelIds = Array.isArray(payload?.modelIds)
    ? [...new Set(payload.modelIds.filter(isSupportedModelId))]
    : [];
  const configured = Boolean(responseOk && payload?.configured === true && modelIds.length > 0);

  return {
    configured,
    checked: true,
    // null deliberately means: let the UI fall back to its fixed local allowlist.
    modelIds: configured ? modelIds : null,
  };
}

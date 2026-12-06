export function isAssistantConfigured(status) {
  if (typeof status === "boolean") return status;
  return Boolean(status && typeof status === "object" && status.configured === true);
}

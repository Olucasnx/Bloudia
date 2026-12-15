const PROVIDERS = Object.freeze(["gmail", "github"]);

export function normalizeIntegrationConnections(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(PROVIDERS.map((provider) => {
    const candidate = source[provider] && typeof source[provider] === "object" ? source[provider] : {};
    const scopes = Array.isArray(candidate.scopes)
      ? candidate.scopes
        .filter((scope) => typeof scope === "string" && scope.length <= 200)
        .slice(0, 20)
      : [];
    return [provider, {
      connected: candidate.connected === true,
      accountLabel: typeof candidate.accountLabel === "string" ? candidate.accountLabel.slice(0, 200) : "",
      connectedAt: typeof candidate.connectedAt === "string" ? candidate.connectedAt.slice(0, 40) : "",
      scopes,
    }];
  }));
}

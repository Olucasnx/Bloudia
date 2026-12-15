import assert from "node:assert/strict";
import test from "node:test";
import { normalizeIntegrationConnections } from "../services/integrationStatus.js";

test("integration status exposes only safe, bounded connection metadata", () => {
  const connections = normalizeIntegrationConnections({
    gmail: {
      connected: true,
      accountLabel: "person@example.com",
      connectedAt: "2026-12-06T12:00:00.000Z",
      scopes: ["gmail.readonly", "gmail.send"],
      accessToken: "must-not-pass-through",
      refreshToken: "must-not-pass-through",
    },
    github: { connected: false, accountLabel: "" },
    unexpected: { connected: true, token: "secret" },
  });

  assert.deepEqual(connections.gmail, {
    connected: true,
    accountLabel: "person@example.com",
    connectedAt: "2026-12-06T12:00:00.000Z",
    scopes: ["gmail.readonly", "gmail.send"],
  });
  assert.deepEqual(connections.github, {
    connected: false,
    accountLabel: "",
    connectedAt: "",
    scopes: [],
  });
  assert.deepEqual(Object.keys(connections), ["gmail", "github"]);
  assert.equal(JSON.stringify(connections).includes("must-not-pass-through"), false);
});

test("malformed integration data is reduced to disconnected states", () => {
  assert.deepEqual(normalizeIntegrationConnections(null), {
    gmail: { connected: false, accountLabel: "", connectedAt: "", scopes: [] },
    github: { connected: false, accountLabel: "", connectedAt: "", scopes: [] },
  });
  assert.deepEqual(normalizeIntegrationConnections({ gmail: { connected: "yes", accountLabel: 42, scopes: ["x".repeat(201), null] } }).gmail, {
    connected: false,
    accountLabel: "",
    connectedAt: "",
    scopes: [],
  });
});

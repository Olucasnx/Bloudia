import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { requireSupabaseEnvironment } from "../services/supabaseEnvironment.js";

// Validation tool: refuse production even if a production URL and valid key are supplied.
const supabaseConfig = requireSupabaseEnvironment(process.env, { allowProduction: false });
const required = [
  "BLOUDIA_TEST_USER_A_JWT",
  "BLOUDIA_TEST_USER_B_JWT",
];
const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length) {
  throw new Error(`Variáveis ausentes: ${missing.join(", ")}`);
}

const baseUrl = supabaseConfig.url;
const anonKey = supabaseConfig.publishableKey;
const users = [
  { label: "A", token: process.env.BLOUDIA_TEST_USER_A_JWT },
  { label: "B", token: process.env.BLOUDIA_TEST_USER_B_JWT },
];
const marker = `bloudia-memory-smoke-${randomUUID()}`;

async function call(user, action, extra = {}) {
  const response = await fetch(`${baseUrl}/functions/v1/bloudia-agent`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${user.token}`,
      apikey: anonKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action, ...extra }),
  });
  let payload = null;
  try { payload = await response.json(); } catch { /* error below */ }
  if (!response.ok) {
    const code = payload?.error?.code ?? `HTTP_${response.status}`;
    throw new Error(`Usuário ${user.label}, ação ${action}: ${code}`);
  }
  return payload;
}

async function cleanup() {
  for (const user of users) {
    try { await call(user, "memory_clear"); } catch { /* best effort */ }
    try { await call(user, "memory_disable"); } catch { /* best effort */ }
  }
}

let completed = false;
let cleanupRequired = false;
try {
  // Dedicated disposable accounts only: never run against accounts with real memories.
  for (const user of users) {
    const state = await call(user, "memory_status");
    assert.equal(state.enabled, false, `Usuário ${user.label} já está com memória ativada; interrompendo sem alterar dados.`);
    assert.equal(Array.isArray(state.memories) ? state.memories.length : 0, 0);
  }

  cleanupRequired = true;
  for (const user of users) await call(user, "memory_enable");

  await call(users[0], "memory_add", {
    category: "preference",
    content: marker,
  });

  const userAState = await call(users[0], "memory_status");
  assert.equal(userAState.enabled, true);
  assert(userAState.memories.some((item) => item.content === marker), "Usuário A deve recuperar a própria memória.");

  const userBState = await call(users[1], "memory_status");
  assert.equal(userBState.enabled, true);
  assert(!userBState.memories.some((item) => item.content === marker), "Usuário B não pode receber a memória do usuário A.");

  const created = userAState.memories.find((item) => item.content === marker);
  assert(created?.id, "A memória criada precisa retornar um identificador.");
  await call(users[0], "memory_delete", { memoryId: created.id });
  const afterDelete = await call(users[0], "memory_status");
  assert(!afterDelete.memories.some((item) => item.content === marker), "Excluir um item deve removê-lo da lista.");

  await call(users[0], "memory_add", { category: "project", content: marker });
  await call(users[0], "memory_clear");
  const afterClear = await call(users[0], "memory_status");
  assert.equal(afterClear.memories.length, 0, "Limpar tudo deve remover todas as memórias ativas.");

  await cleanup();
  const finalA = await call(users[0], "memory_status");
  const finalB = await call(users[1], "memory_status");
  assert.equal(finalA.enabled, false);
  assert.equal(finalB.enabled, false);
  completed = true;
  process.stdout.write("Bloudia persistent memory smoke test: PASS\n");
} finally {
  if (cleanupRequired && !completed) await cleanup();
}

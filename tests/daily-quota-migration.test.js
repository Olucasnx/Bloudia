import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const quotaMigrations = await Promise.all([
  "20261208205725_shared_daily_time_quota.sql",
  "20261208205751_fix_daily_chat_quota_reservation_model_id.sql",
  "20261208220413_fix_shared_quota_usage_day_conflict.sql",
  "20261208220500_fix_shared_quota_reservation_insert_columns.sql",
  "20261209033902_add_gemini_flash_daily_quota.sql",
  "20261209035455_migrate_gemini_35_flash_lite_quota.sql",
].map((name) => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8")));

test("shared quota migrations disambiguate the usage-day conflict target", () => {
  for (const sql of quotaMigrations) {
    assert.match(sql, /ON CONFLICT ON CONSTRAINT bloudia_daily_chat_quota_usage_pkey DO NOTHING/);
    assert.doesNotMatch(sql, /ON CONFLICT\s*\(user_id,\s*usage_day\)\s*DO NOTHING/);
  }
});

test("shared quota reservation writes the model slug alongside its fixed-minute cost", () => {
  for (const sql of quotaMigrations) {
    assert.match(sql, /VALUES \(p_request_id, p_user_id, p_model_id, v_cost, v_usage_day\)/);
    assert.doesNotMatch(sql, /VALUES \(p_request_id, p_user_id, v_cost, v_usage_day\)/);
  }
});

test("legacy Gemini Flash remains supported and the replacement is allowlisted at 15 internal units", () => {
  const legacySql = quotaMigrations.at(-2);
  const replacementSql = quotaMigrations.at(-1);
  assert.match(legacySql, /'gemini-2\.5-flash'/);
  assert.match(replacementSql, /'gemini-2\.5-flash'/);
  assert.match(replacementSql, /'gemini-3\.5-flash-lite'/);
  assert.equal((replacementSql.match(/WHEN 'gemini-3\.5-flash-lite' THEN 15/g) ?? []).length, 2);
});

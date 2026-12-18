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
  "20261209101009_add_deepseek_flash_model.sql",
].map((name) => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8")));
const modelUsageMigration = await readFile(
  new URL("../supabase/migrations/20261209101024_add_daily_model_response_duration.sql", import.meta.url),
  "utf8",
);
const deepSeekRetirementMigration = await readFile(
  new URL("../supabase/migrations/20261209110321_retire_deepseek_model_support.sql", import.meta.url),
  "utf8",
);
const ownDailyQuotaMigration = await readFile(
  new URL("../supabase/migrations/20261209121934_get_own_daily_chat_quota_status.sql", import.meta.url),
  "utf8",
);
const gemmaCloudMigration = await readFile(
  new URL("../supabase/migrations/20261209153440_add_gemma_4_31b_it.sql", import.meta.url),
  "utf8",
);
const elapsedQuotaMigration = await readFile(
  new URL("../supabase/migrations/20261209191953_charge_daily_quota_by_elapsed_time.sql", import.meta.url),
  "utf8",
);
const legacyModelQuotaMigration = await readFile(
  new URL("../supabase/migrations/20261214031721_add_ollama_glm_53_flash.sql", import.meta.url),
  "utf8",
);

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
  const legacySql = quotaMigrations.at(-3);
  const replacementSql = quotaMigrations.at(-2);
  assert.match(legacySql, /'gemini-2\.5-flash'/);
  assert.match(replacementSql, /'gemini-2\.5-flash'/);
  assert.match(replacementSql, /'gemini-3\.5-flash-lite'/);
  assert.equal((replacementSql.match(/WHEN 'gemini-3\.5-flash-lite' THEN 15/g) ?? []).length, 2);
});

test("forward migration retires DeepSeek quota and timing support without changing shared usage", () => {
  const migration = deepSeekRetirementMigration;
  assert.match(migration, /cannot retire DeepSeek while a quota reservation is active/);
  assert.match(migration, /DELETE FROM public\.bloudia_daily_chat_quota_reservations[\s\S]*?WHERE model_id = 'deepseek-flash'/);
  assert.match(migration, /DELETE FROM public\.bloudia_daily_model_response_usage[\s\S]*?WHERE model_id = 'deepseek-flash'/);
  assert.doesNotMatch(migration, /DELETE FROM public\.bloudia_daily_chat_quota_usage/);

  const reservationConstraint = migration.match(/ADD CONSTRAINT bloudia_daily_chat_quota_reservations_model_id_check[\s\S]*?\n  \)\);/)?.[0] ?? "";
  const timingConstraint = migration.match(/ADD CONSTRAINT bloudia_daily_model_response_usage_model_id_check[\s\S]*?\n  \)\);/)?.[0] ?? "";
  assert.notEqual(reservationConstraint, "");
  assert.notEqual(timingConstraint, "");
  assert.doesNotMatch(reservationConstraint, /deepseek/i);
  assert.doesNotMatch(timingConstraint, /deepseek/i);

  for (const functionName of ["reserve", "release"]) {
    const functionSql = migration.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.bloudia_${functionName}_daily_chat_quota\\([\\s\\S]*?\\n\\$\\$;`))?.[0] ?? "";
    assert.notEqual(functionSql, "");
    assert.doesNotMatch(functionSql, /deepseek/i);
    assert.match(functionSql, /'openai\/gpt-oss-20b'/);
    assert.match(functionSql, /'gemini-3\.5-flash-lite'/);
  }
});

test("Gemma is included in quota constraints and reserve/release functions at the existing 15-unit cost", () => {
  for (const constraintName of [
    "bloudia_daily_chat_quota_reservations_model_id_check",
    "bloudia_daily_model_response_usage_model_id_check",
  ]) {
    const start = gemmaCloudMigration.indexOf(`ADD CONSTRAINT ${constraintName}`);
    const end = gemmaCloudMigration.indexOf("));", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    const constraintSql = gemmaCloudMigration.slice(start, end);
    assert.ok(constraintSql.includes("'gemma-4-31b-it'"));
  }

  for (const functionName of ["reserve", "release"]) {
    const start = gemmaCloudMigration.indexOf(`CREATE OR REPLACE FUNCTION public.bloudia_${functionName}_daily_chat_quota(`);
    const end = gemmaCloudMigration.indexOf("\n$$;", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    const functionSql = gemmaCloudMigration.slice(start, end);
    assert.ok(functionSql.includes("WHEN 'gemma-4-31b-it' THEN 15"));
    assert.ok(functionSql.includes("WHEN 'gemini-3.5-flash-lite' THEN 15"));
    assert.ok(functionSql.includes("WHEN 'openai/gpt-oss-20b' THEN 15"));
  }
});

test("the authenticated quota RPC derives the user from auth.uid and exposes no caller-supplied user ID", () => {
  assert.match(ownDailyQuotaMigration, /CREATE OR REPLACE FUNCTION public\.bloudia_get_own_daily_chat_quota_status\(\)/);
  assert.match(ownDailyQuotaMigration, /SECURITY DEFINER/);
  assert.match(ownDailyQuotaMigration, /SET search_path = ''/);
  assert.match(ownDailyQuotaMigration, /public\.bloudia_get_daily_chat_quota_status\(auth\.uid\(\)\)/);
  assert.doesNotMatch(ownDailyQuotaMigration, /p_user_id/);
  assert.match(ownDailyQuotaMigration, /REVOKE ALL ON FUNCTION public\.bloudia_get_own_daily_chat_quota_status\(\) FROM PUBLIC, anon, authenticated/);
  assert.match(ownDailyQuotaMigration, /GRANT EXECUTE ON FUNCTION public\.bloudia_get_own_daily_chat_quota_status\(\) TO authenticated/);
});

test("daily model response durations are aggregated privately and recorded atomically with quota completion", () => {
  const usageSql = modelUsageMigration;
  assert.match(usageSql, /CREATE TABLE public\.bloudia_daily_model_response_usage/);
  assert.match(usageSql, /PRIMARY KEY \(user_id, model_id\)/);
  assert.match(usageSql, /ALTER TABLE public\.bloudia_daily_model_response_usage ENABLE ROW LEVEL SECURITY/);
  assert.match(usageSql, /REVOKE ALL ON TABLE public\.bloudia_daily_model_response_usage FROM PUBLIC, anon, authenticated/);
  assert.match(usageSql, /CREATE OR REPLACE FUNCTION public\.bloudia_complete_daily_chat_quota\([\s\S]*p_duration_ms bigint/);
  assert.match(usageSql, /ON CONFLICT ON CONSTRAINT bloudia_daily_model_response_usage_pkey DO UPDATE/);
  assert.match(usageSql, /CREATE OR REPLACE FUNCTION public\.bloudia_get_daily_model_response_usage/);
  assert.match(usageSql, /GRANT EXECUTE ON FUNCTION public\.bloudia_get_daily_model_response_usage\(uuid\) TO service_role/);
  const usageTable = usageSql.match(/CREATE TABLE public\.bloudia_daily_model_response_usage \([\s\S]*?\n\);/)?.[0] ?? "";
  assert.doesNotMatch(usageTable, /prompt|messages/i);
});

test("historical quota migration retains legacy model IDs in the stored allowlists", () => {
  for (const constraintName of [
    "bloudia_daily_chat_quota_reservations_model_id_check",
    "bloudia_daily_model_response_usage_model_id_check",
  ]) {
    const start = legacyModelQuotaMigration.indexOf(`ADD CONSTRAINT ${constraintName}`);
    const end = legacyModelQuotaMigration.indexOf("));", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    assert.ok(legacyModelQuotaMigration.slice(start, end).includes("'glm-5.3-flash'"));
  }

  const reservationStart = legacyModelQuotaMigration.indexOf("ADD CONSTRAINT bloudia_daily_chat_quota_reservations_model_id_check");
  const reservationEnd = legacyModelQuotaMigration.indexOf("));", reservationStart);
  const reservationConstraint = legacyModelQuotaMigration.slice(reservationStart, reservationEnd);
  assert.ok(reservationConstraint.includes("'openai/gpt-oss-120b'"));
  assert.ok(reservationConstraint.includes("'meta/muse-ember-1.1:free'"));

  for (const functionName of ["reserve", "release"]) {
    const start = legacyModelQuotaMigration.indexOf(`CREATE OR REPLACE FUNCTION public.bloudia_${functionName}_daily_chat_quota(`);
    const end = legacyModelQuotaMigration.indexOf("$$;", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    const functionSql = legacyModelQuotaMigration.slice(start, end);
    assert.ok(functionSql.includes("'glm-5.3-flash'"));
    assert.ok(functionSql.includes("'gemma-4-31b-it'"));
    assert.ok(functionSql.includes("'gemini-3.5-flash-lite'"));
    assert.ok(functionSql.includes("'openai/gpt-oss-20b'"));
  }
});

test("the forward quota migration converts balances to milliseconds and charges only actual completed duration", () => {
  assert.match(elapsedQuotaMigration, /ADD COLUMN used_milliseconds bigint NOT NULL DEFAULT 0/);
  assert.match(elapsedQuotaMigration, /used_milliseconds = used_minutes::bigint \* 60000/);
  assert.match(elapsedQuotaMigration, /ADD COLUMN reserved_milliseconds bigint NOT NULL DEFAULT 0/);
  assert.match(elapsedQuotaMigration, /WHEN state = 'reserved' THEN cost_minutes::bigint \* 60000/);
  assert.match(elapsedQuotaMigration, /v_initial_lease_ms := LEAST\(v_available_ms, 60000\)/);
  const extension = elapsedQuotaMigration.match(/CREATE FUNCTION public\.bloudia_extend_daily_chat_quota_reservation\([\s\S]*?\n\$\$;/)?.[0] ?? "";
  assert.notEqual(extension, "");
  assert.match(extension, /v_target_ms := GREATEST\(v_current_reserved_ms, p_target_reserved_milliseconds\)/);
  assert.match(extension, /CASE WHEN v_allowed THEN v_target_ms ELSE v_current_reserved_ms END/);
  assert.match(extension, /request_reservation_milliseconds bigint/);
  assert.match(elapsedQuotaMigration, /FOR UPDATE/);

  const completion = elapsedQuotaMigration.match(/CREATE FUNCTION public\.bloudia_complete_daily_chat_quota\([\s\S]*?\n\$\$;/)?.[0] ?? "";
  assert.notEqual(completion, "");
  assert.match(completion, /p_duration_ms > v_reserved_ms/);
  assert.match(completion, /used_milliseconds = usage\.used_milliseconds \+ p_duration_ms/);
  assert.doesNotMatch(completion, /used_milliseconds\s*=\s*usage\.used_milliseconds\s*\+\s*.*cost_minutes/);

  const reserve = elapsedQuotaMigration.match(/CREATE FUNCTION public\.bloudia_reserve_daily_chat_quota\([\s\S]*?\n\$\$;/)?.[0] ?? "";
  const release = elapsedQuotaMigration.match(/CREATE FUNCTION public\.bloudia_release_daily_chat_quota\([\s\S]*?\n\$\$;/)?.[0] ?? "";
  assert.notEqual(reserve, "");
  assert.notEqual(release, "");
  assert.doesNotMatch(reserve, /WHEN 'openai\/gpt-oss-20b' THEN 15/);
  assert.match(release, /request_cost_minutes integer/);
  assert.match(release, /status\.remaining_milliseconds/);
  assert.match(release, /SET state = 'released', reserved_milliseconds = 0/);
  assert.doesNotMatch(release, /SET[^;]*cost_minutes\s*=/);
  assert.match(elapsedQuotaMigration, /daily_limit_milliseconds bigint,\s+used_milliseconds bigint,\s+reserved_milliseconds bigint,\s+remaining_milliseconds bigint/);
  assert.match(elapsedQuotaMigration, /GRANT EXECUTE ON FUNCTION public\.bloudia_extend_daily_chat_quota_reservation\(uuid, text, bigint\) TO service_role/);
});

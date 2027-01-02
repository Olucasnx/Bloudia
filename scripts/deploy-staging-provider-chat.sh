#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGING_REF="dvfuyxgvjfnxvfdhvtrh"
PROVIDER_SLUG="bloudia-provider-chat"
API_SLUG="bloudia-api-v1"
EXPECTED_SHA256="acc590bdadec4d83e9f14f82870a0e9a6d2dd937ffd50789f679074167bf1bb7"
EXPECTED_BUNDLE_BYTES="69025"
EXPECTED_PROVIDER_BEFORE="28"
EXPECTED_PROVIDER_AFTER="29"
EXPECTED_API_VERSION="18"
ESBUILD_VERSION="0.28.2"
SUPABASE_CLI_VERSION="3.8.0"
BUNDLE_PATH="${BUNDLE_PATH:-$ROOT/.staging-deploy-tmp/provider-chat-publish.bundle.js}"

fail() {
  printf 'BLOCKED: %s\n' "$*" >&2
  exit 1
}

verify_bundle() {
  local bundle="$1"
  local actual_hash actual_bytes
  [[ -s "$bundle" ]] || fail "compiled bundle is missing: $bundle"
  node --check "$bundle"
  actual_hash="$(sha256sum "$bundle" | awk '{print $1}')"
  actual_bytes="$(wc -c < "$bundle" | tr -d '[:space:]')"
  [[ "$actual_hash" == "$EXPECTED_SHA256" ]] || fail "bundle SHA-256 mismatch (expected $EXPECTED_SHA256, got $actual_hash)"
  [[ "$actual_bytes" == "$EXPECTED_BUNDLE_BYTES" ]] || fail "bundle size mismatch (expected $EXPECTED_BUNDLE_BYTES, got $actual_bytes)"
  printf 'Validated bundle: %s bytes, SHA-256 %s\n' "$actual_bytes" "$actual_hash"
}

mkdir -p "$(dirname "$BUNDLE_PATH")"
npx --yes --package="esbuild@$ESBUILD_VERSION" -- esbuild \
  "$ROOT/supabase/functions/$PROVIDER_SLUG/index.ts" \
  --bundle --platform=neutral --format=esm --target=es2022 --minify --charset=utf8 \
  --outfile="$BUNDLE_PATH"
verify_bundle "$BUNDLE_PATH"

# A dry run exercises the reproducible build and integrity guard without credentials or writes.
if [[ "${BLOUDIA_DEPLOY_DRY_RUN:-0}" == "1" ]]; then
  printf 'DRY RUN: no Supabase connection or deployment was attempted.\n'
  exit 0
fi

[[ -n "${SUPABASE_ACCESS_TOKEN:-}" ]] || fail "SUPABASE_ACCESS_TOKEN is not available to this process"
command -v supabase >/dev/null 2>&1 || fail "Supabase CLI is not installed"
[[ "$(supabase --version | awk '{print $NF}')" == "$SUPABASE_CLI_VERSION" ]] || fail "Supabase CLI must be pinned to $SUPABASE_CLI_VERSION"

TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
DEPLOY_ROOT="$TMP_ROOT/deploy"
VERIFY_ROOT="$TMP_ROOT/verify"
mkdir -p "$DEPLOY_ROOT/supabase/functions/$PROVIDER_SLUG" "$VERIFY_ROOT/supabase/functions"
cp "$ROOT/supabase/config.toml" "$DEPLOY_ROOT/supabase/config.toml"
cp "$BUNDLE_PATH" "$DEPLOY_ROOT/supabase/functions/$PROVIDER_SLUG/index.ts"
cp "$ROOT/supabase/config.toml" "$VERIFY_ROOT/supabase/config.toml"

list_functions() {
  local workdir="$1"
  supabase functions list \
    --remote="$STAGING_REF" \
    --output-format=json \
    --workdir="$workdir"
}

assert_versions() {
  local json_file="$1" provider_version="$2"
  node --input-type=module - "$json_file" "$PROVIDER_SLUG" "$provider_version" "$API_SLUG" "$EXPECTED_API_VERSION" <<'NODE'
import { readFileSync } from "node:fs";

const [path, providerSlug, providerVersion, apiSlug, apiVersion] = process.argv.slice(2);
const data = JSON.parse(readFileSync(path, "utf8"));
const rows = [];
function walk(value) {
  if (Array.isArray(value)) {
    for (const item of value) walk(item);
  } else if (value && typeof value === "object") {
    if (typeof value.slug === "string" || typeof value.function_slug === "string") rows.push(value);
    for (const child of Object.values(value)) walk(child);
  }
}
walk(data);
function requireFunction(slug, expectedVersion) {
  const matches = rows.filter((item) => (item.slug ?? item.function_slug) === slug);
  if (matches.length !== 1) throw new Error(`expected one ${slug} entry in Supabase CLI output, found ${matches.length}`);
  const item = matches[0];
  if (String(item.status).toUpperCase() !== "ACTIVE" || Number(item.version) !== Number(expectedVersion)) {
    throw new Error(`${slug} must be ACTIVE at v${expectedVersion}; got status=${item.status}, version=${item.version}`);
  }
}
requireFunction(providerSlug, providerVersion);
requireFunction(apiSlug, apiVersion);
console.log(`Verified ACTIVE versions: ${providerSlug}=${providerVersion}, ${apiSlug}=${apiVersion}`);
NODE
}

BEFORE_JSON="$TMP_ROOT/functions-before.json"
list_functions "$DEPLOY_ROOT" > "$BEFORE_JSON"
assert_versions "$BEFORE_JSON" "$EXPECTED_PROVIDER_BEFORE"

printf 'Deploying only %s to the hard-coded Bloudia Staging ref.\n' "$PROVIDER_SLUG"
supabase functions deploy "$PROVIDER_SLUG" \
  --remote="$STAGING_REF" \
  --use-api \
  --workdir="$DEPLOY_ROOT" \
  --yes

supabase functions download "$PROVIDER_SLUG" \
  --remote="$STAGING_REF" \
  --use-api \
  --workdir="$VERIFY_ROOT"
DOWNLOADED_INDEX="$VERIFY_ROOT/supabase/functions/$PROVIDER_SLUG/index.ts"
[[ -s "$DOWNLOADED_INDEX" ]] || fail "Supabase CLI did not download the deployed entrypoint"
verify_bundle "$DOWNLOADED_INDEX"
cmp -s "$BUNDLE_PATH" "$DOWNLOADED_INDEX" || fail "downloaded Staging source differs byte-for-byte from the validated bundle"

AFTER_JSON="$TMP_ROOT/functions-after.json"
list_functions "$DEPLOY_ROOT" > "$AFTER_JSON"
assert_versions "$AFTER_JSON" "$EXPECTED_PROVIDER_AFTER"
printf 'DEPLOY VERIFIED: %s ACTIVE v%s; %s remains v%s; exact source SHA-256 verified.\n' \
  "$PROVIDER_SLUG" "$EXPECTED_PROVIDER_AFTER" "$API_SLUG" "$EXPECTED_API_VERSION"

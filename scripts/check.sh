#!/usr/bin/env bash
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

if [[ ! -d "$REPO_ROOT/node_modules" ]]; then
  echo "[check.sh] node_modules absent; running bun install --frozen-lockfile"
  if ! bun install --frozen-lockfile; then
    echo "[check.sh] FAIL: bun install --frozen-lockfile" >&2
    exit 1
  fi
fi

FAILED=()

run_check() {
  local name="$1"
  shift
  echo "[check.sh] ==> $name"
  if "$@"; then
    echo "[check.sh] PASS: $name"
  else
    local rc=$?
    echo "[check.sh] FAIL: $name (exit $rc)" >&2
    FAILED+=("$name (exit $rc)")
  fi
}

run_check "lint:ascii-literals" bun run lint:ascii-literals
run_check "lint:hash-gates" bun run lint:hash-gates
run_check "lint:engine-deps" bun run lint:engine-deps
run_check "engine:build" bun run engine:build
run_check "commands:build" bun run commands:build
run_check "typecheck" bun run typecheck
run_check "validation:drift" bun run validation:drift
run_check "lint:dsh-contract" bun run lint:dsh-contract
run_check "hooks-tests" bun test hooks/git-guard.test.mjs hooks/qoder-hooks.test.mjs hooks/src scripts/build-zcode-hooks.test.ts

if [[ "${#FAILED[@]}" -gt 0 ]]; then
  echo "[check.sh] Failed checks (${#FAILED[@]}):" >&2
  for item in "${FAILED[@]}"; do
    echo "  - $item" >&2
  done
  exit 1
fi

echo "[check.sh] All checks passed."
exit 0

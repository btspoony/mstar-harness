# Code Review Guide

## What failure means in `mstar-harness`

Block a PR only for real regressions or contract violations:

- Silent bypass or weakening of safety, authority, merge, tamper-lock, or execution-store gates.
- Hard blocks or refusals without a documented, tested recovery path or escape hatch.
- Broken cross-host packaging, hook runtime, or CLI/MCP contract parity, or compatibility shims left behind after a clean-cut change.
- Weakened tests (byte-snapshot/hash/pinned-version assertions, loosened failure assertions, or uncleaned temp state).

## Evidence and signal rules

- Back every behavioral or security claim with exact `file:line` evidence and the concrete execution path or invariant it breaks.
- Flag systemic patterns (repeated host-adapter drift or missing paired updates) once at the root cause rather than repeating per site.
- Cap non-blocking `nit` comments at **5 max** (`nit <= 5`); drop lower-value style remarks beyond that cap.

## Skip

- Generated outputs and lockfiles: `hooks/mstar-write-gate.mjs`, `hooks/session-context.mjs`, `hooks/mstar-verify-stop.mjs` (the `@generated` bundles only; do not skip hand-authored `hooks/git-guard.mjs` or `hooks/*.test.mjs`), `dist/`, `assets.generated.ts`, `harness-skills/`, `harness-agents/`, `bun.lock`.
- Checks already enforced by CI and `scripts/check.sh`: formatting, typecheck, ASCII literals, drift-lint, hash-gates, engine-deps, and changed-line comment ratchet.

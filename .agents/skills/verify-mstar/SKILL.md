---
name: verify-mstar
description: Hermetic local behavioral verification checklist and journey runner guide for mstar-harness.
sync_commit: "37afa1fe11e3d5f57145ac892022f83ca7351aa7"
kind: "verify"
covered_paths:
  - "packages/cli/test/verify-mstar-hermetic.test.ts"
  - "hooks/mstar-write-gate.mjs"
  - "hooks/src/mstar-write-gate.ts"
  - "hooks/src/_shared.ts"
  - "packages/commands/src/families/local.ts"
  - "packages/commands/src/families/verify.ts"
  - "packages/commands/src/families/validation.ts"
  - "packages/commands/src/families/view.ts"
  - "packages/commands/src/view/server.ts"
  - "packages/commands/src/view/security.ts"
  - "packages/commands/src/view/decisions.ts"
  - "packages/commands/src/view/network.ts"
  - "packages/cli/web-view"
  - "design-system/tokens.css"
  - "packages/engine/src/application/scaffold.ts"
  - "packages/engine/src/domains/run/verification.ts"
  - "packages/engine/src/domains/run/verification-scorecard.ts"
  - "packages/engine/src/domains/run/verification-lock.ts"
  - "packages/engine/src/domains/run/verification-journey.ts"
  - "packages/engine/src/domains/run/verification-shared.ts"
  - "packages/engine/src/domains/run/verification-probe.ts"
  - "packages/engine/src/domains/lint/test-hygiene.ts"
  - "packages/engine/src/domains/lint/locked-paths-diff.ts"
  - "packages/engine/src/domains/lint/arch-boundary.ts"
  - "packages/engine/src/domains/view/packets.ts"
  - "packages/engine/src/domains/view/decisions.ts"
---

# verify-mstar

Hermetic local verification checklist for `mstar-harness`. Run all probes against isolated local temp directories and loopback listeners only; never invoke a globally installed `mstar` binary, never mutate a repository's live control harness `.mstar/`, never send traffic to production, and never use real credentials or user accounts.

## 5-Axis Hermetic Verification Checklist

1. **Isolate port & temp dir**: create a disposable temp git repo, temp `.mstar/` harness root, and temp `HOME`; bind `127.0.0.1` on an ephemeral port (`--port 0`).
2. **Seed deterministic fixtures**: synthesize minimal plans, `.mstarc` configs, and locked-path manifests using synthetic IDs; avoid live services, real credentials, or external remotes.
3. **Drive real built surface**: execute `node packages/cli/dist/mstar-harness.js`, `node hooks/mstar-write-gate.mjs`, and the spawned `view serve` HTTP server rather than unit mocks.
4. **Capture evidence + ability-to-fail proof**: record journey results and falsifiable regression conditions via `mstar verify journey --ability-to-fail`, asserting semantic outcomes rather than byte snapshots, hashes, or pinned versions.
5. **Teardown & redact**: terminate spawned process groups cleanly (confirming exit and closed socket), remove disposable temp directories, and redact tokens, cookies, and auth query parameters before persisting evidence.

## Hermetic Journeys

The executable suite lives in [packages/cli/test/verify-mstar-hermetic.test.ts](../../../packages/cli/test/verify-mstar-hermetic.test.ts):

```bash
bun test packages/cli/test/verify-mstar-hermetic.test.ts
```

1. **Journey 1: built CLI, tamper-lock write-gate, and journey evidence**: initializes an isolated repo, runs `harness init`, locks a test file via `verify lock-tests`, verifies `hooks/mstar-write-gate.mjs` blocks simulated `Write` calls (exit 2, stderr citing `mstar verify unlock-tests`), unlocks via `verify unlock-tests`, asserts the `unlocked_records` audit entry and gate allow, and records a journey via `verify journey --ability-to-fail` confirmed in `verify status` and `digest.md`.
   Live v7.0 verification surfaces are `mstar verify` and the built CLI, with `mstar run` for run ledgers; Journey 1 runs `harness init`, `verify lock-tests`, `verify unlock-tests`, `verify journey`, and `verify status` and invokes neither `mstar run` nor `mstar store upgrade`.
2. **`mstar lint` Ratchet Suite**: runs `--type test-hygiene --diff-base`, `--type locked-paths --diff-base`, and `--type arch-boundary --diff-base` against synthetic diffs in an isolated repo with `.mstarc` rules, verifying violation detection and clean passes after remediation or matching unlock records.
3. **`mstar view serve` Local Web UI**: spawns `view serve --bind 127.0.0.1 --port 0` against an isolated harness, exchanges the announced loopback token URL for a session cookie, asserts HTTP 200 HTML shell and JSON API responses (`/api/packets`, `/api/decisions`), verifies clean termination on `SIGINT` with exit code 130, and confirms the socket closes with no lingering process.

## Redaction & Isolation Rules

- Never print, commit, or assert raw `view serve` session tokens or cookie values.
- Keep all spawned child processes bound to `127.0.0.1` and terminated in `finally` blocks.
- Keep test repositories under `os.tmpdir()` with isolated `HOME` and explicit `--harness` paths.
- Never write directly to harness state or mutate a live `.mstar/` directory.

## Feature Map

Maintain scenario-to-path mappings in [features/README.md](features/README.md) and update `sync_commit` when covered surfaces change. Check health with:

```bash
node packages/cli/dist/mstar-harness.js verify doctor --project-dir "$PWD" --app mstar
```

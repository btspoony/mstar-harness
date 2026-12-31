---
module: "plugin packaging (hosts: zcode, cursor, codex, kimi)"
date: 2026-09-26
last_updated: 2026-11-13
problem_type: architecture_pattern
category: architecture-patterns
severity: high
tags:
  - packaging
  - committed-artifact
  - config-only-targets
---


# Committed bundles for checkout-root plugins


## Problem

Hosts whose plugin root IS the repo checkout (zcode, and by convention cursor/codex/kimi in this repo) have no plugin build step: a config referencing a build output that lives only in a gitignored tree resolves to a nonexistent file after install. Conversely, tracking build outputs invites the question of how a stale copy is noticed — and the answer must not be a byte comparison, which measures the bundler version that produced the artifact rather than the source it was built from. (The original instance was the retired `mcp` workspace package's per-host plugin bundles (mcp/dist/plugins/{target}/); that package and its per-host bundles were deleted in favor of the `mstar mcp` CLI subcommand — `29c97f16` — so mcp/bundles/ and `mcp:build` no longer exist. The pattern and its lessons below survive on the `hooks/` artifact and on the generated dashboard assets.)

## Decision

Commit generated bundles into the plugin-root-visible path, mark them `@generated`, and have CI **build** them as a blocking step. The live instance in this repo is `hooks/*.mjs` (engine inlined by `scripts/build-zcode-hooks.ts`; CI step `ZCode hooks bundle build` runs `bun run engine:build && bun run hooks:build`, `.github/workflows/ci.yml`). Configs reference the committed path via the host's documented plugin-root variable. A generated module that no host config names by path is a build output and stays gitignored: the gitignored generated dashboard assets module (assets.generated.ts under packages/commands/src/dashboard/, produced by its build-web step) is inlined into the CLI bundle, so `packages/commands` regenerates it before every build instead of tracking bytes that follow the bundler version. The committed bytes are deliberately **not** compared: the byte form depends on the exact bun/bundler version (1.4.0 and 1.4.4 emit different text for identical sources), so a diff reports the build environment rather than the change, and a recorded source/output digest pair is no better (`docs/knowledge/tooling-decisions/generated-artifact-engine-resolution-identity.md`). The artifact is proved by the suites that execute it; the committed copy is re-taken by `release:prepare`.

## Process lessons (same iteration)

1. **Registry union regressions recurred three times** (each round dropped a different registry family) because per-task scoped proofs never exercised the composition. Fix: every family round's proof must include the registry/definitions test (whole-directory preferred), not just its own file.
2. **Smoke must not self-substitute host variables**: the first packaging smoke expanded `${ZCODE_PLUGIN_ROOT}` itself against a synthetic root, hiding the missing-bundle failure. Assemble the layout the manifest declares, assert the resolved executable exists, then launch.
3. **Environment isolation claims need implementation receipts**: "PATH excludes mstar" was asserted before the smoke actually constructed a sanitized PATH (temp bin dir with only node/bun symlinks + a pre-spawn `mstar` non-resolution assertion).

## Rebuild order

The committed copy is a release artifact, not something a source change re-takes: `release:prepare` rebuilds it. When a local rebuild is needed (to exercise the built hook, or to check a source change against real output):

1. **Rebuild the inlined dependency first.** `scripts/build-zcode-hooks.ts` transpiles only the hook; it inlines the gitignored engine bundle (dist/engine.js produced by `packages/engine`). A hooks-only rebuild inherits whatever engine the last local build left there, so rebuild `engine` and then `hooks`.
2. **Execute the result.** The hooks behaviour tests run against the built bundle; that execution is the evidence. Never add a checked-in digest, and never diff build output against the committed copy — both describe the machine that produced the bytes, not the source they came from.

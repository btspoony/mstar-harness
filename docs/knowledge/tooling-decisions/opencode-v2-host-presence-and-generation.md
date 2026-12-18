---
module: mstar init target adapters (host presence, packages/cli/src/adapters/)
title: OpenCode V2 host-presence gate
category: tooling-decisions
problem_type: tooling_decision
severity: medium
tags:
  - opencode
  - opencode-v2
  - installer
  - d14
  - d15
  - host-presence
date: 2026-10-10
last_updated: 2026-12-17
created: 2026-10-10
source: "{ITERATION_ID}"
status: active
---

# OpenCode V2 host-presence gate

## Context

`mstar init --target opencode` serves one host package: `@mstar-harness/opencode-v2` (`@opencode/plugin`). The legacy `@mstar-harness/opencode` v1 package and the `--opencode-generation` flag are retired with no compatibility shim (see [Migrating to Morning Star 6.0](../../migration-6.0.md) § OpenCode v2 only). Six of the seven install targets have a host CLI; zcode has none.

## Guidance

- **Host presence is a real-install precondition (D14)** for `opencode`, `omp`, `dsh`, `cursor` (`cursor-agent`), `codex`, `kimi` (`kimi-code`): a missing host binary refuses `init` naming the install action for the binary itself plus the rerun command — never a silent config write. **zcode is exempt** (no CLI); its install path is untouched.
- **`--dry-run` is a pure preview (D15)**: it never probes presence for any target, always previews the would-run actions regardless of install state. The dsh pure-preview ruling generalizes; codex's dry-run preview behavior is the target.
- **Recovery executability**: every refusal's recovery must be runnable in exactly the refused state (e.g. kimi's refusal installs the Kimi Code CLI itself, not the TUI `/plugins install` route which needs the CLI).
- **Shared gate**: `ensureHostPresent` probes the target binary through one shared abort-race cutoff (`host-presence.ts`) so a SIGTERM-surviving host binary cannot hang init.

## Why This Matters

`install` presupposes the host: writing config for an absent host creates dead configuration. The dry-run preview/promise split keeps previews honest about machine state.

## When to Apply

- Any new install target: add it to the host-presence map only if it has a CLI, with an executable-in-refused-state recovery message.
- Any host-presence change: keep real installs gated and `--dry-run` probe-free.

## Examples

- `packages/cli/src/adapters/host-presence.ts` — gate + binary map.
- `packages/cli/src/adapters/opencode.ts` — V2-only opencode config write set.
- `packages/cli/test/host-presence.test.ts` — refusal/preview corpus.

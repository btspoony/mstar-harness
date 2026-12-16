# Architecture: agent navigation contracts

## Scope

This page describes the current agent-facing command envelope, failure facts, replay behavior, executable navigation, and ceremony-free bind shape shared by CLI and MCP. It covers every live command in the catalogue: producer-owned `plan.*`/`workflow.*` navigation and the explicit outcome classification applied to every other family. Engine domain packaging and host tool profiles are outside this page.

## Current state

### Command envelope

`CommandEnvelope` is the shared contract projected by CLI and MCP. Its statuses are `ok`, `refused`, `usage`, and `error`.

Every status may carry top-level `next?: string[][]`. Each inner array is one complete argv command, ordered most-direct first. Commands are derived from engine state and resolved identity, never from refusal prose. An omitted `next` means no lawful argv step exists; an emitted array is non-empty and every argv is non-empty. `details.next` is not part of the contract.

Failures may carry top-level `category`, `cause`, `commitState`, `retryable`, and `diagnosticId`. These facts stay optional for unrelated producers. Every no-code unexpected handler failure receives all five and returns `status: "error"`; it is not reduced to a message-only `command.internal` result. A thrown value with a string `code` remains an expected domain refusal and keeps its existing status, details, recovery, and exit-code mapping.

The failure taxonomy is a pure engine leaf exported through the engine entry point. Commands consume it; it does not import commands, CLI, MCP, SQLite, or host modules. `CommandCommitState` is the command-side alias of the recovery commit-state union.

### Replay and next-step navigation

For coordinator holder rebind, a target state already held by the calling identity returns `ok` with `replayed: true`, regardless of whether the host tool or CLI reached that state first. Replay proves that the identity already holds the target; it does not prove that this invocation acquired it. This promise is limited to holder rebind: other writes retain their existing idempotency and refusal contracts. Foreign holders, suspended rows, stale CAS tokens, and unauthorized effects still refuse.

For every live command, an `ok` or `refused` envelope carries executable top-level `next[]`, or a terminal rejection reason when no lawful argv step exists. Producer-owned navigation is preserved. A refused outcome without producer navigation derives `next[]` from its actual code and details through the shared recovery registry; when no recovery applies, the per-command classification publishes a terminal reason. A refusal caused by an already-held state names the continuation rather than another bind. Recovery commands are checked against the CLI grammar and executed against fixture stores; prose-only recovery is not sufficient evidence.

### Full-surface outcome classification

`OUTCOME_CLASSIFICATION` in `packages/commands/src/navigation-coverage.ts` is an explicit per-command inventory, validated at catalogue construction in `definitions.ts` so a missing or stale command id fails closed. Its `refused` cells are terminal reasons only: static refused argv defaults are rejected by the gate and refusals always derive argv from the recovery registry when available. Terminal reasons are `root-unresolved`, `caller-decides`, `usage-correction`, `external-action-required`, and `peer-owned-surface`. The wrapper fills only genuinely missing navigation, never overwrites a producer's `next[]`, and never invents ok argv.

### Bind and ceremony flags

The active coordinator bind is `mstar workflow resume --workflow <id>`. The single-value `--execution` and `--coordinator` flags are removed from schemas, help, adapters, and callers. Retired fields are refused rather than accepted as aliases. Per-host route selection remains: a managed host advertises its tool, while a local operator uses the CLI.

### Decision boundary

The four self-navigation rules and the rejection of prose-derived recovery are recorded in [the navigation ADR](../../adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md). The refusal recovery registry, producing contexts, typed actions and generated matrix are specified in [refusal-recovery.md](refusal-recovery.md). Operational risk tiers, gate metadata and the gate-registry checker are specified in [command-risk-tiers.md](command-risk-tiers.md). The broader zero-ceremony direction is recorded in the [implemented zero-ceremony intent kernel ADR](../../adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md); this spec describes only the delivered contract.

## Invariants

- CLI and MCP preserve one envelope contract; neither introduces a second navigation field.
- `next[]` is top-level only, derived from state-machine facts or the recovery registry, grammar-valid, and fixture-executable. Terminal reasons are reserved for outcomes with no state-derived local argv.
- Omitted navigation and empty navigation have different meanings; producers never emit an empty array.
- Unexpected no-code failures retain category, cause, commit state, retryability, and diagnostic identity.
- Typed domain refusals keep their established mappings.
- Holder rebind is identity-scoped replay and never bypasses ownership, suspension, CAS, or authorization checks; other writes make no general replay promise.
- Retired ceremony flags have no compatibility path.
- The error taxonomy remains a pure leaf with no transport or persistence dependency.

## Where it lives

| Concern | Location |
| --- | --- |
| Envelope and navigation types | `packages/commands/src/types.ts` |
| Envelope construction and validation | `packages/commands/src/envelope.ts` |
| Command catalogue | `packages/commands/src/definitions.ts` |
| Unexpected-failure classification | `packages/commands/src/admission.ts` |
| Failure taxonomy | `packages/engine/src/kernel/error-taxonomy.ts`, exported through `@mstar-harness/engine/kernel` |
| Commit-state vocabulary | `packages/engine/src/kernel/recovery-intent.ts` |
| Command admission and execution | `packages/commands/src/admission.ts` |
| Lazy family catalogue and loaders | `packages/commands/src/lazy.ts` |
| CLI/MCP projections | `packages/cli/src/command-adapter.ts`, `packages/cli/src/mcp/outcome.ts` |
| Plan/workflow navigation producers | `packages/commands/src/families/plan.ts`, `packages/commands/src/families/workflow.ts` |
| Plan/workflow execution half | `packages/commands/src/families/workflow.impl.ts` |
| Full-surface outcome inventory and gate | `packages/commands/src/navigation-coverage.ts`, called from `packages/commands/src/definitions.ts` |
| Refusal recovery registry and matrix | `packages/engine/src/kernel/refusal-recovery.ts`, `packages/commands/src/refusal-recovery.ts`, `scripts/generate-refusal-recovery-matrix.ts`, `scripts/lint-refusal-recovery.ts` |
| Operational risk gate registry | `packages/engine/src/kernel/gate-registry.ts`, `packages/commands/src/gate-registry.ts`, `scripts/lint-gate-registry.ts` |
| Grammar and fixture execution evidence | `scripts/lint-refusal-quality.ts`, `packages/commands/src/navigation-coverage.test.ts`, `packages/cli/src/discovery-walkthrough.test.ts` |

## Change obligations

- A changed status, envelope field, failure fact, or taxonomy export updates this page and every CLI/MCP producer or consumer in the same change.
- A changed replay condition updates the identity and ownership invariants here and the fixture tests that distinguish holder replay from forbidden writes.
- A changed navigation source or `next[]` shape updates this page, grammar validation, and executable recovery coverage in the same change.
- A new command adds its explicit `OUTCOME_CLASSIFICATION` row and fixture-proven `ok`/`refused` outcomes; the catalogue gate rejects an unclassified live command.
- Reintroducing a retired flag or `details.next` requires a new decision record and a clean migration, not a compatibility alias.

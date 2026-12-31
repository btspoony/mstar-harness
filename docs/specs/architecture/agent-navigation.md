# Architecture: agent navigation contracts

## Scope

This page describes the current agent-facing command envelope, failure facts, replay behavior, executable navigation, and ceremony-free run/planboard shape shared by CLI and MCP. It covers every live command in the catalogue: producer-owned `run.*`/`planboard.*`/`verify.*` navigation and the explicit outcome classification applied to every other family. Engine domain packaging and host tool profiles are outside this page.

## Current state

### Command envelope

`CommandEnvelope` is the shared contract projected by CLI and MCP. Its statuses are `ok`, `refused`, `usage`, and `error`.

Every status may carry top-level `next?: string[][]`. Each inner array is one complete argv command, ordered most-direct first. Commands are derived from engine state and resolved identity, never from refusal prose. An omitted `next` means no lawful argv step exists; an emitted array is non-empty and every argv is non-empty. `details.next` is not part of the contract.

Failures may carry top-level `category`, `cause`, `commitState`, `retryable`, and `diagnosticId`. These facts stay optional for unrelated producers. Every no-code unexpected handler failure receives all five and returns `status: "error"`; it is not reduced to a message-only `command.internal` result. A thrown value with a string `code` remains an expected domain refusal and keeps its existing status, details, recovery, and exit-code mapping.

The failure taxonomy is a pure engine leaf exported through the engine entry point. Commands consume it; it does not import commands, CLI, MCP, SQLite, or host modules. `CommandCommitState` is the command-side alias of the recovery commit-state union.

### Replay and next-step navigation

Idempotent replay is per operation: issue and milestone writes replay under the same operation id with the same request hash, and `mstar issue batch` returns the recorded batch receipt with `replayed: true` when re-run with the same manifest and operation id; a changed request under a recorded id refuses instead of replaying. Other writes retain their own idempotency and refusal contracts, and stale revision tokens still refuse.

For every live command, an `ok` or `refused` envelope carries executable top-level `next[]`, or a terminal rejection reason when no lawful argv step exists. Producer-owned navigation is preserved. A refused outcome without producer navigation derives `next[]` from its actual code and details through the shared recovery registry; when no recovery applies, the per-command classification publishes a terminal reason. A refusal caused by an already-held state names the continuation rather than another bind. Published recovery commands are checked against the live CLI grammar by `scripts/lint-refusal-recovery.ts` and `scripts/lint-gate-registry.ts`, and family tests assert envelope navigation shape; prose-only recovery is not sufficient evidence.

### Full-surface outcome classification

`OUTCOME_CLASSIFICATION` in `packages/commands/src/navigation-coverage.ts` is an explicit per-command inventory, validated at catalogue construction in `definitions.ts` so a missing or stale command id fails closed. Its `refused` cells are terminal reasons only: static refused argv defaults are rejected by the gate and refusals always derive argv from the recovery registry when available. Terminal reasons are `root-unresolved`, `caller-decides`, `usage-correction`, `external-action-required`, and `peer-owned-surface`. The wrapper fills only genuinely missing navigation, never overwrites a producer's `next[]`, and never invents ok argv.

### Run and ceremony shape

The execution families (`plan`, `workflow`, `session`, `iteration`, `sdd`, `persist`) and their coordinator-bind flags are retired with no aliases. Multi-track run state is addressed by `mstar run <verb> --run <id>` over `{RUNS_DIR}/<run-id>/`, the short-term board by top-level `mstar planboard <verb>`, and verification by `mstar verify <verb> --run <id>`. Retired fields and flags are refused rather than accepted as aliases. Per-host route selection remains: a managed host advertises its tool, while a local operator uses the CLI.

### Decision boundary

The four self-navigation rules and the rejection of prose-derived recovery are recorded in [the navigation ADR](../../adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md). The refusal recovery registry, producing contexts, typed actions and static coverage gates are specified in [refusal-recovery.md](refusal-recovery.md). Operational risk tiers, gate metadata and the gate-registry checker are specified in [command-risk-tiers.md](command-risk-tiers.md). The broader zero-ceremony direction is recorded in the [implemented zero-ceremony intent kernel ADR](../../adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md); this spec describes only the delivered contract.

## Invariants

- CLI and MCP preserve one envelope contract; neither introduces a second navigation field.
- `next[]` is top-level only, derived from state-machine facts or the recovery registry, with recovery-registry argv validated against the live CLI grammar. Terminal reasons are reserved for outcomes with no state-derived local argv.
- Omitted navigation and empty navigation have different meanings; producers never emit an empty array.
- Unexpected no-code failures retain category, cause, commit state, retryability, and diagnostic identity.
- Typed domain refusals keep their established mappings.
- Operation-id replay is scoped to the recorded request hash and never bypasses ownership, revision CAS, or authorization checks; other writes make no general replay promise.
- Retired execution commands and ceremony flags have no compatibility path.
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
| Run/planboard/verify navigation producers | `packages/commands/src/families/run.ts`, `packages/commands/src/families/planboard.ts`, `packages/commands/src/families/verify.ts`, `packages/commands/src/families/navigation.ts` |
| Full-surface outcome inventory and gate | `packages/commands/src/navigation-coverage.ts`, called from `packages/commands/src/definitions.ts` |
| Refusal recovery registry and static gates | `packages/engine/src/kernel/refusal-recovery.ts`, `packages/commands/src/refusal-recovery.ts`, `scripts/lint-refusal-recovery.ts` |
| Operational risk gate registry | `packages/engine/src/kernel/gate-registry.ts`, `packages/commands/src/gate-registry.ts`, `scripts/lint-gate-registry.ts` |
| Grammar and navigation envelope evidence | `scripts/lint-refusal-quality.ts`, `scripts/lint-gate-registry.ts`, `packages/commands/test/navigation-families.test.ts`, `packages/commands/test/navigation-family.test-support.ts`, `packages/commands/src/command-discovery.test.ts` |

## Change obligations

- A changed status, envelope field, failure fact, or taxonomy export updates this page and every CLI/MCP producer or consumer in the same change.
- A changed replay condition updates the identity and ownership invariants here and the fixture tests that distinguish holder replay from forbidden writes.
- A changed navigation source or `next[]` shape updates this page, grammar validation, and executable recovery coverage in the same change.
- A new command adds its explicit `OUTCOME_CLASSIFICATION` row and its explicit risk record in `gate-registry.ts`; the catalogue gates reject an unclassified live command.
- Reintroducing a retired flag or `details.next` requires a new decision record and a clean migration, not a compatibility alias.

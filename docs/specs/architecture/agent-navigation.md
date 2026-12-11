# Architecture: agent navigation contracts

## Scope

This page describes the current agent-facing command envelope, failure facts, replay behavior, executable navigation, and ceremony-free bind shape shared by CLI and MCP. It covers the fixed `plan.*` and `workflow.*` navigation surface. Engine domain packaging, host tool profiles, and skill loading are outside this page.

## Current state

### Command envelope

`CommandEnvelope` is the shared contract projected by CLI and MCP. Its statuses are `ok`, `refused`, `usage`, and `error`.

Every status may carry top-level `next?: string[][]`. Each inner array is one complete argv command, ordered most-direct first. Commands are derived from engine state and resolved identity, never from refusal prose. An omitted `next` means no lawful argv step exists; an emitted array is non-empty and every argv is non-empty. `details.next` is not part of the contract.

Failures may carry top-level `category`, `cause`, `commitState`, `retryable`, and `diagnosticId`. These facts stay optional for unrelated producers. Every no-code unexpected handler failure receives all five and returns `status: "error"`; it is not reduced to a message-only `command.internal` result. A thrown value with a string `code` remains an expected domain refusal and keeps its existing status, details, recovery, and exit-code mapping.

The failure taxonomy is a pure engine leaf exported through the engine entry point. Commands consume it; it does not import commands, CLI, MCP, SQLite, or host modules. `CommandCommitState` is the command-side alias of the recovery commit-state union.

### Replay and next-step navigation

For coordinator holder rebind, a target state already held by the calling identity returns `ok` with `replayed: true`, regardless of whether the host tool or CLI reached that state first. Replay proves that the identity already holds the target; it does not prove that this invocation acquired it. This promise is limited to holder rebind: other writes retain their existing idempotency and refusal contracts. Foreign holders, suspended rows, stale CAS tokens, and unauthorized effects still refuse.

For the fixed `plan.*` and `workflow.*` cohort, every `ok` and `refused` envelope carries executable top-level `next[]`, or a test records why no lawful argv step exists. A refusal caused by an already-held state names the continuation rather than another bind. Recovery commands are checked against the CLI grammar and executed against fixture stores; prose-only recovery is not sufficient evidence.

### Bind and ceremony flags

The active coordinator bind is `mstar workflow resume --workflow <id>`. The single-value `--execution` and `--coordinator` flags are removed from schemas, help, adapters, and callers. Retired fields are refused rather than accepted as aliases. Per-host route selection remains: a managed host advertises its tool, while a local operator uses the CLI.

### Decision boundary

The four self-navigation rules and the rejection of prose-derived recovery are recorded in [the navigation ADR](../../adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md). The broader zero-ceremony direction remains [proposed](../../adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md); this spec describes only the delivered contract.

## Invariants

- CLI and MCP preserve one envelope contract; neither introduces a second navigation field.
- `next[]` is top-level only, derived from state-machine facts, grammar-valid, and fixture-executable.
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
| Grammar and fixture execution evidence | `scripts/lint-refusal-quality.ts`, `packages/cli/src/discovery-walkthrough.test.ts` |

## Change obligations

- A changed status, envelope field, failure fact, or taxonomy export updates this page and every CLI/MCP producer or consumer in the same change.
- A changed replay condition updates the identity and ownership invariants here and the fixture tests that distinguish holder replay from forbidden writes.
- A changed navigation source or `next[]` shape updates this page, grammar validation, and executable recovery coverage in the same change.
- A new command family joining the fixed navigation cohort adds its `ok`/`refused` coverage and updates the scope stated here.
- Reintroducing a retired flag or `details.next` requires a new decision record and a clean migration, not a compatibility alias.

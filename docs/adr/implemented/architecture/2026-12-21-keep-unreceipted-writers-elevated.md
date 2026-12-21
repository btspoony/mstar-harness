# ADR: Keep unreceipted writers and service listeners in the destructive-or-privileged tier

Status: implemented — the command gate registry retains three operational-risk tiers, keeping every mutating command without a transactional operation receipt (and every mutating service listener) in `destructive-or-privileged` so CI continues to enforce recovery-join and executable test-selector proof.
Date: 2026-12-21
Scope: `packages/engine/src/kernel/gate-registry.ts`, `packages/commands/src/gate-registry.ts`, `scripts/lint-gate-registry.ts`, `docs/specs/architecture/command-risk-tiers.md`

## Problem

The command gate registry classifies every canonical command under three tiers in `OPERATION_RISKS`: `read`, `reversible-local-write`, and `destructive-or-privileged`. Because `reversible-local-write` requires an engine transaction receipt in `execution_operations` or `collaboration_operations`, every local file or directory writer — alongside the local `dashboard` HTTP listener — lands in `destructive-or-privileged`.

That grouping looks counter-intuitive by name: routine SDD artifact writers (`sdd.workspace`, `sdd.task-brief`, `sdd.review-package`, `sdd.checkpoint`, `sdd.resume`), verification-evidence writers (`verify.init`, `verify.packet`, `verify.record`, `verify.resolve-memo`), `audit.report`, `workflow.note`, `store.init`, `store.backup`, `harness.init`, and `dashboard` share the same tier string as external publishing and merge gates. Without an explicit decision record, future contributors keep proposing a fourth receipt-optional `local-file-write` tier or relaxing `GATE_RECEIPT_SURFACES` to accept `"filesystem"`.

Inspecting every consumer of `OPERATION_RISKS`, `GATE_RECORDS`, `riskForDefinition`, and `validateGateRegistry` establishes two facts:

1. **The tier is a catalogue-time classification and CI proof obligation, not a runtime gate.** No runtime authorization path, CLI/MCP prompt, or host plugin reads `riskForDefinition` or branches on `risk`. Engine guards, CAS checks, and transaction boundaries remain the sole runtime enforcement authority.
2. **Every command currently grouped in `FILE_WRITERS` enforces a concrete safety, containment, integrity, or service-exposure refusal already joined to `REFUSAL_RECOVERIES`.** Examples include blind-packet contamination (`verify.packet-contaminated`), artifact containment and symlink-escape refusal (`sdd.check-context.refused`), crash-recovery ledger protection (`resume.ambiguous-operation`, `resume.ledger-unreadable`), store initialization and backup integrity (`store.already-exists`, `collaboration.backup-incomplete`), untrusted ledger leaf refusal (`execution-ledgers.target-untrusted`), undeclared launch-directory refusal (`command.invalid-input`), and pre-bind service refusal (`dashboard.harness-unavailable`).

## Decision

Retain the three-tier vocabulary (`read`, `reversible-local-write`, `destructive-or-privileged`) and keep all unreceipted file/directory writers and mutating service listeners in `destructive-or-privileged`. Do not add a `local-file-write` tier and do not add `"filesystem"` (or any file/directory/stdout surface) to `GATE_RECEIPT_SURFACES`.

The three tiers keep three distinct, non-overlapping validator contracts as specified in [command risk tiers](../../../specs/architecture/command-risk-tiers.md):

- **`read`** — ceremony-free: no required `--expect`, no published execution token, and no `write` or `service` effect.
- **`reversible-local-write`** — names one engine transaction-receipt surface (`execution_operations` or `collaboration_operations`) proving the mutation commits once under one operation id and replays without a second audit row.
- **`destructive-or-privileged`** — covers irreversible, external, privileged, publishing, merging, unreceipted file-write, and mutating service-listener commands. Every record declares `owner`, `trigger`, `protectedRisk`, `recovery.registrationId` (joined to the [refusal recovery registry](../../../specs/architecture/refusal-recovery.md)), and `testSelector` (a bounded test callback asserting that recovery code literal).

`dashboard` stays in `destructive-or-privileged` on an independent basis: it declares `effects: ["service"]` (not a file write), binds a connection-scoped loopback listener, and exposes `POST /api/milestones` (`create`, `update`, `remove`, `assign` mutating the collaboration store with `operationId` and `expectedStoreRevision` CAS). Even if a future change separated pure local-file writers, `dashboard` would not qualify as one.

This record refines the risk-gate registry slice introduced in [zero-ceremony intent kernel](2026-12-06-zero-ceremony-intent-kernel.md) without superseding it.

## Alternatives considered

- **Add a receipt-optional `local-file-write` tier without elevated proof metadata.** Rejected because it drops the CI-enforced recovery-join and bounded test-selector proof from commands that enforce real containment, crash-recovery, and blind-packet integrity guards (`sdd.check-context.refused`, `resume.*`, `verify.packet-contaminated`), while removing zero runtime friction since no runtime path branches on `risk`.
- **Add a `local-file-write` tier that retains the same five proof fields and CI join.** Rejected because it duplicates `destructive-or-privileged` with identical validator and checker obligations — an alias tier that adds taxonomy and maintenance surface without changing any check or runtime behavior.
- **Accept `"filesystem"` (or file/directory/stdout) in `GATE_RECEIPT_SURFACES`.** Rejected because a file written or truncated by a handler is not a transactional operation receipt: it cannot prove single-commit idempotency or replay without overwriting audit evidence.
- **Move `dashboard` out of `destructive-or-privileged` alongside local-file writers.** Rejected because `dashboard` is a long-lived loopback HTTP service exposing a mutating collaboration route (`POST /api/milestones`) rather than a pure local-file writer.

## Consequences

- **Proof coverage stays intact.** All elevated commands — including unreceipted local writers and `dashboard` — remain subject to `scripts/lint-gate-registry.ts` verifying that `recovery.registrationId` is registered in `REFUSAL_RECOVERIES` and `testSelector` asserts that code literal in its bounded callback body.
- **No runtime friction cost.** Keeping the tier string unchanged imposes zero extra flags, tokens, prompts, or approvals on operators or agents.
- **Naming cost borne explicitly.** Readers inspecting `packages/commands/src/gate-registry.ts` encounter routine local writers alongside external publishing and merge commands under the `destructive-or-privileged` label. That cost is borne by documenting the exact contract in `docs/specs/architecture/command-risk-tiers.md` (where the tier explicitly includes unreceipted file-only writes and service listeners) and pointing here for the rationale.
- **Reconsider if** a runtime consumer begins gating execution, approval prompts, or host permissions directly on `riskForDefinition` (at which point a distinct runtime tier with distinct enforcement behavior would justify changing `OPERATION_RISKS`), or if a new unreceipted file writer has no refusal/guard contract meaningful enough to register in `REFUSAL_RECOVERIES`.

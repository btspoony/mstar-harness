---
module: execution receipts lifecycle (execution_operations retention)
date: 2026-11-09
last_updated: 2026-12-13
problem_type: architecture_pattern
category: architecture-patterns
severity: medium
tags:
  - receipts
  - idempotency
  - replay
  - retention
  - execution-store
---

# Execution receipts: retention anchors, per-verb replay expiry, and the epoch fallacy

**Kind**: Knowledge (design semantics) · **Status**: historical — the execution store (store.db and its deleted modules execution-store.ts, packages/engine/src/kernel/store-db.ts and execution-discard.ts) was retired in v7.0 (commit `84179561a`); the retention, slim-envelope and replay-anchor principles below are reusable design lessons, not a description of a live execution store · **Feeds**: anyone designing receipt retention, payload shape or replay anchors

## Context

Every accepted operation writes one `execution_operations` row, keyed `(epoch, operation_id)`
(packages/engine/src/kernel/store-db.ts). Until the retention anchors landed no writer deleted a row, so
receipts lived for the life of the store. store_meta.authority_epoch has exactly one advance:
`initializeExecutionAuthority` bumps it in place when a fresh, empty execution domain is activated,
and beside that bump it deletes rows below the new epoch and older-epoch composite reservations
(execution-store.ts). Ordinary operation never advances it.

Per-row payload varies by verb class: the graph-sized verbs (creation, close, reopen, terminal
adoption, plan-row reconciliation) persist a slim envelope, plan verbs persist one plan view, the
terminal delivery repair persists the whole rewritten snapshot, and bind, recovery and discard
receipts persist their own facts.

## Guidance

### Retention anchors

Pruning happens at the lifecycle step that owns it — never on a schedule, and never to make room.

1. **Terminal close** — inside `mutateExecutionWorkflow`'s transaction, after the close receipt write
   and only when the transition lost the workflow's ACTIVE registry membership
   (applied.membershipLost), `pruneWorkflowOperationReceipts(tx, workflowId, keepOperationId)`
   deletes every other receipt of that workflow (execution-workflow.ts). The retained receipt is the
   durable replay anchor: an exactly identical request replays its recorded receipt instead of meeting
   a refusal.
2. **Terminal adoption** — the same helper with its own receipt kept, immediately after
   `adoptTerminalWorkflow` writes it (execution-store.ts).
3. **Terminal delivery repair** — `repairTerminalDeliveryEvidence` fills the absent
   delivery.compound (and an optional `merge`) on a `completed`, unregistered `development` plan
   when the delivery block is the whole promotion gap. It writes a **full** receipt — the rewritten
   snapshot is what an identical retry replays — and **prunes nothing**: the close receipt and
   anything earlier stay beside it, so a repaired terminal lifecycle holds more than one receipt.
   `workflow.evidence --reason` refuses any other gap (`unrepairable`, `already-recorded`) without
   writing.
4. **Discard** — `discardExecutionWorkflow` deletes the workflow's execution rows and prunes the
   workflow-scoped receipts to its own (execution-discard.ts). It is admitted on a terminal header
   with no `execution_registry` residue and no prepared collaboration intent naming it
   (`workflow.discard-not-terminal` / `workflow.discard-composite-open`). The promotion check applies
   to `completed` only and reads just the minimum stored facts the close already wrote — never the Git
   merge proof, and never the other rows the delete takes:
   - **plan header, `delivery_kind: development`** — the delivery branch anchor, branch.target and a
     stored delivery.compound are present; the optional delivery.merge member is not demanded and
     no Git proof is re-run. Rows need only status `Done`.
   - **plan header, delivery_kind: verification/report-only** — a non-empty recorded
     `completion_policy`; every row is `Done` with a stored `completion` record carrying `qc` and
     `acceptance`.
   - **plan header, any other or absent kind** — the kind itself is the missing fact: the close
     tolerated an undeclared legacy terminal header, discard will not delete an undeclared lifecycle.
   - **iteration header** — no `delivery_kind` and no delivery fact are required; every plan row is
     `Done` with the same `qc`/`acceptance` completion record.
   - **`failed`/`stopped`** — no promotion evidence at all: only the terminal status, no registry
     residue and no prepared composite are required.

   These checks are the stored minimum, not a preservation guarantee. A successful discard proves
   those facts were present, not that every deleted byte was independently proven promoted: the
   inputs, sessions, integration leases and pruned receipts go without a promotion fact of their own.
   Discarding an abandoned workflow likewise takes the only local record of what it attempted with it
   — Git documents and the collaboration lane are the whole surviving evidence, because this build has
   no execution backup, export or history. The discard receipt itself is a small facts envelope (what
   it deleted), not a graph copy. An identical retry replays it; any other operation id for that
   workflow meets `workflow.discard-unknown`.
5. **Activation purge** — the `initializeExecutionAuthority` bump deletes `epoch < current` receipts.
   It runs on an execution domain it has just proven empty (`assertExecutionDomainEmpty`), so it
   removes nothing today; it is kept as the invariant that an epoch advance never leaves stale
   addresses behind.

**Retention rule**: while a workflow is RUNNING every receipt it writes is kept — no time window and
no count cap — so its own row count is linear in its own accepted operation count. A count cap
(`RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT`, `execution.receipt-retention-exhausted`) briefly existed
and was retired: a fixed bound turns ordinary work volume into a dead end because close/adopt is
unavailable to an unfinished lifecycle. Do not reintroduce a running-workflow receipt cap.

After the lifecycle ends the anchors decide: a close and an adoption prune to their own receipt, a
terminal delivery repair adds one without pruning, and a discard prunes the workflow's whole set to
its own. Nothing deletes that surviving receipt afterwards — the workflow is gone, so no routine
operation addresses it again — so each discarded workflow leaves one receipt in the store until the
store itself is replaced (a fresh execution store; activation of an empty domain purges prior
epochs). There is no fixed store-wide bound: the table grows with the number of discarded workflows,
and the slim envelope only keeps each row's size constant.

### Plan-row reconciliation: an independent atomic append, replayed before proof

`plan-rows` appends the reviewed plan rows an iteration's registered compass gained. It is its own
transaction — never part of the phase transition — and writes through the same helper registration
uses: one `execution_plans` row plus its sealed `execution_inputs` pin per row, in request order,
appended past the highest recorded ordinal, with one header revision advance and one slim receipt.
Any refusal (an id the compass does not declare, a missing or inadmissible document, a duplicate id,
a target an ACTIVE `plan` workflow already owns) throws before the first insert, so the batch is
all-or-nothing.

- **Registration is not completion.** An appended row starts `Todo`; the row and its frozen input
  pin are exactly what creation would have sealed. Reconciliation never infers `Done` from the
  compass — that still needs the plan verb evidence — and writes no `qc`/`acceptance` record.
- **Receipt-first replay is the engine verb's guarantee.** `plan-rows` joins `compass-ref`, a close
  delta and `delivery-snapshot` on the before-proof replay route: an identical operation id is answered
  from its receipt before any compass or plan document is read, so the replay survives those documents
  being deleted. The command route splits on intent: an exact retry carrying the committed
  `--operation` can still be answered by `replayedRegistration` from the retained registration intent —
  a missing compass or a missing declared plan document replays the recorded registration instead of
  refusing. As soon as the command must re-derive or advance the intent — no operation id, newly added
  rows, or a readable document whose facts changed — the compass and the plan documents must be present.
  A changed row set under the same operation id fails the request hash
  (`execution.operation-conflict`); a different operation id re-enters admission and refuses
  `coordination.invalid-input` with details.existing_plan_ids when a row is already carried (the
  command diffs first, so its ordinary retry appends nothing).
- **Two transactions, one safe crash window.** Append and phase transition commit separately: a crash
  between them leaves the appended `Todo` rows registered and the phase untouched, and a retry
  converges. A blocked gate after a successful append keeps the rows and discloses `rowsAdded`; no
  path rolls a committed append back.
- **Compass pin.** The proof pins the registered compass ref and the commit-boundary revalidation
  refuses if that pointer moved, so rows are admitted only under the compass they were proven against.

Retention: the append prunes nothing — its receipt coexists with the registration and any earlier
receipts until a terminal anchor reduces the workflow's set.

### Replay expiry is per-verb, never a global refusal

With the row absent, `readCommittedOperation` / `readOperationReplay` return `null`, so a same-id
retry is processed as a first attempt. `execution.operation-conflict` fires only when the row exists
with a different `request_hash`. Post-prune outcomes by verb class (each safe, each with a cause and
a recovery):

| Verb class | First outcome after prune |
|---|---|
| Workflow lifecycle ops | registry witness `coordination.workflow-not-found` / terminal-amendment refusal |
| Terminal close | the same registry-witness refusal (read back = header + `mstar status snapshot`) |
| Terminal adoption | explicit stale CAS → `execution.header-revision-conflict`; omitted/current revision → `execution.adoption-refused` read-back |
| Terminal discard | an identical retry replays its receipt; a different operation id → `workflow.discard-unknown` |
| Terminal delivery repair | its full receipt replays under the same operation id; another id re-enters the repair admission (`already-recorded` / `unrepairable`) |
| Plan verbs | `coordination.workflow-not-running`; a Done row's `complete` → `requireCompletableStatus`; RUNNING workflows are never pruned, so receipt-first replay always answers |
| Plan rows (reconciliation) | the engine verb replays an identical operation id from its receipt before any compass/document read, even after they are deleted; `mstar iteration run` still answers an exact committed-`--operation` retry from the retained registration intent when a compass or row document is gone, but re-deriving or advancing the intent needs them present; changed rows under that id → `execution.operation-conflict`; another id whose rows are already carried → `coordination.invalid-input` (`existing_plan_ids`) |
| Bind / recovery / session | terminal or unregistered refusals; the recovery chain reads only current-epoch live bindings |
| Registration | original root token → `execution.stale-token` first; same id with a different reviewed intent → `execution.operation-conflict`; current token → `execution.not-empty` (create-only identity) |

### Consumer constraints (the walls any retention or payload change must preserve)

1. **Coordinator recovery chain** — `hasCoordinatorRecoveryChain` reads receipts by the `committed_at`
   of live bindings.
2. **Idempotent replay of the terminal mutation** — close, adoption, terminal delivery repair and
   discard each answer an exact retry from their kept receipt, and the external proof behind a plan
   `complete` stays expensive to repeat.
3. **Terminal read-back is header state** — a close or adoption refusal is decided from the header,
   never from receipt presence.

Execution state has no backup, export or restore surface, so there is no restore-inventory consumer: a
receipt gap is observable only through these three. Do not add an execution image to make one.

### Payload slimming

The graph-sized class persists a slim envelope instead of the full root graph:

```json
{ "slim": true, "token": "<commit-era root token>", "storeId": "<store>", "epoch": 3, "operationRecovery": { "…only when the verb persists one" } }
```

- **One writer, one reader.** `writeOperationReceipt(..., { slim: true })` is the only slim
  persistence path; `readCommittedReceipt` branches on the marker — a slim row replays
  `readExecutionStateGraph(tx)`, the live data+token pair minted by the same transaction read, while a
  fat row replays its stored bytes. Mixed forms coexist permanently: rows keep their write-time form,
  with no rewrite job, dual write or read-time normalization.
- **Token coherence.** Replay was never CAS re-evaluation; the recorded token survives only as the
  address/epoch witness behind the `store.corrupt` validations. The served data+token pair is the live
  one — serving a commit-era token beside live data would hand the caller a stale `--expect`.
- **What stays full, and why.** Plan-verb receipts (bounded by the plan's own row; the
  never-re-derived wall protects expensive external proofs on retry), bind/recovery receipts
  (`hasCoordinatorRecoveryChain` parses the stored bytes as evidence), the discard receipt (its own
  facts) and the terminal delivery repair (the rewritten snapshot an identical retry must replay
  exactly) do not slim.
- **Plan-row reconciliation slims.** The appended rows are store data (`execution_plans`), so the
  receipt replays the live graph like any other graph-sized verb: one slim row per append, never a
  second copy of the row set.
- **Forward-only.** `result_json` records the form it was written in. A reader that does not
  understand the marker refuses `store.corrupt` rather than serving an empty state; the active-only
  schema additionally refuses older builds as `store.schema-unsupported`, so no admitted reader
  predates the envelope.
- **Bound.** A slim row is a small constant, so the active peak no longer scales with the root graph,
  and a running workflow's count stays linear in its own operation count. Nothing here bounds the
  store-wide total: each discarded workflow keeps one receipt until the store is replaced (see the
  retention rule).

## Why This Matters

Retention is the difference between an idempotent lifecycle and an accidental one-shot: the receipt a
caller needs is exactly the one a careless prune deletes. The per-verb table turns each expiry into a
designed refusal with a recovery, and the slim envelope keeps the peak row size from scaling with the
root graph. Both mistakes look healthy on the happy path and surface only on retry after a crash.

## When to Apply

- Changing receipt retention, pruning, epoch handling or replay anchors.
- Adding a verb that writes `execution_operations`, especially a terminal mutation.
- Changing the receipt payload shape or adding a graph-sized verb.

## Examples

A terminal discard leaves exactly one receipt behind for a deleted workflow:

```ts
// inside the discard transaction (packages/engine/src/domains/workflow/execution-discard.ts)
writeOperationReceipt(tx, { operationId, requestHash, workflowId, planId: null, receipt, now });
pruneWorkflowOperationReceipts(tx, workflowId, operationId);
```

Re-running the same discard operation id replays that receipt; a new operation id meets
`workflow.discard-unknown`.

## Fallacies this page retired (do not re-derive them)

- "A fixed running-workflow receipt count bounds growth safely" — tried and reverted (#661); it
  dead-ends an unfinished lifecycle, and every retained receipt is a replay anchor.
- "Epoch bump purges receipts" — only activation's in-place bump touches the table, on an empty
  domain; no other path advances the epoch.
- "Pruned retries degrade to `execution.operation-conflict`" — no; they become first attempts and
  each verb's own admission handles them.
- "A restore or import can re-arm replay" — there is no execution restore, export or import; a
  receipt is current-epoch scoped and a discarded workflow id is gone.
- "Close/adopt pruning bounds the receipt table" — it reduces one workflow to one receipt at a time;
  a terminal repair then adds one without pruning, and each discarded workflow keeps its receipt for
  the life of the store, so nothing bounds the store-wide total.
- "A terminal lifecycle keeps exactly one receipt" — false once a terminal delivery repair has run:
  the repair writes its own receipt and prunes nothing; a discard is what reduces the set to one.
- "A reconciled compass row is completion evidence" — the append registers `Todo` work and seals its
  input; `Done` still comes only from the plan verb evidence.
- "Receipt-first replay needs its evidence documents" — the engine's before-proof verbs answer an
  identical retry before any document read, so a deleted compass or plan does not resurrect the proof.
  A command wrapper re-derives the intent from documents and needs them then; `mstar iteration run`
  still replays an exact committed-`--operation` retry from the retained registration intent when the
  compass or a row document is gone.

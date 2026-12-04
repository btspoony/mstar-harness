---
module: engine composite boundary (execution intent reservation, collaboration effect, execution finalization)
date: 2026-09-21
last_updated: 2026-12-04
problem_type: architecture_pattern
category: architecture-patterns
severity: high
plan_id: <plan-id>
applies_when:
  - "a verb must write to the execution authority and the collaboration authority under one operation id"
  - "a composite effect committed in collaboration but its execution finalization was withheld"
  - "a receipt or token must witness the revision one lane's transaction actually produced"
tags:
  - transactions
  - revision-arithmetic
  - composed-writes
  - authority
  - replay
---

# A composed execution/collaboration write runs in phases — reserve, apply once, finalize separately

## Context

The execution authority and the collaboration authority are separate stores with separate transactions, so a verb that changes both — `mstar plan issue-add` / `mstar plan issue-close` installing a residual as issue rows — **cannot** be one atomic transaction spanning the two. It runs as a composite under one operation id. The reservation and the execution finalization are the same in every mode; the middle phase depends on whether the collaboration lane is a local store or a provider. The local transaction shape below is the **local/mirror** mode; provider-authoritative collaboration has its own section.

1. **Reserve (execution, own transaction).** The verb checks authority state, plan-row freshness and any sealed Git input pin, freezes the converted payload, and inserts the intent into `execution_collaboration_intents` with phase `prepared` and the execution revision it reserved at (`reserveCompositeIntent`). A pending composite blocks other composites on the same plan and withholds a terminal transition of the workflow (`collaboration.operation-partial`, named pending operation id and its own resume recovery).
2. **Apply (collaboration, own transaction) — local or mirror lane.** `runCollaborationComposite` opens one collaboration write transaction and applies the effect exactly once, keyed by `(execution store id, epoch, operation id)`. The receipt — collaboration revision, request hash, facts — is stored in `collaboration_operations` under `key_space = 'composite'` in the same transaction. A deterministic business refusal is recorded durably as a decline and the reservation is settled as `declined`; a non-deterministic failure retains the `prepared` reservation for a resume.
3. **Finalize (execution, a second transaction).** `finalizeComposite` re-reads the intent in a new execution transaction: it refuses a `declined` row, replays the stored receipt when the row is `confirmed`, asserts the intent still matches the generation it reserved, and only then commits the execution delta and stores the result on the intent row.

The phases are not atomic with each other, and the order matters: **collaboration commits before execution finalization**. The finalization can therefore be withheld after the collaboration effect is durable — `finalizeResidualComposite` raises `collaboration.operation-partial` (phase `collaboration-confirmed`, naming the committed collaboration revision) rather than pretending the operation failed whole.

## Remote mode (provider-authoritative collaboration)

When the collaboration lane is a provider, `runCollaborationComposite` delegates to `runRemoteComposite`. The execution reservation, the execution finalization and the operation-id replay identity are unchanged; the collaboration half is **not** a local transaction and the local shape above must not be read onto it:

- **Provider intents are frozen, then independently confirmed.** `effects.remote` freezes one intent per provider component (`remote.operation-conflict` when an intent already exists under this id — that attempt proves no pre-freeze failure); each component is then confirmed through dispatch, receipt and confirmation. There is no single local effect commit, and a composite with no admitted remote rewrite refuses the outer `collaboration.operation-partial` with `cause_code: remote.effect-pending` (its collaboration half is a local lane artifact) instead of falling back to a local apply.
- **Components may remain pending.** A frozen but unconfirmed intent raises the outer `collaboration.operation-partial` refusal (phase `prepared`), whose `cause_code` is `remote.effect-pending` — the pending state is the cause code inside that refusal, not a separately thrown error. The refusal names the confirmed components as `provider:<id>`, carries the frozen ids in `frozen_components`, and reports a confirmed component whose receipt is unreadable as `cause_code: collaboration.unreadable`, because state alone is not a receipt.
- **Recovery is state-specific, and replay comes last.** Inspect the frozen intent (`mstar store collaboration remote outbox-show --harness <abs> --operation <id>`), drive the pending provider operation through the supported remote lane, then record the result with `mstar store collaboration remote outbox-receipt --harness <abs> --input <file|->`: `outbox-dispatch` for a frozen, unsent intent; `outbox-reconcile` when the send is uncertain; a verified observation (`mstar store collaboration remote observe --harness <abs> --input <file|->`) when the component is confirmed but this checkout cannot read its receipt; a reviewed replacement (`outbox-resolve`) when the intent is conflicted. Only after the provider component confirms, reissue the original verb with the SAME `--operation` id to finalize the execution side.
- **Never resend an already confirmed or uncertain effect.** Reuse the frozen intent and its operation id: the confirmed effect is never re-applied, no second issue is allocated, and reissuing before the provider component confirms reproduces the same partial refusal rather than advancing anything.
- **No local collaboration revision advance is implied.** The remote receipt records `collaborationRevision: 0` and the provider facts (per-component operation id, request hash, issue/record identity, result, event). Finalization still runs in its own execution transaction and may be withheld with the verified provider components already durable (`collaboration.operation-partial`, phase `collaboration-confirmed`, recovery = same operation id, only the execution acknowledgement commits).

## Recovery and replay

- **Replay is keyed by the operation id plus the request hash.** Reissuing the same verb with the same `--operation` id and payload replays the recorded effect — it is never re-applied, no second issue is allocated — and only the missing execution delta is committed. A different operation id is not a recovery; it is a second operation.
- **The same id with a different request hash is a conflict, not a replay.** `applyCollaborationEffect` refuses an existing receipt whose request hash differs (conflicting intent), and `assertSameIntent`/`assertIntentGeneration` guard the finalization the same way.
- **A recorded decline is terminal for the id.** The refusal replays from the decline row; only the reservation settlement is committed on a reissue.
- **An unsettled settlement is not success and not failure.** If the decline could not be written back to execution (`unsettledDeclineRefusal`) or the collaboration effect row could not be marked acknowledged, the operation reports the outstanding fact and stays replayable; it must never report a terminal outcome it did not commit.

## Revisions, and what a receipt may claim

- **In local/mirror mode, each lane advances its own revision once per accepted transaction.** The collaboration effect transaction calls `advanceCollaborationRevision` once and passes `ComposedTransactionRevision { entryStoreRevision, committedStoreRevision }` as an optional parameter into `captureIssueOn`, `linkIssueOn` and `closeIssueOn`, which join that advance instead of bumping the collaborative counter per helper; public verbs keep their own single bump. This is a per-lane composition, not one shared revision across the two authorities, and remote mode implies no local collaboration advance at all.
- **Prefer the optional parameter over a field on the authorization struct** — a field on the object public calls also construct would let a crafted public call suppress its own advance.
- **Read back the revision the transaction actually produced** when a receipt or token needs it. `applyCollaborationEffect` reads `collaboration_meta.revision` after the effect, not a pre-apply snapshot; `readExecutionStateGraph` re-reads `execution_meta` inside the transaction that performed the transition (a terminal close advances the root revision through `recordRootMembershipLoss` after the snapshot taken at `BEGIN`). A receipt reporting a pre-advance revision is not a witness of the committed change.
- **Assert deltas, not values.** The regression that catches this class is the increment for one accepted transaction (`after − before === 1`), zero for an exact replay, and a token-difference assertion (`returned.token !== pre_token`) plus rejection of the pre-token afterwards; value assertions pin whatever the implementation happened to produce.

## When to Apply

Any verb that must write both authorities under one operation id; any change to the reserve/apply/finalize phases, to the remote intent/confirmation contract, or to their refusals and recovery text; any receipt or token that is supposed to witness a lane's committed revision.

## Examples

- **Residual composition (local or mirror lane).** The `residual-add` operation reserves its intent inside the execution transaction, then its collaboration `apply` computes `entryStoreRevisionOf(handle.db)` and one `advanceCollaborationRevision(handle)` before the loop and passes the same handle into `captureIssueOn` for every residual entry. The execution finalization happens in a later transaction and may be withheld with the effect already committed.
- **Residual composition (provider lane).** The same reservation and later finalization run, while the collaboration half freezes provider intents and confirms each component on its own; an unconfirmed component raises the `collaboration.operation-partial` refusal with `cause_code: remote.effect-pending`, and recovery drives the frozen intent through the remote outbox before the same operation id is reissued; the receipt carries `collaborationRevision: 0`.
- **Terminal close-out receipt.** `readExecutionStateGraph` reads `execution_meta` from the transaction that performed the transition, so the receipt carries the committed root revision and its timestamp — the token the caller stores back as CAS.

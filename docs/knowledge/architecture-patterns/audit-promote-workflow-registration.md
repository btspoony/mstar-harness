---
module: harness engine + cli
date: 2026-08-22
last_updated: 2026-12-04
problem_type: architecture_pattern
category: architecture-patterns
severity: medium
plan_id: <plan-id>
tags:
  - audit
  - promote
  - workflow-registration
  - snapshot-before-register
  - active-authority
  - remote-mode
  - execution-registration
applies_when:
  - "promoting audit plan candidates into the ACTIVE execution lifecycle"
  - "adding or changing an engine workflow or iteration registration path"
---

# Audit candidates to workflow registration: snapshot-before-register in one execution transaction

## Context

`mstar-audit` emits advisory plan candidates under `{PLAN_DIR}/audit-<date>/`; audit itself never
registers anything. The gap is turning selected candidates into an ACTIVE `type: plan` lifecycle.
`mstar audit` exposes only `scaffold` and `secret-scan`: the earlier `audit promote` verb and its
`promoteAuditPlans` producer are deleted. Selected candidates now register through the general verb
`mstar workflow register` (`commitExecutionRegistration` in
`packages/engine/src/execution-registration.ts`), the same route every plan or iteration uses.

## Guidance

### Registration is one execution transaction, in every mode

`commitExecutionRegistration` opens one ACTIVE `store.db` transaction and commits the workflow or
iteration rows, the plan rows, the sealed registration input (`input_json` / `input_hash`) and the
receipt together. Outcomes are `applied` or `execution.operation-conflict` (the same operation id for a
different reviewed intent); nothing is published on refusal. There is no registration composite, no
reservation ledger, no split journal and no prior-release resume, in `local`, `mirror` or `remote`.
Registration opens no collaboration lane, writes no provider intent and consults no provider access.
Document inputs are not registered: prepare freezes them later as a `GitInputPin` in
`execution_inputs.input_pin_json`, and registration alone leaves that pin null.

### Snapshot-before-register

The composer derives the snapshot in memory — `planWorkflowSnapshot` or
`iterationWorkflowSnapshot` (`packages/engine/src/workflow.ts`) — before any row is published. A valid
snapshot must exist before root visibility; otherwise registration is refused with no side effect. The
two lifecycle kinds are one producer parameterized by kind, not two sibling producers. No file snapshot
is written.

### Derived rows, never accepted

- **Row `metadata` is derived.** `iterationWorkflowSnapshot` fills `iteration_refs` from `compassRef`, and every row is written `Todo` — registration never authorizes execution. There is no integration-branch anchor in that metadata: an iteration registers `branch.base` / `branch.target` only, and its serial integration point is `delivery.head_ref`, which advances through plan completion rather than registration.
- **`compass_ref` is normalized to the canonical existing pointer** (`normalizeIterationCompassRef`);
  a pointer naming no file, or one resolving outside the root, refuses before any row is published.
- **Out of scope.** Delivery kind, execution policy, coordination/leases and worktree evidence keep
  their own authorized seams (coordinator bind, reviewed Prepare amendment, lifecycle verbs); a
  registration producer does not invent them.

### Replay identity

Replay identity is the caller's own committed spelling, not the normalized pointer. Plan-row pointers
are canonical for hashing, while the compass keeps the caller's spelling, so a committed registration
still replays when the alias later dangles (I-000868, PR #578). Replaying the same operation id with
the same reviewed intent returns the recorded receipt instead of writing again.

### Legacy rows are settled or released, never resumed

A registration journal row an earlier release left `prepared` or `execution-written` is not resumable
here: the current build has no catalog verb, and the release that wrote the row settles it with its own
catalog recovery verbs, both retaining the source
bytes. A `prepared`
`execution-register` or `execution-import` composite is a live reservation: `store upgrade` refuses
`store.upgrade-composite-open` until each is released with `mstar store composite-abandon` under one
held collaboration lane, which reads its effects and never abandons a confirmed one. Terminal legacy
rows are archived verbatim by the migration. These are cleanup paths for evidence an earlier release
wrote; no new registration creates or resumes them.

## Why This Matters

- Audit candidates reach the normal SDD / QC / PM Acceptance lifecycle without anyone hand-writing a
  snapshot and calling a file-era register verb.
- One transaction leaves no half state: a failure rolls back whole, and a retry either replays the
  recorded receipt or reports a deterministic conflict.
- Remote execution bookkeeping no longer waits on a provider round trip. Registering a workflow is
  development state, so `remote` behaves like every other mode for this verb.
- Derived rows and snapshot-first ordering remove field drift and ordering bugs from a producer that
  several lifecycle kinds share.

## When to Apply

- Any request to turn audit, candidate or backlog plans into an execution workflow → use
  `mstar workflow register`; audit output stays advisory and never registers itself.
- Adding or changing an engine workflow/iteration registration branch → reuse snapshot-before-register,
  one ACTIVE transaction, derived row metadata and a replay identity that keeps the caller's
  committed spelling.

## Examples

```text
mstar workflow register --plan-id 20261202-example --plan-title "Example Plan" \
  --plan-file .mstar/plans/20261202-example.md --delivery-kind development
```

The command derives the snapshot and publishes the workflow rows, plan rows, sealed registration input
and receipt in one transaction. Re-running the same operation id with the same reviewed intent replays
the recorded receipt; a different intent under that id refuses `execution.operation-conflict`.

## Related

- `docs/specs/architecture/store-authority.md` — the execution store, its rows and the `GitInputPin`.
- `docs/specs/architecture/collaboration-authority.md` — the collaboration lane, its composites and
  the remote outbox.
- `docs/specs/architecture/document-corpus.md` — Git document discovery and the input pin.
- `packages/engine/src/workflow.ts` (`planWorkflowSnapshot`, `iterationWorkflowSnapshot`,
  `normalizeIterationCompassRef`); `packages/engine/src/execution-registration.ts`
  (`commitExecutionRegistration`); CLI verb `mstar workflow register`.

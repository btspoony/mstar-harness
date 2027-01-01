---
module: host write gate evaluator and host adapters
date: 2026-12-10
last_updated: 2027-01-02
problem_type: architecture_pattern
category: architecture-patterns
severity: high
plan_id: <plan-id>
applies_when:
  - "an evaluator returns a structured decision/verdict and a caller also tries to compute that verdict"
  - "a caller holds input facts the evaluator needs to decide the post-state"
  - "multiple host adapters must enforce one decision without re-implementing policy"
tags:
  - verdict-ownership
  - write-gate
  - caller-facts
  - single-source-of-truth
  - host-adapters
related_components:
  - packages/engine/src/domains/run/host-write-gate.ts
  - packages/engine/src/domains/run/host-gate-paths.ts
  - packages/opencode-v2/src/gates/write.ts
  - packages/dsh/src/gates/status.ts
  - packages/omp/src/hooks/pre/mstar-gates.ts
  - hooks/src/mstar-write-gate.ts
sync_commit: 59ab78835253899bf08e9f39e2fafe98e62678af
affected_paths:
  - packages/engine/src/domains/run/host-write-gate.ts
  - packages/engine/src/domains/run/host-gate-paths.ts
  - packages/engine/src/domains/run/gates.ts
  - packages/engine/src/domains/run/harness-status.ts
  - packages/opencode-v2/src/gates/write.ts
  - packages/dsh/src/gates/status.ts
  - packages/omp/src/hooks/pre/mstar-gates.ts
  - hooks/src/mstar-write-gate.ts
---

# One evaluator owns the verdict; callers supply facts and map the refusal envelope

## Context

An earlier version of this note anchored on a workflow phase-gate evaluator (`evaluatePhaseGate` and an `iteration gate` command) that was retired with the execution store. The principle it documented survived unchanged and has a clean live anchor in the host write gate.

`evaluateHostWriteGate` in `packages/engine/src/domains/run/host-write-gate.ts` decides whether a host write/edit request is allowed. It returns one discriminated union, `HostWriteGateDecision`: either blocked (with `code`, `message`, `violations`, `logs`) or not blocked (with `logs`). Multiple host adapters call it — OpenCode (`packages/opencode-v2/src/gates/write.ts`), dsh (`packages/dsh/src/gates/status.ts` and `packages/dsh/src/gates/adapter.ts`), omp (`packages/omp/src/hooks/pre/mstar-gates.ts`), and the PreToolUse hook (`hooks/src/mstar-write-gate.ts`) — and each maps the single decision onto its own refusal transport.

## Guidance

### The evaluator owns policy and verdict; the caller owns raw facts and presentation

The caller hands the evaluator the facts of the write request (`tool`, `targets` with path and optional content, `edit` with `oldString` / `newString` / `replaceAll`, optional `harnessDir`) and reads the decision back unchanged:

```ts
// caller (shape illustrated from packages/opencode-v2/src/gates/write.ts)
const decision = await api.evaluateHostWriteGate({
  tool: event.tool,
  targets: [{ path: requested, content: input.content }],
  edit: event.tool === "edit"
    ? { oldString: input.oldString, newString: input.newString, replaceAll: input.replaceAll }
    : undefined,
});
for (const log of decision.logs) {
  logger(log.level, log.message);
}
if (decision.blocked) throw refusalFor(decision); // maps decision.code/message to Tool.Error; never recomputes blocked
```

Inside the evaluator, three seams keep all policy in one place:

- **Post-state synthesis belongs to the evaluator, not each host.** For an `edit` without precomputed post-edit `content`, `provisionalEdit` applies the edit to the current file bytes inside `evaluateHostWriteGate`, so every host validates the same post-edit document instead of re-implementing string replacement (and getting `replaceAll` wrong differently). If synthesis throws, the evaluator emits a `warn` log and validates pre-edit disk state — an explicit, logged degradation rather than silent divergence.
- **Enforcement mode is applied once, inside the evaluator.** Document findings from `validateStatusWriteDoc` are passed through `applyEnforcement` with `resolveRepoEnforcement(validationTarget.harnessDir)`. Only the evaluator inspects result.hardBlocked to call `block(...)`; soft-mode findings become `logs` entries on a `blocked: false` decision. A caller that tried to recompute blocking from violations.length would wrongly block soft-mode writes.
- **Refusal presentation is the caller's job — selection over the verdict, not recomputation of it.** OpenCode's `refusalFor` maps known decision codes (`STORE_DIRECT_WRITE_CODE`, `write.symlink-resolution-refused`, or the general case) to Tool.Error instances whose message embeds decision.code and recovery instructions. It never flips a `blocked: true` into an allow or a `blocked: false` into an error. Similarly, `writeBefore` wraps unexpected thrown exceptions (not domain refusals) into `write.gate-failed` — failing closed on infrastructure failure without inventing a second policy verdict. Recovery prose is presentation too: current store-recovery messages name `mstar store upgrade --operator <name>`, while snapshot coordination paths use the legacy `workflows/` layout.

### Why caller-side recomputation fails even when the rule looks obvious

- **Soft/hard enforcement is invisible in raw violations.** Two callers that both inspect `violations` can disagree the moment one forgets `applyEnforcement` or `resolveRepoEnforcement`.
- **Path canonicalization and symlink hops are easy to approximate badly.** `landedPathOf` follows dangling symlinks, bounds hops at `MAX_SYMLINK_HOPS` and throws `SymlinkResolutionError`; `evaluateHostWriteGate` catches exactly that error to emit `write.symlink-resolution-refused` and lets unexpected I/O errors propagate. A host that pre-classified only the lexical path would miss the landed target — which the evaluator explicitly checks alongside the requested path.
- **Fixing one adapter leaves the others wrong.** A rule patched in `packages/opencode-v2/src/gates/write.ts` does nothing for dsh, omp or the PreToolUse hook. Moving the fact into `HostWriteGateInput` (as `edit` and `harnessDir` already are) fixes every caller at once without moving host-specific presentation into the engine.

### Pin the contract with a green precondition and single-blocker assertions

Test the evaluator directly with a minimal target set, assert the pass precondition first, then change exactly one input fact and assert the published decision code (not object identity):

- Store authority: a clean temp file is `{ blocked: false }`; a target named `store.db` at a harness root or collaboration.db refuses with `STORE_DIRECT_WRITE_CODE` (`store.direct-write-refused`). See `packages/engine/src/domains/run/host-write-gate.test.ts`.
- Case and landed-path parity: case variants such as Store.db and symlinked targets refuse with the same code (covered alongside `packages/engine/src/domains/run/host-gate-paths.test.ts`).
- Edit post-state: an edit that would produce an invalid coordination document refuses while a valid edit passes — proving `provisionalEdit` feeds `validateStatusWriteDoc` inside the one evaluator.

## Why This Matters

A verdict has one author. When callers recompute it, the codebase gains parallel sources of truth whose divergence is invisible in review: each adapter looks reasonable in isolation, yet one blocks soft-mode writes or misses a symlinked target. Keeping policy inside the evaluator and presentation in the adapter makes "all hosts refuse this write" true by construction.

## When to Apply

- A module returns `ok`/`blocked` + `violations` results and a caller is tempted to spread that result into a new object with its own `ok`/`blocked`.
- A caller owns raw input facts (edit hunks, target paths, caller session ids) that the evaluator needs to compute the authoritative outcome — pass them through the input type.
- A new host adapter consumes an existing gate: map its decision codes to the host's error channel and forward its `logs`, rather than calling the validator underneath and re-deciding the gate.

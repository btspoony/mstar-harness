---
module: packages/engine workflow phase gate + packages/commands iteration gate
date: 2026-12-10
problem_type: architecture_pattern
category: architecture-patterns
severity: high
plan_id: <plan-id>
applies_when:
  - "an evaluator returns a structured verdict and a caller also computes that verdict"
  - "a caller holds a fact the evaluator cannot derive, and that fact should change the outcome"
  - "deciding whether a new finding belongs in the evaluator's input or in the caller's arithmetic"
tags:
  - verdict-ownership
  - phase-gate
  - caller-facts
  - single-source-of-truth
  - report-only-window
related_components:
  - packages/engine/src/domains/workflow/iteration.ts
  - packages/commands/src/families/coordination-checks.impl.ts
  - packages/engine/test/iteration.test.ts
  - packages/commands/test/coordination-checks.test.ts
---

# One evaluator owns the verdict; callers supply facts, never arithmetic

## Context

`evaluatePhaseGate` in `packages/engine/src/domains/workflow/iteration.ts` decides whether a workflow
may cross a phase boundary. It returns `entry` and `exit` results, the triggered `transition`, and a
single gate verdict — `ok` plus the `violations` that apply in that window. The `iteration gate`
command in `packages/commands/src/families/coordination-checks.impl.ts` calls it and then used to
rebuild the verdict from its result:

```ts
const base = evaluatePhaseGate(snapshot, compassDoc, opts);
const entryViolations = [...base.entry.violations, ...layerViolations];
const entry = { ...base.entry, ok: entryViolations.length === 0, violations: entryViolations };
const violations = base.allPlansDone || unverifiable ? [...entryViolations, ...base.exit.violations] : [];
const gate = { ...base, entry, violations, ok: violations.length === 0 };
```

Two layers computed the same decision. The caller owned a fact the engine could not see — the
iteration layer publication lint (`lintIterationCompass`), which reads the compass text and the
store's `Done` rows and is not part of the engine's compass model — but it paid for that fact by
re-implementing the engine's rule set, and the two copies drifted. An unreadable `## Plans` header
(reported by the lint as `lint.iteration.plans-header-missing`) produced engine `ok: true` in the
phase-2 window, because the engine had no layer findings at all, while the caller's rebuilt gate
refused. The command already refused; only a later replacement of that rebuild with a passthrough
made the discrepancy observable, and any third caller would have had to reproduce the arithmetic to
stay consistent.

## Guidance

### The evaluator owns the verdict; the caller owns one explicit input

The caller hands its fact to the evaluator through a named option and reads the verdict back
unchanged:

```ts
// engine
export type PhaseGateOptions = {
  deliveryHeadRef?: string;
  prBaseBranch?: string;
  /** Caller-owned entry findings the engine cannot derive. They join `entry`;
   *  `unverifiable` marks a set that proves nothing, so it blocks in every window. */
  entryFindings?: { violations: readonly ValidationResult[]; unverifiable?: boolean };
};

const entryViolations = [...entryPlansAllDone(snapshotDoc, registered), ...entryFrontmatterComplete(compassDoc)];
if (opts.entryFindings?.violations?.length) entryViolations.push(...opts.entryFindings.violations);
const gateBlocking = allPlansDone || opts.entryFindings?.unverifiable === true
  ? [...entryViolations, ...exitViolations]
  : [];
```

```ts
// command — build the fact, pass it once, return the verdict it receives
const layerViolations = snapshot.type === "iteration"
  ? lintIterationCompass(compassText, { storedDonePlanIds }).violations
  : [];
const unverifiable = layerViolations.some((item) => item.code === "lint.iteration.plans-header-missing");
const gate = evaluatePhaseGate(snapshot, compassDoc, {
  deliveryHeadRef: parsed.deliveryHead,
  prBaseBranch: parsed.target,
  entryFindings: { violations: layerViolations, unverifiable },
});
return gate.ok
  ? ok(id, { transition: gate.transition, entry: gate.entry, exit: gate.exit })
  : refusalEnvelope({ /* code selection only */ details: { gate } });
```

Three properties make this a single owner rather than a second one in disguise:

- **The fact is the caller's; the rule is the evaluator's.** The caller answers "which findings exist
  and whether they can be stated at all". The evaluator answers "do they block, in which window, and
  with which codes". Neither re-derives the other's half.
- **`unverifiable` carries the window semantics the caller cannot express.** A reminder is an
  obligation not yet met, so it reports while plans are unfinished and blocks at the close window. An
  unreadable table is an obligation that cannot be stated, so it blocks in every window. That
  distinction is a property of the finding set, not of the caller's branch, so it travels as an
  attribute of the input.
- **Presentation stays outside.** Refusal envelope shape, exit code, message, recovery text and the
  choice of the most actionable code (`layerCode ?? gate.violations[0]?.code`) are the caller's.
  Selection over the verdict is not recomputation of it: the chosen code must already appear in
  `gate.violations`.

### Why patching the caller instead of moving the fact fails

Adding the finding to the caller's copy of the verdict keeps every other caller wrong. The gate has
more than one consumer — `applyPhaseTransition` in
`packages/engine/src/application/execution-workflow.ts` and the dsh read-only gate view in
`packages/dsh/src/gates/catalog.ts` both call the same evaluator — so a rule fixed in one command is
a rule the next command will silently lack, and the disagreement surfaces only when the shapes
differ, never as an error. The post-merge close path does not call this evaluator at all, and
`applyPhaseTransition` passes no `entryFindings`; both stay outside the layer rule. Rebuilding the verdict
also duplicates details nobody wants two of: which window is active, whether entry or exit produced
the blocking list, and whether an empty `violations` means "passes" or "nothing checked". A second
owner can only ever produce a *different* answer; it cannot detect that it did.

Equally, moving the layer lint *into* the engine is the wrong direction when the engine has no model
for the artifact it would read: the caller already has the compass text and the store snapshot. The
seam belongs at the input, not in a relocation of the caller's parsing.

### Pin the contract with a green precondition and a single-flip assertion

A regression that starts from an already-failing fixture cannot tell which finding blocked. The
engine test assembles an otherwise-green close fixture, asserts it passes, then adds exactly the
caller finding and asserts the published codes:

```ts
const doc = { ...snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), delivery: { head_ref: "iteration-stack/wf-1/s2" } };
const closed = compass({ status: "completed", end_date: "2026-08-10" });
const probes = { deliveryHeadRef: "iteration-stack/wf-1/s2", prBaseBranch: "main" };
expect(evaluatePhaseGate(doc, closed, probes).ok).toBe(true);           // precondition: green
const result = evaluatePhaseGate(doc, closed, { ...probes, entryFindings: { violations: [finding] } });
expect(result.violations.map((v) => v.code)).toEqual([finding.code]);    // the finding is the only blocker
expect(result.ok).toBe(false);
```

Assert published codes, not object identity: the engine is free to copy or append, and identity would
constrain that. Two more cases complete the contract — an `unverifiable` set blocks in the
`phase-2-execute` window too, and a standalone caller with no layer findings still passes while an
unreadable table would have refused an iteration.

## Why This Matters

A verdict has one author. When a caller recomputes it, the codebase gains a second source of truth
whose divergence is invisible in review — both sides look reasonable in isolation, and neither throws.
The failure mode is not a crash but a gate that says "go" for a document another part of the system
already refuses, which is exactly the direction a gate must never fail.

The `entryFindings` seam also keeps the rule where its semantics live. Window policy (report-only
during execution, blocking at close, always blocking when unverifiable) is stated once, next to the
transition logic it depends on; a caller that later gains a new fact passes it and inherits the policy
instead of re-deriving it.

## When to Apply

- An evaluator returns `ok`/`violations`-shaped results and a caller spreads that result into a new
  object with its own `ok`.
- A caller holds a fact the evaluator cannot derive (file-level lints, stored rows, external probes)
  and that fact should influence the outcome.
- A caller wants a finding to block in some windows and merely report in others — express it as an
  attribute of the input, never as a caller-side branch over the verdict.
- A new consumer of the same evaluator appears: pass facts through the same option and read the same
  verdict, rather than copying the arithmetic.

## Examples

### Before

```ts
const base = evaluatePhaseGate(snapshot, compassDoc, opts);
const entryViolations = [...base.entry.violations, ...layerViolations];
const entry = { ...base.entry, ok: entryViolations.length === 0, violations: entryViolations };
const violations = base.allPlansDone || unverifiable ? [...entryViolations, ...base.exit.violations] : [];
const gate = { ...base, entry, violations, ok: violations.length === 0 };
// engine ok: true in phase 2 for an unreadable `## Plans` header; this copy refuses
```

### After

```ts
const gate = evaluatePhaseGate(snapshot, compassDoc, { ...opts, entryFindings: { violations: layerViolations, unverifiable } });
// one verdict; `gate.ok`, `gate.violations`, `gate.entry` and `gate.exit` agree by construction
```

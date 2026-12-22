# `amazing-impact-check` direct card

## Entry
- Mode: `direct · read-only`; View: `none`; one seat, no second seat.
- Authority: read-only non-grep change-impact analysis; no source edits, issues, plan/workflow rows, or commits. Temporary non-tracked probes are allowed only when the active environment allows command execution; otherwise stop at rung 3 and mark `unproven`.
- Escalation: fixes, multi-plan delivery, or wide/contested multi-seat passes stop and hand off to the `pm` skill, `pm-iteration` skill, or `mgr`.
- Exit: one concise 5-section impact report.
- Constraints: read-only; record zero-hit searches as cleared items with scope; invent zero callers, APIs, or edge cases; single-seat with no subagent dispatch.

## Inputs and triggers
- Input `[pr|branch|scope]`: inspect the named diff, branch, or file scope. No optional references exist in this pack.

## Safety Evidence Ladder

| Rung | Proof | Settling test |
| --- | --- | --- |
| 1 | Prose assertion | Zero citation or execution output — insufficient alone |
| 2 | Cited `file:line` | Exact repo or pinned-dependency source matches the claim |
| 3 | Branch walk | Concrete branches trace the failure path unreachable |
| 4 | Executed probe/test | Runnable check against shipped code fails loud if false; output pasted |
| 5 | Live repro | Observed end to end on the running app/surface |

Any safety fact short of rung 4 names why rung 4 was impractical (including read-only command limits) or stays marked `unproven`.

Non-grep boundaries to check:
- Pinned dependency source and local patches (installed version, not memory).
- Async, microtask, unmount, and teardown ordering.
- Wire JSON payloads, DB schemas, and cross-language byte formats.
- Feature flags and consumers up to three hops downstream.

## Workflow
1. Read the diff, commit history, and touched files; list added/changed/deleted symbols and implicit behavior deltas (defaults, error shapes, timing, side effects).
2. Isolate "the one fact it is safe because of" — the single invariant clearing most downstream risk — and spend primary effort verifying it.
3. Inspect the non-grep boundaries above up to three hops downstream.
4. Climb the 5-rung ladder for the load-bearing invariant and each confirmed risk; stop at rung 3 and mark `unproven` when command execution is unavailable.
5. Return five sections:
   - **What it does:** changed symbols and non-obvious behavior deltas.
   - **The one fact it is safe because of:** invariant, highest rung (`1`–`5` or `unproven`), pasted output or `file:line` trace.
   - **Confirmed Risks:** per risk — `file:line`, mechanism, likelihood, impact, repro command/output.
   - **Cleared:** checked areas (including zero-hit searches) and why safe.
   - **Before merge:** cheapest repro or regression test catching the real bug. Recommend parallel independent `mgr` passes on wide or contested diffs.

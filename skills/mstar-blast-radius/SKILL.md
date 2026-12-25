---
name: mstar-blast-radius
description: "Use when assessing what a change or small diff could break outside itself across dependencies, ordering, wire formats, or downstream consumers, and proving the load-bearing safety fact. Read-only; not for listing grep callers or style review."
---

# Blast Radius (`mstar-blast-radius`)

Read-only non-grep change-impact analysis with executable safety proof. Grepping callers is cheap and misses the real outage; this skill isolates the single load-bearing safety fact and proves it by running real code.

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the calling identity; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict. Companion to `mstar-audit` (broad findings) and `why` (design rationale).

## Workflow

1. **Read the actual change.** Inspect the diff, commit history, and touched files. List symbols added, changed, and deleted plus implicit behavior deltas the diff omits (defaults, error shapes, timing, side effects).
2. **Isolate "the one fact it is safe because of."** Find the single load-bearing invariant that clears most downstream risk (for example, "this path only evicts already-expired entries and runs no callbacks"). Spend primary effort verifying this fact rather than enumerating speculative maybes.
3. **Inspect where grep stops.** Check pinned dependency source and local patches (actual installed version, not memory); trace async, microtask, unmount, and teardown ordering; follow wire JSON payloads, DB schemas, and cross-language byte formats; trace feature flags and consumers up to three hops downstream.
4. **Climb the 5-rung Safety Evidence Ladder.** Drive the load-bearing safety fact (and each confirmed risk) as far down the ladder as cheaply possible, recording the highest rung reached — or mark it `unproven`.
5. **Recommend independent passes on wide or contested diffs.** When a change spans cross-cutting boundaries or remains disputed after one pass, recommend dispatching parallel independent seats via `mgr` with the same brief and merging confirmed findings.

## Decision Rules

### 5-rung Safety Evidence Ladder

Each rung has a concrete settling test answerable from the artifact in hand:

| Rung | Proof level | Settling test |
| --- | --- | --- |
| 1 | Asserted in prose | Statement exists with zero source citation or execution output — worthless on its own. |
| 2 | Cited `file:line` | Exact `file:line` in repository source or pinned dependency source is quoted and matches the claim. |
| 3 | Failure path walked unreachable | Step-by-step trace across concrete branches shows the failure state cannot be reached under the contract. |
| 4 | Executed script or test | A runnable script or test calling the real shipped code/dependency ran and fails loud if the fact is false; output is pasted. |
| 5 | Reproduced in running app | The behavior was triggered end to end in the live running app/surface with captured output or observation. |

- **No silent downgrades.** A plausible narrative stops at rung 1. Any safety fact short of rung 4 carries an explicit note explaining why rung 4 was impractical (including when the active seat is read-only), or stays marked `unproven`.
- **Separate confirmed risks from cleared items.** Record every search that found nothing as a cleared item with its scope; invent zero callers, APIs, or edge cases.
- **Real likelihood and impact.** Every confirmed risk names mechanism, `file:line`, likelihood, impact, and cheapest check.
- **Read-only boundary.** Seats authorized to run commands (such as `drt`, `fullstack-dev*`, `verifier`, or direct invocation) may execute temporary probes outside tracked files; read-only review/QC seats (`code-reviewer`, `qc-specialist*`) evaluate supplied rung 4–5 artifacts or stop at rung 3 and hand rung 4–5 execution to an authorized seat. Product edits and PR publication belong to the delivery seat.
- **Feed PR descriptions cleanly.** Hand the resulting summary (and suggested `rollout_safety`: `feature-flagged` | `reversible-migration` | `irreversible-contract` with its ADR gating tier) directly into `Blast radius` under `## Merge danger` (`mstar-delivery/references/pr-description.md`).

## Evidence

Return a concise structured report with these five sections:

- **What it does:** changed symbols and non-obvious behavior deltas.
- **The one fact it is safe because of:** the invariant, highest rung reached (`1`–`5` or `unproven`), and pasted command plus real output (or exact `file:line` / branch walk).
- **Confirmed Risks:** per risk — `file:line`, breakage mechanism, likelihood, impact, repro command or output.
- **Cleared:** areas checked (including zero-hit searches) and why each is safe.
- **Before merge:** cheapest repro or regression test catching the real bug, including any probe script written.

## References

| When | Open |
| --- | --- |
| Direct `/amazing-impact-check` read-only task card | `references/command-entries/amazing-impact-check.md` |
| Populating `Door` and `Blast radius` in a PR body | `mstar-delivery/references/pr-description.md` (§ Merge danger) |
| Broader codebase, PR, security, or test-suite audit | `mstar-audit` |
| Explaining why existing code or a threshold has its shape | `why` |
| Coordinating multi-seat independent passes on a wide or contested diff | `mgr` |

# ADR: Review seats stop at a budget and declare what they did not cover

Status: implemented — a bounded seat keeps its reviewed-scope verdict, and the PM gate owns full coverage.

Date: 2026-09-17

Scope: harness-dispatched read-only review, QC and L2 task-review seats, their reports, and the PM gate that consumes them. PR-review seats use the engine's own tier table and are outside this record's ceiling.

## Problem

Read-only seats had no stop rule: a reviewer could expand until a human steered, or return a partial review that read like a complete one. Budget exhaustion was easy to conflate with `Unconfirmed`, although the evidence channel was intact and only scope was cut. The L2 review could exist only in conversation, so the PM could not read the file it claimed to rely on. A clean covered subset could then be mistaken for acceptance of the whole assigned scope.

## Decision

- Shared core is the numeric SSOT for harness-dispatched review, QC and L2 seats: a default of 12 file opens or 10 minutes. The PM may tighten the Assignment `Budget`, and no role may widen it. PR-review seats are sized by their own engine-side SSOT, `PR_REVIEW_TIER_BUDGETS` (quick/default/deep: 12/20/30 file opens, plus wall-clock, findings and evidence-token caps), interpolated into the seat prompt; the two tables govern disjoint surfaces, and no role may widen any tier of either.
- On reaching the bound, the seat stops expanding. It keeps the verdict and findings earned for the reviewed scope and discloses the stop in the report's `## Scope` with exactly `Truncated coverage: <what was not covered>`. The line appears only when the budget actually stopped expansion; a complete run omits it, including any "not truncated" spelling.
- A budget stop is not `Unconfirmed`. `Unconfirmed` stays reserved for a failed evidence channel. The QC parser keeps rejecting `Unconfirmed` combined with a `Truncated coverage:` label; the PM owns the separate full-coverage judgment.
- Independent plan QC reviews the integrated deliverable over the seats `mstar review seats` selects: zero seats by default when an active PR review bot covers `risks: []` (`--pr-bot`), one seat by default without a bot, a declared named risk adds the lens seat that owns it (at most two seats), a full two-seat wave is an explicit `--dual "<owner>: <reason>"` override, and every selection writes `{SDD_DIR}/review/qc-consolidated.md`.
- A task-level review is selected, never standing: a declared handoff or a protected risk in that selection adds it, and only a selected task review has a fresh L2 report at `{SDD_DIR}/task-N-review.md`. The implementer's `{SDD_DIR}/task-N-report.md` is an input and is never overwritten or accepted as independent review. The reviewer writes the report, then returns a compact pointer and assessment to the PM.
- Partial findings remain valid. The PM retains them and does not append task-complete or release dependents while assigned review scope is uncovered; remaining scope goes through a fresh or tightened reviewer assignment. The PM does not invent `Needs fixes` merely because the budget ended, and does not overwrite an `Approved` earned for checked scope.
- No universal report schema, new result enum, filename-discovery fallback, or second numeric cap table is introduced. Runtime budget instrumentation is admitted only as declared limit facts plus host-observed measurements: the engine's `run-outcome` module records a limit's owner, protected purpose, measurement source, observed outcome, and recovery, and a host that cannot measure discloses that instead of inventing a number. Measurement evidence for those limits comes from fixtures with an injected clock: the boundary owner emits the cap itself from the measured remaining capacity, and a resume carries the origin its checkpoint inherited. The `scripts/skill-eval/report.ts` unit-row shape records only the fixture's grade and outcome; cap frequency, premature stops, resume success and injected-origin elapsed time have no field there, so they are reported as a separate fixture observation table, and a model measurement a fixture cannot make (usage, turn latency) stays `null` with its reason — a static fixture is not model-efficacy evidence. Dispatch still requires `Budget` and `Return shape` presence and never parses their prose numerically; the parser shape is unchanged.

## Alternatives considered

- **A universal QA/QC/L2 report schema and result enum.** Rejected: existing report bodies plus the PM judgment already express the outcomes, and a new schema is another place to drift.
- **Duplicate numeric caps in each role.** Rejected: a second policy authority drifts from the core ceiling.
- **Relabel a bounded review as `Unconfirmed` or overwrite its earned verdict.** Rejected: it confuses channel validity, observed findings and coverage.
- **Make the QC parser reject every partial `Approve`.** Rejected: that is not its contract, and a parser cannot judge the PM's full-scope gate.
- **Use the implementer report as the L2 output, or accept either basename.** Rejected: it lets self-check replace independent review or overwrites implementation evidence.
- **Migrate historical outputs or add a discovery heuristic.** Rejected: historical artifacts stay untouched; the new producer/consumer contract is explicit.

## Consequences

- A clean checked subset cannot produce full acceptance; an uncovered required area blocks `Done`.
- A witnessed failure is retained in the AC map even when the report is truncated; coverage is disclosed alongside it, never instead of it.
- The durable plan summary keeps a compact AC/task-review trace with a report pointer, so raw-bundle cleanup cannot erase the only evidence.
- The role-specific mandatory-QA landing rule was retired with the separate QA seat; current acceptance ownership and the PM carrier are recorded in `2026-11-08-pm-acceptance.md`. The seat budget, truncation semantics and the selected task-review output rule above remain live.
- The wave is a recorded selection, so a round's review calls follow from its declaration: zero seats with `--pr-bot` on `risks: []`, one seat without a bot, at most two seats with declared-risk lenses, and `--dual` only as an override.
- A declared risk list is required for `sdd` (including `none`), because a default single seat leaves an undeclared security risk with no reviewer; the declaration is the surviving owner for that failure class.
- Review-call counts are fixture facts. Token, repeated-read and latency effects stay unmeasured until a live run observes them, and no token saving is claimed from the smaller wave.

## Addendum (2026-12-31)

- **Still live:** the shared review expansion budget `REVIEW_SEAT_BUDGET = { fileOpens: 12, minutes: 10 }` and `RUN_LIMITS["review-seat-expansion"]` in `packages/engine/src/domains/run/run-outcome.ts`, PR-review tier sizing through `PR_REVIEW_TIER_BUDGETS` and `mstar review budget`, the rule that reaching a budget stop keeps earned findings and discloses `Truncated coverage: <what was not covered>` rather than relabelling as `Unconfirmed`, and a selected L2 `code-reviewer` task review under `Execution mode: sdd` (`task-N-review.md` distinct from the implementer's `task-N-report.md`).
- **Superseded wave selection:** `mstar review seats` (including `--pr-bot`, `--dual`, and the zero/one/two-seat plan QC wave table and `{SDD_DIR}/review/qc-consolidated.md` named in Decision and Consequences) no longer exists as a command or flow. Independent plan QC tri-review and `qc-specialist*` roles are retired by [Retire the QC seat stack and enforce Direct Contract, Coordination Ledger, and Strict Review-Once](2026-12-28-contract-verify-review-once.md): Strict Review-Once relies on PR review bots and bounded `code-reviewer` / `verifier` seats rather than a local multi-seat QC wave. The `review` family now exposes `run`, `prepare`, `size`, `seat-prompt`, `budget`, `tally`, `report-path`, `verify` and `cleanup` (not `seats`). Uncovered-scope honesty and PM-owned acceptance continue; open Steering Memos hard-block `mstar run land` and PR merge with `coordination.steering-unresolved`.

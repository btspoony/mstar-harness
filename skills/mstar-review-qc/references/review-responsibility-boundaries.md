# Review responsibility boundaries (versioned contract)

## Four layers (orthogonal — do not collapse)

| Layer | Who | When | Scope | Input |
|-------|-----|------|-------|--------|
| **L1** Implementer | dev subagent | Per task | Write code + affected unit evidence; non-executable docs/policy may use `scoped-check` | `task-N-brief.md` |
| **L2** Task reviewer | `code-reviewer` (default; generic fallback when the host agent list lacks it) — PM-dispatched subagent (SDD) | When the round selects a task review (declared handoff or protected risk); `taskReview: none` otherwise, with no L2 report | Spec + quality for one task (diff-first; no full suite) | brief, report, task-level diff |
| **L3** Plan QC (cross-review) | `mstar review seats` — 0 seats on `risks: []` with `--pr-bot`, else `qc-specialist` default, lens seat(s) on risk, `--dual` override | After all tasks on branch | Code-review seat: diff, logic, security, concurrency & contract lenses on the assigned change and directly affected interfaces; not the test-execution path | Branch `review-package` MERGE_BASE..HEAD |
| **L4** PM Acceptance | Primary `project-manager` only | After QC gate | Per-AC evidence/result/applicability, issue disposition and sign-off; only named short bounded checks under the PM exception | Review bundle + plan + L1 evidence + collaboration issue store |

Acceptance procedure, report and narrow execution exception → `mstar-roles/references/project-manager/acceptance.md`. Specialists supply evidence, not another acceptance authority.

### L3 vs L4 vs L1 — who runs commands?

| Duty | Owner | QC (`qc-specialist*`) |
|------|-------|------------------------|
| Produce runnable test/build evidence | **L1** implementer | Does not own |
| Diff / logic / vulnerability / contract review | **L3** QC (and L2 task reviewer) | Primary job |
| Map DoD → evidence; fill named gaps; close residuals | **L4** PM Acceptance | Does not own |
| Affected executable evidence | **L1** implementer/ops; PM only within the narrow acceptance-check exception | No — consume evidence |
| Explicitly user-authorized full local suite | Separate bounded action by implementer/ops; core authorization contract | No |
| Real-environment browser / device / E2E (a plan's declared local `verification_surface: visual` capture with `verification_cadence: final` is its own final task, not this row) | Explicit independent **`mstar-e2e`** workflow; ops executor | No; not an L4 gate |

**Why:** a dual override runs N=2 parallel seats on a shared `Review cwd`. Build, test, and lint toolchains contend for caches and locks and falsely `Blocked` peer reviewers, so QC stays independent diff review rather than acceptance or runtime execution.

**SDD rule:** Three orthogonal defenses: `mstar verify` (behavioral blind review) handles goal fit; L2 `code-reviewer` is opt-in (`taskReview: "none"` unless `--handoffs` / protected control); L3 `mstar review seats` is PR-bot-aware (`--pr-bot` + `risks: []` → `seats: []`; otherwise `qc-specialist`, adding `qc-specialist-2` on Seat-2 risks incl. `concurrency` or `--dual "<owner>: <reason>"`).

**Non-SDD (`Execution mode: inline`):** hotfix / single-stream — plan QC may be single-seat (`qc.md`) or skipped per PM routing.

Per-task spec/quality closes in L2 when selected. QC seats review changed cross-task interfaces for gaps L2 could not see; full dual denotes two seats, not full scope, so do not repeat unchanged L2 work or survey the repository.

- **Test-evidence check:** L2 judges whether affected executable behavior has meaningful behavior-level test evidence (reusing applicable existing tests rather than requiring fresh ones per task). L3 checks the plan diff for uncovered cross-task behavior and test-quality gaps while consuming L1/L2 evidence instead of running tests or repeating task review.
- **What counts as coverage:** tests that only pin wording/source shape, echo values, duplicate a producer check, or depend on platform bytes do not count (`mstar-coding-behavior` § Evidence); docs/policy use scoped evidence instead.
- **Planning-doc attribution:** for touched planning documents (delivery compass, plans, specs, knowledge), both seats verify local edit attribution (seat, model, ISO-8601 timestamp, iteration), recording `unknown` when a model ID is unavailable rather than guessing. Report concrete gaps in reviewed scope, not automatic missing-test findings.

## Default finding bar (L2 + L3)

A finding requires a concrete, reachable normal-path scenario under the declared operating model and expected load (trigger + observable wrong outcome) or a separately demonstrated security, data-loss, or public-contract failure. Rare edge cases, theoretical races, corrupted external state with no producer, hypothetical future callers, and defensive hardening are advisory (Minor/Suggestion) or omitted unless the Assignment explicitly requests them.

Theoretical constructibility alone never promotes a candidate to Critical/Warning/must-fix/Important. Prefer deleting the path or a simple guarded refusal over new state machines, validation layers, fallbacks, or gates for rare conditions. Reviewers return evidence; PM triage decides accept/reject/defer, and rejected theoretical candidates trigger no fix loop.

## Plan QC seats

Every non-empty `Execution mode: sdd` round writes its selected seats' reports (seat N → `qcN.md` in wave 1) plus PM's consolidated report under `{SDD_DIR}/review/` (naming → `mstar-artifacts/references/plan-files-and-reports.md` § Review bundle). `--pr-bot` with `risks: []` selects 0 local seats; without one, default is `qc1.md`, risks add lens seats, and `qc1`–`qc2` is an explicit dual override. Inline/hotfix keep `qc.md` and `qc-consolidated.md`. Seat dispatch, report paths, identity gate, and consolidated gate → **`mstar-review-qc`**.

## Fix waves

| After | Fix dispatch |
|-------|----------------|
| Selected task review Critical/Important | Task fix subagent → task re-review (L2) |
| Plan QC Critical/Important | Owned fix assignments, independent ones in parallel; PM retains complete ledger → targeted QC re-review (listed seats) |

## Minor findings

Selected task reviewer Minor → `{SDD_DIR}/progress.md` § Minor. Plan QC Minor → `{SDD_DIR}/review/qcN.md` + optional residual via PM.

QC review and PM Acceptance do not demand real-environment evidence for development plans (live API/provider receipts, authenticated hosts/accounts, installed plugins, deployed artifacts, or device output). Each layer proves itself with isolated unit/integration tests and built-command smoke; real-environment verification belongs in a separate **`mstar-e2e`** workflow. An owner-confirmed `verification_surface: visual` plan with `verification_cadence: final` adds its own final local capture task instead → `mstar-phase-gates/references/verification.md`.

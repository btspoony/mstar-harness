# Review responsibility boundaries (1.0.0+)

## Four layers (orthogonal — do not collapse)

| Layer | Who | When | Scope | Input |
|-------|-----|------|-------|--------|
| **L1** Implementer | dev subagent | Per task | Write code + affected unit evidence; non-executable docs/policy may use `scoped-check` | `task-N-brief.md` |
| **L2** Task reviewer | `code-reviewer` (default; generic fallback when the host agent list lacks it) — PM-dispatched subagent (SDD) | When the round selects a task review (declared handoff or protected risk); `taskReview: none` otherwise, with no L2 report | Spec + quality for **one task** (diff-first; no full suite) | brief, report, **task-level** diff |
| **L3** Plan QC (cross-review) | selected seats — `qc-specialist` by default, declared-risk lens seats, explicit tri override | After **all** tasks on branch | **Code-review seat** — diff, language/logic, security & contract lenses on **the assigned change and directly affected interfaces**; **not** the test-execution path | Branch `review-package` MERGE_BASE..HEAD |
| **L4** PM Acceptance | Primary `project-manager` only | After QC gate | Per-AC evidence/result/applicability, issue disposition and sign-off; only named short bounded checks under the PM exception | Review bundle + plan + **L1 evidence** + issue store (`{HARNESS_DIR}/store.db`) |

Acceptance procedure, report and narrow execution exception → `mstar-roles/references/project-manager/acceptance.md`. Specialists supply evidence, not another acceptance authority.

### L3 vs L4 vs L1 — who runs commands?

| Duty | Owner | QC (`qc-specialist*`) |
|------|-------|------------------------|
| Produce runnable test/build evidence | **L1** implementer | **Does not** own |
| Diff / logic / vulnerability / contract review | **L3** QC (and L2 task reviewer) | **Primary job** |
| Map DoD → evidence; fill named gaps; close residuals | **L4** PM Acceptance | **Does not** own |
| Affected executable evidence | **L1** implementer/ops; PM only within the narrow acceptance-check exception | **NEVER** — consume evidence |
| Explicitly user-authorized full local suite | Separate bounded action by implementer/ops; core authorization contract | **NEVER** |
| Real-environment browser / device / E2E (a plan's declared local `verification_surface: visual` capture (`verification_cadence: final`) is its own final task, not this row) | Explicit independent **`mstar-e2e`** workflow; ops executor | **NEVER**; not an L4 gate |

**Why:** a tri override runs **N=3 parallel** on a **shared** `Review cwd`. Build/test/lint toolchains contend for caches and locks and falsely `Blocked` peer reviewers. QC remains independent diff review, not acceptance or runtime-test execution.

**SDD rule:** L1–L2 run inside the task loop; a task review is selected by a declared handoff or protected risk (`mstar review seats --handoffs`). Layer L3 is **mandatory** whenever **`Execution mode: sdd`** — single-plan **and** iteration **and** multi-plan iteration — and reviews the **integrated deliverable**: one seat by default, a declared risk adds its lens seat, and the full tri wave is an explicit `--tri "<owner>: <reason>"` override. L3 is **not** optional “final single review”.

**Non-SDD (`Execution mode: inline`):** hotfix / single-stream — plan QC may be **single-seat** (`qc.md`) or skipped per PM routing.

Per-task spec/quality is **done** in L2 when that review was selected. QC seats do not re-derive each task from scratch; they review changed cross-task interfaces for gaps L2 could not see. Full tri denotes three seats, not full scope; do not repeat unchanged L2 work or survey the repository.

L2 independently judges whether affected executable behavior has meaningful product-behavior test evidence, accepting applicable existing evidence rather than requiring fresh tests per task. L3 independently checks the plan diff for uncovered cross-task behavior and test-quality gaps, consuming L1/L2 evidence rather than running tests or repeating task review. A test that only pins wording/source shape, forwards or copies an echo, duplicates its producer check, or depends on platform bytes is not coverage (`mstar-coding-behavior` § Evidence); docs/policy use scoped evidence instead. For touched planning documents (delivery compass, plans, specs, knowledge), both seats check local edit attribution (seat, model, ISO-8601 timestamp, iteration); record `unknown` when a model ID cannot be obtained, never guess another seat's model. Report a concrete missing attribution or inadequate evidence within reviewed scope, not an automatic missing-test finding.

## Default finding bar (L2 + L3)

A finding exists only with a concrete, reachable normal-path scenario under the declared operating model and expected load — name the trigger and the observable wrong outcome — or a separately demonstrated security, data-loss, or public-contract failure. Extremely rare edge cases, theoretical race/interleaving windows, corrupted external state with no current producer, hypothetical future callers, and defensive-hardening requests are **not** default findings: omit them, or record them as non-blocking advisory (Minor/Suggestion), unless the Assignment explicitly requests edge-case or concurrency hardening.

A candidate never becomes Critical/Warning/must-fix/Important merely because it is theoretically constructible. Prefer deleting the path or a simple guarded refusal over a new state machine, validation layer, fallback, or gate for an unreachable or rare condition. Reviewers return evidence; PM triage decides accept/reject/defer, and a rejected theoretical candidate creates no automatic fix loop.

## Plan QC seats

Every `Execution mode: sdd` round writes its selected seats' reports (seat N → `qcN.md` in wave 1) plus PM's consolidated report for **the current wave** under `{SDD_DIR}/review/` — naming and wave ownership → **`mstar-artifacts/references/plan-files-and-reports.md`** § Review bundle. The default is one seat, declared risks add their lens seats, and `qc1`…`qc3` is an explicit tri override. **Inline/hotfix** keep the single `qc.md` and also write `qc-consolidated.md`. Seat dispatch, report paths, identity gate and the consolidated gate → **`mstar-review-qc`**.

## Fix waves

| After | Fix dispatch |
|-------|----------------|
| Selected task review Critical/Important | Task fix subagent → task re-review (L2) |
| Plan QC Critical/Important | Owned fix assignments, independent ones in parallel; PM retains complete ledger → **targeted** QC re-review (listed seats) |

## Minor findings

Selected task reviewer Minor → `{SDD_DIR}/progress.md` § Minor. Plan QC Minor → `{SDD_DIR}/review/qcN.md` + optional residual via PM.

QC review and PM Acceptance gate dispositions must not demand real-environment evidence for development plans: live API/provider receipts, named or authenticated hosts or accounts, installed plugins or deployed artifacts, device interaction, or deployed-environment output are **not** acceptable gate conditions for code-level deliverables. Each layer proves itself with isolated unit/integration tests and built-command smoke; real-environment verification only occurs in a separately requested `mstar-e2e` workflow. A plan's owner-confirmed `verification_surface: visual` with `verification_cadence: final` adds its own final local capture task and is not a real-environment condition → `mstar-phase-gates/references/verification.md`.

# Per-task SDD loop
## Dispatch and implementer report

1. Record `BASE_SHA` when the task may be reviewed or reverted; never use `HEAD~1`.
2. For non-trivial tasks, lock failing contracts via `mstar verify lock-tests --paths <p1,p2,...>`; audited unlocks use `mstar verify unlock-tests --paths <path>|--all --reason <text>`. Never alter locked tests to make them pass.
3. Dispatch one implementer with a materialized absolute Assignment file, canonical frontmatter (including this task's `task_budget`), task slice, owned Files, interfaces/constraints, plan/run ids and absolute `worktree_path` / `working_branch`. A separate brief file is optional. The leaf first verifies `pwd` and branch against the Assignment; mismatch → BLOCKED before any write.
4. Implementer commits on the assigned branch with configured Git identity (missing/failing identity → BLOCKED), runs only assigned scoped checks, and returns: Status (`DONE` / `DONE_WITH_CONCERNS` / `NEEDS_CONTEXT` / `BLOCKED`), commits, actual command/output evidence, files changed and residuals. A named durable report path is optional; the reviewer never writes the implementer's report.
5. On return, inspect the task diff and evidence directly. `DONE_WITH_CONCERNS` requires resolving scope concerns; `NEEDS_CONTEXT` gets concrete context or a split task; `BLOCKED` gets prerequisites, split or human escalation — never same-model blind retry. Budget pressure never waives assigned verification.

## Optional fresh L2 task review

Static task review is not a default stage. PR-bot repositories dispatch zero local static seats after writing; no-PR-bot/offline work may select the single optional unified `code-reviewer` round.

When selected, dispatch a **fresh read-only** reviewer (never resume a reviewer) with the task slice, verbatim Global Constraints, implementer report when present, diff **file**, `BASE_SHA` / `HEAD_SHA`, and a distinct absolute `REPORT_FILE`.

The reviewer reads the diff once, does not mutate checkout or re-run Git, and checks spec compliance first, then quality and meaningful consumer-visible test coverage. Its full report contains `Spec Compliance` (including any `⚠️ Cannot verify from diff`), `Issues` by severity and `Task quality: Approved | Needs fixes`; it returns only a compact pointer and verdict. A coverage gap is not an invented defect, and truncation never upgrades the earned verdict. PM resolves every ⚠️ item and cannot complete the task or release dependents while selected scope is uncovered.

## Evidence and fix loop
For `sync-checkpoint`, judge In-slice claims at each checkpoint; for `async-sidecar`, collect Base/CP-k pairs during the task loop, not only at close.
Executable changes report affected tests, exact command/selector and actual output; bug fixes include red/green reproduction. Non-executable docs/prompt/skill policy uses real scoped static or before/after evidence:

```markdown
Verification mode: scoped-check
Changed files: <actual non-executable files>
Tests: N/A
Reason: <why scoped evidence fits>
Check command: <exact targeted command actually run>
Check result: <actual exit/result and observed output>
```

Retain raw unit-test logs only when useful; logs are not pass/fail seals and the reviewer never re-runs cited commands. Goal/Verification captures and blind verifier reports live under `{HARNESS_DIR}/evidence/<run-id>/`, never `{SDD_DIR}/`.

The author owns fixes and appends a new verification round to any durable report; direct execution returns the same evidence in its summary. From round ≥2, pass only relevant prior findings/dispositions. Re-review only raised findings and the fix delta when permitted; unchanged evidence remains reusable. Unverified rounds count; non-convergence is reported honestly.

## Release and close

Release dependents only after prerequisite commits are in their base and gating checkpoints are `on-track`. Record optional row progress via `mstar run track --run <id>` and plan checkboxes in `{PLAN_DIR}`; never raw-write state. After all tasks, run one bounded read-only `verifier` (default model), check `mstar verify status --run <id>`, resolve memos with `mstar verify resolve-memo --run <id> [--plan <id>]`
  (coordinator seat only; leaf `verify.leaf-seat-forbidden`; `fixed-and-reverified` needs the latest post-failure `on-track` for the CP, `owner-waived` non-empty `--reason` + active Owner receipt, `plan-reopened` does not waive the CP), then follow Strict Review-Once and activated PM Acceptance. Open undisposed Steering Memos hard-stop; incomplete optional verification is disclosed, never treated as approval.

**Never:** share a worktree/ownership/session across parallel implementers; paste full plans/diffs/history; dispatch a reviewer without a diff; use `HEAD~1`; pre-judge or skip a selected review; accept a verdict from chat alone; re-dispatch completed work; resume without `host_agent_id`; let PM implement outside the bounded-lead rule.

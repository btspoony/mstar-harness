# Per-task SDD loop

## Per-task loop (PM only · Workflow)

Direct execution: steps 2, 5 and 8 are optional helpers; dispatch, commit and evidence do not depend on them.

1. Record `BASE_SHA` when the task may be reviewed or reverted (never use `HEAD~1` later).
2. *(Optional)* `mstar sdd workspace <plan-id>` → `{SDD_DIR}`；iteration L1 从 feature cwd 调用时用 `MSTAR_CONTROL_ROOT=<main-repo-root>` 或第二个参数，Git 主 worktree 发现失败时 fail closed，delivery checkout/外来检出被拒。无文件命中则用主根固定 `.mstar`。
3. Prepare the task slice from the plan and dispatch an implementer:
   - Copy `task_budget` into Assignment front matter (contract → `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical); 单轮容量 → `mstar-artifacts/references/plan-quality-bar.md` item 7).
   - Materialized brief file (`mstar sdd task-brief <plan> N`) is optional when the dispatch already carries the task slice/owned files; use **`references/implementer-prompt.md`** for a fresh session or **`references/implementer-continuation-prompt.md`** for a sticky session (`{SDD_DIR}/implementer-session.json`, **`references/sticky-implementer-session.md`**).
4. On `DONE`: inspect the task diff and evidence directly. `mstar sdd review-package BASE HEAD` is optional when a packaged diff file is useful.
5. If the round's selection includes a task review (declared `--handoffs` or protected risk in `--risks`): dispatch a **fresh** `code-reviewer` L2 (not `qc-specialist*`; host fallback generic + C5b → `mstar-host` C5) with brief/slice, implementer report if present, diff, Global Constraints, and its output `{SDD_DIR}/task-N-review.md` (+ Assignment `review_package_path` / `review_report_path`) → **`references/task-reviewer-prompt.md`**; never sticky-resume reviewers. Otherwise skip to step 7 with no L2.
6. Fix loop for Critical/Important findings; re-review only the delta until approved. PM reads `{SDD_DIR}/task-N-review.md`, never the implementer report, before marking task complete; uncovered review scope blocks task-complete and dependent release — route remaining scope through a fresh/tightened reviewer, never overwrite an earned verdict.
7. Release dependent tasks once reviewed prerequisite commits are present in their assigned base (and any gating CP is `on-track`); independent ready tasks need not wait. Record row progress through ordinary `mstar plan progress` when state changes (optional when a direct transition suffices); keep `{SDD_DIR}/progress.md` only if using a ledger. No raw snapshot writes or ownership transfer. Contracts → `mstar-artifacts/references/status-and-residuals.md`; `mstar-iteration/references/phase-2-worktree-lease.md`; `mstar-use-cli/references/plan-and-workflow.md`.
    - **Goal Checkpoint / Steering Memo check** (when declared): under `sync-checkpoint` at a declared `CP<N>` boundary run `mstar verify init` → probe → `mstar verify packet` → fresh blind `verifier` → `mstar verify record` (halt only gated dependents on drift; `--report`/`--cp-sha` optional); under `async-sidecar`, check incoming Steering Memos without blocking unrelated work. Open undisposed memos block `plan done` (Red); incomplete verification soft-lands.
8. After all tasks → **`references/after-all-tasks.md`** (plan QC, PM Acceptance, PR CI + `mstar-inspector` backstop).

**Never** dispatch parallel writers without isolated worktrees and disjoint ownership. Merge outputs serially before the plan review-package. Serial delivery merge commits use the configured identity; missing/failing identity is Blocked → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).

Detail: **`references/file-handoffs.md`**.

> **Engine check:** optional helpers `mstar sdd workspace <plan-id>` / `mstar sdd task-brief <plan-file> <task-number>` / `mstar sdd review-package <base> <head>` (engine `assertBaseSha`, `sddWorkspace`, `taskBrief`, `reviewPackage`) drive steps 2/3/4. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

> **Dispatch channel:** implementer, selected-reviewer and plan-QC dispatches follow the active host's mounted delegation channel; channel choice, sticky-session support and read-only fan-out belong to the active `mstar-host` reference and `mstar-host/references/host-quirks.md` § `<host>`, with sticky continuation → `references/sticky-implementer-session.md` § Host mapping.

## Implementer statuses

| Status | PM action |
|--------|-----------|
| DONE | inspect diff/evidence → selected task review if selected, else continue directly |
| DONE_WITH_CONCERNS | read concerns; fix scope issues before review |
| NEEDS_CONTEXT | provide context; re-dispatch. Budget overrun → split task per `mstar-artifacts/references/plan-quality-bar.md` item 7 and re-dispatch |
| BLOCKED | more context, split task, or escalate human — **never** same-model blind retry. Budget overrun → split task, re-dispatch |

## Reviewer ⚠️ items

`⚠️ Cannot verify from diff` does not block other findings; PM resolves each before task complete.

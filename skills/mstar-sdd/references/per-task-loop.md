# Per-task SDD loop

## Per-task loop (PM only · Workflow)

1. Record `BASE_SHA` (never use `HEAD~1` later)
2. `mstar sdd workspace <plan-id>` → `SDD_DIR`（iteration L1 从 feature cwd 调用时：`MSTAR_CONTROL_ROOT=<main-repo-root>`（= **Git 派生的主 worktree 根**；Git 主 worktree 发现失败（`readMainWorktree` 返回 null）时 fail closed）或 `mstar sdd workspace <plan-id> <main-repo-root>`；显式 Git root 必须与派生主根 canonicalize 一致，delivery checkout/外来检出被拒而非静默重定向；probe 仅查 `status.json` 或任一 workflow snapshot 文件存在性，不校验 `workflows[]`（这是当前发现探针，不是 ACTIVE 状态读写路由）；无文件命中则使用主根下的固定 `.mstar`（`.agents/` 回退已退役），不因 linked worktree 缺文件而拒绝）
3. `mstar sdd task-brief <plan> N` → brief file
4. Dispatch implementer:
    - Copy the plan task's budget into the Assignment front matter key **`task_budget`** (shape → `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical); one-round capacity criterion → `mstar-artifacts/references/plan-quality-bar.md` item 7) — front matter is the only field contract, so a budget stated in the body declares nothing
    - **Fresh session** (default) — new subagent; templates: `references/implementer-prompt.md`
    - **Sticky session** (tracked in `{SDD_DIR}/implementer-session.json`, not Assignment front matter) — first task: same as fresh + write `{SDD_DIR}/implementer-session.json` with `host_agent_id`; later tasks: host **resume** + `references/implementer-continuation-prompt.md` (see **`references/sticky-implementer-session.md`**)
5. On `DONE`: `mstar sdd review-package BASE HEAD` → diff file
6. If the round's selection includes a task review (declared `--handoffs`, or a protected risk in `--risks`): dispatch **fresh** task reviewer — role **`code-reviewer`** (L2; **not** `qc-specialist*`; host fallback generic + C5b → `mstar-host` C5) — brief, implementer report, diff, Global Constraints, and the reviewer's own output **`REPORT_FILE`** = `{SDD_DIR}/task-N-review.md`; the Assignment carries `review_package_path` (the diff input) plus **`review_report_path`** = the same `{SDD_DIR}/task-N-review.md` — `references/task-reviewer-prompt.md` — **never** sticky resume for reviewers. Otherwise the selection is `taskReview: none`: skip to step 8 and record the unit with `review mode: none`
7. Fix loop for Critical/Important findings from a selected task review; re-review until approved. PM reads `{SDD_DIR}/task-N-review.md` — the L2 report, never the implementer's `task-N-report.md` — before appending step 8: the earned `Task quality` and partial findings stand for the reviewed scope, but assigned review scope left uncovered blocks task-complete and dependent release, so PM routes the remaining scope through a fresh/tightened reviewer dispatch; it never overwrites an `Approved` earned for checked scope or invents `Needs fixes` because the budget ended
8. Append progress.md with exactly one row per completed task — `review clean, review: task-N-review.md` after a selected L2 returned `Approved`, or `review mode: none` when the round's selection was `taskReview: none` (no L2 verdict exists to await); the clause follows that round's selection, while resume's `--task-review` defaults to **per-round**: omitted, each ledger row verifies its unit by its own clause, and explicit `selected`/`none` narrows it (§ Progress ledger) — then record the task with ordinary mstar plan progress under the workflow's primary coordinator and explicit plan address. Inspect the applied/replay receipt and resolve only a genuine conflict; retain applied components where the verb documents partial semantics. Keep sticky implementer-session.json last_task in sync. Never add raw snapshot writes, token copying, per-row bind or ownership transfer. Row scope/configuration/ledger semantics → mstar-artifacts/references/status-and-residuals.md; task/row integration → mstar-iteration/references/phase-2-worktree-lease.md; public parameters/recovery → mstar-use-cli/references/plan-and-workflow.md.
9. Release dependent tasks only after reviewed prerequisite commits are present in their assigned base, per Dependent-task readiness above; independent ready tasks need not wait

**Never** dispatch parallel writers without isolated worktrees and disjoint ownership. Merge their outputs serially before producing the plan review-package.
Serial delivery merge commits use the already-configured identity; missing/failing identity is Blocked, never fabricate or use per-commit identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).

Detail: **`references/file-handoffs.md`**.

> **Engine check:** run `mstar sdd workspace <plan-id>` / `mstar sdd task-brief <plan-file> <task-number>` / `mstar sdd review-package <base> <head>` (engine `assertBaseSha`, `sddWorkspace`, `taskBrief`, `reviewPackage`) to drive the loop steps above. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

> **Dispatch channel:** implementer, selected-reviewer and plan-QC dispatches follow the active host's mounted delegation channel; channel choice, sticky-session support and read-only fan-out belong to the active `mstar-host` reference and `mstar-host/references/host-quirks.md` § `<host>`, with sticky continuation → `references/sticky-implementer-session.md` § Host mapping.

## Implementer statuses

| Status | PM action |
|--------|-----------|
| DONE | review-package → selected task review, or direct ledger append when none was selected |
| DONE_WITH_CONCERNS | read concerns; fix scope issues before review |
| NEEDS_CONTEXT | provide context; re-dispatch. Budget overrun (the declared round cannot close its Files and gates) → split the task per `mstar-artifacts/references/plan-quality-bar.md` item 7 and re-dispatch with a fresh budget |
| BLOCKED | more context, split task, or escalate human — **never** same-model blind retry. Budget overrun → split the task per `mstar-artifacts/references/plan-quality-bar.md` item 7 and re-dispatch with a fresh budget |

## Reviewer ⚠️ items

`⚠️ Cannot verify from diff` does not block other findings. PM must resolve each before task complete.

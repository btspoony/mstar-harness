---
name: mstar-sdd
description: "Subagent-driven development (SDD): file handoff, per-task implementer, selected task review (L2), progress ledger, review package for plan QC (L3), fresh or sticky session. Read under execution_mode: sdd."
---

## Load order

Read `mstar-harness-core` + `mstar-dispatch-gates` first on `lead`/`standard` startup; a `direct` unit takes Mode/Authority/Evidence from `drt` § Direct protocol and uses `mstar-conventions` for paths and `mstar-review-qc` for plan QC.

<SUBAGENT-STOP>
If you were dispatched as an SDD implementer or task reviewer, skip PM orchestration sections. Follow your dispatch prompt only.
</SUBAGENT-STOP>

## When to use

- Plan locked; tasks mostly independent; PM orchestrates in-session
- Assignment has **`execution_mode: sdd`**
- **Not** for hotfix inline work (`execution_mode: inline`) or leaf self-dispatch

## Core principle

**Default:** fresh implementer per ready task; one plan QC pass over the **integrated deliverable** and directly affected interfaces. A task-scoped review is selected by a declared handoff or protected risk (`mstar review seats`). Execution scope → **`mstar-harness-core`** § 定向执行与验证边界.

**Optional:** **`sdd_implementer_session: sticky`** — same implementer subagent across sequential tasks on one plan/branch; **a selected task reviewer stays fresh**. SSOT → **`references/sticky-implementer-session.md`**.

> **Engine check:** engine `implementerSessionStickyRules` to validate the sticky resume decision above (no CLI form yet). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

**Narration:** at most one short line between tool calls — ledger and file paths carry the record.

**Continuous execution:** do not check in with the human between tasks. Stop only for BLOCKED, genuine ambiguity, or all tasks complete. When a plan declares `## Goal Checkpoints`, a planned CP pulse gates only its dependent downstream tasks; unrelated ready work continues in parallel, and `on-track` proceeds with zero human interruption (contract and recovery → `mstar-verification/references/shared/evidence-contract.md` § Goal checkpoints).

## Pre-flight plan scan

Before Task 1, scan plan once for:

- tasks contradicting Global Constraints
- plan-mandated items that review rubric would flag as defects

Batch all findings for the human in one message. If clean, proceed silently.

## Ready-task scheduling (PM only · Decision Rules)

Dispatch independent ready tasks concurrently after L2 worktree isolation. Keep one canonical per-plan SDD root; the primary coordinator alone updates its context.json and progress.md and records row state through public plan verbs against the ACTIVE store.db-backed authority, never raw state edits. Prepare context-dependent helper outputs serially. Each writable track has its own worktree/branch and immutable task-specific absolute brief/report/diff paths. Subdirectories are artifact namespaces, not another SDD root. Parallel leaves consume supplied paths directly, never shared-context helpers or mutable checkout selectors; do not share a writable session or implementer-session.json. Use fresh parallel implementers. Serialize only actual dependencies, overlapping ownership, a sticky session or delivery merge, naming the dependency. A reviewer may run alongside unrelated ready implementation. Only the coordinator reconciles returned evidence into the shared ledger and the addressed row.

**Rescheduling checkpoint:** a running background task is never a reason to stop scheduling. Re-run this ready-task check at the Phase-2 checkpoints named in **`mstar-iteration/references/phase-2-worktree-lease.md` §2.4** — that file is the single authoritative home for the five checkpoint names and their reason vocabulary, and they are deliberately not re-listed here — and start every authorized independent ready task before waiting for an unrelated running task or plan. Waiting is valid only when nothing useful is ready: state the wait reason once and do not re-check or remind on unchanged facts.

**Scope and credential boundary:** each brief carries the inherited plan id and absolute SDD/brief/report/diff paths. Leaf implementers/reviewers receive no coordinator session file/reference, token/revision, operation id or lifecycle authority. The single primary coordinator explicitly addresses the row for ordinary progress and, after QC/PM Acceptance and declared-route proof, direct complete; own current context may be derived and explicit constraints remain checked. Neither the leaf nor the coordinator invents a per-row identity, claim, transfer or preparation ceremony to advance valid recorded source/defaults.

**Dependent-task readiness:** review approval alone does not make a prerequisite available. PM serially integrates the reviewed prerequisite commits, then creates or updates the idle dependent worktree from that integrated state before recording its `BASE_SHA` and dispatching. For each required reviewed commit, record `git -C "$FEATURE_CWD" merge-base --is-ancestor <prerequisite-sha> <BASE_SHA>` with exit 0; a missing commit blocks only that dependent task. Do not move an active task's base; independent ready tasks continue concurrently.

## Per-task loop (PM only · Workflow)

1. Record `BASE_SHA` (never use `HEAD~1` later)
2. `mstar sdd workspace <plan-id>` → `SDD_DIR`（iteration L1 从 feature cwd 调用时：`MSTAR_CONTROL_ROOT=<main-repo-root>`（= **Git 派生的主 worktree 根**；Git 主 worktree 发现失败（`readMainWorktree` 返回 null）时 fail closed）或 `mstar sdd workspace <plan-id> <main-repo-root>`；显式 Git root 必须与派生主根 canonicalize 一致，delivery checkout/外来检出被拒而非静默重定向；probe 仅查 `status.json` 或任一 workflow snapshot 文件存在性，不校验 `workflows[]`（这是当前发现探针，不是 ACTIVE 状态读写路由）；无文件命中则使用主根下的固定 `.mstar`（`.agents/` 回退已退役），不因 linked worktree 缺文件而拒绝）
3. `mstar sdd task-brief <plan> N` → brief file
4. Dispatch implementer:
    - Copy the plan task's budget into the Assignment front matter key **`task_budget`** (shape → `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical); one-round capacity criterion → `mstar-artifacts/references/plan-quality-bar.md` item 7) — front matter is the only field contract, so a budget stated in the body declares nothing
    - **`sdd_implementer_session: fresh`** (default) — new subagent; templates: `references/implementer-prompt.md`
    - **`sdd_implementer_session: sticky`** — first task: same as fresh + write `{SDD_DIR}/implementer-session.json` with `host_agent_id`; later tasks: host **resume** + `references/implementer-continuation-prompt.md` (see **`references/sticky-implementer-session.md`**)
5. On `DONE`: `mstar sdd review-package BASE HEAD` → diff file
6. If the round's selection includes a task review (declared `--handoffs`, or a protected risk in `--risks`): dispatch **fresh** task reviewer — role **`code-reviewer`** (L2; **not** `qc-specialist*`; host fallback generic + C5b → `mstar-host` C5) — brief, implementer report, diff, Global Constraints, and the reviewer's own output **`REPORT_FILE`** = `{SDD_DIR}/task-N-review.md`; the Assignment carries `review_package_path` (the diff input) plus **`review_report_path`** = the same `{SDD_DIR}/task-N-review.md` — `references/task-reviewer-prompt.md` — **never** sticky resume for reviewers. Otherwise the selection is `taskReview: none`: skip to step 8 and record the unit with `review mode: none`
7. Fix loop for Critical/Important findings from a selected task review; re-review until approved. PM reads `{SDD_DIR}/task-N-review.md` — the L2 report, never the implementer's `task-N-report.md` — before appending step 8: the earned `Task quality` and partial findings stand for the reviewed scope, but assigned review scope left uncovered blocks task-complete and dependent release, so PM routes the remaining scope through a fresh/tightened reviewer dispatch; it never overwrites an `Approved` earned for checked scope or invents `Needs fixes` because the budget ended
8. Append progress.md with exactly one row per completed task — `review clean, review: task-N-review.md` after a selected L2 returned `Approved`, or `review mode: none` when the round's selection was `taskReview: none` (no L2 verdict exists to await); the clause follows that round's selection, while resume's `--task-review` defaults to **per-round**: omitted, each ledger row verifies its unit by its own clause, and explicit `selected`/`none` narrows it (§ Progress ledger) — then record the task with ordinary mstar plan progress under the workflow's primary coordinator and explicit plan address. Inspect the applied/replay receipt and resolve only a genuine conflict; retain applied components where the verb documents partial semantics. Keep sticky implementer-session.json last_task in sync. Never add raw snapshot writes, token copying, per-row bind or ownership transfer. Row scope/configuration/ledger semantics → mstar-artifacts/references/status-and-residuals.md; task/row integration → mstar-iteration/references/phase-2-worktree-lease.md; public parameters/recovery → mstar-use-cli/references/plan-and-workflow.md.
9. Release dependent tasks only after reviewed prerequisite commits are present in their assigned base, per Dependent-task readiness above; independent ready tasks need not wait

**Never** dispatch parallel writers without isolated worktrees and disjoint ownership. Merge their outputs serially before producing the plan review-package.
Serial delivery merge commits use the already-configured identity; missing/failing identity is Blocked, never fabricate or use per-commit identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).

Detail: **`references/file-handoffs.md`**.

> **Engine check:** run `mstar sdd workspace <plan-id>` / `mstar sdd task-brief <plan-file> <task-number>` / `mstar sdd review-package <base> <head>` (engine `assertBaseSha`, `sddWorkspace`, `taskBrief`, `reviewPackage`) to drive the loop steps above. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

> **On dsh:** implementer, selected-reviewer and plan-QC dispatches follow the mounted delegation channel — **Agent Teams** is the default on dsh for a root session with Team mode on (the `team_task_*` tools exist only then; one durable teammate per writable track, reused across that track's tasks; selected reviewers and the tri take no durable teammate seat and run as fresh-context `workflow` read-only children — shipped scripts under `packages/dsh/workflows/` and `packages/dsh/README.md`), **`subagent`** is the fallback (where continuation resume still applies: `implementer-session.json` + `references/implementer-continuation-prompt.md`, host row → `references/sticky-implementer-session.md` § Host mapping), and **`workflow`** carries read-only fan-out only. Board protocol, seat budget and wake discipline are not restated here → **`mstar-host`** → `mstar-host/references/host-quirks.md` § `dsh`.

## Implementer statuses

| Status | PM action |
|--------|-----------|
| DONE | review-package → selected task review, or direct ledger append when none was selected |
| DONE_WITH_CONCERNS | read concerns; fix scope issues before review |
| NEEDS_CONTEXT | provide context; re-dispatch. Budget overrun (the declared round cannot close its Files and gates) → split the task per `mstar-artifacts/references/plan-quality-bar.md` item 7 and re-dispatch with a fresh budget |
| BLOCKED | more context, split task, or escalate human — **never** same-model blind retry. Budget overrun → split the task per `mstar-artifacts/references/plan-quality-bar.md` item 7 and re-dispatch with a fresh budget |

## Reviewer ⚠️ items

`⚠️ Cannot verify from diff` does not block other findings. PM must resolve each before task complete.

## After all tasks

1. `mstar sdd review-package MERGE_BASE HEAD` → branch diff in `{SDD_DIR}/review/`
2. PM dispatches **plan QC (L3)** over the integrated deliverable — seats from `mstar review seats` (`--risks`; `--handoffs` selects a task review; `--tri "<owner>: <reason>"` is the only tri override) — with branch review-package path and report paths under `{SDD_DIR}/review/`; every selection writes `qc-consolidated.md`. Layer SSOT → **`mstar-review-qc/references/review-responsibility-boundaries.md`**. PM writes `{SDD_DIR}/review/qc-consolidated.md` and durable main-plan gate summary.
3. Critical/Important QC findings → fix assignments partitioned by ownership/dependency, then targeted re-review. Independent fixes run concurrently; PM retains the complete findings ledger. Fix rounds run on four mechanics — the per-task fix loop applies the same (`references/file-handoffs.md`):
    - **Unverified rounds count**: a fix round without verification evidence (reviewer not confirmed / report not on disk) is **not clean** — re-check and count the round; never enter the convergence branch.
    - **Complete ledger, scoped dispatch**: PM retains every open finding, including unverified items; each fix assignment carries only its owned findings and relevant fix delta. Unrelated findings do not expand a leaf task.
    - **Capped cross-round excerpt**: from round ≥2, the fix dispatch attaches only relevant prior findings and dispositions (advisory caps: ~500 words per round, ~1500 total — suggested values, not hard limits).
    - **Honest non-convergence**: open findings at wave close → list them in detail and state the disposition — re-feed to the next fix round **or** transfer to residual tracking — never silently close.
4. PM Acceptance → `mstar-harness-core` Done rules and `mstar-roles/references/project-manager/acceptance.md`. The primary coordinator then uses direct complete with independent QC, acceptance and declared-route proof: iteration verifies the real serial merge; standalone development verifies registered source; report-only needs QC/PM Acceptance under the policy declared at registration without invented Git. Task ledger completion is not row Done, and row Done does not discharge workflow delivery → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`.

## Progress ledger（Evidence）

PM at start: `cat {SDD_DIR}/progress.md`. Tasks marked complete are DONE — do not re-dispatch after compaction.

PM appends exactly one row per completed task, under one of two conditions: a selected L2 returned `Approved` → `Task N: complete (<base>..<head>, review clean, review: task-N-review.md)`; the round's selection was `taskReview: none` → `Task N: complete (<base>..<head>, review mode: none)`, with no L2 verdict to await. The `complete` line alone marks a verified unit; a task review report is an evidence pointer, never the only verification input. The row clause follows that round's selection; `mstar sdd resume --task-review <selected|none>` defaults to **per-round**: omitted, each ledger row verifies its unit by its own clause, while explicit `selected` accepts only `review clean, review:` rows and explicit `none` only `review mode: none` rows (a mixed ledger reads completely under the omitted default; explicit policies stay strict).

Minor findings → `## Minor (for plan QC)` section in same file.

> **Engine check:** engine `readProgressLedger` to read the ledger above (no CLI form yet). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Red flags (NEVER)

- Parallel implementers sharing a worktree, ownership, or session
- Paste plan, diffs, or task history into dispatch prompts
- Dispatch reviewer without diff file
- `HEAD~1` as review BASE
- Pre-judge reviewer ("do not flag", "at most Minor")
- Skip a selected task review or accept missing verdict
- Accept the L2 verdict from the message alone, or write L2 output to the implementer's `task-N-report.md` (the report is `{SDD_DIR}/task-N-review.md`)
- Mark a task complete or release dependents while a selected L2 review's scope is uncovered
- Re-dispatch tasks listed complete in ledger
- PM thread implements outside the bounded-lead rule (`mstar-roles/references/project-manager.md` § PM Execution Boundary)
- Sticky **resume** for task reviewers
- Resume implementer without `host_agent_id` in `implementer-session.json`

## CLI

The SDD helpers are engine-backed commands under **`mstar sdd`**（引擎 CLI；原 bash 脚本已移除，行为语义不变）。Run the `mstar` binary from any checkout; `MSTAR_CONTROL_ROOT` / `SDD_DIR` remain honored, while `MSTAR_HARNESS_DIR` is retired (the value is read and ignored, no `unset` required).

| Command | Usage |
|--------|--------|
| `mstar sdd workspace` | `PLAN_ID [CONTROL_ROOT]` → creates `{SDD_DIR}` under the verified main-worktree control harness (`MSTAR_CONTROL_ROOT` or 2nd arg when supplied); fail closed on Git main-worktree discovery failure or a supplied Git control root that is not main. `status.json` / snapshot existence is only a discovery probe, with directory / `.mstar` fallback; explicit non-Git standalone roots remain supported |
| `mstar sdd task-brief` | `PLAN_FILE TASK_N [OUTFILE]` |
| `mstar sdd review-package` | `BASE HEAD [OUTFILE]` |
| `mstar sdd check-context` | Action-seam gate against resolved SDD context; arguments and refusal recovery → command `--help` |

Developer check evidence: the task report's command plus its observed result; a retained log is optional. Route and citation rule → **`references/file-handoffs.md`** § Optional retained output. `mstar sdd exec` stays PM-only.

## References

- `references/file-handoffs.md` — open when passing PM↔implementer artifacts as files, writing `context.json` / `progress.md`, or recording fix-loop evidence; paths and fix-loop evidence
- `references/sticky-implementer-session.md` — open when choosing `fresh` vs `sticky` for a multi-task plan or resuming an implementer on another host; `fresh` vs `sticky`, ledger, host resume, micro-batch fallback
- `references/implementer-prompt.md` — open when dispatching an SDD implementer on a fresh session (first task or `sdd_implementer_session: fresh`)
- `references/implementer-continuation-prompt.md` — open when continuing the same implementer session for Task N>1 (`sdd_implementer_session: sticky`)
- `references/task-reviewer-prompt.md` — open when a selected task review is dispatched (spec compliance + code quality)
- `mstar-artifacts/references/plan-quality-bar.md` — open when dispatching SDD work, to check the plan meets the required self-containment standard; plan self-containment standard (plans must meet this before SDD dispatch)

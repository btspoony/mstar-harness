---
name: mstar-dispatch-gates
description: "Dispatch gates: four-identity permission matrix (`orche` / `mgr` / `pm` / `drt`), delegation boundaries, anti-recursion, parallel readiness, SDD review selection, leaf execution limits. Read before dispatch or leaf execution."
---

## Load order（必读顺序）

Read `mstar-harness-core` first. Same-repo worktree and QC/PM Acceptance checkout → `mstar-branch-worktree`; cross-session launch/send/read → `orche/references/channel.md`.

## Layer 0 identity × permission matrix（唯一权限裁决）

| Identity | May launch / dispatch | Product feature branch | Store plan / execution row | Issue capture | PR COMMENT review | Done / merge |
|---|---|---|---|---|---|---|
| `orche` | Lead (`pm`/`mgr`), `pm`+`mgr` sidecar, parallel `pm`s (`orche/references/dispatch.md`), one `drt` over channel, `<=3` read-only `drt`, or bounded `drt` `prototyper` in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` (`orche/references/anchor-prepare.md`) | no | no | yes (repo-scoped only: owner instruction/confirmed steering/portfolio triage) | no | Done no; merge execution no; PR Merge Sign-Off denied by default — only with recorded opt-in Owner delegation for exact PR + head SHA and all merge gates passing (`orche/references/wish-handoff.md`) |
| `mgr` | Bounded `drt` seats for non-delivery work (sidecar Collector/Verifier, multi-screen prototype + blind `verifier` pre-check in `{NOTES_DIR}`, audit/PR, E2E, research) | no | no | yes (confirmed findings) | yes as the owning synthesis seat; never `APPROVE` / `REQUEST_CHANGES` | no |
| `pm` / `pm-iteration` | Bounded `drt` delivery seats for one plan or iteration | yes (delivery lifecycle) | yes (sole writer of plan/execution rows and Done) | yes (confirmed findings, plan-scoped or unscoped) | yes as the owning synthesis seat; never `APPROVE` / `REQUEST_CHANGES` | Done yes; merge only per recorded policy |
| `drt` | none (zero delegation) | scoped unit only | no | no | no | no |

Methods state *how*; this matrix decides *who* may fan out seats, post a review, capture an issue or write lifecycle rows. `project-manager` is never a dispatch target; a `drt` seat needing a second seat returns `Blocked` to its dispatcher.

## 🚨 承接方：如果你是 leaf executor，先读本节！（身份锁 + 反递归红线）

身份锁与零二次派发是硬门禁；完整红线、Direct invocation 与 leaf 契约 → **`references/leaf-executor-contract.md`** 与 **`mstar-roles/references/_shared/leaf-executor-core.md`** § Shared anti-recursion NEVER。

> **Engine 执行范围（caller-scoped，#156）**：caller / target 判定与宿主 dispatcher binding 细节 → **`references/leaf-executor-contract.md`**。

## Decision Rules（派发硬门禁）

- **Leaf identity lock（承接方）**：`delegation` 缺省即 leaf（引擎派生 `forbidden`；已退役键拒为 `document.frontmatter.unknown`）；`execute_as` 锁身份、零二次派发，需第二席位写 `## Blocked`。细则 → **`references/leaf-executor-contract.md`**、`mstar-roles/references/_shared/leaf-executor-core.md`。
- **Plan 作用域与 credential 不下发（preflight 强制）**：
  - **Inherited leaf scope:** pass the front matter `plan_id` and absolute `plan_path` / `sdd_dir` unchanged (the control harness root is derived from Git `readMainWorktree`, not a frontmatter key). Children never choose a new plan, write workflow/root/shared projections or release integration exclusion. Missing/relative/self-selected scope means dispatch incomplete.
  - **Coordinator context never goes to a leaf:** session JSON paths/references, row revisions or full execution tokens and operation IDs stay with the primary coordinator. Leaves receive only their task scope and paths; report a mismatched Assignment without assuming workflow authority.
  - **`project-manager` is never a dispatch target:** PM is the primary-session coordinator, not a subagent or a second per-row primary. Any invoke targeting project-manager is a dispatch defect (`mstar-roles/references/project-manager.md` § Primary coordinator authority).
- **调度防串扰**：只有矩阵授权身份可以增加/并行 subagent；承接方默认不得二次分派，`drt` 叶节点零二次派发。`execute_as: <role-id>` = 承接方亲自完成本单，不是再起同名 subagent。Assignment 正文中的 role 引用默认 plain id；宿主 mention hygiene 见 **`mstar-host`**。Per-task informal review 禁用 `qc-specialist*`，用 `code-reviewer`；正式 QC 与 acceptance 分别归 `mstar-review-qc` 与 PM。
- **PR feedback 归属**：记入 PM Task Board、路由 CI/review finding 给 owning session、仅在不可恢复时替换 owner → **`references/pr-feedback-ownership.md`**。

## 并发分派完整性门禁（PM 强制 · Evidence）

席位选择、同消息规则、SDD 波次与并行写隔离 → **`references/parallel-and-qc-dispatch.md`**。

## SDD implement 波次（PM only）

详细流程 → **`references/parallel-and-qc-dispatch.md`**。

## 并行规则（摘要）

完整规则 → **`references/parallel-and-qc-dispatch.md`**。

## Specialist review-and-edit dispatch

角色与编辑边界 → **`references/specialist-review-and-edit.md`**。

## 反模式（派发）

反模式清单 → **`references/specialist-review-and-edit.md`**。

## Workflow

派发顺序：承接方读顶部 IDENTITY 块 → PM 先写 6–8 最小意图键（`execute_as`、`task_category`、`working_branch`、`worktree_path`、`task_budget`、`plan_id`；review 用 `budget`+`return_shape`；schema → `dispatch-and-assignment.md`）→ 同消息发满 N 次 invoke（N = `mstar review seats`）→ L1/L2 写隔离 → SDD 按依赖并行 implement+reviewer → `{SDD_DIR}/review/` → plan QC（`--pr-bot`+`risks: []` 选 0 席，否则单席；dual 需 override；`inline` 单席；→ **`mstar-review-qc`** § 分派时机）。

## Evidence

- 派发以**真实 invoke** 计数：Assignment 已写、invoke 为零（paste-only）或漏写角色绑定字段导致静默回退 generic worker，均判 **dispatch-incomplete**，不得进入下一 gate。

> **Engine check:** run `mstar roles dispatch <assignment-file> [--branch <branch>]` to validate the Assignment front matter (field contract → `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical); default-branch gate → `mstar-branch-worktree/references/branch-authorization-and-policy.md` § "Git 功能分支门禁（业务仓库）"). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
- 同仓写隔离在 invoke 前由 `mstar worktree verify`（L1/L2/delivery-check）验证；红最终树阻断派发或发布（完整说明 → **`references/parallel-and-qc-dispatch.md`**）。
- Leaf 命令可达性与 CLI/MCP 分歧由 `packages/commands/src/coordinator-seat.test.ts` 的现算 corpus 断言钉住（→ **`references/leaf-executor-contract.md`**）。

## References

- Open **`references/leaf-executor-contract.md`** when acting as a leaf executor or issuing a dispatch where identity lock, leaf command reachability, direct owner boundary or caller-scoped engine scope matters.
- Open **`references/parallel-and-qc-dispatch.md`** when a round declares parallel dispatch, selects QC seats, runs an SDD wave, or needs the L1/L2/delivery-check engine verification.
- Open **`references/pr-feedback-ownership.md`** when recording a PR's owning implementer session, routing CI/review findings, or replacing an unrecoverable owner.
- Open **`references/specialist-review-and-edit.md`** when dispatching a document-editing specialist, running Phase 1 Review & Edit, or checking dispatch anti-patterns.
- Open **`mstar-roles/references/_shared/leaf-executor-core.md`** when self-checking anti-recursion red lines and direct-invocation behavior.

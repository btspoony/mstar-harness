---
name: mstar-dispatch-gates
description: "Dispatch gates: four-identity permission matrix (`orche` / `mgr` / `pm` / `drt`), delegation boundaries, anti-recursion, parallel readiness, SDD review selection, leaf execution limits. Read before dispatch or leaf execution."
---

## Load order（必读顺序）

Read `mstar-harness-core` first. Same-repo worktree and QC/PM Acceptance checkout → `mstar-branch-worktree`; cross-session launch/send/read → `orche/references/channel.md`.

## Layer 0 identity × permission matrix（唯一权限裁决）

| Identity | May launch / dispatch | Product feature branch | Store plan / execution row | Issue capture | PR COMMENT review | Done / merge |
|---|---|---|---|---|---|---|
| `orche` | A lead (`pm` / `mgr`), a co-launched `pm` + `mgr` sidecar, or parallel `pm` tracks in isolated sibling worktrees per `orche/references/dispatch.md`, or one standalone `drt` over a channel; a lightweight read-only `drt` fan-out of at most 3 seats | no | no | no | no | no |
| `mgr` | Bounded `drt` seats for persistent multi-`drt` non-delivery work (async sidecar Collector/Verifier, audit/PR seats, E2E, research) | no | no | yes (confirmed findings) | yes as the owning synthesis seat; never `APPROVE` / `REQUEST_CHANGES` | no |
| `pm` / `pm-iteration` | Bounded `drt` delivery seats for one plan or iteration | yes (delivery lifecycle) | yes (sole writer of plan/execution rows and Done) | yes (confirmed findings, plan-scoped or unscoped) | yes as the owning synthesis seat; never `APPROVE` / `REQUEST_CHANGES` | Done yes; merge only per recorded policy |
| `drt` | none (zero delegation) | scoped unit only | no | no | no | no |

Methods (`mstar-audit`, `mstar-e2e`, `mstar-verification`, …) state *how*; this matrix decides *who* may fan out seats, post a PR review, capture an issue or write lifecycle rows. `project-manager` is never a dispatch target; a `drt` seat needing a second seat returns `Blocked` to its dispatcher.

## 🚨 承接方：如果你是 leaf executor，先读本节！（身份锁 + 反递归红线）

- **`delegation: forbidden`（或未写）→ 你是 leaf executor**：`execute_as` 是身份锁，不是编排许可；工作在本会话内亲自完成，命中 Assignment 顶部禁令即停止并亲自完成或 `## Blocked`。
- **Layer 0 下叶执行者零二次派发**：即使 `delegation: allowed (...)`，leaf executor 也不得派发或调用 `Task` / subagent；需要第二席位时写 `## Blocked`。
- 完整红线、Direct invocation 与 leaf 契约 → **`references/leaf-executor-contract.md`** 与 **`mstar-roles/references/_shared/leaf-executor-core.md`** § Shared anti-recursion NEVER。

> **Engine 执行范围（caller-scoped，#156）**：caller / target 判定与宿主 dispatcher binding 细节 → **`references/leaf-executor-contract.md`**。

## Decision Rules（派发硬门禁）

- **Leaf identity lock（承接方）**：`delegation: forbidden` 或未写即 leaf executor；`execute_as` 是身份锁，零二次派发，需要第二席位写 `## Blocked`。完整红线、leaf 可执行命令契约、direct owner boundary 与 caller-scoped engine 执行范围 → **`references/leaf-executor-contract.md`**；共享清单 → **`mstar-roles/references/_shared/leaf-executor-core.md`**。
- **Plan 作用域与 credential 不下发（preflight 强制）**：
  - **Inherited leaf scope:** pass the front matter `plan_id`, absolute `plan_path` / `sdd_dir` / `control_harness_root` unchanged. Children never choose a new plan, write workflow/root/shared projections or release integration exclusion. Missing/relative/self-selected scope means dispatch incomplete.
  - **Coordinator context never goes to a leaf:** session JSON paths/references, row revisions or full execution tokens and operation IDs stay with the primary coordinator. Leaves receive only their task scope and paths; report a mismatched Assignment without assuming workflow authority.
  - **`project-manager` is never a dispatch target:** PM is the primary-session coordinator, not a subagent or a second per-row primary. Any invoke targeting project-manager is a dispatch defect (`mstar-roles/references/project-manager.md` § Primary coordinator authority).
- **调度防串扰**：只有矩阵授权身份可以增加/并行 subagent；承接方默认不得二次分派，`drt` 叶节点零二次派发。`execute_as: <role-id>` = 承接方亲自完成本单，不是再起同名 subagent。Assignment 正文中的 role 引用默认 plain id；宿主 mention hygiene 见 **`mstar-host`**。Per-task informal review 禁用 `qc-specialist*`，用 `code-reviewer`；正式 QC 与 acceptance 分别归 `mstar-review-qc` 与 PM。
- **并发与 QC 席位**：文案并发与工具并发两条门禁须同时满足；host 封装限制不构成串行理由。席位选择、同消息规则、SDD implement 波次、并行写隔离与 L2 最终树事实 → **`references/parallel-and-qc-dispatch.md`**；同时读 **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`** 与 **`mstar-review-qc`** § 分派时机。
- **PR feedback 归属**：记入 PM Task Board、路由 CI/review finding 给 owning session、仅在不可恢复时替换 owner → **`references/pr-feedback-ownership.md`**。
- **Specialist review-and-edit 与派发反模式**：文档编辑类专业角色的直接编辑、Phase 1 角色选择与反模式清单 → **`references/specialist-review-and-edit.md`**。

## 并发分派完整性门禁（PM 强制 · Evidence）

文案并发与工具并发两条门禁须同时满足；席位选择、同消息规则与宿主绑定字段 → **`references/parallel-and-qc-dispatch.md`** 与 **`mstar-host`**。

## SDD implement 波次（PM only）

依赖驱动并行 ready tasks、fresh task reviewer 与 `review-package` → **`references/parallel-and-qc-dispatch.md`**。

## 并行规则（摘要）

工具并发与同仓写隔离两条门禁均须满足；cross-plan/within-plan、`write_domain: control` 与串行 delivery merge lease → **`references/parallel-and-qc-dispatch.md`**。

## Specialist review-and-edit dispatch

文档编辑类专业角色的直接编辑、Phase 1 角色选择 → **`references/specialist-review-and-edit.md`**。

## 反模式（派发）

派发反模式清单 → **`references/specialist-review-and-edit.md`**。

## Workflow

派发检查顺序：承接方先读 Assignment 顶部 **IDENTITY / 反模式块**确认 leaf 身份（反递归红线）→ PM 核对字段契约（`execute_as` / `delegation` / 角色绑定字段；**先自检字段再发送**）→ 同一条消息**一次性发满 N 次** invoke（工具并发；N = `mstar review seats` 选出的席位数）→ 派发前完成同仓写隔离（L1/L2 worktree）→ SDD 按 ready-task 依赖并行 implement + fresh reviewer（被选中时）→ task 全完成后 `{SDD_DIR}/review/` review-package → **按选择派 plan QC**（默认单席；tri 显式 override；`inline` 单席例外；席位 → **`mstar-review-qc`** § 分派时机）。准备用 read/bash 不计入 N，且与派发回合分离（**未齐不发**）。

## Evidence

- 派发以**真实 invoke** 计数：Assignment 已写、invoke 为零（paste-only）或漏写角色绑定字段导致静默回退 generic worker，均判 **dispatch-incomplete**，不得进入下一 gate。

> **Engine check:** run `mstar roles dispatch <assignment-file> [--branch <branch>]` to validate the Assignment front matter (field contract → `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical); default-branch gate → `mstar-branch-worktree` SKILL.md § "Git 功能分支门禁（业务仓库）"). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
- 同仓写隔离在 invoke 前由 `mstar worktree verify`（L1/L2/delivery-check）验证；红最终树阻断派发或发布（完整说明 → **`references/parallel-and-qc-dispatch.md`**）。
- Leaf 命令可达性与 CLI/MCP 分歧由 `packages/commands/src/coordinator-seat.test.ts` 的现算 corpus 断言钉住（→ **`references/leaf-executor-contract.md`**）。

## References

- Open **`references/leaf-executor-contract.md`** when acting as a leaf executor or issuing a dispatch where identity lock, leaf command reachability, direct owner boundary or caller-scoped engine scope matters.
- Open **`references/parallel-and-qc-dispatch.md`** when a round declares parallel dispatch, selects QC seats, runs an SDD wave, or needs the L1/L2/delivery-check engine verification.
- Open **`references/pr-feedback-ownership.md`** when recording a PR's owning implementer session, routing CI/review findings, or replacing an unrecoverable owner.
- Open **`references/specialist-review-and-edit.md`** when dispatching a document-editing specialist, running Phase 1 Review & Edit, or checking dispatch anti-patterns.
- Open **`mstar-roles/references/_shared/leaf-executor-core.md`** when self-checking anti-recursion red lines and direct-invocation behavior.

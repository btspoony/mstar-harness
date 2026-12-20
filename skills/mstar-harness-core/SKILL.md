---
name: mstar-harness-core
description: "Lifecycle and authorization authority. Use for lifecycle, authorization, Done, routing, or CLI/plugin version drift."
---

# Morning Star Harness Core（晨星核心）

唯一全局入口与裁决层；冲突以本 skill 为准。

## 与其它 `mstar-*` skill 的加载契约

- 本 skill 持有 lifecycle / authorization、状态机、Done、门禁、路由与 Boot；identity / preset 归 **`mstar-roles`**；四身份权责矩阵归 **`mstar-dispatch-gates`**。
- Layer 3 纯领域方法（`mstar-verification`、`mstar-audit`、`mstar-wish`、`mstar-prepare`、`mstar-coding-behavior`、`mstar-design-md`、`mstar-design-system`、`mstar-doc-corpus`、`mstar-knowledge`、`mstar-prose`、`mstar-solution-options`、`mstar-skill-authoring`、`mstar-feedback`、`mstar-e2e`）声明 `Lifecycle-independent (Layer 3 pure domain method)`，按需加载、不要求 core-first；生命周期专题消费它们时以指针引用。standalone task pack（`mstar-wish`）走 **`references/entry-contract.md` § Standalone task-pack boot**，需要 lifecycle / authorization / role / host 时交接 lead。每任务只加载 **1–3** 个专题；`none` 保留 identity、shared-leaf authorization、anti-recursion 与 evidence obligations。
## Standalone harness（`mstar-*` 自洽）

规则 → **`references/execution-contract.md` § Standalone harness**；新增 skill / command / 加载依赖时读取。

## 信息源优先级

用户 > 项目 `AGENTS.md` / `CLAUDE.md` > knowledge > `mstar-*` skills > `mstar-roles`；未覆盖的冲突暂停升级，knowledge 永不高于用户/项目规则。细节 → **`references/execution-contract.md` § Information priority**。

## Entry contract

Mode / View / Boot / Authority / Exit / Escalation → **`references/entry-contract.md`**。

## 最小交付循环

Per-plan：`specify → clarify → plan` → `plan(locked) → tasks → implement`（多任务默认 SDD）→ independent QC + **PM Acceptance** → Done（`inline` 例外不变）→ compound（development）→ 交付与终态清理；`verification/report-only` 按登记的完成策略，不强制 PR/compound。权威 → **`mstar-artifacts/references/plan-workflow-lifecycle-contract.md`**。

Iteration：`start → [per-plan × N]`；layer PR 与执行并行 → `iteration-close` → 非空 close-delta → 整链证明 → Workflow Close Out。merge 按 `pr_merge_policy` 独立授权，缺失即停回 Phase 1；未解决 thread 清零或逐条 waive + 两次确认。权威 → **`mstar-roles/references/project-manager/pr-delivery.md`**。

Lead 捕获 confirmed finding 为 issue；捕获只记证据、处置独立授权，open issue 是 residual SSOT；read-only 只报告。权威 → **`mstar-collaboration`「Issue capture」**。

## 加载约定（强制）

Boot chain → **`references/entry-contract.md`**；角色追加读物 → **`mstar-roles`** § Load Order。细则 → **`references/execution-contract.md` § Loading conventions**。

## 状态机

`Todo` → `InProgress` → `InReview` → `Done` | `Blocked`

- Done sign-off belongs solely to the primary project-manager after evidence-backed PM Acceptance; the authoritative row write uses that coordinator's direct complete operation with independent QC, acceptance and declared-route proof. Leaf agents never write Done.
- The primary coordinator uses revisable prepare, progress and direct complete; no per-row PM identity/bind/claim, sealed Assignment or transfer protocol. Default cleanup is allow-residual. Ordinary metadata/defaults need no ceremonial prepare record.

ACTIVE 字段、四 authority lane、discard / legacy → **`references/execution-contract.md` § Execution state**。

## Task category（路由摘要）

路由、派发、长任务与 Tracked Follow-up Gate → **`references/routing-and-long-task.md`**。

## `@explore` 边界

Explore 替代、只读辅助与转包 → **`references/routing-and-long-task.md` § Explore boundary**。

## 长任务纪律

可追踪清单与 Tracked Follow-up Gate → **`references/routing-and-long-task.md` § Long-task discipline**。

## 专题 skill 索引

| Skill | 职责 |
|-------|------|
| `mstar-harness-core` | 入口、状态机、护栏 |
| `mstar-use-cli` | CLI 契约 |
| `mstar-prepare` | Layer 3 上游锚点与下游锁 plan 绑定（`orche`/`mgr`/`pm`/`pm-iteration`） |
| `mstar-phase-gates` | Prepare/Execute 门禁 |
| `mstar-solution-options` | owner-choice 方案 |
| `mstar-feedback` | 单任务反馈导出 |
| `mstar-iteration` | 迭代生命周期 |
| `mstar-dispatch-gates` | 派发、反递归 |
| `mstar-sdd` | SDD 交接、审查 |
| `mstar-branch-worktree` | 分支、worktree |
| `mstar-conventions` | 路径、产物 |
| `mstar-artifacts` | plan、review、store |
| `mstar-collaboration` | issue、milestone |
| `mstar-design-md` | DESIGN.md |
| `mstar-design-system` | prototype handoff and baseline parity |
| `mstar-verification` | evidence collection and independent product judgment |
| `mstar-review-qc` | QC 编排 |
| `mstar-coding-behavior` | 工程、审查 |
| `mstar-knowledge` | 知识结晶 |
| `mstar-doc-corpus` | knowledge/specs/ADR |
| `mstar-skill-authoring` | skill 撰写 |
| `mstar-prose` | HEAD 可解性 |
| `mstar-audit` | codebase/PR/security |
| `mstar-wish` | product wish |
| `mstar-pr-loop` | PR review→fix |
| `mstar-e2e` | 独立 E2E |
| `mstar-collaboration` | Linear mirror |
| `mstar-collaboration` | remote provider |
| `mstar-roles` | 角色、preset |
| `mstar-host` | 宿主检测与适配 |

## Layer 0 execution identities

`orche`（顶层跨会话总控，直面 Owner、拉起/巡检/纠偏）→ 中层 Lead `pm` / `pm-iteration`（研发交付）与 `mgr`（持久多 `drt` 非交付编排）→ `drt`（单席位叶执行）。权责与禁止项唯一裁决 → **`mstar-dispatch-gates`** § Layer 0 identity × permission matrix；入口契约 → **`references/entry-contract.md`**。

## 宿主 `mstar-host`

仅在 entry spelling、Plan mode、dispatch、runtime 或 skill-root 需要时加载；direct startup 不预载。

## 版本对齐（CLI ↔ host 插件）

检查、更新方向与触发 → **`references/execution-contract.md` § Version alignment**；仅漂移或用户要求时读取。

## 定向执行与验证边界

范围、验证授权、摩擦预算与完成 → **`references/verification-boundaries.md`**；run outcome / 恢复 → **`references/run-outcome.md`**。实现、审查、验收前读取。

## 核心研发守则

不变量 → **`references/execution-contract.md` § Engineering invariants**；实践 → **`mstar-coding-behavior`**。

## 护栏（不变量）

- 未经用户同意不改宿主配置与凭据；行为变更须有验证证据。
- 业务仓默认功能分支（Assignment `branch_policy` 例外）→ **`mstar-branch-worktree`**。
- **Dev 三角**：`@fullstack-dev` 后端；UI → `@frontend-dev`；第二轨 → `@fullstack-dev-2`（`mstar-roles`）。
- 工期仅 agent-oriented → **`mstar-conventions`**；plan artifacts 落 `{PLAN_DIR}`。
- PM Assignment 键名英文；正文可中文；产出/报告默认英文。

## 升级触发

验收模糊、评审冲突、重复失败或根因不收敛 → 升级报告（状态、方案、推荐路径）。

专题规则见上表。

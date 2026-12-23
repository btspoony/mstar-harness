---
name: mstar-harness-core
description: "Lifecycle and authorization authority. Use for lifecycle, authorization, Done, routing, or CLI/plugin version drift."
---

# Morning Star Harness Core

唯一全局入口与裁决层；冲突以本 skill 为准。

## 与其它 `mstar-*` skill 的加载契约

- 本 skill 持有 lifecycle / authorization、状态机、Done、门禁、路由与 Boot；identity / preset → `mstar-roles`；四身份矩阵 → `mstar-dispatch-gates`。
- Layer 3 纯领域方法（声明 `Lifecycle-independent (Layer 3 pure domain method)`，按需加载、不要求 core-first）：`mstar-verification`、`mstar-audit`、`mstar-wish`、`mstar-prepare`、`mstar-coding-behavior`、`mstar-design-md`、`mstar-design-system`、`mstar-doc-corpus`、`mstar-knowledge`、`mstar-prose`、`mstar-solution-options`、`mstar-skill-authoring`、`mstar-feedback`、`mstar-e2e`、`mstar-collaboration`、`mstar-pr-loop`、`mstar-conventions`、`mstar-use-cli`、`mstar-man`、`mstar-blast-radius`、`mstar-perf`。
- Standalone task pack → `references/entry-contract.md` § Standalone task-pack boot。每任务加载 1–3 专题；`none` 保留身份与证据义务。

## Standalone harness（`mstar-*` 自洽）

规则 → **`references/execution-contract.md` § Standalone harness**。

## 信息源优先级

用户 > 项目 `AGENTS.md` / `CLAUDE.md` > knowledge > `mstar-*` skills > `mstar-roles`。细节 / standalone harness / 加载细则 / 版本对齐 / 研发守则 → **`references/execution-contract.md`**。

## Entry contract

Mode / View / Boot / Authority / Exit / Escalation → **`references/entry-contract.md`**。

## 最小交付循环

- Per-plan：`specify → clarify → plan(locked) → tasks → implement`（多任务默认 SDD）→ QC + **PM Acceptance** → Done → compound → 交付收口 → **`mstar-artifacts/references/plan-workflow-lifecycle-contract.md`**。
- Iteration：`start → [per-plan × N] → iteration-close → 整链证明 → Workflow Close Out`；merge 按 `pr_merge_policy` 独立授权，缺失即停 → **`mstar-delivery/references/pr-delivery.md`**。
- Confirmed finding 由 lead 捕获为 issue（证据记录 ≠ 处置授权）→ **`mstar-collaboration`「Issue capture」**。

## 加载约定（强制）

Boot → `references/entry-contract.md`；细则 → **`references/execution-contract.md` § Loading conventions**。

## 状态机

`Todo` → `InProgress` → `InReview` → `Done` | `Blocked`。Done 仅归 primary `project-manager`（经 PM Acceptance，不含 leaf）。仅用可修订 prepare/progress/complete，默认 allow-residual。细节 → **`references/execution-contract.md` § Execution state**。

## Task category（路由摘要）

## `@explore` 边界

## 长任务纪律

路由、派发、`@explore`、Tracked Follow-up Gate → **`references/routing-and-long-task.md`**。

## 专题 skill 索引

| Skill | 职责 |
|-------|------|
| `mstar-harness-core` | 入口、状态机、护栏 |
| `mstar-use-cli` | Layer 3 CLI 契约 |
| `mstar-prepare` | Layer 3 上游锚点与下游锁 plan 绑定 |
| `mstar-phase-gates` | Prepare/Execute 门禁 |
| `mstar-solution-options` | owner-choice 方案 |
| `mstar-feedback` | 单任务反馈导出 |
| `mstar-iteration` | 迭代生命周期 |
| `mstar-delivery` | PR 交付（publish、description、merge-ready、merge authorization） |
| `mstar-dispatch-gates` | 派发、反递归 |
| `mstar-sdd` | SDD 交接、审查 |
| `mstar-branch-worktree` | 分支、worktree |
| `mstar-conventions` | Layer 3 路径、产物 |
| `mstar-artifacts` | plan、review、store |
| `mstar-collaboration` | Layer 3 仓库协作 |
| `mstar-design-md` | DESIGN.md |
| `mstar-design-system` | prototype handoff and baseline parity |
| `mstar-verification` | evidence collection and judgment |
| `mstar-review-qc` | QC 编排 |
| `mstar-coding-behavior` | 工程、审查 |
| `mstar-knowledge` | 知识结晶 |
| `mstar-doc-corpus` | knowledge/specs/ADR |
| `mstar-skill-authoring` | skill 撰写 |
| `mstar-prose` | HEAD 可解性 |
| `mstar-audit` | codebase/PR/security |
| `mstar-wish` | product wish |
| `mstar-pr-loop` | Layer 3 PR review→fix |
| `mstar-e2e` | 独立 E2E |
| `mstar-man` | Layer 3 交互手册与入口路由 |
| `mstar-blast-radius` | Layer 3 变更爆炸半径与安全实证 |
| `mstar-perf` | Layer 3 性能评测防伪与爬坡取证 |
| `mstar-roles` | 角色、preset |
| `mstar-host` | 宿主检测与适配 |

## Layer 0 execution identities

`orche`（跨会话总控）→ `pm` / `pm-iteration`（交付）与 `mgr`（非交付多 `drt`）→ `drt`（单席位叶执行）。矩阵 → **`mstar-dispatch-gates`**；入口 → **`references/entry-contract.md`**。

## 宿主 `mstar-host`

仅在 entry spelling、Plan mode、dispatch、runtime 或 skill-root 需要时加载。

## 定向执行与验证边界

范围、验证授权、摩擦预算与完成 → **`references/verification-boundaries.md`**；run outcome / 恢复 → **`references/run-outcome.md`**。

## 核心研发守则

不变量 → **`references/execution-contract.md` § Engineering invariants**；实践 → **`mstar-coding-behavior`**。

## 护栏（不变量）

- 未经用户同意不改宿主配置与凭据；行为变更须有验证证据。
- 业务仓默认功能分支 → **`mstar-branch-worktree`**。
- Dev 三角：`@fullstack-dev` 后端 / `@frontend-dev` UI / `@fullstack-dev-2` 第二轨（`mstar-roles`）。
- 工期仅 agent-oriented → **`mstar-conventions`**；plan artifacts 落 `{PLAN_DIR}`。
- PM Assignment 键名英文，正文可中文，产出/报告默认英文。

## 升级触发

验收模糊、评审冲突、重复失败或根因不收敛 → 升级报告（状态、方案、推荐路径）。

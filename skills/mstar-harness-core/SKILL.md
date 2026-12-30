---
name: mstar-harness-core
description: "Lifecycle and authorization authority. Use for lifecycle, authorization, Done, routing, or CLI/plugin version drift."
---

# Morning Star Harness Core

唯一全局入口与裁决层；冲突以本 skill 为准。

## 与其它 `mstar-*` skill 的加载契约

Layer 3 methods 按需加载；Standalone task pack → `references/entry-contract.md` § Standalone task-pack boot。每任务 1–3 专题；`none` 保留身份与证据义务。

## Standalone harness（`mstar-*` 自洽）

规则 → **`references/execution-contract.md` § Standalone harness**。

## 信息源优先级

用户 > 项目 `AGENTS.md` / `CLAUDE.md` > decisions > specs > knowledge > ADR > `mstar-*` skills > `mstar-roles`。细则 / standalone harness / 版本对齐 / 研发守则 → **`references/execution-contract.md`**。

## Entry contract

Mode / View / Boot / Authority / Exit / Escalation → **`references/entry-contract.md`**。

## 最小交付循环

- **Direct Contract:** Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier` (default model) → `Review-Once`; no mandatory execution-store, plan-run or workspace commands.
- **Coordination Ledger:** `N >= 2` writers, stacked iterations or recovery only; run ledger records ownership, interfaces, merge order, Steering Memos and checkpoints.
- **Strict Review-Once (2A):** PR-bot repos: zero local static seats after writing; no local re-review of bot-fix deltas after PR open. Push Draft/Ready for `mstar-inspector` + CI; high-risk designs may take one pre-write challenge. No-bot/offline: one unified `code-reviewer` is optional.
- **Lifecycle:** plan → implement → acceptance → Done → close (`mstar-artifacts`); iteration close/merge → `mstar-delivery`.

## 加载约定（强制）

Boot → `references/entry-contract.md`；细则 → **`references/execution-contract.md` § Loading conventions**。

## 状态机

`Todo` → `InProgress` → `InReview` → `Done` | `Blocked`；权威：`{RUNS_DIR}/<run-id>/ledger.json`，公共操作：`mstar run init|track|status|land|archive --run <id>`。Done 归 primary `pm`（经 PM Acceptance，不含 leaf）→ **`references/execution-contract.md` § Execution state**。

## Task category（路由摘要）

`visual` / `deep` / `quick` / `logic` / `ops` / `docs` / `audit`；`quick` 不豁免 Prepare，新 CLI/API/多模块不得标为 `quick` → **`references/routing-and-long-task.md` § Task category**。

## `@explore` 边界

已分派角色不得用 `@explore` 代替交付或转包子代理；只读摸底用会话内 `glob`/`grep`/`read` → **`references/routing-and-long-task.md` § Explore boundary**。

## 长任务纪律

路由、派发、`@explore`、Tracked Follow-up Gate → **`references/routing-and-long-task.md`**.

## 专题 skill 索引

| Skill | 职责 |
|-------|------|
| `mstar-harness-core` | lifecycle/authority |
| `mstar-use-cli` | Layer 3 CLI 契约 |
| `mstar-prepare` | outcome framing |
| `mstar-phase-gates` | Prepare/Execute 门禁 |
| `mstar-solution-options` | owner-choice 方案 |
| `mstar-feedback` | 单任务反馈导出 |
| `mstar-iteration` | iteration |
| `mstar-delivery` | PR 交付 |
| `mstar-dispatch-gates` | 派发、反递归 |
| `mstar-sdd` | SDD 交接、审查 |
| `mstar-branch-worktree` | 分支、worktree |
| `mstar-conventions` | Layer 3 路径、产物 |
| `mstar-artifacts` | ledger、quality bar、artifact |
| `mstar-collaboration` | Layer 3 仓库协作 |
| `mstar-design-md` | DESIGN.md |
| `mstar-design-system` | prototype handoff and baseline parity |
| `mstar-verification` | evidence collection and judgment |
| `mstar-audit` | unified read-only review |
| `mstar-coding-behavior` | 工程、审查 |
| `mstar-knowledge` | 知识结晶 |
| `mstar-doc-corpus` | knowledge/specs/ADR/decisions |
| `mstar-skill-authoring` | skill 撰写 |
| `mstar-prose` | HEAD 可解性 |
| `mstar-wish` | product wish |
| `mstar-pr-loop` | Layer 3 PR review→fix |
| `mstar-e2e` | 独立 E2E |
| `mstar-man` | manual/routing |
| `mstar-blast-radius` | blast radius |
| `mstar-perf` | performance |
| `mstar-roles` | 角色、preset |
| `mstar-host` | 宿主检测与适配 |

## Layer 0 execution identities

`orche`（跨会话总控）→ `pm` / `pm-iteration`（交付）与 `mgr`（非交付多 `drt`）→ `drt`（单席位叶执行）。矩阵 → **`mstar-dispatch-gates`**；入口 → **`references/entry-contract.md`**。

## 宿主 `mstar-host`

需要宿主适配时加载。

## 定向执行与验证边界

范围、验证授权、摩擦预算与完成 → **`references/verification-boundaries.md`**；恢复 → **`references/run-outcome.md`**。

## 核心研发守则

不变量 → **`references/execution-contract.md` § Engineering invariants**；实践 → **`mstar-coding-behavior`**。

## 护栏（不变量）

- 未经同意不改宿主配置与凭据；行为变更须有验证证据。
- 业务仓默认功能分支 → **`mstar-branch-worktree`**。
- Dev 三角：`@fullstack-dev` 后端 / `@frontend-dev` UI / `@fullstack-dev-2` 第二轨（`mstar-roles`）。
- 工期仅 agent-oriented → **`mstar-conventions`**；plan artifacts → `{PLAN_DIR}`。
- PM Assignment 键名英文，正文可中文，产出/报告默认英文。

## 升级触发

验收模糊、评审冲突、重复失败或根因不收敛 → 升级报告（状态、方案、推荐路径）。

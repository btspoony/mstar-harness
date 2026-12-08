---
name: mstar-harness-core
description: "Lifecycle and authorization authority: delivery loop, state machine, Done ownership, task-category routing, topic index. Use for lifecycle, authorization, Done, routing, or CLI/plugin version drift."
---

# Morning Star Harness Core（晨星核心）

本 skill 是 harness 的**唯一全局入口与裁决层**。专题 skill 展开细节；**冲突时以本 skill 的状态机、Done 权限与索引为准**。

## 与其它 `mstar-*` skill 的加载契约

- 本 skill 是 harness 的**生命周期 / 授权语义权威**（状态机、Done 权限、门禁、路由以本 skill 为准），也是 **entry / Boot 解析的唯一权威**（`references/entry-contract.md`：Mode / View / 加载链）。**角色身份与 preset 选择**归 **`mstar-roles`**；本 skill 不维护第二份全局必读角色表。
- Directly invoked `mstar-*` topics declare `mstar-harness-core` first in Load Order / First action unless `lintLoadOrder` exempts their exact identity: standalone `mstar-coding-behavior`, the standalone document-corpus contract `mstar-doc-corpus` (corpus authoring precedes, and must not require, lifecycle loading), and the inbound-only `mstar-engine-legacy` archive — the archive may be referenced by runtime skills, it never names another topic skill. A registered standalone task pack (`mstar-wish` behind `/amazing-wish`) is the bounded-boot exception: its task card excludes core, the role hub and the host, and a unit that needs lifecycle, authorization, role or host semantics is an escalation — it stops and hands off to the lead entry instead of loading them in-pack (`references/entry-contract.md` § Standalone task-pack boot). The existing `mstar-roles` hub bootstraps role-preset selection; explicit `none` still retains identity and shared-leaf authorization, anti-recursion, and evidence obligations.
- Load only the topics the task needs (1–3, from the topic index; preset menus live in `mstar-roles`); do not read all topics as a precaution. General-engineering wording is not a load-order exemption.
- **加载条件（`mstar-engine-legacy`）**：`mstar-engine-legacy` 是 **engine-absent 执行状态边界档案**。**engine 约束激活（或宿主含 engine 能力）时不加载**——engine-present 宿主以运行时 skills 的 engine-check 指针 + engine 校验为权威；仅 engine-absent 宿主（无 `mstar` CLI / engine import）为确认执行状态边界而读取（触发契约见其 description）：执行状态走对话追踪（no-plan mode），不重建任何文件执行路径。字段历史与迁移形状不在该归档——它们随 engine 留在运行时侧。

## Standalone harness（`mstar-*` 自洽）

Rules that keep the skill tree self-contained → **`references/execution-contract.md` § Standalone harness**. Read that section when adding a skill, command or load-order dependency.

## 信息源优先级

用户显式指令 > 项目 `AGENTS.md` / `CLAUDE.md` > knowledge > `mstar-*` skills > `mstar-roles`；冲突且用户未覆盖则暂停升级，knowledge 永不高于用户/项目规则。知识发现细节 → **`references/execution-contract.md` § Information priority**。

## Entry contract

Mode / View / Boot / Authority / Exit / Escalation、命名与 direct 边界 → **`references/entry-contract.md`**；本 skill 不复述。

## 最小交付循环

**Per-plan:** `specify → clarify → plan` → `plan(locked) → tasks → implement` (multi-task defaults to SDD) → independent plan QC tri + **PM Acceptance** → Done (`inline` single-seat exception unchanged) → **compound disposition** (development routes). Phase gates → **`mstar-phase-gates`**; acceptance → **`mstar-roles/references/project-manager/acceptance.md`**. Standalone development continues after compound through `submit PR → merge-ready (resumable milestone) → verify merge → terminal close/unregister/reconcile → discard` (the promotion-checked cleanup of the terminal execution rows); `verification/report-only` follows its registered completion policy without a forced PR or compound. Lifecycle authority → **`mstar-artifacts/references/plan-workflow-lifecycle-contract.md`**; PM sequence → **`mstar-roles/references/project-manager/plan-management.md`**; compound → **`mstar-knowledge/references/compound-workflow.md`**. Iteration rows repeat this cycle; the parent closes with specs/ADR promotion after every row is Done.

**迭代级**：`iteration-start → [per-plan cycle (… → Done → compound) × N]`，层 PR 的发布与 merge-ready 与 execute 并行推进（合并按栈序可在 close 前后进行）→ `iteration-close (specs/ADR promotion)` → 仅在有非空 delta 时开 close-delta 层 → 整链证明 → Workflow Close Out。每层 merge 是独立的授权动作：按 compass `pr_merge_policy`（`reviewed-auto` → 本地 PR 级 review 循环的 `ship it` 结论，须 settled、已 posted、且 `head` 等于当前 PR head，**并且**（仅当挂载了外部 review bot 时；无 bot 记 N/A）外部 AI review 在当前 head 达到其通过线、不失败、无 blocking finding；`reviewed-bot` → 不自起 review loop，挂载的自动 review bot（如 mstar-inspector）在当前 head 的最新 review 达到其自身门（mstar-inspector 为 `mstar-inspector review` check `success`）且无 blocking finding，无 bot 属配置失效；`owner-gated` → **人类 owner**（操作者/用户，不是 coordinator 席位）对当前 PR head 的显式书面批准）判定，merge-ready / CI 绿 / QC Approve 各自都不构成授权；`pr_merge_policy` 缺失即停并回到 Phase 1。此外 `pr-delivery.md`「Unresolved conversation gate」的未解决 thread 门禁与 policy 无关：merge 前枚举当前 head 的全部 review thread，未解决项须清零或逐条 waive 并经两次确认，owner 一句「合并」不构成 waive。细则 → `mstar-roles/references/project-manager/pr-delivery.md`「Review paths and surfaces」/「Merge authorization」/「Unresolved conversation gate」。

**Capture duty（`lead` 路径）**：确认的 finding 即落为 `{HARNESS_DIR}/store.db` 的 issue（计划内 `mstar plan issue-add`，计划外 `mstar issue add`；同一 finding 再次出现追加 occurrence，**不**新开第二个）——**捕获只记证据，处置是独立的授权动作**。`direct · read-only` entry 下确认的 finding 留在 report 中、**不**写 `store.db`，捕获是另一次授权动作（carve-out → `references/entry-contract.md`）。cutover 落地后 **open issue 即 residual SSOT**（project register 只作迁移历史）。契约唯一权威 → **`mstar-project-governance`「Issue capture」**（本 skill 不复述）。

## 加载约定（强制）

Boot chain 只在 **`references/entry-contract.md`**；entry 不复述，topic 只写 core-first + 自身前置，roles 只解析身份/preset，每任务按需加载 1–3 个 topic。完整约定 → **`references/execution-contract.md` § Loading conventions**。

## 状态机

`Todo` → `InProgress` → `InReview` → `Done` | `Blocked`

- Done sign-off belongs solely to the primary project-manager after evidence-backed PM Acceptance; the authoritative row write uses that coordinator's direct complete operation with independent QC, acceptance and declared-route proof. Leaf agents never write Done.
- The primary coordinator uses revisable prepare, progress and direct complete; no per-row PM identity/bind/claim, sealed Assignment or transfer protocol. Default cleanup is allow-residual. Ordinary metadata/defaults need no ceremonial prepare record.

ACTIVE 状态字段、四 authority lane、discard 与 legacy 退役 → **`references/execution-contract.md` § Execution state**。字段与 issue severity/lifecycle → **`mstar-artifacts`**。

## Task category（路由摘要）

Task category、`@explore` 边界、长任务与 Durable Roadmap Gate → **`references/execution-contract.md` § Task category / Explore boundary / Long-task discipline**。只在路由、派发或长期范围决策时读取。

## `@explore` 边界

Explore substitution、短窄只读辅助与转包边界 → **`references/execution-contract.md` § Explore boundary**。

## 长任务纪律

可追踪清单与 Durable Roadmap Gate → **`references/execution-contract.md` § Long-task discipline**。

## 专题 skill 索引

| Skill | 职责 |
|-------|------|
| `mstar-harness-core` | 入口、状态机、索引、护栏 |
| `mstar-use-cli` | CLI 命令族、前置、收据 |
| `mstar-phase-gates` | Prepare/Execute 门禁 |
| `mstar-iteration` | 迭代生命周期与交付 |
| `mstar-dispatch-gates` | 派发与反递归 |
| `mstar-engine-legacy` | engine-absent 边界 |
| `mstar-sdd` | SDD 交接与审查 |
| `mstar-branch-worktree` | 分支与 worktree 隔离 |
| `mstar-conventions` | 路径与产物约定 |
| `mstar-artifacts` | plan、review、execution store |
| `mstar-project-governance` | issue、milestone、project |
| `mstar-design-md` | DESIGN.md tokens |
| `mstar-design-system` | baseline parity |
| `mstar-review-qc` | QC 编排与边界 |
| `mstar-coding-behavior` | 工程实现与审查 |
| `mstar-knowledge` | 知识结晶与维护 |
| `mstar-doc-corpus` | knowledge/specs/ADR 语料 |
| `mstar-skill-authoring` | skill 撰写与消融 |
| `mstar-prose` | HEAD 可解性 |
| `mstar-audit` | codebase/PR/security audit |
| `mstar-wish` | delusional product wish + falsification plan |
| `mstar-pr-loop` | PR review→fix loop |
| `mstar-e2e` | 独立 E2E 验证 |
| `mstar-issue-mirror` | Linear issue mirror |
| `mstar-remote-collaboration` | remote provider lane |
| `mstar-roles` | 角色身份与 preset |
| `mstar-host` | 宿主检测与适配 |

## 宿主 `mstar-host`

Load **`mstar-host`** when host-specific entry spelling, Plan mode, dispatch, runtime or skill-root behavior is needed; it detects the active host and routes to the matching reference. Ordinary direct startup does not preload it.

## 版本对齐（CLI ↔ host 插件）

检查命令、更新方向与触发纪律 → **`references/execution-contract.md` § Version alignment**。只在版本漂移或用户要求时读取。

## 定向执行与验证边界

全部角色的范围、验证授权、摩擦预算与完成边界 → **`references/execution-contract.md` § Verification boundaries**。执行实现、审查或验收前读取。

## 核心研发守则

Global engineering invariants → **`references/execution-contract.md` § Engineering invariants**；implementation practice → **`mstar-coding-behavior`**（实现方：`fullstack-dev*` / `frontend-dev` / `ops-engineer`）；review practice 引用其 § Requirement-first simplicity、§ Surgical diagnosis and review、§ Evidence keep/delete 与 comment（`mstar-coding-behavior/references/comments.md`）/ evidence-selection / test-reliability 各节（审查、审计席位：`qc-specialist*` / `code-reviewer`（含其 audit 与 pr-review 的 collect/domain 席位））。

## 护栏（不变量）

- 未经用户同意不改宿主配置文件与用户凭据。
- 行为变更须有验证证据。
- 业务仓默认功能分支（Assignment `branch_policy` 例外）→ **`mstar-branch-worktree`**。
- **Dev 三角**：`@fullstack-dev` 后端主导；UI → `@frontend-dev`；第二轨 → `@fullstack-dev-2`（`mstar-roles` PM 节）。
- 工期仅 agent-oriented → **`mstar-conventions`** · effort-estimation。
- plan-writing artifacts land in `{PLAN_DIR}`, not external default plan directories.
- PM Assignment 键名英文；任务正文可中文；产出/报告默认英文。

## 升级触发

验收仍模糊、评审冲突、重复失败、根因不可收敛 → 升级报告（状态、方案、推荐路径）。

**专题 skill**（规则在各自 `SKILL.md`）：`mstar-phase-gates`、`mstar-branch-worktree`、`mstar-artifacts` 等 — 见上表索引。

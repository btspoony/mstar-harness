---
name: mstar-dispatch-gates
description: "Dispatch gates: four-identity permission matrix (`orche` / `mgr` / `pm` / `drt`), delegation boundaries, anti-recursion, parallel readiness, SDD review selection, leaf execution limits. Read before dispatch or leaf execution."
---

## Load order（必读顺序）

Read `mstar-harness-core` first on `lead`/`standard` loads; `orche`/`mgr` thin entries load this skill without core. Same-repo worktree and QC/PM Acceptance checkout → `mstar-branch-worktree`; cross-session launch/send/read → `orche/references/channel.md`.

## Layer 0 identity × permission matrix（唯一权限裁决）

| Identity | May launch / dispatch | Product feature branch | Store plan / execution row | Issue capture | PR COMMENT review | Done / merge |
|---|---|---|---|---|---|---|
| `orche` | `12 canonical leaf roles` + `mgr` (parallel `pm`, `pm`+`mgr` sidecar, `<=3` read-only `drt`, bounded `drt` `prototyper` in `{NOTES_DIR}` — `orche/references/dispatch.md`, `orche/references/anchor-prepare.md`) | no | no | yes (repo-scoped only) | no | Done no; merge exec no; Sign-Off denied by default (opt-in Owner delegation only, `orche/references/wish-handoff.md`) |
| `pm+orche` *(dispatch caller only; NOT a wire actor — wire actor remains `pm\|mgr\|orche`)* | `12 canonical leaf roles` + `mgr` (when no separate `orche` session exists) | yes (delivery lifecycle) | yes (sole writer of plan/execution rows and Done) | yes (confirmed findings) | yes as owning synthesis seat; never `APPROVE`/`REQUEST_CHANGES` | Done yes; merge per recorded policy |
| `pm` / `pm-iteration` | `12 canonical leaf roles` (NOT `mgr` unless declared `pm+orche`) | yes (delivery lifecycle) | yes (sole writer of plan/execution rows and Done) | yes (confirmed findings) | yes as owning synthesis seat; never `APPROVE`/`REQUEST_CHANGES` | Done yes; merge per recorded policy |
| `mgr` | `12 canonical leaf roles` (NOT `mgr`) | no | no | yes (confirmed findings) | yes as owning synthesis seat; never `APPROVE`/`REQUEST_CHANGES` | no |
| `drt` | none (zero delegation) | scoped unit only | no | no | no | no |

Methods state *how*; this matrix decides *who* may fan out. `execute_as` must be one of the 12 canonical leaf roles; sole exception is `mgr`, allowed only when caller is `orche` or `pm+orche`. `pm` is never a dispatch target; a `drt` needing a second seat returns `Blocked` to its dispatcher.

## 🚨 承接方：如果你是 leaf executor，先读本节！（身份锁 + 反递归红线）

身份锁与零二次派发为跨模式终局门禁；红线与 leaf 契约 → **`references/leaf-executor-contract.md`**、`mstar-roles/references/_shared/leaf-executor-core.md`。
> **Engine 执行范围（caller-scoped，#156）**：`dsh`、`opencode-v2`、`omp` 均执行共享 `DISPATCH_MATRIX` 与 caller-scoped 反递归；细节 → **`references/leaf-executor-contract.md`**。

## Decision Rules（派发硬门禁）

- **Leaf identity lock / terminal anti-recursion（承接方）**：`delegation` 缺省即 leaf（`forbidden`）；`execute_as` 锁身份、零二次派发。Leaf caller（`drt` 与 12 个 leaf 角色）与 empty-binding child caller 在**所有** enforcement 模式（含 `soft`）下均为**终局拒绝**，且先于 Assignment shape 校验；unknown caller 按 enforcement 分级（`hard` 阻断，`soft` 告警附恢复）。需第二席位写 `## Blocked` 回报 dispatcher → **`references/leaf-executor-contract.md`**、`mstar-roles/references/_shared/leaf-executor-core.md`。
- **Plan 作用域与 credential 不下发（preflight 强制）**：
  - **Inherited leaf scope:** pass frontmatter `plan_id` and absolute `plan_path` / `sdd_dir` unchanged (control root comes from Git `readMainWorktree`). Children never choose a plan, write workflow/root projections or release integration exclusion. Missing/relative/self-selected scope is dispatch-incomplete.
  - **Coordinator context never goes to a leaf:** session JSON paths/refs, row revisions, full tokens and operation IDs stay with the coordinator. Leaves receive only task scope and paths.
  - **`pm` is never a dispatch target:** PM is the primary-session coordinator, never a subagent. Any invoke targeting `pm` is a dispatch defect (`skills/pm/SKILL.md` § Primary coordinator authority).
- **调度防串扰**：仅矩阵授权身份可派发 subagent；承接方不得二次分派，`drt` 零二次派发。`execute_as: <role-id>` 意为亲自完成本单。Role 引用默认 plain id；mention hygiene 见 **`mstar-host`**。Per-task informal review 禁用 `qc-specialist*`，用 `code-reviewer`。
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

> **Engine check:** run `mstar roles dispatch <assignment-file> [--branch <branch>]` to validate the Assignment front matter (field contract → `mstar-dispatch-gates/references/dispatch-and-assignment.md` § Assignment Template (Canonical); default-branch gate → `mstar-branch-worktree/references/branch-authorization-and-policy.md` § "Git 功能分支门禁（业务仓库）"). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
- 同仓写隔离在 invoke 前由 `mstar worktree verify`（L1/L2/delivery-check）验证；红最终树阻断派发或发布（完整说明 → **`references/parallel-and-qc-dispatch.md`**）。
- Leaf 命令可达性与 CLI/MCP 分歧由 `packages/commands/src/coordinator-seat.test.ts` 的现算 corpus 断言钉住（→ **`references/leaf-executor-contract.md`**）。

## References

- Open **`references/leaf-executor-contract.md`** when acting as a leaf executor or issuing a dispatch where identity lock, leaf command reachability, direct owner boundary or caller-scoped engine scope matters.
- Open **`references/parallel-and-qc-dispatch.md`** when a round declares parallel dispatch, selects QC seats, runs an SDD wave, or needs the L1/L2/delivery-check engine verification.
- Open **`references/pr-feedback-ownership.md`** when recording a PR's owning implementer session, routing CI/review findings, or replacing an unrecoverable owner.
- Open **`references/specialist-review-and-edit.md`** when dispatching a document-editing specialist, running Phase 1 Review & Edit, or checking dispatch anti-patterns.
- Open **`mstar-roles/references/_shared/leaf-executor-core.md`** when self-checking anti-recursion red lines and direct-invocation behavior.

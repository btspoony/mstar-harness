# Leaf executor contract

## 🚨 承接方：如果你是 leaf executor，先读本节！（身份锁 + 反递归红线）

- **`delegation: forbidden`（或未写）→ 你是 leaf executor**：`execute_as` 是身份锁，不是编排许可，工作由你在本会话内亲自完成（Read / Write / Edit / Shell / Grep / Glob）。
- **Layer 0 下叶执行者零二次派发**：即使 Assignment 带 `delegation: allowed (...)`，leaf executor（含 `drt`、`code-reviewer`、`ops-engineer` 等）也不得派发或调用 `Task` / subagent；工具可用 ≠ 授权；需要第二席位时写 `## Blocked` 回报派发方。
- 收到 Assignment 先读其顶部 **`**You are a leaf executor. You MUST NOT:**`** 块（IDENTITY + CAPABILITY BOUNDARY + prohibitions，见 **`mstar-roles/references/project-manager/dispatch-and-assignment.md`**）；命中任一条 → 停止并亲自完成或 `## Blocked`。
- **Direct invocation**（`code-reviewer` / `ops-engineer` 无派发 Assignment 时）：调用方请求即 Assignment，`execute_as` 为该角色，`Delegation: forbidden`；本节「回报派发方」改为回报调用方 → **`mstar-roles/references/_shared/leaf-executor-core.md`** § Direct invocation。
- 完整红线清单（doc-level 并行拆分 ≠ N 个 subagent、Handoff / 路由措辞 ≠ invoke、同角色 / 兄弟角色、零二次分派）→ **`mstar-roles/references/_shared/leaf-executor-core.md`** § Shared anti-recursion NEVER + § Non-Recursive Dispatch Rule (shared shape)。

## Leaf 可执行命令契约（leaf 无 coordinator 席位）

一个没有 coordinator 席位的 leaf 能跑的命令集 = `getCommandDefinitions()` 全集 **减去** `packages/commands/src/coordinator-seat.ts` 的 `isSeatDefinition(def)` 为真的命令。席位集只有一处定义，CLI `--seat leaf` 连接与镜像它的宿主 `tools/pre-execute` 守卫都从它派生，因此不要在文档或代码里另抄一份拒绝名单；新增一条 coordinator 动作时先改那一处。

席位集按族（`family → action`）覆盖：`workflow` 整族（除 `workflow.status`）、`workflow.note`、`plan.run` / `plan.done`、`session.run`、`iteration.run`、`worktree.register`。因此 leaf 在这些族里只剩：`workflow.status`；`plan.prepare` / `plan.progress` / `plan.issue-add` / `plan.issue-close` / `plan.status`；`iteration.status` / `iteration.next` / `iteration.push-check`；`worktree.verify` / `worktree.qc-alignment` / `worktree.cleanup`。其余族（`issue`、`milestone`、`store`、`sdd`、`audit`、`review`、`status`、`persist`、`issue-sync`、`planboard`、`roles`、`host`、`schema`、`lint`、`doctor` 等）不是席位族，leaf 全程可达。

**一个刻意的 CLI/MCP 分歧：** `workflow.note` 在 CLI 上对 leaf 放行（`packages/commands/src/identity-supplies.ts` 的 `withLeafSeat` 故意不给它盖章，否则会拒绝一个 leaf 本就允许的写入），但在 MCP `--seat leaf` 连接与宿主 `tools/pre-execute` 守卫上被拒绝（它属于席位动作表）。这是已经定下的形态，不是待修的缺口；不要为了"对齐"而改任一守卫。改动前先读 `coordinator-seat.ts` 的模块注释与 `identity-supplies.ts` 的 `withLeafSeat` 文档。

契约由 `packages/commands/src/coordinator-seat.test.ts` 的 corpus 断言钉住：席位族集合由 `getCommandDefinitions().filter(isSeatDefinition)` 现算，逐族重新求 `!isSeatDefinition(def)` 必须等于该测试里的 `LEAF_ACTIONS_BY_FAMILY`（键集也是现算的，所以新增一个席位族会直接失败），另有一条断言列出全部仍可声明 `--session-id` 的 leaf 命令，所以新增的 coordinator 动词无论落进席位族还是非席位族，都不能悄悄进入 leaf 可达集。

## Direct owner boundary

A `direct` leaf entry (`read-only` / `writable` / `verification`) owns its unit: its View session completes the work and ends under **`mstar-harness-core/references/entry-contract.md`**, and it dispatches no second role seat. A leaf receiving a command that declares a `direct` View executes under that View only when the entry's `## Entry` block names it; otherwise the leaf refuses and reports the mismatch instead of adopting the role. `orche` is `orchestration`: it launches external sessions over the channel only as its matrix row allows (a lead, a co-launched `pm` + `mgr` sidecar, parallel `pm` tracks in isolated sibling worktrees, or a lightweight read-only fan-out of at most three `drt` seats); it is not a leaf executor and never nested-orchestrates.

> **Engine 执行范围（caller-scoped，#156）**：engine `antiRecursionPrecheck` 比较的是**派发方自身角色**（caller）与新 Assignment 的 `execute_as`（target）。能否在 engine 层做这个判定取决于宿主是否向 engine 提供派发方身份（dispatcher binding）：**提供方**在 hard enforcement 下真正硬执行（含 caller 空绑定 fail-closed）；**不提供方**的角色绑定字段携带的是**派发目标**——目标 == `execute_as` 正是 C5 合规派发模式——这些宿主上红线保持 prompt 级约束（本节），engine 不做判定。当前宿主属于哪一类、字段名与 fail-closed 细节 → 当前宿主的 **`mstar-host` reference**（角色绑定字段 / engine 判定范围两行）。

# Leaf executor contract

## 🚨 承接方：如果你是 leaf executor，先读本节！（身份锁 + 反递归红线）

- **`delegation: forbidden`（或未写）→ 你是 leaf executor**：`execute_as` 是身份锁，非编排许可，须亲自完成（Read/Write/Edit/Shell/Grep/Glob）。
- **Layer 0 下叶执行者零二次派发**：即使带 `delegation: allowed (...)`，leaf（`drt`、`code-reviewer`、`ops-engineer` 等）也不得派发 `Task`/subagent；工具可用 ≠ 授权；需第二席位写 `## Blocked` 回报 dispatcher。
- 先读 Assignment 顶部 **`**You are a leaf executor. You MUST NOT:**`** 块（`dispatch-and-assignment.md`）；命中任一条 → 停止或 `## Blocked`。
- **Direct invocation**（无 Assignment）：调用方请求即 Assignment（`Delegation: forbidden`），回报调用方 → **`mstar-roles/references/_shared/leaf-executor-core.md`** § Direct invocation。
- 完整红线清单 → **`mstar-roles/references/_shared/leaf-executor-core.md`** § Shared anti-recursion NEVER + § Non-Recursive Dispatch Rule (shared shape)。

## Leaf 可执行命令契约（leaf 无 coordinator 席位）

leaf 命令集 = `getCommandDefinitions()` 减去 `packages/commands/src/coordinator-seat.ts` 的 `isSeatDefinition(def)`。席位集单点定义，CLI `--seat leaf` 与宿主 `tools/pre-execute` 均从它派生，勿另抄拒绝名单。
当前 `coordinator-seat.ts` 的 `SEAT_FAMILIES` 为空，`SEAT_ACTIONS` 扣除 `verify.resolve-memo`、`verify.unlock-tests`、`run.archive`、`view.decide`（leaf 调用被 `verify.leaf-seat-forbidden` / `run.leaf-seat-forbidden` / `view.leaf-seat-forbidden` 拒绝，含 `MSTAR_LEAF_SEAT=1` / `DSH_MSTAR_LEAF_SEAT=1`）；leaf 可达的存活公开族包括 `issue`、`milestone`、`planboard`、`worktree`（仅 verify）、`verify`、`review`、`roles`、`host`、`schema`、`lint`、`status` 等，仍受各命令自身 actor/参数校验与 Assignment 边界约束。
**CLI/MCP 一致性：** CLI `--seat leaf`、MCP `--seat leaf` 与宿主 `tools/pre-execute` 共用 `isSeatDefinition(def)` 单点推导，不维护手写第二份名单，也不引用已退役命令族。
契约由 `packages/commands/src/coordinator-seat.test.ts` 现算断言钉住（席位集与命令目录同步派生）。

## Direct owner boundary

A `direct` leaf entry (`read-only`/`writable`/`verification`) runs its unit under `mstar-harness-core/references/entry-contract.md` with zero delegation. It adopts the View only when `## Entry` names it. `orche` launches sessions per its matrix row (lead, `pm`+`mgr`, parallel `pm`, `prototyper` in `{NOTES_DIR}`, or ≤3 read-only `drt`); never nested-orchestrates.

## Refusal codes & identity declaration

- `dispatch.anti-recursion.zero-delegation` / `empty-binding`: terminal in all modes (before shape check) — `zero-delegation` for `drt` + 10 canonical leaf roles; `empty-binding` for empty/child/unresolvable caller.
- `dispatch.anti-recursion.self-type`: terminal when caller == `execute_as`.
- `dispatch.caller.unknown`: non-terminal (`hard` blocks, `soft` warns with recovery).
- `dispatch.target.mgr-unauthorized`: terminal; exit: declare `pm+orche` (no separate `orche`) or launch `mgr` from `orche`.
- `dispatch.target.invalid`: terminal; pick closest canonical leaf role (`verifier` for read-only).
- Identity: `MSTAR_SESSION_IDENTITY=<orche|mgr|pm|drt|pm+orche>` or host `Config.dispatchBinding` (`pm+orche` is dispatch-only, NOT wire actor; root defaults to `pm`).
> **Engine 执行范围（caller-scoped，#156）**：`antiRecursionPrecheck` / `DISPATCH_MATRIX` 比较 caller 与 target `execute_as`；支持 caller 身份的宿主均执行共享矩阵与反递归（leaf/`drt`/empty-binding child 全模式于 shape 前终局拒绝）。宿主字段细节 → **`mstar-host` reference**。

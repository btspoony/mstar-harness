---
category: Added
packages: root
---

- **Plan/workflow execution entries:** `plan run`, `plan status`, `plan done`, `workflow status`, `workflow resume`, `workflow close` and `workflow cleanup` compose the existing registration, completion, binding/recovery, close and discard seams. Results expose ids, state, evidence handles and `next[]`, never transport tokens.
- `plan run` derives the plan identity from its linted document and derives delivery anchors and a report-only completion policy from the plan's own declarations; a missing required fact refuses before any write. A plan already owned by another workflow refuses instead of creating a second workflow for one target.
- A deleted-plan retry that presents an invalid explicit delivery flag (`--delivery-kind`, `--branch-base`, `--branch-work`, `--branch-target`, `--completion-policy`) refuses as `coordination.invalid-input` on the same `--operation` id instead of an internal error or the missing document.
- `workflow status` and `plan status` are the leaf-readable read-only actions; the other new workflow actions and the coordinator-only `plan run`/`plan done` refuse a leaf before any store write on CLI, MCP and dsh.
- `plan done` reports implementation completion and delivery completion as separate facts, and reads delivery completion from the workflow's terminal close receipt.
- The superseded ids (`workflow register`, `plan show`, `plan complete`, `plan bind`, `session recover`, `workflow reopen`, `workflow adopt-terminal`, `status workflow-close`, `workflow discard`) stay callable until the separate cutover, with no aliases or shims.

<!-- CN -->
- **Plan/workflow 执行入口**：`plan run`、`plan status`、`plan done`、`workflow status`、`workflow resume`、`workflow close` 与 `workflow cleanup` 组合既有注册、完成、绑定/恢复、关闭与丢弃 seam。结果只发布 id、状态、证据句柄与 `next[]`，不再发布传输 token。
- `plan run` 从已 lint 的计划文档派生计划身份，并从计划自身声明派生交付锚点与 report-only 完成策略；缺少必需事实时在任何写入前拒绝。计划已被其他 workflow 占用时拒绝，不再为同一目标创建第二个 workflow。
- 计划文档已被删除时，携带非法显式交付参数（`--delivery-kind`、`--branch-base`、`--branch-work`、`--branch-target`、`--completion-policy`）的重试以同一 `--operation` id 返回 `coordination.invalid-input` 拒绝，既不再报内部错误，也不误报文档缺失。
- `workflow status` 与 `plan status` 是 leaf 可读的只读动作；其余新增 workflow 动作与 coordinator-only 的 `plan run`/`plan done` 在 CLI、MCP、dsh 上均于任何 store 写入前拒绝 leaf。
- `plan done` 将实现完成与交付完成作为两个独立事实报告，并从 workflow 的终态关闭收据读取交付完成。
- 旧 id（`workflow register`、`plan show`、`plan complete`、`plan bind`、`session recover`、`workflow reopen`、`workflow adopt-terminal`、`status workflow-close`、`workflow discard`）在独立切换前保持可调用，不添加别名或兼容 shim。

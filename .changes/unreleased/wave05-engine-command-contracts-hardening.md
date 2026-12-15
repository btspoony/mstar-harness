---
category: Changed
packages: root, commands, cli
---

- **Strict per-action input contracts:** Every `issue.*` action publishes and admits only the fields it consumes across CLI help, `schema` and MCP `acceptedFields`; `plan issue-add` and `plan issue-close` publish their consumed fields only. Direct `executeCommand` admission now rejects undeclared top-level keys with an `unrecognized_keys` usage diagnostic before any handler write.
- **Leaf-seat consistency for existing-binding plan actions:** A CLI leaf shell with an existing coordinator binding succeeds on `plan prepare`, `plan progress`, `plan issue-add` and `plan issue-close`. Coordinator-only entries (`plan run`, `plan done`, `workflow` writes, `iteration run`, `session run` and `worktree register`) still refuse a leaf before store work, and MCP/dsh seat parity is unchanged.

<!-- CN -->
- **逐动作严格输入契约：** 每个 `issue.*` 动作在 CLI 帮助、`schema` 与 MCP `acceptedFields` 中只发布并接纳自身消费的字段；`plan issue-add` 与 `plan issue-close` 同样只发布消费字段。直接调用 `executeCommand` 现在会在处理函数执行前以 `unrecognized_keys` 用法诊断拒绝未声明的顶层字段。
- **已有绑定的 plan 动作叶子席位一致性：** 持有既有协调者绑定的 CLI 叶子 shell 可正常执行 `plan prepare`、`plan progress`、`plan issue-add` 与 `plan issue-close`。仅协调者可用入口（`plan run`、`plan done`、`workflow` 写入、`iteration run`、`session run`、`worktree register`）仍在任何存储写入前拒绝叶子，MCP/dsh 席位一致性保持不变。

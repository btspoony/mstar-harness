---
category: Removed
packages: root
---

- Removed every superseded object-first id from the published surface: `plan show|complete|bind`, `session recover`, `workflow register|reopen|adopt-terminal|lifecycle|discard|checkout|delivery-worktree|phase|execution-policy`, `status workflow-close|archive-residuals|backlog-register|backlog-close`, `iteration register|gate|push-cadence`, the `pr-review` family, `harness scaffold`, `path resolve|check`, `audit scaffold|secret-scan|supply-chain`, `worktree check`, and the `migrate` stub. CLI help, MCP discovery, `schema`, skills, commands, hooks, native registrations and recovery text now name `plan run|status|done`, `workflow resume|close|status|cleanup`, `worktree register`, `iteration run|next|push-check`, `review *`, `pr review post`, `harness init|paths`, `audit report|scan` and `worktree verify`.
- `status.validate` and `status.findings-cleanup` stay published until their own deferred proofs; `workflow.delivery-anchors`, `workflow.compass-ref` and `workflow-note.append` stay live. Collaboration ids, semantics and data are unchanged.

<!-- CN -->
- 从发布面移除全部被取代的 object-first id：`plan show|complete|bind`、`session recover`、`workflow register|reopen|adopt-terminal|lifecycle|discard|checkout|delivery-worktree|phase|execution-policy`、`status workflow-close|archive-residuals|backlog-register|backlog-close`、`iteration register|gate|push-cadence`、`pr-review` 家族、`harness scaffold`、`path resolve|check`、`audit scaffold|secret-scan|supply-chain`、`worktree check` 以及 `migrate` 存根。CLI help、MCP 发现、`schema`、skills、commands、hooks、原生注册与恢复文本现统一指向 `plan run|status|done`、`workflow resume|close|status|cleanup`、`worktree register`、`iteration run|next|push-check`、`review *`、`pr review post`、`harness init|paths`、`audit report|scan` 与 `worktree verify`。
- `status.validate` 与 `status.findings-cleanup` 保留到各自的延后证明完成；`workflow.delivery-anchors`、`workflow.compass-ref` 与 `workflow-note.append` 继续保留。Collaboration 的 id、语义与数据不变。

---
category: Added
packages: root,engine,commands,cli,dsh
---

- **Object-first iteration and worktree entries.** `mstar iteration run` registers a new iteration from its reviewed compass (workflow id, branch anchors and Todo rows derived from the compass and its plan documents); on an existing iteration its bound coordinator records only the phase transition the registered gate proves and accepts, while an unbound caller is refused with the bind route (an exact registration retry still replays its committed receipt, and an omitted operation id while still in Prepare only reads it; a phase write needs the binding and its own operation id, and compass facts are authored atomically after scope, terminal, mode and plan-row proof but before the registration commit, and restored when that commit refuses); `iteration status`, `iteration next` and `iteration push-check` are read-only, leaf-reachable projections with no CAS token; `session run` keeps its verified-binding launch; and `worktree register` composes the delivery-worktree and operation-checkout registration seams in one mode-selected, coordinator-only action that never creates or deletes a worktree (`--reason` is required in both modes and recorded with the operation). Superseded ids stay published until the cutover, with no aliases or shims.
- CLI, MCP, `schema` and dsh publish the same six definitions; the coordinator seat rule and its dsh mirror refuse a leaf before any write for `iteration run`, `session run` and `worktree register`, while the three reads stay reachable.
- Updated `mstar-use-cli` task index and the MCP family purpose text.
- A deleted-compass retry replays only a genuinely absent compass entry: a target that exists but is not a readable file — a directory, an unexpected symlink or a dangling symlink — returns the usage error `iteration.run.compass-not-found` (exit 2).

<!-- CN -->
- **对象优先的 iteration 与 worktree 入口。** `mstar iteration run` 对新 iteration 从其评审过的 compass 注册（workflow id、分支锚点与 Todo 行均由 compass 及其 plan 文档派生），对已存在的 iteration，只有其绑定的协调者才能记录注册 phase gate 证明且接受的迁移，未绑定的调用者会收到指向 bind 的拒绝（只有意图完全相同的注册重试会重放其已提交 receipt，Prepare 阶段省略 operation id 的再次运行只读取该 receipt；任何 phase 写入都需要绑定并自带 operation id，compass 事实在 scope、terminal、mode 与 plan 行证明通过后、注册提交之前原子写回，提交被拒时恢复原文）；`iteration status`、`iteration next`、`iteration push-check` 是只读、leaf 可达的投影且不发布 CAS token；`session run` 保持已验证绑定的启动语义；`worktree register` 以单入口、模式选择、仅协调者的动作组合既有的 delivery-worktree 与 operation-checkout 注册缝合，绝不创建或删除 worktree（`--reason` 在两种模式下都必填，并随操作记录）。被取代的 id 在切换前保持发布，但不提供 alias 或 shim。
- CLI、MCP、`schema` 与 dsh 发布同一组六个定义；协调者席位规则及其 dsh 镜像在 `iteration run`、`session run`、`worktree register` 上于写入前拒绝 leaf，三个读取入口保持可达。
- 更新 `mstar-use-cli` 任务索引与 MCP family 用途文本。
- 已删除 compass 的重试只在其目录项确实不存在时重放：目标存在但不是可读文件（目录、非预期符号链接或悬空符号链接）一律返回 usage 错误 `iteration.run.compass-not-found`（exit 2）。

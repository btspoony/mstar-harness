---
category: Changed
packages: root
---

- **Role startup now loads a validated capability pack instead of one unconditional chain.** Each shipped role declares its identity and task-selected capabilities with observable triggers; `drt` resolves the role binding (explicit first, then request facts), selects the exact closure, and refuses undeclared, escalation-only, relabeled or authority-widening loads. The lifecycle core, role hub, host and dispatch references are no longer startup loads for a direct unit.
- `mstar roles direct` exposes the same resolution for scripts: role or request kind, capability facts, mode, intent, preset and corpus roots, with loaded entries, escalation hints and actionable refusals. The shared leaf splits into always-loaded invariants and action-selected optional contracts; `none` keeps role-owned methods and drops optional topic presets. A named Assignment skill list owns its selection, so an explicit `--skill-presets` is refused rather than treated as agreement, and `Task category: audit` stays read-only: a writable execution mode against it refuses instead of dispatching a write.
- Direct command entries state their single-seat authority: read-only review returns findings instead of posting, cleanup and governance preserve evidence and hand off capture, and installed-corpus resolution covers the documented host layouts.

<!-- CN -->
- **角色启动改为加载经过校验的 capability pack，而不再是一条无条件链条。** 每个 shipped role 以可观测触发器声明身份与任务能力；`drt` 先解析角色绑定（显式优先，其次请求事实），选择精确闭包，并拒绝未声明、仅升级、错标或扩权加载。direct 单元不再启动加载 lifecycle core、role hub、host 与 dispatch 引用。
- `mstar roles direct` 向脚本暴露同一解析：角色或 request kind、能力事实、mode、intent、preset 与语料根，返回已加载条目、升级提示与可操作拒绝。共享 leaf 拆为始终加载的不变量与按动作选择的可选契约；`none` 保留 role-owned 方法并丢弃可选 topic 预设。命名 Assignment 技能列表自行决定选择，因此显式 `--skill-presets` 一律拒绝而非视为一致；`Task category: audit` 保持只读，可写执行模式与之矛盾时拒绝派发而非派发写入。
- direct 命令入口明确单席位权限：只读评审返回 findings 而非发布，清理与 governance 保留证据并交接 capture，已安装语料解析覆盖文档化的宿主布局。

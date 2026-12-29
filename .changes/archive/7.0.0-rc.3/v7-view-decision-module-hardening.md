---
category: Fixed
packages: root,cli,engine,commands
---

- **Single-source Owner decisions:** added the authoritative decision-bundle contract for authored frontmatter questions, exact CLI-to-chat mirroring, per-item revisions, terminal statuses, tolerant options, and cross-round Clean Cut. `mstar view decisions --pending` now exposes supersession ids and prior revisions; `mstar view decide --supersedes <decisionId>` records cross-round supersession without rewriting receipt history.
- **Decision extraction hardening:** preserve rationales, derive deterministic option ids from strings or labels, skip resolved/decided/closed/archived items, and honor per-item `target_revision` / `revision` precedence.
- **Consistent Chinese review actions:** buttons, receipt history, and chrome now use `要求修改` for `request-changes`.
- **Correct prototype comparison and refresh:** keep the highest-rank prototype in the latest slot, advance to new `pN` prototypes automatically, and reload a same-path prototype when its `mtimeMs` changes without reloading unchanged iframe slots.
- **Round-isolated review state:** separate current and prior-round receipts, Quick Notes, drafts, and Review Pins; retired `request-changes` receipts no longer lock packet status when the current round has no authored decisions, and `Copy for orche` excludes prior-round pins.
- **Fresh workbench reads:** `?refresh=1` invalidates packet caches, watcher-health reporting falls back to directory reads after `fs.watch` failures, comparison labels reflect actual prototype slots, and frontmatter decision arrays render as compact summaries.
- **No existing skill-budget ceiling raised:** the new decision-bundle reference has its own manifest entry.

<!-- CN -->
- **Owner 决策单一事实来源：** 新增权威 decision bundle 契约，规定 frontmatter 问题、CLI 与对话逐项镜像、单项修订号、终态跳过、选项容错和跨轮 Clean Cut。`mstar view decisions --pending` 现在透出 supersession id 与 prior revision；`mstar view decide --supersedes <decisionId>` 记录跨轮 supersession，不改写回执历史。
- **加固决策提取：** 保留 rationale，从字符串或 label 生成确定性 option id，跳过 resolved/decided/closed/archived 条目，并按 `target_revision` / `revision` 优先级处理单项修订。
- **统一中文审阅操作：** 按钮、回执历史与界面 chrome 的 `request-changes` 统一为「要求修改」。
- **修正原型对比与刷新：** 最高 rank 原型保持最新槽位，新 `pN` 原型自动推进，同路径原型在 `mtimeMs` 变化时重载，未变化的 iframe 槽位继续复用。
- **按轮次隔离审阅状态：** 区分本轮与历史轮次的回执、Quick Notes、草稿和 Review Pins；本轮无 authored decisions 时，退役的 `request-changes` 回执不再锁住 packet 状态，`Copy for orche` 排除历史轮次批注。
- **工作台读取最新状态：** `?refresh=1` 使 packet 缓存失效，watcher 健康状态在 `fs.watch` 失败后回退到目录读取，对比标签反映实际原型槽位，frontmatter 决策数组渲染为简洁摘要。
- **未上调任何既有技能预算：** 新增 decision-bundle 参考使用独立 manifest 条目。

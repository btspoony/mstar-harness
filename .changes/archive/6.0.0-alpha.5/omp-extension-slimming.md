---
category: Changed
packages: omp, root
---

- **@mstar-harness/omp** cut over to a minimal two-extension surface in this change: `coordinator.js` (the `mstar_coordinator` tool plus host session-id / leaf-seat shell injection) and `mcp-identity.js`. The old Phase-2 orchestration extension (including its background advisory/extra-turn messages) and the old iteration model handoff state machine (its tool, its own plugin settings, notices and readiness modules) were removed; `mstar-gates.js` and `mcp-identity.js` behavior is unchanged.
- Updated the tool-admission manifest and contract, gate-registry selector, bundled README, host quirks, and knowledge references for that two-extension cutover surface.

<!-- CN -->
- **@mstar-harness/omp** 在本次变更中收敛为最小双扩展面：`coordinator.js`（`mstar_coordinator` 工具及宿主会话 id / leaf 席位 shell 注入）与 `mcp-identity.js`。删除旧的 Phase-2 编排扩展（含后台 advisory / 额外轮次消息）和旧 iteration 模型 handoff 状态机（其工具、自身插件设置、notice 与 readiness 模块）；`mstar-gates.js` 与 `mcp-identity.js` 行为保持不变。
- 同步更新工具准入 manifest 与规范、gate-registry selector、插件 README、host quirks 与知识文档引用，匹配该次双扩展收敛面。

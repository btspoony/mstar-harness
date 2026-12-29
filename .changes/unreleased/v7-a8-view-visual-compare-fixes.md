---
category: Fixed
packages: commands, cli, engine
---

- **`mstar view` visual-compare fixes**: evidence comparisons no longer blow out horizontally (contained `.ev-stage` with `overflow-x: hidden`, `min-width: 0` containers, wrapping `plan_path` chip, and a compact searchable/grouped scenario selector replacing the flat button strip); initial evidence selection prefers **Prototype vs CP** pairs with the latest captured CP and dynamic `Prototype vs CP` / `Base vs CP` titles; `visual-compare/index.html` files (root and `cp-N/<attempt>/`) are indexed as non-prototype `report` files, served through a packet-scoped sandbox capability in a contained iframe, and never enter prototype slots; sidebar and right-dock content is fully contained without edge clipping at 1440x900 and 1280x800.

<!-- CN -->
- **`mstar view` 视觉对比修复**：证据对比不再横向撑爆（`.ev-stage` 限宽 + `overflow-x: hidden`、容器 `min-width: 0`、`plan_path` 换行、扁平按钮条改为紧凑可搜索分组场景选择器）；默认优先选中 **Prototype vs CP** 配对并使用最新 CP，标题动态显示 `Prototype vs CP` / `Base vs CP`；根与 `cp-N/<attempt>/` 下的 `visual-compare/index.html` 索引为非原型 `report` 文件，通过包级沙箱能力在受限 iframe 内渲染且绝不进入原型槽位；侧栏与右侧决策面板在 1440×900 与 1280×800 下零裁剪。

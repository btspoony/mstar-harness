---
category: Changed
packages: root
---

- **Design system truth restored.** `DESIGN.md` now matches `packages/ui/src/styles/tokens.css` on every colour role and `radius-full`, and its Rule 1 statement no longer contradicts the recorded tone luminance exceptions. The ~2,400-line diary and project-era history is removed, leaving the normative token, layout and accessibility contract.
- **Product layout is container-driven.** `packages/ui/src/styles/product.css` converts its two viewport `@media` queries to unnamed `@container` queries, and the dead `Tabs` component, legacy `.rm-project-*` rules and the prototype's leftover Projects column are removed. `design-system/snapshot.json` is regenerated from the prototype.
- **One collaboration-gap helper for both hosts.** `collaborationGap` and `requiredCollaborationRefusal` now live in `@mstar-harness/ui`; the CLI and dsh panel consume that single implementation. The dashboard's legacy envelope normalization and the retired project-selector refusal shim are removed.
- **Dashboard asset generator owned by `@mstar-harness/commands`.** The `build-web` generator, helpers and tests moved to `packages/commands/src/dashboard/`; the CLI script delegates to that package instead of commands reaching into the CLI script. Local plan identifiers and stale project-era comments are scrubbed from tracked sources.

<!-- CN -->
- **恢复设计系统单一事实。** `DESIGN.md` 的颜色角色与 `radius-full` 现已与 `packages/ui/src/styles/tokens.css` 一致，Rule 1 的表述不再与已记录的色阶例外相矛盾；删除了约 2,400 行日志式与旧 project 时代叙述，只保留规范性的 token、布局与无障碍契约。
- **产品布局全面容器化。** `packages/ui/src/styles/product.css` 的两处视口 `@media` 查询改为不具名 `@container` 查询，并删除死代码 `Tabs` 组件、遗留 `.rm-project-*` 规则与原型中残留的 Projects 列；由原型重新生成 `design-system/snapshot.json`。
- **两宿主共用一套 collaboration 缺口辅助函数。** `collaborationGap` 与 `requiredCollaborationRefusal` 迁入 `@mstar-harness/ui`，CLI 与 dsh 面板共用同一实现；移除 dashboard 的旧版 envelope 归一化与已退役的 project 选择器拒绝垫片。
- **Dashboard 资产生成器归属 `@mstar-harness/commands`。** `build-web` 生成器、辅助模块与测试迁入 `packages/commands/src/dashboard/`，CLI 脚本改为委托该包，不再由 commands 反向调用 CLI 脚本；清理了源码中残留的本地计划 ID 与旧 project 时代注释。

---
category: Changed
packages: root
---

- **Design system truth restored.** `DESIGN.md` now matches `packages/ui/src/styles/tokens.css` on every colour role and `radius-full`, and its Rule 1 statement no longer contradicts the recorded tone luminance exceptions. The ~2,400-line diary and project-era history is removed, leaving the normative token, layout and accessibility contract.
- **Product layout is container-driven.** `packages/ui/src/styles/product.css` replaces the product-layout viewport query with the prototype's unnamed `@container` breakpoint and keeps the window-header chrome breakpoint as a viewport query per `DESIGN.md`; the dead `Tabs` component, legacy `.rm-project-*` rules and the prototype's leftover Projects column are removed. `design-system/snapshot.json` is regenerated from the prototype.
- **One collaboration-gap helper for both hosts.** `collaborationGap` and `requiredCollaborationRefusal` now live in `@mstar-harness/ui`; the CLI and dsh panel consume that single implementation. The dashboard's legacy envelope normalization and the retired project-selector refusal shim are removed.
- **Dashboard asset generator owned by `@mstar-harness/commands`.** The `build-web` generator, helpers and tests moved to `packages/commands/src/dashboard/`; the CLI script delegates to that package instead of commands reaching into the CLI script. Local plan identifiers and stale project-era comments are scrubbed from tracked sources.

<!-- CN -->
- **恢复设计系统单一事实。** `DESIGN.md` 的颜色角色与 `radius-full` 现已与 `packages/ui/src/styles/tokens.css` 一致，Rule 1 的表述不再与已记录的色阶例外相矛盾；删除了约 2,400 行日志式与旧 project 时代叙述，只保留规范性的 token、布局与无障碍契约。
- **产品布局容器化。** `packages/ui/src/styles/product.css` 将产品布局的视口查询替换为原型的不具名 `@container` 断点，窗口头部 chrome 断点按 `DESIGN.md` 保留为视口查询；删除死代码 `Tabs` 组件、遗留 `.rm-project-*` 规则与原型中残留的 Projects 列，并由原型重新生成 `design-system/snapshot.json`。
- **两宿主共用一套 collaboration 缺口辅助函数。** `collaborationGap` 与 `requiredCollaborationRefusal` 迁入 `@mstar-harness/ui`，CLI 与 dsh 面板共用同一实现；移除 dashboard 的旧版 envelope 归一化与已退役的 project 选择器拒绝垫片。
- **Dashboard 资产生成器归属 `@mstar-harness/commands`。** `build-web` 生成器、辅助模块与测试迁入 `packages/commands/src/dashboard/`，CLI 脚本改为委托该包，不再由 commands 反向调用 CLI 脚本；清理了源码中残留的本地计划 ID 与旧 project 时代注释。

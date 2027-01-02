---
category: Changed
packages: root, cli
---

- **Redesigned Approval Workbench UI (`packages/cli/web-view`)**: grouped the 44px topbar with hairline dividers and tightened horizontal spacing so stage tools stay unclipped at 1440px; refined the sidebar search bar (embedded icon, clear button, ellipsis-safe placeholder) and inbox hierarchy; added a dot-grid prototype stage with elevated device bezel and frosted HUD badges; added a decision dock progress bar, removed redundant intent radio controls on direct-action decision cards, refined semantic receipt styling and keyboard micro-hints, and tuned the 740px markdown reader with passive TOC scrollspy.
- **Added derived surface & motion tokens**: extended `styles.css` symmetrically across light and dark themes using Morning Star `--ms-*` tokens, safe `contain: layout style`, and `content-visibility: auto` on list items without duplicating base tokens.
- **Eliminated redundant frontend work**: parallelized `/api/packets` and `/api/decisions` during boot and refresh; deduplicated concurrent `loadDocument` requests with bounded idle prefetching for the primary contract doc; guarded unchanged DOM updates with per-element `WeakMap<HTMLElement, string>` HTML caches and icon caches; batched `autoGrowTextareas` read/write passes; skipped hidden-pane/parked-slot prototype scaling; coalesced resize, curtain drag (cached `DOMRect`), and IME-safe search updates via `requestAnimationFrame`.
- **Removed quadratic inbox and receipt lookups**: indexed decisions by `bundleId` and active receipts by `decisionId` in `state.ts`, `decisions.ts`, and `app.ts` with reference/length/Set-key memoization (verified by scaling, cache-isolation, hidden-slot, and deduplication regression tests).

<!-- CN -->
- **重构审批工作台界面（`packages/cli/web-view`）**：使用细线分隔符规整 44px 顶栏分组并收紧水平间距，确保 1440px 下阶段工具栏不再裁切；完善侧边栏搜索框（内嵌图标、清空按钮、占位符防截断）与待办收件箱层级；为原型画布启用点阵背景、设备框阴影与磨砂 HUD 标签；新增决策栏进度条，移除直接操作决策卡片上的冗余意图单选栏，优化语义化回执面板与快捷键提示，并改进 740px 阅读宽度及被动滚动监听的 TOC 高亮。
- **补充派生表面与动效令牌**：在 `styles.css` 的浅色与深色主题中对称扩展基于 `--ms-*` 的派生令牌，并为独立面板与长列表启用 `contain: layout style` 及 `content-visibility: auto`，不重复定义基础令牌。
- **消除多余的前端网络与渲染开销**：启动与刷新时并行请求 `/api/packets` 与 `/api/decisions`；对并发 `loadDocument` 请求去重并在单原型视图下空闲预取主契约文档；为各渲染区域使用按元素键控的 `WeakMap<HTMLElement, string>` HTML 缓存及图标缓存；通过 `autoGrowTextareas` 批量执行读写以减少同步回流；跳过隐藏面板与停靠槽位的缩放测量；使用 `requestAnimationFrame` 合并 resize、缓存 `DOMRect` 的幕布拖拽与兼容 IME 的搜索输入。
- **消除平方级收件箱与回执查找**：在 `state.ts`、`decisions.ts` 与 `app.ts` 中按 `bundleId` 与 `decisionId` 预建索引并结合引用/长度/Set 键安全记忆化，同时补充了扩展性、缓存隔离、隐藏槽位跳过及请求去重回归测试。

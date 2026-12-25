---
category: Changed
packages: root, cli
---

- Redesigned `mstar view` web workbench (UX v2): modularized frontend into focused modules (`dom`, `api`, `sidebar`, `stage-proto`, `stage-doc`, `stage-evidence`, `stage-history`, `decision-dock`), replaced stacked legacy chrome with a single 44px topbar, collapsible right Decision Dock (and narrow-viewport bottom Sheet), and persistent zero-reload prototype iframe slots supporting `p1 ↔ p2` split compare and true `transform: scale()` viewport zoom.
- Enforced honest 3-state decision semantics (`pending` / `changes_requested` / `approved` / `none`) across cards, sidebar, and Pending Inbox ordering, added artifact-first landing (latest `pN` prototype → `goal-contract.md`), defensive `owner-decisions.md` filtering, **Copy for orche** summary export, and a copyable `mstar verify resolve-memo` companion command for decided Steering Memos.
- Injected canonical `packages/ui/src/styles/tokens.css` directly at build time with OS theme detection and WCAG AA (`>= 4.5:1`) dark-mode button contrast fixes, removed the test runtime global and offline demo fixtures (`I-001555`), and fixed sidebar filter reset ordering before pagination reveal (`I-001557`).

<!-- CN -->
- 重构 `mstar view` 前端工作台（UX v2）：将单体脚本拆分为专注模块（`dom`、`api`、`sidebar`、`stage-proto`、`stage-doc`、`stage-evidence`、`stage-history`、`decision-dock`），以单条 44px 顶栏、右侧可折叠决策栏（窄屏底部 Sheet）和零重载常驻原型 iframe 槽位取代旧版多层工具栏，并支持 `p1 ↔ p2` 并排对比与基于 `transform: scale()` 的视口缩放。
- 在卡片、侧栏和待办收件箱排序中统一真实三态语义（`pending` / `changes_requested` / `approved` / `none`），新增制品优先默认打开（最新 `pN` 原型 → `goal-contract.md`）、`owner-decisions.md` 防御性过滤、**复制 orche 摘要**导出，以及已裁决 Steering Memo 的 `mstar verify resolve-memo` 一键复制命令。
- 构建期直接注入 `packages/ui/src/styles/tokens.css`，支持系统主题检测并修复深色模式按钮 WCAG AA（`>= 4.5:1`）对比度；移除测试全局挂载与离线演示夹具（`I-001555`），并修复侧栏切包时先重置过滤再扩窗的顺序问题（`I-001557`）。

---
category: Added
packages: root, commands, cli
---

- Added a unified **workbench topbar mode segment** (`Review & Artifacts | Issues | Milestones`) with lazy, read-only Issues and Milestones panels backed by `GET /api/issues`, `GET /api/issues/<id>`, and `GET /api/milestones`: filters, issue detail, and read-only CLI copy work, non-GET methods are refused, and no `store.db` is opened or created.
- Enforced **OD-004**: `--target`, `--file`, `--bundle`, and `/p/...` deeplink scopes never load Issues and Milestones (capabilities disabled, routes refused with `view.scope-issues-disabled`, UI entries hidden with zero requests).
- Added `mstar view serve --embed=sidebar|panel` compact embed chrome with host theme and locale inheritance (`?theme=light|dark`, `?lang=zh|en`), one-click Pop-out to `?full=1`, and zero-reload tab, theme, and locale switching while all view assets stay offline-pure.
- Added `mstar view serve --frame-ancestors <origins>` for explicit `'self'` or http(s) origin allowlists on outer HTML only; `*` and malformed entries are refused with actionable recovery, `--embed` defaults to `'self'` and absent both keeps `'none'`, while static assets and sandboxed prototypes keep their own CSP.
- Added `mstar view serve --bundle <path>` to verify portable artifact bundles fail-closed, unpack them into a temporary directory removed on close, serve read-only, and expose the manifest at `GET /api/bundle`, plus the **Artifact Bundle Inspector** UI distinguishing `owner-full` from `blind-verifier` with `Stripped for blindness` markers.
- Documented the new `view serve` flags, read-only collaboration routes, and `available: false` degradation in `docs/commands.md`.

<!-- CN -->
- 新增统一的**工作台顶栏模式分段**（`审查与产物 | Issues | Milestones`）与懒加载、只读的 Issues 和 Milestones 面板，由 `GET /api/issues`、`GET /api/issues/<id>` 与 `GET /api/milestones` 提供数据：支持筛选、Issue 详情与只读 CLI 命令复制，非 GET 方法被拒绝，且不打开也不创建 `store.db`。
- 强制执行 **OD-004**：`--target`、`--file`、`--bundle` 与 `/p/...` deeplink 范围从不加载 Issues 与 Milestones（能力关闭、路由以 `view.scope-issues-disabled` 拒绝、前端隐藏入口且零请求）。
- 新增 `mstar view serve --embed=sidebar|panel` 紧凑嵌入界面，继承宿主主题与语言（`?theme=light|dark`、`?lang=zh|en`），支持一键弹出到 `?full=1`，切换标签、主题、语言时不重载原型，且全部视图资源保持离线纯净。
- 新增 `mstar view serve --frame-ancestors <origins>`，仅对外层 HTML 生效，接受显式 `'self'` 或 http(s) 来源白名单；`*` 与非法条目以可操作恢复步骤拒绝，`--embed` 默认 `'self'`，两者都未设置时保持 `'none'`，静态资源与沙箱原型保持各自 CSP。
- 新增 `mstar view serve --bundle <path>`，以 fail-closed 方式校验可移植产物包，安全解包到临时目录并在关闭时清理，强制只读，并通过 `GET /api/bundle` 暴露 manifest；同时新增 **Artifact Bundle Inspector** 界面，区分 `owner-full` 与 `blind-verifier` 并以 `Stripped for blindness` 标记被剔除条目。
- 在 `docs/commands.md` 中补充新的 `view serve` 参数、只读协作路由与 `available: false` 降级说明。

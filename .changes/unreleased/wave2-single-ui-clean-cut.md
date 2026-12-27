---
category: Changed
packages: root, commands, cli, engine, dsh
---

- Moved the design system source to repository-level `design-system/` (`tokens.css`, `prototype.html`, `snapshot.json`, `snapshot.ts`, `prototype-baseline.ts`); `mstar view` builds its CSS from `design-system/tokens.css`, and `bun run design-system:snapshot:write` / `bun run design-system:snapshot:check` replace the package scripts.
- Removed `@mstar-harness/ui` (`packages/ui/`) and the `mstar dashboard` command, server, legacy web client, build scripts, registration, `./dashboard` export, release surface, and CI jobs (`test-ui`, `test-cli-web`) with no compatibility alias; `mstar view serve` remains the single UI, and its read-only `/api/issues`, `/api/issues/<id>`, and `/api/milestones` routes read through `packages/engine/src/application/collaboration-view.ts`.
- Replaced the DSH right-sidebar panel with a thin iframe shell: host `mstar/viewMount` resolves the session workspace and starts or reuses `mstar view serve --embed=sidebar` with the validated frame origin and host language, and the client renders the iframe with `theme`/`lang` query propagation, a `?full=1` pop-out link, and explicit recovery guidance with retry when the workbench is unavailable.
- Removed `@mstar-harness/ui` from the CLI and DSH packages (the CLI also drops its React/React DOM dependencies; DSH retains React for the thin iframe shell) and deleted the old dashboard panel channels (`panelSnapshot`, `dashboardView`, milestone writes); `packages/dsh/src/gates/**` is unchanged.
- Updated README, README_CN, runtime reference, architecture specs, DSH README pair and the CLI task-family index to drop dashboard references and point to `mstar view`, and recorded the single-UI decision in an architecture decision record.

<!-- CN -->
- 将设计系统源迁至仓库级 `design-system/`（`tokens.css`、`prototype.html`、`snapshot.json`、`snapshot.ts`、`prototype-baseline.ts`）；`mstar view` 从 `design-system/tokens.css` 构建 CSS，并由 `bun run design-system:snapshot:write` / `bun run design-system:snapshot:check` 取代原包内脚本。
- 干净移除 `@mstar-harness/ui`（`packages/ui/`）与 `mstar dashboard` 命令、服务、旧 web 客户端、构建脚本、注册项、`./dashboard` 导出、发布面与 CI job（`test-ui`、`test-cli-web`），不保留兼容别名；`mstar view serve` 成为唯一界面，其只读 `/api/issues`、`/api/issues/<id>` 与 `/api/milestones` 路由经 `packages/engine/src/application/collaboration-view.ts` 读取。
- 将 DSH 右侧栏面板替换为薄 iframe 壳：宿主 `mstar/viewMount` 解析会话工作区，并以校验后的 frame origin 与宿主语言启动或复用 `mstar view serve --embed=sidebar`；客户端渲染带 `theme`/`lang` 查询透传的 iframe、`?full=1` 弹出链接，以及工作台不可用时的明确恢复引导与重试。
- 从 CLI 与 DSH 包移除 `@mstar-harness/ui`（CLI 同时移除其 React/React DOM 依赖，DSH 保留薄 iframe 壳所需的 React），并删除旧面板通道（`panelSnapshot`、`dashboardView`、milestone 写入）；`packages/dsh/src/gates/**` 保持不变。
- 更新 README、README_CN、运行时参考、架构规范、DSH README 语言对与 CLI task-family 索引，去除 dashboard 引用并指向 `mstar view`，同时以架构决策记录记下单 UI 决策。

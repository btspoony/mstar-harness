---
category: Changed
packages: root
---

- Added **canonical `/p/<root>/<encoded-relPath>` deeplinks** for `mstar-harness view serve`: targeted startup URLs open the canonical deeplink, `302` token exchanges preserve non-`token` query parameters while stripping `token`, `/` redirects to the canonical packet path under `--target`, and shell assets load from root-relative paths (`/styles.css`, `/app.js`).
- Extended **`--target` and added `--file <subPath>`**: `--target` accepts direct file paths under `{HARNESS_DIR}/{notes,iterations,evidence}/`, while `--file <subPath>` selects a packet-relative file inside `--target` and overrides a file path passed to `--target`; missing `--target`, invalid or escaping paths, and `.json` files refuse before listening with `view.file-not-found`.
- Enforced **full-route target isolation** when `--target` is set across all six surface routes (`/api/packets`, `GET /api/decisions`, `POST /api/decisions`, `/api/document`, `/view/*`, and `/sandbox/*`), returning `403 view.target-out-of-scope` for out-of-scope requests, emitting `scope` from `/api/packets`, and scoping `/api/events` SSE notices to the target packet.
- Shipped the **focused single-packet UI and `zh` system metadata localization**: targeted and `/p/...` sessions render the Current-Packet Rail, sync file switches via `history.replaceState`, honor `?decision=<id>` focus, copy token-free deeplinks, hide `← All packets` under `--target` or `?scope=locked` (retaining it on unscoped global deeplinks), localize evidence metadata enums as `<zh> (<raw>)` and `Steering Memo <id>` titles as `方向备忘录 <id>`, and leave authored content verbatim.

<!-- CN -->
- 为 `mstar-harness view serve` 新增**规范 `/p/<root>/<encoded-relPath>` deeplink**：带 `--target` 启动时输出规范 deeplink，`302` token 交换保留非 `token` 查询参数并剥离 `token`，`/` 在 `--target` 下重定向到规范包路径，工作台静态资源改为根相对路径（`/styles.css`、`/app.js`）。
- 扩展 **`--target` 并新增 `--file <subPath>`**：`--target` 支持直传 `{HARNESS_DIR}/{notes,iterations,evidence}/` 下的文件路径，`--file <subPath>` 定位包内文件并覆盖 `--target` 中的文件路径；缺少 `--target`、非法/越界路径或 `.json` 文件均在监听前拒绝并返回 `view.file-not-found`。
- 在 `--target` 下强制执行**全 6 路由目标隔离**（`/api/packets`、`GET /api/decisions`、`POST /api/decisions`、`/api/document`、`/view/*`、`/sandbox/*`），越界请求返回 `403 view.target-out-of-scope`，`/api/packets` 携带 `scope`，并按目标包范围过滤 `/api/events` SSE 通知。
- 上线**聚焦单包 UI 与 `zh` 系统元数据本地化**：目标模式与 `/p/...` 会话渲染当前审查包栏（Current-Packet Rail），通过 `history.replaceState` 同步文件切换，支持 `?decision=<id>` 聚焦与无 token 复制链接，`--target` 或 `?scope=locked` 下隐藏“返回全部”（全局未锁定 deeplink 保留），将证据元数据枚举本地化为 `<zh> (<raw>)`、`Steering Memo <id>` 标题本地化为 `方向备忘录 <id>`，同时保持作者原文零改写。

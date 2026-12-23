---
category: Changed
packages: root, cli, commands, engine
---

- Fixed **packet discovery, ordering, and metadata** for real-scale corpora: standalone dated Markdown notes (`notes/YYYY-MM-DD/<slug>.md`) are indexed alongside note bundles; notes, iterations, evidence, and All sort newest-first by extracted date, mtime, then descending relPath; nested `.mstar` fixture descendants stay unindexed; smart entry priority surfaces entry documents such as `digest.md` first, packet titles strip inline backticks from H1 headings, and evidence summaries fall back to the latest `attempts` verdict when no top-level verdict is set.
- Applied the **decision clean cut and single frontmatter card**: iteration packets and standalone notes are browse-only for Owner decisions (excluded from decision extraction, and `POST /api/decisions` refuses them with recovery pointing to `notes` and `evidence`); zero-signal packets render no decided badge/dot and no empty Decision Deck; Markdown documents render exactly one frontmatter card via the client card instead of an engine-injected block; and `zh` approval cards localize title and prompt from structured target metadata rather than English literal matching.
- Scaled the **sidebar, navigation, and decision drawer**: the sidebar renders 20-item batches with localized count text, near-bottom auto-loading plus a manual Load more fallback, resets on filter changes, and auto-includes deep-link, next-pending, and `j`/`k` targets; `j`/`k` traverse only the filtered packet list; flex containment keeps sidebar, pane, and drawer bodies scrolling internally with full-height, unsquished receipt and pin items.
- Refined **file grouping, tabs, and evidence styling**: primary files render directly while process/sub-directory files sit under a localized collapsed expandable section; the tab bar stays single-line and horizontally scrollable; duplicate basenames get shortest unique path-suffix labels; and `on-track`/`passed` evidence verdicts render in success styling.
- Defaulted the **prototype viewport** to **`Fit (100%)`** (`width: 100%`) alongside the unchanged `1440` / `768` / `390` width presets and device-frame presets so prototypes fit desktop and 390px mobile viewports without forced horizontal overflow.
- Corrected **`--bind lan` selection** to exclude Tailscale RFC 6598 (`100.64.0.0/10`) addresses when choosing a LAN address; `--bind tailscale` remains strict IP-only and wildcards stay refused.
- Made **`mstar-harness view serve --target <selector>`** the default proactive Owner preview and decision surface across skills, serving over Tailscale or loopback in the Owner's language and falling back to raw paths only when the CLI or port fails; Owner decisions apply only to `notes` and `evidence`.

<!-- CN -->
- 修复了**真实规模下的 packet 发现、排序与元数据**：独立带日期 Markdown 笔记（`notes/YYYY-MM-DD/<slug>.md`）与目录型笔记包一并索引；笔记、迭代、证据与“全部”均按提取日期、mtime、再按 relPath 降序从新到旧排列；嵌套 `.mstar` 测试/夹具子目录保持不被索引；智能入口优先展示 `digest.md` 等入口文档，packet 标题去除 H1 中的行内反引号，证据摘要在缺少顶层 verdict 时回退到最近一次 `attempts` 的判定结果。
- 落地了**决策清理与单一 frontmatter 卡片**：迭代包与独立笔记对 Owner 决策仅可浏览（不参与决策提取，`POST /api/decisions` 也会拒绝写入并在恢复提示中指向 `notes` 与 `evidence`）；无决策信号的 packet 不显示已决定徽标/圆点，也不渲染空 Decision Deck；Markdown 文档只通过客户端渲染一张 frontmatter 卡片，不再由引擎注入 HTML；`zh` 审批卡片的标题与提示改用结构化目标元数据本地化，不再匹配英文固定文案。
- 扩展了**侧边栏规模、导航与决策抽屉**：侧边栏按 20 条一批渲染并显示本地化计数，接近底部时自动加载，同时提供手动“加载更多”兜底；筛选条件变化时重置批量窗口，并自动纳入深链接、下一待决与 `j`/`k` 目标；`j`/`k` 只在筛选后的 packet 列表中移动；flex 高度约束让侧边栏、内容面板和抽屉正文各自内部滚动，回执与批注条目保持完整高度不被压缩。
- 改进了**文件分组、标签页与证据状态样式**：主要文件直接展示，过程/子目录文件归入默认折叠、可展开的本地区域；文件标签栏保持单行并可横向滚动；同名文件使用最短可区分的父路径后缀标签；`on-track`/`passed` 证据判定采用成功态配色。
- 将**原型视口默认值**设为 **`Fit (100%)`**（`width: 100%`），保留原有 `1440` / `768` / `390` 宽度预设与设备框预设不变，使原型在桌面与 390px 手机视口下自适应宽度而不产生强制横向溢出。
- 修正了 **`--bind lan` 地址选择**：挑选 LAN 绑定地址时排除 Tailscale RFC 6598（`100.64.0.0/10`）网段；`--bind tailscale` 仍严格只接受 IP，通配绑定继续被拒绝。
- 将 **`mstar-harness view serve --target <selector>`** 设为各技能默认主动向 Owner 提供预览与决策的入口，使用 Tailscale 或回环地址并以 Owner 语言提供服务；仅在 CLI 或端口不可用时回退为原始文件路径；Owner 决策仅作用于 `notes` 与 `evidence`。

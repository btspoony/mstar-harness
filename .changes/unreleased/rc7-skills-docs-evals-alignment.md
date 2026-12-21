---
category: Changed
packages: root
---

- **Blind verification and ADR alignment:** unified blind product verification guidance onto `mstar verify`, superseded the `2026-12-11` proposed ADR, and recorded the durable light-ceremony decision rationale in `docs/adr/`.
- **Skills, Assignment contract, and routing evals:** removed contradictory skill guidance, retired Assignment keys, sequential rotation theater, and stale v5 eval assertions; added `mgr` (`middle-lead`) coverage to the routing evaluation suite.
- **Docs and specs synchronization:** aligned `docs/migration-6.0.md`, `docs/runtime-reference.md`, and `docs/specs/**` with the current runtime surface, including retired execution views, two-seat QC, and `mstar verify`.
- **`README.md`, `README_CN.md`, and `AGENTS.md` fixes:** updated the OpenCode npm badge to `@mstar-harness/opencode-v2`, removed the nonexistent `/pm` command mention, aligned `/amazing-pr-review` direct arguments (`[pr|branch|scope] [quick]`), updated the dashboard tab list to `Overview`, `Issues`, and `Milestones`, replaced the stale lint workflow version pin with a placeholder matching `@v5`, fixed the `INSTALL.md` upgrade anchor, and removed dead `packages/opencode/` references from `AGENTS.md` in favor of `packages/opencode-v2/`.

<!-- CN -->
- **盲审验证与 ADR 对齐：** 将盲审产品验证指引统一至 `mstar verify`，取代 `2026-12-11` proposed ADR，并在 `docs/adr/` 沉淀轻仪式架构决策记录。
- **Skills、Assignment 契约与路由评估：** 清理 skill 文档中的内部矛盾、已退役的 Assignment 字段、串行轮换式流程及过时的 v5 评估断言；在路由评估套件中补齐 `mgr`（`middle-lead`）覆盖。
- **文档与规范同步：** 将 `docs/migration-6.0.md`、`docs/runtime-reference.md` 与 `docs/specs/**` 同步至当前运行时表面（含已退役执行态视图、双席 QC 与 `mstar verify`）。
- **`README.md`、`README_CN.md` 与 `AGENTS.md` 修正：** 将 OpenCode npm 徽章更新为 `@mstar-harness/opencode-v2`，移除不存在的 `/pm` 命令表述，对齐 `/amazing-pr-review` 直接参数（`[pr|branch|scope] [quick]`），将 dashboard 标签页列表更新为 `Overview`、`Issues` 与 `Milestones`，将过时的 lint workflow 版本号替换为匹配 `@v5` 的占位符，修复 `INSTALL.md` 升级锚点，并移除 `AGENTS.md` 中已退役的 `packages/opencode/` 引用（统一指向 `packages/opencode-v2/`）。

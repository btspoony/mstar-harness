---
category: Changed
packages: root
---

- Synced root docs, architecture and tooling specs, package READMEs, workflow diagrams, and `docs/migration-7.0.md` to the post-clean-cut surface: file-native `mstar run init|track|status|land|archive` under `{HARNESS_DIR}/runs/<run-id>/`, top-level `mstar planboard show|add|done|prune`, the three-tier memory architecture (`planboard.md` / `{NOTES_DIR}` / `collaboration.db`), the retained `collaboration.db` lane, the 15-skill default `core` tier, the six-family MCP `runtime` profile (`status`, `run`, `planboard`, `verify`, `view`, `schema`), the restored visual delivery chain (`mstar verify --surface`/`--fixture-file`/`--owner-waiver-receipt`, offline `visual-compare/index.html`, `Prototype vs CP`), and `mstar view` visual-compare fixes.
- Rewrote `docs/specs/architecture/store-authority.md` for file-native runs and the host write-gate authority route, rewrote the overview, document-corpus, object-first command-surface, collaboration-authority, agent-navigation, refusal-recovery, command-risk-tier, and tool-admission specs, and refreshed the dsh, omp, and opencode-v2 package READMEs (with updated dsh pairing hashes).
- Added the architecture decision record `docs/adr/implemented/architecture/2026-12-29-retire-execution-store-for-file-native-runs.md` and refreshed workflow diagram labels to `Run Close Out` in EN and ZH assets.

<!-- CN -->
- 将根文档、架构与工具规格、包 README、工作流图示与 `docs/migration-7.0.md` 同步到 Clean Cut 之后的真实表面：`{HARNESS_DIR}/runs/<run-id>/` 下的文件原生 `mstar run init|track|status|land|archive`、顶层 `mstar planboard show|add|done|prune`、三层记忆架构（`planboard.md` / `{NOTES_DIR}` / `collaboration.db`）、完整保留的 `collaboration.db`、默认 15 个技能的 `core` 层级、六族 MCP `runtime` profile（`status`、`run`、`planboard`、`verify`、`view`、`schema`）、恢复的前端视觉交付链（`mstar verify --surface`/`--fixture-file`/`--owner-waiver-receipt`、离线 `visual-compare/index.html`、`Prototype vs CP`）以及 `mstar view` 视觉对比修复。
- 重写 `docs/specs/architecture/store-authority.md` 以描述文件原生运行态与宿主写入闸门权限路由；重写 overview、document-corpus、object-first command-surface、collaboration-authority、agent-navigation、refusal-recovery、command-risk-tier 与 tool-admission 规格；刷新 dsh、omp、opencode-v2 包 README（并更新 dsh 双语配对哈希）。
- 新增架构决策记录 `docs/adr/implemented/architecture/2026-12-29-retire-execution-store-for-file-native-runs.md`，并将中英文工作流图示标签更新为 `Run Close Out`。

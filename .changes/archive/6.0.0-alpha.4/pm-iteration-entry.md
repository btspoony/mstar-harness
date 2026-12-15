---
category: Changed
packages: root, cli, commands, engine, omp, dsh, opencode, opencode-v2
---

- Replaced the three lead iteration slash commands `/iteration-start`, `/iteration-drive` and `/iteration-loop` with one `pm-iteration` skill entry, retiring those commands with no alias; managed legacy links are removed on install. The lead entries are now exactly two skills: `pm` for one plan or hotfix, and `pm-iteration` for an iteration. `pm-iteration` routes by state and intent — resumes an active locked iteration, runs autonomous Phase 1 only on explicit opt-in or a declared scale (`S`/`M`/`L`/`XL`, default `M`), and otherwise runs interactive Phase 1 with a post-lock continue or stop choice. `pm` stops at iteration scope and names `pm-iteration`. The eight direct `amazing-*` / `codebase-*` commands are unchanged.
- The escalation token in lint packs and evaluation fixtures is now `pm-iteration`, omp model-handoff arming matches `/skill:pm-iteration`, and routing/skill-eval fixtures, root docs, architecture specs and package READMEs describe the two-entry model.

<!-- CN -->
- 用单个 `pm-iteration` skill 入口取代三个迭代主导斜杠命令 `/iteration-start`、`/iteration-drive` 与 `/iteration-loop`，这些命令退役且没有别名；安装时会清理托管遗留链接。主导入口现在恰好是两个 skill：处理单个 plan 或 hotfix 的 `pm`，以及处理迭代的 `pm-iteration`。`pm-iteration` 按状态与意图路由 —— 恢复已锁定的活跃迭代；仅在显式选择自主模式或给出 `scale`（`S`/`M`/`L`/`XL`，默认 `M`）时运行自主 Phase 1；否则运行交互式 Phase 1，锁定后由用户选择继续或停止。`pm` 停在迭代范围并指向 `pm-iteration`。八个直接的 `amazing-*` / `codebase-*` 命令不变。
- lint 包与评估夹具中的升级 token 改为 `pm-iteration`，omp model-handoff 武装匹配 `/skill:pm-iteration`；路由与 skill-eval 夹具、根文档、架构规格和包 README 均已改为两个入口的模型。

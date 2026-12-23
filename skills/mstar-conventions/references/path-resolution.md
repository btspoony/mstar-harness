# Path resolution details

This reference is part of `mstar-conventions`. Load it when resolving a harness/corpus path, authoring `.mstarc`, or working without the engine. The startup skill keeps the symbol table and the executable `mstar harness paths` route.

## Assignment directories

`{ASSIGNMENT_DIR}` is the Assignment file write home selected by identity: plan → `{SDD_DIR}/assignments/`; iteration → `{ITERATION_DIR}/<id>/assignments/`; workflow → `{WORKFLOW_DIR}/<id>/assignments/`. `resolveAssignmentDir` uses precedence plan → iteration → workflow; without an identity the Assignment must be inline. `.mstarc` moves only the corresponding base; the `assignments/` segment is unchanged.

`{HARNESS_DIR}/assignments/` is the fourth, read-only Assignment source (`assignmentSourceHomes`). Pointers may reference it; no engine path creates files there.

## Harness root

`{HARNESS_DIR}` 固定为 **`<git main worktree root>/.mstar/`**：只由 Git 派生（`git worktree list --porcelain` 的首条记录 = 主 worktree），`.mstarc`、环境变量与候选链都不能移动它。linked worktree 携带 tracked `.mstarc`，但它声明的布局不改变根。

- **`harness_dir` 已退役**：`.mstarc` 仍可声明该键，值被解析后**忽略**，根永远是 `<git main worktree root>/.mstar/`；无需改文件，删掉该行只是清理。
- **`MSTAR_HARNESS_DIR` 已退役**：设置后不再选择根（值被忽略，无报错、无需 `unset`）；Git 之外启动的 CLI 用 `--harness <absolute .mstar>` 显式命名根。
- **legacy 候选已退役**：`.agents/`、`.plans/`、`plans/` 永不被探测或采纳；只有这些目录而没有 `.mstar` 的仓库**不报错**，只是解析不到 harness 根——用 `mstar harness init` 建出固定根，再用 `mstar store init` 建 active execution store。
- 无 harness 根 → 未启用 plan；进度走对话与 Completion Report。

## `.mstarc` format

`.mstarc` is tracked and written by scaffold when missing; tracking rules → `references/git-tracking-and-gitignore.md`.

```ini
[config]
plan_dir=planning
sdd_dir=process/sdd
iteration_dir=process/iterations
knowledge_dir=knowledge
specs_dir=specs/custom
adr_dir=docs/adr
workflow_dir=process/workflows
notes_dir=notes
review_dir=process/reviews
enforcement=hard

[language]
tracked=en
process=auto
```

- `#`/`;` 注释；`[section]` 头；`key=value`（去空白）。读取 `[config]` 与 `[language]`，未知键忽略。
- `[language]`：`tracked`（默认 `en`）约束 tracked 产物（代码、注释、commit、PR、`docs/`/`specs/`/`adr/`/`knowledge/`）；`process` 约束 `{HARNESS_DIR}/**`（`notes/`/`evidence/`/`plans/`/`iterations/`/`sdd/`/`reviews/`），优先级：CLI `--lang` > `MSTAR_PROCESS_LANG` > `{HARNESS_DIR}/config.ini` > `~/.mstar/config.ini` > `.mstarc [language].process` > `auto`（Owner 语言）。机器键、枚举、路径、命令保持 ASCII。
- 目录键：`plan_dir`/`sdd_dir`（`<plan-id>` 仍追加）/`iteration_dir`/`knowledge_dir`（权威）/`specs_dir`（权威）/`adr_dir`（权威）/`workflow_dir`/`notes_dir`（默认 `{HARNESS_DIR}/notes/`，须 Git-ignored，否则 `mstar harness paths --check` 拒）/`review_dir`。相对 `.mstarc` 或绝对路径，可未建。`harness_dir` 已退役被忽略；`project_dir` 拒 `harness.layout-key-retired`，改用 `notes_dir`（旧 `residuals.json` 见 `docs/migration-6.0.md`）。
- `enforcement=hard|soft`：优先级：显式 Config > Assignment `enforcement: hard` > `.mstarc` > compass frontmatter > warn-only。
- 解析器从 harness 目录与仓库根向上找最近配置：`.mstarc` 仅定布局，不移根；`opts.harnessDir`/`--harness` 由 transport 对照 Git 根校验。

## Specs directory

1. `.mstarc` `specs_dir`（**权威**：声明即采用，跳过本链与空目录规则；目录不存在也照用）
2. `<repo-root>/.agents/specs/`（默认）
3. `docs/specs/`
4. `specs/`（仓库根）

**空目录规则**：候选路径存在但无任何文件 → 视为不存在，继续下一候选；候选按解析后路径去重。

**创建默认**：全部缺失或皆空 → 创建并使用 `<repo-root>/.agents/specs/`（`create: false` 时只返回不创建）。**禁止**在 greenfield init 时创建裸仓库根 `specs/`。

## Knowledge and ADR directories

- `{KNOWLEDGE_DIR}`：`.mstarc` `knowledge_dir`（权威）→ `<repo-root>/.agents/knowledge/`（默认）→ 回退创建 `<repo-root>/.agents/knowledge/`（`resolveKnowledgeDir` 默认创建，`{ create: false }` 关闭）。
- `{ADR_DIR}`：`.mstarc` `adr_dir`（权威）→ `<repo-root>/.agents/adr/`（默认）→ `<repo-root>/docs/adr/` → 回退创建 `<repo-root>/.agents/adr/`（`resolveAdrDir`）。

`{HARNESS_DIR}/<kind>/` 与 legacy `designs/` **不再**是语料源；未迁语料须移至 `.agents/specs`、`docs/specs`、根 `specs`、`.agents/knowledge`、`.agents/adr` 或 `docs/adr`。`.mstarc` 已声明键仍权威；`.agents/` 默认在 `{HARNESS_DIR}` 外，`.mstar/` gitignored 时仍可 tracked。`<repo-root>` 取调用方 `opts.repoRoot`（CLI 取 git top-level，scaffold 取 scaffold 根，文档发现取主 worktree），否则取 harness 父目录。

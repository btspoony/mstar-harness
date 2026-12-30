# Path resolution details

This reference is part of `mstar-conventions`. Load it when resolving a harness/corpus path, authoring `.mstarc`, or working without the engine. The startup skill keeps the symbol table and the executable `mstar harness paths` route.

## Assignment directories

`{ASSIGNMENT_DIR}` is the Assignment file write home selected by identity: plan → `{SDD_DIR}/assignments/`; iteration → `{ITERATION_DIR}/<id>/assignments/`; run → `{RUNS_DIR}/<id>/assignments/`（`runs_dir` 声明移动 `{RUNS_DIR}` 基目录）。`resolveAssignmentDir` precedence 为 **plan → iteration → run**；无 identity 时 Assignment 必须 inline。`.mstarc` 只移动对应 base，`assignments/` 段不变。

`{HARNESS_DIR}/assignments/` 是第四个**只读** Assignment 来源：指针可引用它，任何写路径都不在其下创建文件；写 home 也不得与其 canonical path 重合。

## Harness root

`{HARNESS_DIR}` 固定为 **`<git main worktree root>/.mstar/`**：只由 Git 派生（`git worktree list --porcelain` 首条记录 = 主 worktree），`.mstarc`、环境变量与候选链都不能移动它。linked worktree 携带 tracked `.mstarc`，布局声明不改变根。

- **`harness_dir` 解析后忽略**：`.mstarc` 声明该键时，值被解析但**忽略**（不移动根、不报错），根永远是 `<git main worktree root>/.mstar/`；无需改文件。
- **`project_dir` 拒绝**：声明 `project_dir` 以 `harness.layout-key-retired` 拒绝，提示移除并改用 `notes_dir`。
- **`MSTAR_HARNESS_DIR` 已退役**：值被忽略、无报错；Git 之外启动的 CLI 用 `--harness <absolute .mstar>` 显式命名根。
- **legacy 候选已退役**：`.agents/`、`.plans/`、`plans/` 永不探测或采纳；只有这些目录而没有 `.mstar` 的仓库解析不到 harness 根——用 `mstar harness init` 建固定根，用 `mstar store upgrade --operator <name>` 建 collaboration lane。
- 无 harness 根 → 未启用 plan；进度走对话与 Completion Report。

## `.mstarc` format

`.mstarc` is tracked and written by scaffold when missing; tracking rules → `references/git-tracking-and-gitignore.md`.

```ini
[config]
plan_dir=planning
sdd_dir=process/sdd
iteration_dir=process/iterations
runs_dir=process/runs
knowledge_dir=knowledge
specs_dir=specs/custom
adr_dir=docs/adr
decisions_dir=docs/decisions
notes_dir=notes
review_dir=process/reviews
enforcement=hard

[language]
tracked=en
process=auto
```

- `#`/`;` 注释；`[section]` 头；`key=value`（去空白）。读取 `[config]` 与 `[language]`，未知键忽略。
- `[language]`：`tracked`（默认 `en`）约束 tracked 产物（代码、注释、commit、PR、`docs/`/`specs/`/`adr/`/`knowledge/`）；`process` 约束 `{HARNESS_DIR}/**`（`notes/`/`evidence/`/`plans/`/`iterations/`/`sdd/`/`reviews/`/`runs/`），优先级：CLI `--lang` > `MSTAR_PROCESS_LANG` > `{HARNESS_DIR}/config.ini` > `~/.mstar/config.ini` > `.mstarc [language].process` > `auto`（Owner 语言）。机器键、枚举、路径、命令保持 ASCII。
- 目录键：`plan_dir`/`sdd_dir`（`<plan-id>` 仍追加）/`iteration_dir`/`runs_dir`（默认 `{HARNESS_DIR}/runs/`）/`knowledge_dir`（权威）/`specs_dir`（权威）/`adr_dir`（权威）/`decisions_dir`（权威）/`notes_dir`（默认 `{HARNESS_DIR}/notes/`，须 Git-ignored，否则 `mstar harness paths --check` 拒）/`review_dir`。相对 `.mstarc` 或绝对路径，可未建。
- `enforcement=hard|soft`：优先级：显式 Config > Assignment `enforcement: hard` > `.mstarc` > compass frontmatter > warn-only。
- 解析器从 harness 目录与仓库根向上找最近配置：`.mstarc` 仅定子目录布局，不移根；`opts.harnessDir` / `--harness` 由 transport 对照 Git 根校验。

## Specs directory

1. `.mstarc` `specs_dir`（**权威**：声明即采用，跳过本链与空目录规则；目录不存在也照用）
2. `<repo-root>/.agents/specs/`（默认）
3. `docs/specs/`
4. `specs/`（仓库根）

**空目录规则**：候选路径存在但无任何文件 → 视为不存在，继续下一候选；候选按解析后路径去重。

**创建默认**：全部缺失或皆空 → 创建并使用 `<repo-root>/.agents/specs/`（`create: false` 时只返回不创建）。**禁止**在 greenfield init 时创建裸仓库根 `specs/`。

## Knowledge, ADR and decisions directories

- `{KNOWLEDGE_DIR}`：`.mstarc` `knowledge_dir`（权威）→ `<repo-root>/.agents/knowledge/`（默认）→ 回退创建 `<repo-root>/.agents/knowledge/`（`resolveKnowledgeDir` 默认创建，`{ create: false }` 关闭）。
- `{ADR_DIR}`：`.mstarc` `adr_dir`（权威）→ `<repo-root>/.agents/adr/`（默认）→ `<repo-root>/docs/adr/` → 回退创建 `<repo-root>/.agents/adr/`（`resolveAdrDir`）。
- `{DECISIONS_DIR}`：`.mstarc` `decisions_dir`（权威）→ `<repo-root>/.agents/decisions/`（默认）→ `<repo-root>/docs/decisions/` → 回退创建 `<repo-root>/.agents/decisions/`（`resolveDecisionsDir`）。

`{HARNESS_DIR}/<kind>/` 不是语料源；语料只落 `.agents/specs`（或声明键）、`.agents/knowledge`、`.agents/adr` 与 `.agents/decisions` 等解析目录。`.agents/` 默认在 `{HARNESS_DIR}` 外，`.mstar/` gitignored 时仍可 tracked。`<repo-root>` 取调用方 `opts.repoRoot`（未指定时取 harness 父目录）。

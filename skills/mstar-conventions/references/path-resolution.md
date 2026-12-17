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
```

- `#` / `;` 注释；`[section]` 头；`key=value`（去空白）。仅读 `[config]` 段，未知键忽略（向前兼容）。
- 目录键：`plan_dir`（`{PLAN_DIR}`）、`sdd_dir`（`{SDD_DIR}` 的 per-plan 基目录，`<plan-id>` 仍会追加）、`iteration_dir`（`{ITERATION_DIR}`）、`knowledge_dir`（`{KNOWLEDGE_DIR}`，**权威**——声明后不再走候选链）、`specs_dir`（`{SPECS_DIR}`，**权威**——同上）、`adr_dir`（`{ADR_DIR}`，**权威**——同上）、`workflow_dir`（`{WORKFLOW_DIR}`）、`notes_dir`（`{NOTES_DIR}`，默认 `{HARNESS_DIR}/notes/`；必须 Git-ignored，否则 `mstar harness paths --check` 拒绝并给出 `.gitignore`/`notes_dir` recovery）、`review_dir`（`{REVIEW_DIR}`）。全部相对 `.mstarc` 所在目录解析（绝对路径亦可）；无需目录已存在（可后续 scaffold；`workflows/` / `reviews/` 子目录由 engine writers 按需创建）。`harness_dir` 不在列表中：它已退役，声明后值被忽略。`.mstarc project_dir` 已退役：遗留声明拒绝 `harness.layout-key-retired`，移除该键并改用 `notes_dir`；仍持有 file-era `projects/<id>/residuals.json` 的仓库先用 5.0 版本线或 6.0 候选版 rc.1 的 `mstar store migrate` 迁移，再升级到 6.0 候选版 rc.2。
- **`enforcement=hard|soft`**：仓库级硬门禁策略（`hard` 硬门禁、`soft` 本地回滚；其他值忽略）。优先级：显式 Config > Assignment front matter `enforcement: hard`（仅派发闸门）> `.mstarc` > 迭代 compass frontmatter > 默认 warn-only。`.mstarc` `soft` 可回滚 hard compass；`.mstarc` `hard` 硬化无标记的派发与各闸门。
- 子目录键与 `enforcement` 由 engine `resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveKnowledgeDir` / `resolveSpecsDir` / `resolveAdrDir` / `resolveWorkflowDir` / `resolveNotesDir` / `resolveReviewDir` / `resolveRepoEnforcement` 读取：从 harness 目录与其父目录（仓库根，`.mstarc` 的文档化位置）向上找最近配置文件。
- 优先级：`.mstarc` 只决定子目录与 corpus 布局，**不决定 harness 根**。`opts.harnessDir` / `--harness` 是调用方已经持有的值，由 transport 对照 Git 派生根校验，不是发现输入；Git 之外启动时才用它命名根。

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

`{HARNESS_DIR}/<kind>/` 与 legacy `designs/` **不再**是任何语料的读取源：迁移前的语料必须移到解析器实际支持的位置——specs → `.agents/specs`、`docs/specs` 或仓库根 `specs`；knowledge → `.agents/knowledge`；adr → `.agents/adr` 或 `docs/adr`——否则解析不到。`.mstarc` 已声明的仓库（含本仓库）corpus 布局不变——声明的 corpus 键仍权威。`.agents/` 默认值只描述未声明时的行为，且它位于 `{HARNESS_DIR}` 之外，所以 `.mstar/` 整体 gitignored 时 tracked 语料仍随仓库提交。`<repo-root>` 是**该 `.agents/` 默认值所属的检出**：调用方知道就传（`opts.repoRoot`——CLI 取 start 的 git top-level，scaffold 取 scaffold 根，文档发现取持有该 harness 的主 worktree），不知道时才是 harness 目录的父目录；harness 固定为 `<main worktree>/.mstar`，所以默认值始终在该检出内。

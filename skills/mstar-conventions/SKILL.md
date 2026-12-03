---
name: mstar-conventions
description: harness 路径约定：`{HARNESS_DIR}`/`{PLAN_DIR}`/`{SDD_DIR}`/`{ASSIGNMENT_DIR}`/`{ITERATION_DIR}`/`{KNOWLEDGE_DIR}`/`{SPECS_DIR}`/`{ADR_DIR}`/`{REVIEW_DIR}` 等符号的发现与初始化、docs 与 harness 子树边界、Spec 分支模型。读写 `.mstar/` 或开 plan 前必读。
---

## Load order（必读顺序）

**首次 Read 本 skill 前：必须先 Read `mstar-harness-core`（SKILL.md）。** 本 skill 只约定 **目录与路径**；不突破状态机与门禁。冲突时 **以 `mstar-harness-core` 为准**。

| 你还可能要 Read | 何时 |
|-----------------|------|
| `mstar-artifacts` | Main plans, review summaries, current execution/issue fields, InReview/QC waves and knowledge |
| `mstar-project-governance` | milestone 结构化目标与 issue 关联、issue capture；residual register 迁移边界与 `_default` |
| `mstar-branch-worktree` | Assignment 写分支 / worktree / QC 检出 |
| `mstar-review-qc` | 派 QC（PM 同轮必读；SDD 强制 tri） |
| `mstar-sdd` | PM 执行 `execution_mode: sdd` 的 implement 波次 |

## Workflow

主链：按「路径符号」+「`{HARNESS_DIR}` 解析顺序」确定目录（固定 `<git main worktree root>/.mstar/`；`.agents/` 只是 tracked 语料的默认位置，不是 harness 根）→ 按「初始化 Plan 目录」以 **`mstar harness scaffold` + `mstar store init`** 建立 authored 目录与 ACTIVE store（唯一 bootstrap 路径），并追加 gitignore 进程产物集（未声明 harness 根规则时；进程本地、结果共享）→ 多 Plan · 同一 Spec 时登记 iteration base / spec 集成分支 / 各 Plan 实现分支 / PR target → 主 plan 写入 `{PLAN_DIR}`（**Plan-Writing Path Gate**）。未启用 plan 或无 ACTIVE store 时 → 对话追踪（no-plan mode），门禁（QC/PM Acceptance）照常。

## 路径符号（SSOT）

下表的值是**默认值**，不是布局声明：`.mstarc`（`{HARNESS_DIR}` 或其父目录的最近一份）权威。任何 workflow 在向某符号写入之前**必须先解析该符号**——读 `.mstarc`，或运行 `mstar path resolve`——**不得**用默认路径自行拼出目标（issue #714 的根因）。

| 符号 | 默认 |
|------|------|
| `{HARNESS_DIR}` | `.mstar/` |
| `{PLAN_DIR}` | `{HARNESS_DIR}/plans/` |
| `{SDD_DIR}` | `{HARNESS_DIR}/sdd/<plan-id>/`（SDD 运行时 scratch + review bundle；gitignored） |
| `{ASSIGNMENT_DIR}` | Assignment 文件的 write home：按 identity 取声明的那一处——plan → `{SDD_DIR}/assignments/`，iteration → `{ITERATION_DIR}/<id>/assignments/`，workflow → `{WORKFLOW_DIR}/<id>/assignments/`（`resolveAssignmentDir`，precedence plan → iteration → workflow；无 identity 解析不到 ⇒ Assignment 只能内联）；`.mstarc` 只移动对应 base，`assignments/` 段不变 |
| `{HARNESS_DIR}/assignments/` | Assignment 的第四 source（`assignmentSourceHomes`）：**只读**——指针可指向此处，任何引擎路径都不在此新建文件 |
| `{ITERATION_DIR}` | `{HARNESS_DIR}/iterations/` |
| `{KNOWLEDGE_DIR}` | `.agents/knowledge/`；解析见下文「`{KNOWLEDGE_DIR}` / `{ADR_DIR}` 解析」 |
| `{SPECS_DIR}` | `.agents/specs/`；解析见下文「`{SPECS_DIR}` 解析」 |
| `{ADR_DIR}` | `.agents/adr/`；解析见下文「`{KNOWLEDGE_DIR}` / `{ADR_DIR}` 解析」 |
| `{WORKFLOW_DIR}` | `{HARNESS_DIR}/workflows/` (default; `.mstarc` `workflow_dir` overrides it) — retained ordinary bodies, append-only `notes.jsonl` and workflow-owned `reports/` (e.g. `<workflow-id>/reports/e2e.md`) |
| `{PROJECT_DIR}` | `{HARNESS_DIR}/projects/`（默认；`.mstarc` `project_dir` 声明时用声明值）——project 层目录 |
| `{REVIEW_DIR}` | `{HARNESS_DIR}/reviews/`（默认；`.mstarc` `review_dir` 声明时用声明值）——review 运行目录树（codebase audit / PR / branch / diff review 的 report 与 evidence；`mstar audit scaffold` 写入，`mstar pr-review report-path` 解析；gitignored） |
| `{HARNESS_DIR}/store.db` | 进程/control harness 根下的 **`execution_*` 执行权威与文档 catalog** SQLite（`resolveProcessHarnessDir` 后 `<resolved root>/store.db`；尊重 `.mstarc`）。文档 catalog（iteration/plan/document）在 local/mirror/remote 三模式同一权威。issue / milestone / project identity 不在 `store.db`：local/mirror 归 collaboration 存储，remote 归 bound provider（本地库只是 observation/cache）。功能/集成 worktree **不**在 cwd 建库；规则 → `mstar-project-governance`。 |
| `{HARNESS_DIR}/planboard.md` | 本地指针板（gitignored，随 `{HARNESS_DIR}` 整体忽略，**无需**新 ignore 规则）：只存 `- <id> — <ordering reason>` 与 `- ? <candidate> — <evidence>` 两类指针和一条 `review_after: yyyy-mm-dd`，不存状态；`<id>` 按 `[collaboration] mode` 取 `I-xxxxxx`（`local`/`mirror`）或 `mstar:issue:<uuid>`（`remote`）。属于 control checkout 本机，**不**镜像、不发 provider。语法与读写点 → `mstar-iteration` Phase 1 §1.1 / Phase 3 §3.3；漂移报告 → `mstar planboard check`。 |

> **Engine check:** engine `resolveHarnessDir` / `resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveKnowledgeDir` / `resolveSpecsDir` / `resolveAdrDir` / `resolveWorkflowDir` / `resolveProjectDir` / `resolveReviewDir` — or run `mstar path resolve [path]`, whose JSON envelope prints the resolved dirs (including `specsDir`, `knowledgeDir`, `adrDir`) — to confirm the resolution below. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### `{HARNESS_DIR}` 解析

`{HARNESS_DIR}` 固定为 **`<git main worktree root>/.mstar/`**：只由 Git 派生（`git worktree list --porcelain` 的首条记录 = 主 worktree），`.mstarc`、环境变量与候选链都不能移动它。linked worktree 携带 tracked `.mstarc`，但它声明的布局不改变根。

- **`harness_dir` 已退役**：`.mstarc` 仍可声明该键，值被解析后**忽略**，根永远是 `<git main worktree root>/.mstar/`；无需改文件，删掉该行只是清理。
- **`MSTAR_HARNESS_DIR` 已退役**：设置后不再选择根（值被忽略，无报错、无需 `unset`）；Git 之外启动的 CLI 用 `--harness <absolute .mstar>` 显式命名根。
- **legacy 候选已退役**：`.agents/`、`.plans/`、`plans/` 永不被探测或采纳；只有这些目录而没有 `.mstar` 的仓库**不报错**，只是解析不到 harness 根——用 `mstar harness scaffold` 建出固定根（已有 store 时再 `mstar store upgrade`）。
- 无 harness 根 → 未启用 plan；进度走对话与 Completion Report。

#### `.mstarc` 格式（INI 子集；仓库内 **tracked**，由 scaffold 在缺失时写入，→ `references/git-tracking-and-gitignore.md`）

```ini
[config]
plan_dir=planning
sdd_dir=process/sdd
iteration_dir=process/iterations
knowledge_dir=knowledge
specs_dir=specs/custom
adr_dir=docs/adr
workflow_dir=process/workflows
project_dir=process/projects
review_dir=process/reviews
enforcement=hard
```

- `#` / `;` 注释；`[section]` 头；`key=value`（去空白）。仅读 `[config]` 段，未知键忽略（向前兼容）。
- 目录键：`plan_dir`（`{PLAN_DIR}`）、`sdd_dir`（`{SDD_DIR}` 的 per-plan 基目录，`<plan-id>` 仍会追加）、`iteration_dir`（`{ITERATION_DIR}`）、`knowledge_dir`（`{KNOWLEDGE_DIR}`，**权威**——声明后不再走候选链）、`specs_dir`（`{SPECS_DIR}`，**权威**——同上）、`adr_dir`（`{ADR_DIR}`，**权威**——同上）、`workflow_dir`（`{WORKFLOW_DIR}`）、`project_dir`（`{PROJECT_DIR}`）、`review_dir`（`{REVIEW_DIR}`）。全部相对 `.mstarc` 所在目录解析（绝对路径亦可）；无需目录已存在（可后续 scaffold；v3 的 `workflows/` / `projects/` / `reviews/` 子目录由 engine writers 按需创建）。`harness_dir` 不在列表中：它已退役，声明后值被忽略。
- **`enforcement=hard|soft`**：仓库级硬门禁策略（`hard` 硬门禁、`soft` 本地回滚；其他值忽略）。优先级：显式 Config > Assignment front matter `enforcement: hard`（仅派发闸门）> `.mstarc` > 迭代 compass frontmatter > 默认 warn-only。`.mstarc` `soft` 可回滚 hard compass；`.mstarc` `hard` 硬化无标记的派发与各闸门。
- 子目录键与 `enforcement` 由 engine `resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveKnowledgeDir` / `resolveSpecsDir` / `resolveAdrDir` / `resolveWorkflowDir` / `resolveProjectDir` / `resolveReviewDir` / `resolveRepoEnforcement` 读取：从 harness 目录与其父目录（仓库根，`.mstarc` 的文档化位置）向上找最近配置文件。
- 优先级：`.mstarc` 只决定子目录与 corpus 布局，**不决定 harness 根**。`opts.harnessDir` / `--harness` 是调用方已经持有的值，由 transport 对照 Git 派生根校验，不是发现输入；Git 之外启动时才用它命名根。

**无 engine 时的手工解析（runtime 缺席，技能文本为权威）：**

1. 从当前目录向上找**最近**的 `.mstarc`（find-first-stop），**不越过工作区根**（CLI=git top-level，非 git=start 自身；dsh=会话工作区）。
2. 读 `[config]` 段：`key=value`（去空白），`#`/`;` 注释与空行忽略；同一键最后一次出现生效。
3. `{HARNESS_DIR}` = `<git main worktree root>/.mstar/`（Git 派生；linked worktree 里也指向主 worktree）。读到 `harness_dir` 按上述规则忽略其值，不要从 cwd 拼 `.mstar`；`.mstar` 不存在即未启用 harness。
4. 其余键（`plan_dir` / `sdd_dir` / `iteration_dir` / `knowledge_dir` / `specs_dir` / `adr_dir` / `workflow_dir` / `project_dir` / `review_dir`）从 **`{HARNESS_DIR}` 或其父目录**（仓库根）向上找最近 `.mstarc` 读取；值同样相对配置文件目录解析；`knowledge_dir` / `specs_dir` / `adr_dir` 声明后直接采用（跳过下方候选链与空目录规则），`sdd_dir` 只替换基目录（`<plan-id>` 仍追加），`workflow_dir` / `project_dir` / `review_dir` 直接替换默认子目录名。
5. 未声明的键回落默认组合：`{HARNESS_DIR}/plans/`、`{HARNESS_DIR}/sdd/<plan-id>/`、`{HARNESS_DIR}/iterations/`、`{HARNESS_DIR}/workflows/`、`{HARNESS_DIR}/projects/`、`{HARNESS_DIR}/reviews/`；`{SPECS_DIR}` / `{KNOWLEDGE_DIR}` / `{ADR_DIR}` 走下方候选链。

### `{SPECS_DIR}` 解析（找到非空目录即停）

1. `.mstarc` `specs_dir`（**权威**：声明即采用，跳过本链与空目录规则；目录不存在也照用）
2. `<repo-root>/.agents/specs/`（默认）
3. `docs/specs/`
4. `specs/`（仓库根）

**空目录规则**：候选路径存在但无任何文件 → 视为不存在，继续下一候选；候选按解析后路径去重。

**创建默认**：全部缺失或皆空 → 创建并使用 `<repo-root>/.agents/specs/`（`create: false` 时只返回不创建）。**禁止**在 greenfield init 时创建裸仓库根 `specs/`。

### `{KNOWLEDGE_DIR}` / `{ADR_DIR}` 解析（找到非空目录即停）

- `{KNOWLEDGE_DIR}`：`.mstarc` `knowledge_dir`（权威）→ `<repo-root>/.agents/knowledge/`（默认）→ 回退创建 `<repo-root>/.agents/knowledge/`（`resolveKnowledgeDir` 默认创建，`{ create: false }` 关闭）。
- `{ADR_DIR}`：`.mstarc` `adr_dir`（权威）→ `<repo-root>/.agents/adr/`（默认）→ `<repo-root>/docs/adr/` → 回退创建 `<repo-root>/.agents/adr/`（`resolveAdrDir`）。

`{HARNESS_DIR}/<kind>/` 与 legacy `designs/` **不再**是任何语料的读取源：迁移前的语料必须移到解析器实际支持的位置——specs → `.agents/specs`、`docs/specs` 或仓库根 `specs`；knowledge → `.agents/knowledge`；adr → `.agents/adr` 或 `docs/adr`——否则解析不到。`.mstarc` 已声明的仓库（含本仓库）corpus 布局不变——声明的 corpus 键仍权威。`.agents/` 默认值只描述未声明时的行为，且它位于 `{HARNESS_DIR}` 之外，所以 `.mstar/` 整体 gitignored 时 tracked 语料仍随仓库提交。`<repo-root>` 是**该 `.agents/` 默认值所属的检出**：调用方知道就传（`opts.repoRoot`——CLI 取 start 的 git top-level，scaffold 取 scaffold 根，catalog 取持有该 harness 的主 worktree），不知道时才是 harness 目录的父目录；harness 固定为 `<main worktree>/.mstar`，所以默认值始终在该检出内。

> **Engine check:** engine `resolveSpecsDir` / `resolveKnowledgeDir` / `resolveAdrDir` — or run `mstar path resolve` (prints all three) — to confirm the candidate order (empty-dir-as-absent included). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.


## 内容边界（摘要）

人类文档在 `docs/`（安装、quickstart、贡献指南）。三层语料——knowledge = 工程经验与方法论、specs = 项目当前状态、ADR = 单一决策及其备选与代价——的 Job / 放什么 / 不放什么 / 更新义务只在 **`mstar-doc-corpus`** SKILL.md § The three layers（唯一权威），本文件不复述；过程产物的分界 → **`mstar-artifacts/references/knowledge-and-designs.md`**。

`{ITERATION_DIR}` 保留 `prototypes/` 设计上下文，再到正式 compass + guides/specs（原型路径/处置 → `mstar-iteration` Phase 1 §1.2.5）；`{PLAN_DIR}/` 放主 plan、durable gate summaries、可选 residual prose；`{REVIEW_DIR}/` 是 review 运行目录：codebase audit 的 `README.md` 报告 + 证据、PR/branch/diff review 的 `report.md` + `stage<N>-<slug>.md` 证据（进程产物，gitignored；不是 plan 产物，不经 plan 状态机）。

单 plan 的 QC/PM Acceptance **原始过程报告**默认进入 **`{SDD_DIR}/review/`**（gitignored review bundle），非 `docs/`，也不默认进入 `{PLAN_DIR}`。主 plan 仅保留 durable gate summary；open finding 以 collaboration 的 linked issues 为 SSOT（`local`/`mirror` 写 `collaboration.db`，`remote` 写 bound provider，本地 lane 仅 cache/observation；`mstar plan issue-add` / `mstar issue add` 捕获），`{HARNESS_DIR}/store.db` 只承载 execution 与 catalog authority；project residual register 无条件退役为迁移历史。细则 → **`mstar-artifacts`**。

## Issue/catalog store 路径与权威分界

ACTIVE execution authority and the document catalog live in control-root `{HARNESS_DIR}/store.db`; issue/milestone/project rules → `mstar-project-governance`. ACTIVE root register, workflow/plan rows, coordinator sessions, registered inputs and workflow merge exclusion live in `execution_*` tables. Issues, milestones and project identity are collaboration authority instead: `local`/`mirror` read and write `collaboration.db`; `remote` takes the bound provider project as authority and keeps only a cache/observation locally. Coordinator source metadata/configuration/progress/completion and merge exclusion are domain-written; no per-row session or sealed Assignment. Historical execution files are read-only direct `mstar store upgrade` inputs, preserving original bytes; no staging writer or runtime file-state fallback remains. Retained ordinary artifacts stay with `ArtifactStore`; notes and docs never become transactional authority.

Registration (`mstar workflow register` / `mstar iteration register`) commits workflow rows, the catalog delta, the execution binding, the catalog pin and the receipt in **one execution transaction in every mode**; no composite, split journal or provider intent exists. `catalog register|update|link` are execution writes in every mode, `kind=project` is refused there (project identity → `mstar project register|update`), and only a project-endpoint `link` reads collaboration (`projectExists`, read-only, stored as a logical id).

### Catalog 字段权威（contract §1）

| 数据 | 权威 | 读法 |
|------|------|------|
| iteration / plan / document 的 identity、路径、kind、description、project/iteration 归属（project 经 `belongs-to` link 指向 collaboration `projects`）、spec/knowledge 关系、catalog 生命周期（`active` / `archived` / `superseded`） | **DB catalog** 行（execution store） | catalog 域 API；`mstar catalog list` / `mstar catalog show` |
| project 的 identity、title、description、lifecycle | collaboration `projects` 行（local/mirror）或 bound provider project（remote） | `mstar project show`；`mstar project register` / `mstar project update`（local/mirror） |
| 文档正文（compass 叙述、plan、spec/knowledge 内容、README 散文） | **文件** | 直接读文件 |
| Root register and workflow status/phase/anchors/configuration/completion/coordinator/merge exclusion | ACTIVE DB `execution_*` authority（唯一） | `mstar status validate` / `mstar plan show`; dashboard is projection |
| Row status/progress/task/QC/PM Acceptance/done_at/source branch/worktree | Same selected execution authority (`execution_plans` when ACTIVE) | Domain calls; catalog and projections never reset runtime state |
| Registered plan id/title/file and metadata | Registered row inputs from a catalog revision (`execution_inputs` / `catalog_pin`) | Correct supported source/configuration facts through ordinary writers; catalog edits never silently relocate an active plan or rewrite its registered inputs |

Store is process-local and gitignored. Issue/catalog and execution domains retain their own authority boundaries. Missing stores refuse `store.not-initialized` rather than answering an empty catalog. Staged stores support ordinary read-only catalog list/show; catalog mutations require an active store and refuse `store.not-active` while staged. Staged catalog inspection does not activate execution authority, and ACTIVE execution reads never fall back to leftover root/snapshot/session files. Bootstrap/migration changes authority only through supported operator operations.

### Markdown 索引退役（contract §4）

`{ITERATION_DIR}/README.md` 的迭代行、`<iteration-id>/README.md` 的 Documents 表、`{SPECS_DIR}/README.md` / `{KNOWLEDGE_DIR}/README.md` 的登记表与 `{PLAN_DIR}` 目录索引**不再是有待维护的登记面**：README 与其它正文一样是**散文**（可留作导览），但没有任何「必须新增/维护一行」的义务；「某文档是否已登记、属于谁、什么类型、什么生命周期」一律查 catalog。

### 职责：discover / import / register / query

`mstar catalog discover` 是只读 dry-run 提案（配置根 tracked 正文 + legacy 索引行 → 候选证据，带 reviewed source hash、显式 `unknowns` 与拟退役索引节）；`import` 按当前语义 identity/path/revision 应用该映射（source hash 仅 provenance，reviewed 字节漂移不单独拒绝），不建 workflow session、不退休索引；`register` / `update` / `link` 是单行登记与元数据/关系变更（identity 不可改；`kind=project` 拒绝 `catalog.invalid-entity`）；`query` = `list` / `show`；`reconcile` 只收口 5.0.1 遗留的 `prepared` / `execution-written` journal 行（现行注册是单事务、不写 journal，无需恢复）；`export` 是版本化 transport，回灌用 `import`。

标志、revision 守卫与可改字段以 `mstar catalog --help` 为准（族名索引 → **`mstar-use-cli`**）。

### 跨 clone 限制（contract §4）

`store.db` 是本地/进程产物，**仅凭 tracked 正文无法重建 catalog 历史**。`discover` 只提取 tracked 正文的 title/path/content hash 与显式元数据作**候选证据**，**从不**假设文件名编码 project/iteration 归属、归档状态、执行状态或 provenance——未声明的一律以显式 `unknowns`（identity / membership / document-kind / source-missing …）披露，需人工 review 后 import；完整恢复需 `catalog export` + reviewed import。

Store 落在 **control / process harness 根**，不随 feature worktree cwd；Help / validator / engine import **不**打开 SQLite。文档本身不证明打包兼容或激活就绪。

## 初始化 Plan 目录

PM 在需要持久化追踪时：

1. **Bootstrap 唯一路径 = `mstar harness scaffold` + `mstar store init`**（store 分工见步骤 4）：scaffold 建进程目录、tracked 语料、`projects/_default/` 目录与可用 collaboration `projects` 登记、`.mstarc` 声明；`store init` 激活执行权威。**无 ACTIVE store 的 harness 没有执行权威**——用对话追踪（no-plan mode），门禁（QC/PM Acceptance）仍适用；scaffold **不**写 `status.json`。
2. scaffold 在 `{HARNESS_DIR}` 下建 `plans/` / `iterations/` / `sdd/` / `reviews/` 与 `projects/_default/`；tracked 语料按解析后的 `{KNOWLEDGE_DIR}` / `{SPECS_DIR}` / `{ADR_DIR}` 建目录（bootstrap 默认 `.agents/knowledge|specs|adr`），并在 `{ADR_DIR}` 种子 `README.md` + `proposed/TEMPLATE.md` + `implemented/TEMPLATE.md` + 四个桶目录（class 目录由首条记录创建）。运行时 per-plan 子目录由 **`mstar-sdd`** → `mstar sdd workspace <plan-id>` 创建；`workflows/` 由 engine writers 按需创建，**不**预建。
3. 项目根 `.gitignore` 追加 Morning Star **进程产物**忽略集（→ `references/git-tracking-and-gitignore.md`）— CLI `init` 可自动添加；文件已声明 harness 根规则时属作者所有，fence 不写入（→ `references/git-tracking-and-gitignore.md`）
4. Store：全新、无 legacy register/catalog 的 harness 用 `mstar store init` 建 active execution/catalog store；已有或 legacy harness 用 `mstar store upgrade`（operator 见 help）导入可识别执行状态、激活 authority 并报告 skipped 项。`store activate` 是 staged `store migrate` apply 后的激活入口（attestation 自动生成，`--attestation <path>` 仅为显式覆盖，`--operator` 必填），不是 init/upgrade 的例行下一步。以回执确认 authority，再用 `mstar status validate` / `mstar plan show` 读执行状态。
5. Git：**进程本地、结果共享** — 默认跟踪 `.mstarc`（布局声明）、`.agents/AGENTS.md`、`{KNOWLEDGE_DIR}/**`、`{SPECS_DIR}/**`、`{ADR_DIR}/**`（bootstrap 默认即 `.agents/knowledge|specs|adr`）；`{HARNESS_DIR}` 整体（含 store、`plans/`、`iterations/`、`sdd/`、`reviews/`、`workflows/`、`projects/`）gitignored。plan Markdown 仍是 authored artifact，非状态权威。跨 clone 持久 handoff = knowledge + specs + adr + `.agents/AGENTS.md` + `.mstarc`（及根 `CONCEPTS.md` / `STRATEGY.md` 若使用）；须跨 clone 的 finding 须提升（compound）或写入 tracked results — **勿**默认 `git add` 迁移源 `status.json` / `plans/`。

**程序化初始化**：`scaffoldHarness`（engine）与 `mstar harness scaffold [path]`（CLI）完成目录 + **`projects/_default/` 目录及可用 collaboration `projects` 登记** + canonical gitignore snippet + `.mstarc` 声明（缺失且父目录在 scaffold 根内时）+ `.agents/AGENTS.md`（已存在则跳过）；**不**写 `status.json`，也不代替 `mstar store init` / `mstar store upgrade`（执行权威只在 store）。不创建 residual register。幂等，重跑只补缺失件；已声明的 `.gitignore` 属作者所有，字节不变。scaffold 遵循 `.mstarc`；解析出的 harness 目录名非 `.mstar` 时跳过 canonical gitignore snippet（自定义布局自行管理 ignore 规则）。

步骤与 `AGENTS.md` 分层（bootstrap 布局的 harness 规则文件是 `.agents/AGENTS.md`）→ **`references/harness-bootstrap-and-agents-layering.md`**。

## Git 跟踪策略（进程 vs 结果）

**原则**：进程留在本地；结果与团队共享。Tracked defaults（`.mstarc` / `.agents/AGENTS.md` / `{KNOWLEDGE_DIR}` / `{SPECS_DIR}` / `{ADR_DIR}`）、gitignore 面、canonical snippet、author-owned 判定、multi-worktree 可见性与 `mstar path check` 语义 → **`references/git-tracking-and-gitignore.md`**（唯一契约本体）。Bootstrap 步骤里的 ignore 引用指向同一文件。

## Spec 驱动的分支模型（多 Plan · 同一 Spec）

- **Iteration base branch**：交付线的起点（`branch.base` / `iteration_base_branch`），必须显式记录，不能默认 `main` / `master`。**`branch.base` 是创建/merge 锚点，不是主 worktree 驻留事实**——主 worktree（control root）的驻留分支在生命周期写入前由 PM 记录为 **`main_worktree_branch`**（主 plan front matter），全程不切换。
- **Delivery 线与 layer ref**：没有 iteration 级集成分支。各 plan 的 feature branch 串行 merge 进交付线（首个 accepted layer 之前是其注册 base 的 commit，之后是 `delivery.head_ref` 指向的 layer ref）；交付工作区是 detached 的 `delivery_worktree_path`，HEAD 跟随该线，每次串行合并由 completion 发布 `iteration-stack/<workflow-id>/sNN`。
- **Plan 实现分支**：每 `plan_id` 一条（PM 书面），从当前交付线分出。
- **PR target**：每个 layer ref 是该 PR 的 head（首个以显式 `target_branch` 为 base，其余以 live predecessor 为 base）；整链合并进 `target_branch`，窄例外见 Assignment front matter `branch_policy`。
- **Standalone development plan**：单 plan 交付不经迭代集成序列——交付分支上完成 compound disposition（步骤 → **`mstar-knowledge/references/compound-workflow.md`**）后向显式 target 提交 PR，PR 身份（repo/head/target）在提交时记录；序列与语义 → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`（迭代序列不变，见上）。
- Git 操作与 QC 单一 `HEAD` → **`mstar-branch-worktree`**。
- ACTIVE workflow 行（DB）登记顶层 `branch.base`（`iteration_base_branch`）/ `branch.target`（`target_branch`），首次 accepted layer 后还有 `delivery.head_ref` / `delivery_worktree_path`；plan 行携带 `metadata.iteration_refs`、`primary_spec` 等普通来源事实 → **`mstar-artifacts`**。

**解析顺序**（`mstar-iteration` §2.3）：workflow 执行行 `branch` anchors → compass frontmatter → 向用户确认。**禁止**因仓库默认分支名为 `main`/`master` 就自动采用。

## Plan-Writing Path Gate

Plans are written to **`{PLAN_DIR}`** when persistent plan tracking is enabled. Do not introduce external default plan directories.

> **Engine check:** engine `assertPlanWritingPath` to enforce the gate above. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## 状态与权限（摘要）

`Todo` | `InProgress` | `InReview` | `Blocked` | `Done` — **`Done` 仅 primary PM**。字段与 residual → **`mstar-artifacts`**。主 plan checkbox → **`mstar-artifacts`**。

## 未启用 Plan 时

无 plan 目录或无 ACTIVE store：PM 用对话追踪（no-plan mode）；门禁（QC/PM Acceptance）仍适用；复杂度上升时可建议初始化（`mstar harness scaffold` + `mstar store init`）。

## 实现角色最小阅读

仅需路径符号与 `plans[].metadata` 的 `primary_spec` / `spec_refs` 时：读本 SKILL 至「路径符号」+ **`mstar-artifacts/references/knowledge-and-designs.md`** 即可，**不必**通读 status/residual 全文。

## Evidence

正确结果 = 可复核产物与执行状态：`mstar plan show` / `mstar status validate` 返回 store 的对应 plan 行（状态 + `metadata` 分支字段）与 root register，plan authored 文件存在于 `{PLAN_DIR}`，`AGENTS.md` 分层与 gitignore 与本文约定一致（进程本地 / 结果共享），`mstar path resolve` 输出与路径符号表一致，tracked 正文的 catalog 行（`mstar catalog show` / `mstar catalog list`）与其实际位置一致。迁移源文件面（`status.json` / snapshot）不构成 ACTIVE 证据要求。

## References

- `references/harness-bootstrap-and-agents-layering.md` — 初始化新仓 harness、规划 `AGENTS.md` 分层时打开；新仓 harness + AGENTS 分层
- `references/git-tracking-and-gitignore.md` — 改根 `.gitignore`、判断 `{HARNESS_DIR}` 路径 tracked 还是 ignored 时打开；进程 vs 结果跟踪、canonical `.gitignore` snippet、author-owned 判定
- `references/effort-estimation.md` — 写 Effort / 工期字段时打开；agent-oriented 工期（禁人天/FTE）
- `references/artifact-storage-paths.md` — 落盘任何产物、需要路径符号解析结果时打开；**产物存储路径 SSOT**（知识文档、CONCEPTS.md、STRATEGY.md 等落盘位置；`mstar-knowledge` 等技能引用此表，不得本地重定义）
- **`mstar-project-governance`** `mstar-project-governance/references/migration-source-shapes.md` — 审查 `mstar store upgrade` 迁移映射、需要 historical 文件形状时打开；historical execution/register file shapes; no execution route or live writer

**Current artifact details** (main plans, review bundles / durable summaries, execution/issue fields, knowledge and templates) → **`mstar-artifacts`**.

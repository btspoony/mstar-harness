---
name: mstar-conventions
description: harness 路径约定：`{HARNESS_DIR}`/`{PLAN_DIR}`/`{SDD_DIR}`/`{ASSIGNMENT_DIR}`/`{ITERATION_DIR}`/`{NOTES_DIR}`/`{KNOWLEDGE_DIR}`/`{SPECS_DIR}`/`{ADR_DIR}`/`{REVIEW_DIR}` 等符号的发现与初始化、docs 与 harness 子树边界、Spec 分支模型。读写 `.mstar/` 或开 plan 前必读。
---

## Load order（必读顺序）

Read `mstar-harness-core` first on `lead`/`standard` startup; a `direct` unit loads this skill from the selected closure and takes Mode/Authority/Evidence from `drt` § Direct protocol. Optional by action: `mstar-artifacts`, `mstar-project-governance`, `mstar-branch-worktree`, `mstar-review-qc`, `mstar-sdd`.

## Workflow

解析路径符号 → 需要初始化时运行 **`mstar harness init` + `mstar store init`** → 按 canonical gitignore/AGENTS 分层落盘 → 多 Plan 同 Spec 时登记显式 branch anchors → 主 plan 写入 `{PLAN_DIR}`。缺 harness root 或无 ACTIVE store 时执行被拒绝（`store.not-initialized`）：先初始化再 implement，QC/PM Acceptance 门禁照常。

## 路径符号（SSOT）

下表是**默认值**，不是布局声明。写任何符号前先运行 **`mstar harness paths [path]`** 或读取 engine resolver 结果；`.mstarc` 只覆盖对应子目录/corpus 键，**不得用默认路径自行拼出目标**。

| 符号 | 默认 / owner |
|------|--------------|
| `{HARNESS_DIR}` | `<git main worktree root>/.mstar/` |
| `{PLAN_DIR}` | `{HARNESS_DIR}/plans/` |
| `{SDD_DIR}` | `{HARNESS_DIR}/sdd/<plan-id>/` |
| `{ASSIGNMENT_DIR}` | identity-selected write home → `references/path-resolution.md` § Assignment directories |
| `{HARNESS_DIR}/assignments/` | read-only fourth Assignment source |
| `{ITERATION_DIR}` | `{HARNESS_DIR}/iterations/` |
| `{KNOWLEDGE_DIR}` | `.agents/knowledge/`（声明/候选链见下） |
| `{SPECS_DIR}` | `.agents/specs/`（声明/候选链见下） |
| `{ADR_DIR}` | `.agents/adr/`（声明/候选链见下） |
| `{WORKFLOW_DIR}` | `{HARNESS_DIR}/workflows/` |
| `{NOTES_DIR}` | `{HARNESS_DIR}/notes/`（`.mstarc` `notes_dir`；gitignored，无 DB、无 schema、无 gate） |
| `{REVIEW_DIR}` | `{HARNESS_DIR}/reviews/` |
| `{HARNESS_DIR}/store.db` | execution authority；document/issue/milestone 分界 → `mstar-artifacts` / `mstar-project-governance` |
| `{HARNESS_DIR}/planboard.md` | 本地指针板；语法与读写 → `mstar-iteration` Phase 1 §1.1 / Phase 3 §3.3；漂移 → `mstar planboard check` |

> **Engine check:** engine `resolveHarnessDir` / `resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveKnowledgeDir` / `resolveSpecsDir` / `resolveAdrDir` / `resolveWorkflowDir` / `resolveNotesDir` / `resolveReviewDir` — or run `mstar harness paths [path]`, whose JSON envelope prints the resolved dirs (including `specsDir`, `knowledgeDir`, `adrDir`) — to confirm the resolution below. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### `{HARNESS_DIR}` 解析

Fixed Git-main-worktree root、retired `harness_dir` / `MSTAR_HARNESS_DIR`、legacy 候选与无 root 行为 → **`references/path-resolution.md` § Harness root**。Executable owner：`resolveHarnessDir` / `resolveFixedHarnessDir`。

#### `.mstarc` 格式

INI 子集、目录键、`enforcement` 优先级与相邻配置查找 → **`references/path-resolution.md` § .mstarc format**。Executable owners：各 `resolve*Dir` 与 `resolveRepoEnforcement`。

### `{SPECS_DIR}` 解析

`.mstarc specs_dir` 权威 → `.agents/specs` → `docs/specs` → 根 `specs`；空目录视为不存在；全部缺失时创建 `.agents/specs`。完整规则 → **`references/path-resolution.md` § Specs directory**。Executable owner：`resolveSpecsDir` / `trackedDirCandidates`。

### `{KNOWLEDGE_DIR}` / `{ADR_DIR}` 解析

声明权威、非空候选链、默认创建、legacy 位置与 `repoRoot` 语义 → **`references/path-resolution.md` § Knowledge and ADR directories**。Executable owners：`resolveKnowledgeDir` / `resolveAdrDir`。

> **Engine check:** engine `resolveSpecsDir` / `resolveKnowledgeDir` / `resolveAdrDir` — or run `mstar harness paths` (prints all three) — to confirm the candidate order (empty-dir-as-absent included). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## 内容边界（摘要）

人类文档在 `docs/`；knowledge/specs/ADR 的 Job、内容与更新义务 → **`mstar-doc-corpus` § The three layers**；过程产物与 review bundle 分界 → **`mstar-artifacts/references/knowledge-and-designs.md`**；具体落盘表 → **`references/artifact-storage-paths.md`**。

## Execution / issue store 路径与权威分界

四条 authority lane：Git documents（knowledge/specs/ADR/changelog）、collaboration/provider work items（repository issues/milestones 与 0..1 Linear binding）、`planboard.md`（短期指针，无状态权威）、disposable execution store。字段权威与 registration transaction → **`mstar-artifacts`**；missing store 拒绝 `store.not-initialized` → **`mstar-use-cli/references/checks-and-lints.md`**；staged store 拒绝 ordinary mutations 与 authority-shaped reads（`store.not-active`），仅展示 authority state → **`mstar-use-cli/references/status-and-registers.md`**；issue/milestone 仓库级规则 → **`mstar-project-governance`**。

### Markdown 索引退役（contract §4）

README 与目录索引不是登记面；文档 identity/kind/lifecycle 由路径与 frontmatter 派生，`listDocuments` / `getDocument` 直接发现。完整产物落盘与 README 散文边界 → **`references/artifact-storage-paths.md`**。

### 跨 clone（Git 即权威）

文档正文、路径与 frontmatter 都是 tracked 内容，新 clone 直接发现；`store.db` 是本地/进程产物，不随 clone 传递。需跨 clone 的决策与经验写入 `{KNOWLEDGE_DIR}` / `{SPECS_DIR}` / `{ADR_DIR}`。Help、validator 与 engine import 不打开 SQLite。

## 初始化 Plan 目录

1. **Bootstrap 唯一路径 = `mstar harness init` + `mstar store init`**：scaffold 建目录、tracked 语料、`.mstarc` 与 `.agents/AGENTS.md`；`store init` 激活 ACTIVE execution authority。scaffold 不写 `status.json`，也不代替 store init。
2. per-plan SDD 子目录 → **`mstar-sdd`** → `mstar sdd workspace <plan-id>`；`workflows/` 由 domain writers 按需创建。
3. gitignore 与 AGENTS 分层 → **`references/git-tracking-and-gitignore.md`** + **`references/harness-bootstrap-and-agents-layering.md`**；无 ACTIVE store 时执行被拒绝（`store.not-initialized`），先按上面的 bootstrap 运行 `mstar store init`，门禁照常。

程序化初始化、幂等性、store activate 边界与跨 clone handoff 细节 → **`references/harness-bootstrap-and-agents-layering.md`**。

## Git 跟踪策略（进程 vs 结果）

**进程留在本地；结果与团队共享。** Tracked defaults、canonical snippet、author-owned 判定、multi-worktree 可见性与 `mstar harness paths --check` 语义 → **`references/git-tracking-and-gitignore.md`**（唯一契约本体）。

## Spec 驱动的分支模型（多 Plan · 同一 Spec）

- `branch.base` / `iteration_base_branch` 与 `target_branch` 必须显式记录，不得默认 `main` / `master`；主 worktree 的驻留分支记录为 `main_worktree_branch`，全程不切换。
- 没有 iteration 级集成分支：plan feature branch 串行 merge 到 detached delivery line，completion 发布 `iteration-stack/<workflow-id>/sNN`；standalone development 走显式 target PR。
- 解析顺序：ACTIVE workflow `branch` anchors → compass frontmatter → 用户确认。Git/QC 单一 HEAD 与 checkout 规则 → **`mstar-branch-worktree`**；序列与字段 → **`mstar-iteration` §2.3** / **`mstar-artifacts`**。

## Plan-Writing Path Gate

Plans are written to **`{PLAN_DIR}`** when persistent plan tracking is enabled. Do not introduce external default plan directories.

> **Engine check:** engine `assertPlanWritingPath` to enforce the gate above. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## 状态与权限（摘要）

`Todo` | `InProgress` | `InReview` | `Blocked` | `Done` — **`Done` 仅 primary PM**。字段与 residual → **`mstar-artifacts`**；QC/PM Acceptance 门禁 → **`mstar-review-qc`**。

## 未启用 Plan 时

无 plan 目录或无 ACTIVE store：managed execution 被拒绝（`store.not-initialized`）；先运行 `mstar harness init` + `mstar store init` 建立执行权威，门禁（QC/PM Acceptance）仍适用。

## 实现角色最小阅读

仅需路径符号与 `plans[].metadata` 的 `primary_spec` / `spec_refs` 时：读本 SKILL 至「路径符号」+ **`mstar-artifacts/references/knowledge-and-designs.md`** 即可，**不必**通读 status/residual 全文。

## Evidence

正确结果 = `mstar harness paths` 输出与符号表一致；`mstar plan status` / `mstar status validate` 返回对应执行行与 root register；plan authored 文件存在于 `{PLAN_DIR}`；tracked 正文经 `listDocuments` / `getDocument` 在解析根与 frontmatter 下一致发现；gitignore/AGENTS 分层符合 canonical references。迁移源 `status.json` / snapshot 不构成 ACTIVE 证据。

## References

- `references/path-resolution.md` — 解析 harness/corpus 路径、authoring `.mstarc` 时打开
- `references/harness-bootstrap-and-agents-layering.md` — 初始化新仓 harness、规划 `AGENTS.md` 分层时打开
- `references/git-tracking-and-gitignore.md` — 改根 `.gitignore`、判断 tracked/ignored 或 multi-worktree 可见性时打开
- `references/effort-estimation.md` — 写 Effort / 工期字段时打开
- `references/artifact-storage-paths.md` — 落盘任何产物、需要路径符号解析结果时打开；产物存储路径 SSOT
- **`mstar-project-governance`** `mstar-project-governance/references/migration-source-shapes.md` — 审查 historical execution/register 迁移映射时打开
- **`mstar-artifacts`** — main plans、review bundles、execution/issue fields、knowledge 与 templates

---
name: mstar-conventions
description: harness 路径约定：`{HARNESS_DIR}`/`{PLAN_DIR}`/`{SDD_DIR}`/`{ASSIGNMENT_DIR}`/`{ITERATION_DIR}`/`{RUNS_DIR}`/`{NOTES_DIR}`/`{KNOWLEDGE_DIR}`/`{SPECS_DIR}`/`{ADR_DIR}`/`{DECISIONS_DIR}`/`{REVIEW_DIR}` 等符号的发现与初始化、三层记忆架构、docs 与 harness 子树边界、Spec 分支模型。读写 `.mstar/` 或开 plan 前必读。
---

## Load order（必读顺序）

Lifecycle-independent (Layer 3 pure domain method). Load for harness/corpus paths or `.mstarc`; read `mstar-harness-core` only for lifecycle/authorization conflict. Optional: `mstar-artifacts`, `mstar-collaboration`, `mstar-branch-worktree`, `mstar-audit`.

## Workflow

解析路径符号（`mstar harness paths`）→ 初始化 **`mstar harness init` + `mstar store upgrade --operator <name>`** → 按 gitignore / AGENTS 分层落盘 → 多 Plan 同 Spec 记录 run ledger branch anchors → 主 plan 写入 `{PLAN_DIR}`。协作库未初始化时 issue 写拒 `collaboration.not-initialized`：先建库再重试；run ledger 与验证/审查门禁照常。

## 路径符号（SSOT）

下表是**默认值**；`.mstarc` 只覆盖对应子目录/corpus 键。写符号前先运行 **`mstar harness paths [path]`** 或读 engine resolver 结果，**不得自行拼默认路径**。

| 符号 | 默认 / owner |
|------|--------------|
| `{HARNESS_DIR}` | `<git main worktree root>/.mstar/`（固定 Git 根 → `references/path-resolution.md`） |
| `{PLAN_DIR}` | `{HARNESS_DIR}/plans/` |
| `{SDD_DIR}` | `{HARNESS_DIR}/sdd/<plan-id>/` |
| `{ASSIGNMENT_DIR}` | plan → `{SDD_DIR}/assignments/`；iteration → `{ITERATION_DIR}/<id>/assignments/`；run → `{RUNS_DIR}/<id>/assignments/`（precedence → `references/path-resolution.md`） |
| `{HARNESS_DIR}/assignments/` | read-only fourth Assignment source |
| `{ITERATION_DIR}` | `{HARNESS_DIR}/iterations/` |
| `{RUNS_DIR}` | `{HARNESS_DIR}/runs/`（`.mstarc` `runs_dir` 可覆盖；`<id>/` 下为 `ledger.json`、`ledger.md` 与短时 `merge.lock`） |
| `{KNOWLEDGE_DIR}` | `.agents/knowledge/`（声明/候选链见下） |
| `{SPECS_DIR}` | `.agents/specs/`（声明/候选链见下） |
| `{ADR_DIR}` | `.agents/adr/`（声明/候选链见下） |
| `{DECISIONS_DIR}` | `.agents/decisions/`（声明/候选链见下） |
| `{NOTES_DIR}` | `{HARNESS_DIR}/notes/`（`.mstarc` `notes_dir`；gitignored） |
| `{REVIEW_DIR}` | `{HARNESS_DIR}/reviews/` |
| `{HARNESS_DIR}/evidence/` | 验证证据根（`mstar verify init --run <id>` 写 `<run-id>/`；gitignored） |
| `{HARNESS_DIR}/planboard.md` | 短期指针板；`mstar planboard show|add|done|prune` 维护；gitignored、无 gate |

> **Engine check:** `resolveHarnessDir` / `resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveRunsDir` / `resolveKnowledgeDir` / `resolveSpecsDir` / `resolveAdrDir` / `resolveDecisionsDir` / `resolveNotesDir` / `resolveReviewDir` / `mstar harness paths [path]`. On `fail`, fix & re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### `{HARNESS_DIR}` / `.mstarc` / corpus 解析

`{HARNESS_DIR}` 固定 Git 根、`harness_dir`（解析后忽略）、`MSTAR_HARNESS_DIR`、legacy 候选与 `.mstarc` 键（含 `runs_dir`）、`enforcement` → **`references/path-resolution.md`**（owners：`resolveHarnessDir`、`resolveFixedHarnessDir`、各 `resolve*Dir`、`resolveRepoEnforcement`）。`{SPECS_DIR}` 链：`.mstarc specs_dir` 权威 → `.agents/specs` → `docs/specs` → 根 `specs`（空目录视为不存在，全缺创建 `.agents/specs`）；`{KNOWLEDGE_DIR}` / `{ADR_DIR}` / `{DECISIONS_DIR}` 声明权威与非空候选链同见该文。

> **Engine check:** `resolveSpecsDir` / `resolveKnowledgeDir` / `resolveAdrDir` / `resolveDecisionsDir` / `mstar harness paths`. On `fail`, fix & re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## 内容边界（摘要）

人类文档在 `docs/`；knowledge/specs/ADR/decisions 义务 → **`mstar-doc-corpus` § The four layers**；过程产物分界 → **`mstar-artifacts/references/knowledge-and-designs.md`**；落盘表 → **`references/artifact-storage-paths.md`**。README 与目录索引不是登记面：identity/kind/lifecycle 由路径与 frontmatter 派生，`listDocuments` / `getDocument` 直接发现。

### 三层记忆架构

1. **`{HARNESS_DIR}/planboard.md`（短期单一入口速记板）**：本地指针与 `review_after`，用 `mstar planboard show|add|done|prune` 维护；gitignored，不镜像、不发 provider。
2. **`{NOTES_DIR}/YYYY-MM-DD/<slug>.md`（长期按天笔记）**：按天归档的决策与上下文笔记；gitignored、create-only、无 DB/gate。
3. **`collaboration.db`（结构化协作库）**：Issues / Milestones 与 GitHub/Linear binding 权威，支持 issue-sync；user-level `~/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`（`local`/`mirror` 本地库，`remote` bound provider 为远端权威、本地仅 cache）。

三层记忆均不随 `git clone` 迁移，也不替代 tracked 语料：跨 clone 须共享的结论写 `{KNOWLEDGE_DIR}` / `{SPECS_DIR}` / `{ADR_DIR}` / `{DECISIONS_DIR}`；执行进度归 `{RUNS_DIR}` 的 run ledger，不属于三层记忆。

## 权威 lane 分界与跨 clone

权威 lane：Git documents（knowledge/specs/ADR/decisions）、collaboration/provider work items（issues/milestones 与 GitHub/Linear binding）、三层记忆本地层、file-native run ledger（`{RUNS_DIR}/<id>/ledger.json`）。字段 → **`mstar-artifacts`**；`collaboration.not-initialized` bootstrap → **`mstar-use-cli/references/status-and-registers.md`**；issue 语义 → **`mstar-collaboration`**。tracked 正文随 Git 在新 clone 直接发现；run ledger、`planboard.md`、notes 与本地 `collaboration.db` 不随 clone 传递。

## 初始化 Plan 目录

1. **Bootstrap 唯一路径 = `mstar harness init` + `mstar store upgrade --operator <name>`**：前者建目录、tracked 语料、`.mstarc` 与 `.agents/AGENTS.md`；后者建立/推进 ACTIVE collaboration lane，不建执行态数据库。
2. `{SDD_DIR}` 由 `mstar-sdd` 流程直接创建；`{RUNS_DIR}/<id>/` 由 `mstar run init` 创建，`{HARNESS_DIR}/evidence/` 子树由 `mstar verify` 写入。
3. gitignore / AGENTS 分层 → **`references/git-tracking-and-gitignore.md`** + **`references/harness-bootstrap-and-agents-layering.md`**；协作库缺失时先补齐再重试。

初始化、幂等与 handoff → **`references/harness-bootstrap-and-agents-layering.md`**。

## Git 跟踪策略（进程 vs 结果）

**进程留在本地；结果与团队共享。** Tracked defaults、canonical snippet、author-owned 判定、worktree 可见性与 `mstar harness paths --check` → **`references/git-tracking-and-gitignore.md`**。

## 语言契约（双轨）

- **Tracked lane**（代码、注释、commit、PR、tracked `docs/`/`specs/`/`adr/`/`knowledge/`）→ `.mstarc [language].tracked`（默认 `en`）。
- **Process lane**（gitignored `{HARNESS_DIR}/**`）→ 优先级：`--lang` > `MSTAR_PROCESS_LANG` > `{HARNESS_DIR}/config.ini` > `~/.mstar/config.ini` > `.mstarc [language].process` > `auto`（回落 Owner 语言）。机器键、枚举、路径、命令保持 ASCII；详情 → **`references/path-resolution.md`** § `.mstarc` format。

## Spec 驱动的分支模型（多 Plan · 同一 Spec）

- `branch.base` / `iteration_base_branch` 与 `target_branch` 必须显式记录，不得默认 `main` / `master`；`main_worktree_branch` 全程不切换。
- 没有 iteration 级集成分支：plan feature branch 按 run ledger 的 track 顺序（`depends_on`）串行合入显式 `target_branch`，每个 track 经 `mstar run land` 证明落地；standalone development 走显式 target PR。
- 解析顺序：run ledger anchors（`runs/<id>/ledger.json` 的 `base`/`target`/`tracks[].branch`/`tracks[].worktree`）→ plan frontmatter / compass `branch` anchors → 用户确认。Git/checkout 规则 → **`mstar-branch-worktree`**；字段 → **`mstar-artifacts`**。

## Plan-Writing Path Gate

Plans are written to **`{PLAN_DIR}`** when persistent plan tracking is enabled. Do not introduce external default plan directories.

> **Engine check:** engine `assertPlanWritingPath` to enforce the gate above. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Decision Rules（状态与权限摘要）

plan 行状态 `Todo` | `InProgress` | `InReview` | `Blocked` | `Done`（`Done` 仅 primary PM）归 `mstar-artifacts`；run 终态只经 `mstar run archive` 写入 ledger，open findings 只经 `mstar issue` 写入 collaboration lane。禁止手改 `ledger.json` 或 `collaboration.db`。Review-Once → **`mstar-audit`**。

## 未启用 Plan 时

无 harness 根时不建 plan 目录，进度走对话与 Completion Report；需持久 run 先 `mstar harness init`，需 issue 协作再 `mstar store upgrade --operator <name>`。门禁照常。

## 实现角色最小阅读

仅需路径符号与 `plans[].metadata` 的 `primary_spec` / `spec_refs` 时：读本 SKILL 至「路径符号」+ **`mstar-artifacts/references/knowledge-and-designs.md`** 即可。

## Evidence

`mstar harness paths` 与符号表一致；`mstar status snapshot` / `mstar run status --run <id>` 返回 run ledger 摘要；plan 落 `{PLAN_DIR}`；tracked 正文经 `listDocuments`/`getDocument` 发现；gitignore/AGENTS 符合 references。

## References

- `references/path-resolution.md` — 解析路径、Assignment 目录或 `.mstarc` / `[language]` 时打开
- `references/harness-bootstrap-and-agents-layering.md` — 新仓初始化或设计 `AGENTS.md` 分层时打开
- `references/git-tracking-and-gitignore.md` — 修改 `.gitignore` 或判断 tracked / ignored 归属时打开
- `references/effort-estimation.md` — 编写 Effort / 工期预估时打开
- `references/artifact-storage-paths.md` — 落盘产物、查询存储路径 SSOT 时打开

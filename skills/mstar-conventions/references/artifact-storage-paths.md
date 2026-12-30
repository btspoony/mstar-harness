# 产物存储路径（SSOT · 路径符号解析后）

> **Authority**: `mstar-conventions` `references/artifact-storage-paths.md`（符号定义 → SKILL.md § 路径符号）。所有 `mstar-*` 技能必须遵守，禁止本地重定义路径。

## Harness 子树内（`{HARNESS_DIR}/` 下）
结构化过程产物默认 gitignored（`plans/`、`iterations/`、`sdd/`、`evidence/`、`reviews/`、`runs/`、`notes/`、`planboard.md`）；tracked 结果默认在 `.agents/AGENTS.md`、`.agents/knowledge/**`、`.agents/specs/**`、`.agents/adr/**`（以 `.mstarc` 声明为准；`mstar harness paths --check` 按 Git 实况核对）。执行状态权威是文件原生 run ledger，不落在任何数据库；issues/milestones 归 user-level `collaboration.db`。

| 产物 | 解析后路径（默认 `.mstar/`） | 读写的技能 / 命令 |
|------|---------------------------|-------------------|
| **知识文档** | `{KNOWLEDGE_DIR}/<category>/<slug>.md`（默认 `.agents/knowledge/`；`.mstarc` `knowledge_dir` 权威，未声明才走解析链，空目录视为不存在） | `mstar-knowledge`（Capture 写；Maintain 读写） |
| **知识 README（散文）** | `.agents/knowledge/README.md`（或 `{KNOWLEDGE_DIR}` 下同名文件；可选导览散文，**不是**登记索引 — 见下） | `mstar-knowledge`（散文指向；不维护索引行） |
| **主 plan** | `.mstar/plans/<plan-id>-<name>.md`（gitignored；authored artifact，非执行状态权威） | PM / `mstar-artifacts` |
| **Review bundle (raw reports)** | `{SDD_DIR}/review/`（gitignored；plan 开发期评审原始报告与证据） | `mstar-sdd`, `mstar-audit`, primary `pm` |
| **Plan workspace** | `{SDD_DIR}/`（gitignored；briefs、task reports、可选单测日志、diffs、`progress.md`、`review/`、独立 plan 原型 `prototypes/`；**禁放** Goal/Verification 截图与观测报告） | `mstar-sdd`, `mstar-prepare` |
| **Verification evidence（`{HARNESS_DIR}/evidence/`）** | `{HARNESS_DIR}/evidence/<run-id>/`（`--plan` 与 `<run-id>` 不同时 `{HARNESS_DIR}/evidence/<run-id>/<plan-id>/`；gitignored）：observations、captures、packets、reports、manifest 与 `digest.md` | `mstar-verification`（`mstar verify init/packet/record/status --run <id>`） |
| **Run ledger 与合并锁** | `{RUNS_DIR}/<run-id>/{ledger.json,ledger.md,merge.lock}`（默认 `{HARNESS_DIR}/runs/<run-id>/`；gitignored；`ledger.json` 为 SSOT，`ledger.md` 同步渲染，`merge.lock` 为短时 O_EXCL 锁） | `mstar run init/track/land/archive`（写）、`mstar run status` / `mstar status snapshot`（读） |
| **Run assignments** | `{RUNS_DIR}/<run-id>/assignments/`（run 身份写家；另两种身份写家为 `{SDD_DIR}/assignments/` 与 `{ITERATION_DIR}/<id>/assignments/`；`{HARNESS_DIR}/assignments/` 只读） | Assignment 派发方（`resolveAssignmentDir`） |
| **review 运行目录（review report + evidence）** | `{REVIEW_DIR}/<date>-codebase-<level>-<round>/README.md` 与 `{REVIEW_DIR}/<date>-pr<N>/report.md` + `stage<N>-<slug>.md`（默认 `{HARNESS_DIR}/reviews/`，gitignored） | `mstar-audit`（`mstar audit report` 写）、`code-reviewer`、`mstar review report-path` |
| **local dated notes（`{NOTES_DIR}`）** | `{NOTES_DIR}/YYYY-MM-DD/<slug>.md` 及 Anchor Bundle `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`（默认 `{HARNESS_DIR}/notes/`；`.mstarc` `notes_dir` 权威；gitignored、create-only、无 DB/gate） | `mstar-conventions`、`orche`、`mstar-prepare`、`prototyper`、`mstar-artifacts` |
| **Skill drafts** | `{NOTES_DIR}/<date>/skill-drafts/<slug>/`（gitignored 草稿；promote 目的地 `--to`（precedent / knowledge / workflow-skill）或显式 `--target`） | `mstar-skill-authoring`（`mstar skill-draft generate/promote`） |
| **Iteration package 与原型** | `{ITERATION_DIR}/<iteration-id>/`（`prototypes/`、`direction-lock.md`、`delivery-compass.md`、`guides/`、`specs/`、可选散文 `README.md`；均 gitignored） | `mstar-iteration`（读写）；`mstar-knowledge` 在收口消费合格材料 |
| **planboard（本地指针板）** | `{HARNESS_DIR}/planboard.md`（gitignored；本地于 control checkout，不镜像、不发 provider；三层记忆的短期层） | `mstar planboard show`（读与漂移检查）/ `add` / `done` / `prune`；指针语义见 `mstar-collaboration` |
| **repository issue / milestone / GitHub/Linear binding** | local/mirror：user-level `~/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`（gitignored，不在 `{HARNESS_DIR}` 内；issues / `milestones` / `repository_binding` 权威）。remote：bound provider project（本地仅 observation cache） | `mstar issue …` / `mstar milestone …` / `mstar issue-sync …` / `mstar store collaboration bind|show` |
| **规格** | `{SPECS_DIR}/`（默认 `.agents/specs/`；解析 `.mstarc` `specs_dir` 权威 → `.agents/specs` → `docs/specs` → 根 `specs`） | `mstar-artifacts` |
| **ADR** | `{ADR_DIR}/{bucket}/{class}/yyyy-mm-dd-topic.md`（默认 `.agents/adr/`；命名与生命周期 → `mstar-doc-corpus/references/adr.md`） | `mstar-doc-corpus`（记录形状 / 生命周期） |
| **决策规则** | `{DECISIONS_DIR}/{principles.md,goals.md,autonomy.md,precedents/*.md}`（默认 `.agents/decisions/`；解析 `.mstarc` `decisions_dir` 权威 → `.agents/decisions` → `docs/decisions`） | `mstar-doc-corpus`（契约）；`project-decision`（只读路由） |
| **harness AGENTS** | `.agents/AGENTS.md`（tracked；`.mstar/` 整体被忽略，其中的规则文件无法共享） | `mstar harness init` 写；PM 维护 |
| **archived corpus** | `.mstar/archived/knowledge/` 与 `.mstar/archived/specs/`（保留原 `{KNOWLEDGE_DIR}` / `{SPECS_DIR}` 相对路径；gitignored） | `mstar-iteration` corpus hygiene、`mstar-artifacts` |

**没有登记面**：`{ITERATION_DIR}/README.md` 的迭代行、`<iteration-id>/README.md` 的 Documents 表、`{SPECS_DIR}` / `{KNOWLEDGE_DIR}` README 的登记表与 `{PLAN_DIR}` 目录索引都不是登记面。文档类型与生命周期由 tracked 文件的路径与 frontmatter 决定——`listDocuments` / `getDocument` 直接发现。README 只保留为**散文**（导览、`Promoted to:` 标注），无新增或维护一行登记的义务。权威表述 → `mstar-conventions` SKILL.md § Markdown 索引退役。

## 仓库根目录（`<repo-root>/`，与 `.git/` 同级）

这些是人类和所有 agent 的共同入口，**不在** `{HARNESS_DIR}` 子树内。

| 产物 | 解析后路径 | 读写的技能 |
|------|----------|-----------|
| **CONCEPTS.md** | `<repo-root>/CONCEPTS.md` | `mstar-knowledge`（Capture 写/协同；Maintain reconciliation/bootstrapping） |
| **decision router** | `.agents/skills/project-decision/SKILL.md`（静态只读路由器，零 CLI，不内嵌可变规则） | `mstar harness init --decisions`（创建 router）；`mstar harness sync-agents --apply`（仅刷新根 `AGENTS.md` 索引） |
| **AGENTS.md 更新** | `<repo-root>/AGENTS.md`（或 `CLAUDE.md`） | `mstar-knowledge`（可发现性检查与索引编辑） / `mstar harness sync-agents --apply` |

## 禁止操作区域

以下目录**不属于** harness 知识/策略的产出目标，skills 不得在其中写入：

| 路径 | 说明 |
|------|------|
| `docs/` | 人类文档（安装、贡献指南等），知识产物不放此处 |
| `{ITERATION_DIR}/` | Iteration package (prototypes + compass + guides/specs); not a knowledge-document output tree |
| `{SPECS_DIR}/` | 仅限冻结规格，运行时知识不放此处；ADR 落 `{ADR_DIR}` |

## `<category>` 取值

知识文档的 `<category>` 子目录由 **`mstar-doc-corpus`** 的 `mstar-doc-corpus/references/category-mapping.md` 定义，在 `{KNOWLEDGE_DIR}` 下按需创建。示例：`runtime-errors/`、`conventions/`、`architecture-patterns/` 等。

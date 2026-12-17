# 产物存储路径（SSOT · 路径符号解析后）

> **Authority**: `mstar-conventions` `references/artifact-storage-paths.md`.
> Symbol definitions (`{HARNESS_DIR}`, `{KNOWLEDGE_DIR}`, `{PLAN_DIR}`, etc.) → `mstar-conventions` SKILL.md § 路径符号。
> All `mstar-*` skills that produce or operate on files **must** follow this table; do not redefine paths locally.

## Harness 子树内（`{HARNESS_DIR}/` 下）
这些是 agent handoff 用的结构化产物。**Git 跟踪**遵循 `mstar-conventions` SKILL.md「Git 跟踪策略」：**进程本地、结果共享** — `{HARNESS_DIR}` 整体（`plans/`、`iterations/`、`sdd/`、`reviews/`、`status.json`、`workflows/`、`notes/`（`{NOTES_DIR}`）、`store.db`）默认 gitignored；tracked 结果默认在 `.agents/AGENTS.md`、`.agents/knowledge/**`、`.agents/specs/**`、`.agents/adr/**`（`.mstarc` 声明时以声明为准；这三层不在 `{HARNESS_DIR}` 下，迁移前的 `{HARNESS_DIR}/<kind>/` 仅作 legacy 只读，`mstar harness paths --check` 按 Git 实况核对）。 Historical execution/register file shapes (`status.json`, workflow `snapshot.json`, legacy project `residuals.json`) are archive-only — no execution route, no live writer (migrate file-era registers with `mstar store migrate` on the 5.0 release line or the 6.0 release candidate rc.1 before upgrading to the 6.0 release candidate rc.2) → **`mstar-project-governance`** `mstar-project-governance/references/migration-source-shapes.md`.

| 产物 | 解析后路径（默认 `.mstar/`） | 读写的技能 |
|------|---------------------------|-----------|
| **知识文档** | `{KNOWLEDGE_DIR}/<category>/<slug>.md`（默认 `.agents/knowledge/`；`.mstarc` `knowledge_dir` 权威，未声明才走解析链，空目录视为不存在） | `mstar-knowledge`（Capture 写；Maintain 读写） |
| **知识 README（散文）** | `.agents/knowledge/README.md`（或 `{KNOWLEDGE_DIR}` 下同名文件；可选导览散文；**不是**登记索引 — 见下） | `mstar-knowledge`（散文指向；**不再**维护索引行） |
| **主 plan** | `.mstar/plans/<plan-id>-<name>.md`（gitignored；authored artifact，非执行状态权威） | PM / `mstar-artifacts` |
| **Review bundle (QC / PM Acceptance raw reports)** | `{HARNESS_DIR}/sdd/<plan-id>/review/` (gitignored) | `mstar-sdd`, `mstar-review-qc`, primary `project-manager` |
| **Plan workspace** | `{SDD_DIR}/`（gitignored；per-task handoff、`review/` bundle；独立开发 plan 的外置原型放 `prototypes/`，短示例可直接写入主 plan） | `mstar-sdd`, `mstar-prepare` |
| **status.json (legacy root)** | `{HARNESS_DIR}/status.json` (gitignored; read-only history; no live writer) | No live writer |
| **workflow snapshot (legacy)** | `{WORKFLOW_DIR}/<id>/snapshot.json` (gitignored; read-only history; no live writer) | No live writer |
| **workflow notes log** | `{WORKFLOW_DIR}/<id>/notes.jsonl` (gitignored; plain append-only notes, repeated IDs allowed, not accepted-operation authority) | `mstar-artifacts`, `mstar-iteration` |
| **workflow report artifacts** | `{WORKFLOW_DIR}/<id>/reports/`（gitignored；该 workflow 自身的交付/验证报告，如 `mstar-e2e` 的 `<id>/reports/e2e.md`） | `mstar-e2e`（写）、`ops-engineer`（执行体）、PM（接受报告并关 workflow） |
| **review 运行目录（review report + evidence）** | `{REVIEW_DIR}/<date>-codebase-<level>-<round>/README.md`（codebase audit，含 `tests` focus 的 test-audit 变体）与 `{REVIEW_DIR}/<date>-pr<N>/report.md` + `stage<N>-<slug>.md`（PR / branch / diff review）；默认 `{HARNESS_DIR}/reviews/`，gitignored | `mstar-audit`（`mstar audit report` 写）、`code-reviewer`（执行体）、`mstar review report-path`（解析） |
| **legacy project register (retired)** | legacy `projects/<id>/residuals.json` (gitignored; migration history; no reader or writer in the 6.0 release candidate rc.2; migrate with `mstar store migrate` on the 5.0 release line or the 6.0 release candidate rc.1 before upgrading) | No live author; open findings use repository collaboration issues (`local`/`mirror` `collaboration.db`, `remote` bound provider) |
| **local dated notes（`{NOTES_DIR}`）** | `{NOTES_DIR}/YYYY-MM-DD/<slug>.md`（默认 `{HARNESS_DIR}/notes/`；`.mstarc` `notes_dir` 声明时以其为准；gitignored；create-only、无 DB/schema/gate，用于 surveys / epic 备注 / 第三方 notes / 本地 handoff；与 `{SPECS_DIR}` / `{KNOWLEDGE_DIR}` / `{ITERATION_DIR}` 不同） | `mstar-conventions`（路径符号）、`orche`（wish handoff）、`mstar-artifacts` |
| **Iteration package** | `{ITERATION_DIR}/<iteration-id>/` (gitignored; early `prototypes/`, autonomous `direction-lock.md`, then formal `delivery-compass.md`, `guides/`, `specs/`, optional `README.md`) | `mstar-iteration` (read/write); `mstar-knowledge` consumes eligible material at close |
| **Iteration prototype** | `{ITERATION_DIR}/<iteration-id>/prototypes/` (gitignored; retained design preview/revisions, feedback and confirmation or autonomous disposition; HTML interactive, HTML/Markdown/JSON autonomous) | `mstar-iteration` Phase 1 §1.2.5; design context whose confirmed revision is the acceptance baseline for visual and behavioral criteria, linked with existing `iteration_refs`, not specs or runnable acceptance evidence |
| **迭代 README（散文）** | `.mstar/iterations/README.md`（gitignored；可选导览散文，**不是**登记索引 — 见下） | `mstar-iteration`（散文指向；**不再**维护「一行 = 一次迭代」） |
| **planboard（本地指针板）** | `{HARNESS_DIR}/planboard.md`（gitignored，随 `{HARNESS_DIR}` 整体忽略；本地于 control checkout，不镜像、不发 provider；只存指针与一条 `review_after`） | `mstar-iteration`（Phase 1 §1.1 读与清理、Phase 3 §3.3 收口清理）；漂移报告 `mstar planboard check` |
| **execution store** | `.mstar/store.db`（进程/control harness 根；gitignored；`execution_*` 路由/plan/lease/session/冻结输入权威；**不**持有 document identity / path / kind / content 注册） | 公共 workflow/plan 动词；读取 `mstar status validate` / `mstar plan status` |
| **repository issue / milestone / Linear binding** | local/mirror：collaboration 存储（`mstar harness paths` 的 `dbPath`；user-level、gitignored；repository-scoped issues / `milestones` / 0..1 `repository_binding` 权威）。remote：singleton bound provider project（本地 lane 仅 cache/observation） | `mstar issue …` / `mstar milestone …` / `mstar store collaboration bind|show` |
| **规格** | `{SPECS_DIR}/`（默认 `.agents/specs/`；解析 `.mstarc` `specs_dir` 权威 → `.agents/specs` → `docs/specs` → 根 `specs`，见 `mstar-conventions`） | `mstar-artifacts` |
| **ADR** | `{ADR_DIR}/{bucket}/{class}/yyyy-mm-dd-topic.md`（默认 `.agents/adr/`；解析 `.mstarc` `adr_dir` 权威 → `.agents/adr` → `docs/adr`；命名与生命周期 → `mstar-doc-corpus/references/adr.md`） | `mstar-doc-corpus`（记录形状 / 生命周期） |
| **harness AGENTS** | `.agents/AGENTS.md`（tracked；`.mstar/` 整体被忽略，其中的规则文件无法共享） | `mstar harness init` 写；PM 维护 |
| **archived knowledge** | `.mstar/archived/knowledge/`（保留原 `{KNOWLEDGE_DIR}` 相对路径） | `mstar-iteration` §1.6 corpus hygiene、`mstar-artifacts` |
| **archived specs** | `.mstar/archived/specs/`（保留原 `{SPECS_DIR}` 相对路径） | `mstar-iteration` §1.6 corpus hygiene、`mstar-artifacts` |

**没有登记面**：`{ITERATION_DIR}/README.md` 的迭代行、`<iteration-id>/README.md` 的 Documents 表、`{SPECS_DIR}` / `{KNOWLEDGE_DIR}` README 的登记表与 `{PLAN_DIR}` 目录索引都不是有待维护的登记面。「某文档是什么类型、什么生命周期」由 tracked 文件的路径与 frontmatter 决定——`listDocuments` / `getDocument` 直接发现。上表顺带命名的 README 保留为**散文**（导览、`Promoted to:` 标注），没有「必须新增/维护一行」的义务。权威表述 → `mstar-conventions` SKILL.md § Markdown 索引退役；本表只声明落盘位置。

## 仓库根目录（`<repo-root>/`，与 `.git/` 同级）

这些是人类和所有 agent 的共同入口，**不在** `{HARNESS_DIR}` 子树内。

| 产物 | 解析后路径 | 读写的技能 |
|------|----------|-----------|
| **CONCEPTS.md** | `<repo-root>/CONCEPTS.md` | `mstar-knowledge`（Capture 写/协同；Maintain reconciliation/bootstrapping） |
| **STRATEGY.md** | `<repo-root>/STRATEGY.md` | `mstar-knowledge`（bootstrap Phase 2 读写） |
| **AGENTS.md 更新** | `<repo-root>/AGENTS.md`（或 `CLAUDE.md`） | `mstar-knowledge`（可发现性检查与索引编辑） |

## 禁止操作区域

以下目录**不属于** harness 知识/策略的产出目标，skills 不得在其中写入：

| 路径 | 说明 |
|------|------|
| `docs/` | 人类文档（安装、贡献指南等），知识产物不放此处 |
| `{ITERATION_DIR}/` | Iteration package (prototypes + compass + guides/specs); not a knowledge-document output tree |
| `{SPECS_DIR}/` | 仅限冻结规格，运行时知识不放此处；ADR 落 `{ADR_DIR}` |

## `<category>` 取值

知识文档的 `<category>` 子目录由 **`mstar-doc-corpus`** 的 `mstar-doc-corpus/references/category-mapping.md` 定义，在 `{KNOWLEDGE_DIR}` 下按需创建。示例：`runtime-errors/`、`conventions/`、`architecture-patterns/` 等。

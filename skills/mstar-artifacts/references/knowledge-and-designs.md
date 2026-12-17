# 过程产物边界（Morning Star）

> **Load order**：写入或定位过程产物前，须已 Read **`mstar-harness-core`** skill（SKILL.md；仓库写操作与分支门禁见 **`mstar-branch-worktree`**）。冲突以 **`mstar-harness-core`** 为准。
>
> **三层语料契约不在此文件**：`{KNOWLEDGE_DIR}`（工程经验）、`{SPECS_DIR}`（当前状态）、`{ADR_DIR}`（决策记录）的层间边界、文档骨架、命名、生命周期与可选校验器只在 **`mstar-doc-corpus`**（SKILL.md § The three layers 与 `mstar-doc-corpus/references/specs.md` / `mstar-doc-corpus/references/adr.md` / `mstar-doc-corpus/references/knowledge-format.md`）。本文件只拥有**过程产物**。

**路径符号（默认）**：`**{KNOWLEDGE_DIR}** = **.agents/knowledge/**`，`**{ITERATION_DIR}** = **{HARNESS_DIR}/iterations/**`；`{SPECS_DIR}` / `{ADR_DIR}` 的默认值（`.agents/specs` / `.agents/adr`）与 `.mstarc` 覆盖 → **`mstar-doc-corpus`** SKILL.md § Layout defaults；完整发现链（`.mstarc` 权威 → `.agents/` → `docs/specs/`、`docs/adr/`、仓库根 `specs/`）→ **`mstar-conventions/references/path-resolution.md`**。写入这三层前先解析符号，不要自行拼默认路径。

本文件将「agent / 实施过程产物」与「三层语料」分开，**与具体业务仓库无关**；项目可在根目录 `AGENTS.md` 用一小段指向本 reference 或复述分界关键词，避免重复维护长文。

## 过程产物 vs 三层语料

过程产物**不进入**三层语料，三层内容也**不迁入**过程产物。**本表是过程产物边界表的唯一权威**（哪个区域放什么、受众与权威）；三写域（process SSOT / tracked results / product source）的可写性 → **`mstar-branch-worktree`** § Harness path SSOT under default gitignore。

| 过程产物 | 典型内容 | 权威 / 生命周期 |
|----------|----------|-----------------|
| `{ITERATION_DIR}/<iteration-id>/` | `delivery-compass.md`、`guides/`、`specs/`、`prototypes/` | Agent handoff 与迭代级草稿；specs/ADR 在 close 提升；knowledge 在每 plan `Done` 后 capture |
| `{PLAN_DIR}/` | 主 plan、durable gate summary、可选 `residuals/` | 计划执行与长期门禁决策留档 |
| `{SDD_DIR}/review/` | review package、QC1/2/3、consolidated、PM Acceptance | **流程临时证据**，gitignored，Done 后可丢失 |
| `{NOTES_DIR}/YYYY-MM-DD/<slug>.md` | surveys、epic roadmaps、第三方 notes、本地 handoff | 默认 `{HARNESS_DIR}/notes/`（`.mstarc` `notes_dir`）；gitignored，create-only，**无 DB/schema/gate** |
| `{PLAN_DIR}/residuals/<plan-id>/` | 仍 open finding 的长文补充 | 只补充、**不替代** store issue |

**不应**放入 `docs/` 的内容：迭代 compass 正文、作为特定 plan 输入/输出的评审结论、实施笔记、未稳定规格草案、QC/PM Acceptance 原始过程报告。人类文档在 `docs/`（安装、quickstart、贡献指南）。

## `{ITERATION_DIR}` 与 `{NOTES_DIR}`（本地 dated notes）

- **`{ITERATION_DIR}/<iteration-id>/`**：`delivery-compass.md`（authored 迭代范围输入，非运行状态权威）、`guides/`、`specs/`、`prototypes/`、可选 package `README.md`。ACTIVE 运行状态在 store `execution_*` 行。**不放**已锁定的仓库级规范（→ `{SPECS_DIR}/`）、已提升的跨迭代经验（→ `{KNOWLEDGE_DIR}/`）、单 plan 原始 QC 报告（→ `{SDD_DIR}/review/`）。
- **身份**：迭代 identity 是 ACTIVE workflow 行加其 compass（`delivery-compass.md` frontmatter `iteration_id`）；compass 位置、description 与 package 内文档由文件路径与 frontmatter 决定，`listDocuments` / `getDocument` 直接发现，无登记行。仓库是唯一 collaboration scope，不存在 project 行或项目层级。根 `README.md` 与 package `README.md` 保留为**散文**，不维护「一行 = 一次迭代」的登记行。
- **Compass 路径**：canonical `{ITERATION_DIR}/<iteration-id>/delivery-compass.md`；legacy flat `{ITERATION_DIR}/<iteration-id>-delivery-compass.md` 仅兼容读，**不要**新写。
- **`{NOTES_DIR}/YYYY-MM-DD/<slug>.md`**：本地 dated notes（surveys、epic roadmaps、第三方 notes、session handoff）；默认 `{HARNESS_DIR}/notes/`，`.mstarc notes_dir` 声明时以其为准；完全文件系统化、gitignored、create-only、无 DB 表、无 frontmatter schema、无 engine gate。**不放**当前状态规格 / ADR、compound 经验、迭代草稿；研究**不**迁入三层语料，三层内容也**不**迁入此处。
- **engine 边界**：engine 不读、不列、不校验 `{NOTES_DIR}`；无 `listProjectReferenceFiles` 或 `resolveProjectDir`，无 `residuals.json`/projects 目录自动发现。归属语义是本 reference 的契约，dated 目录与文件由写入者按需创建；`mstar harness paths --check` 只证明 `{NOTES_DIR}` 被 Git 忽略。

## 与执行 plan 行及文档发现的链接

- plan 的**权威设计输入**在规格或迭代 compass 中时，经公共 prepare 域边界冻结为 `execution_inputs.input_pin_json` 的 `GitInputPin`（commit + repository-relative path + sha256），`metadata` 记录 **`primary_spec` / `spec_refs`**（优先 `{SPECS_DIR}/`）与 **`iteration_compass` / `iteration_refs`**（`{ITERATION_DIR}/`）。知识关联用 frontmatter 来源引用与正文指针；snapshot `plans[].metadata.knowledge_refs` 仅迁移源只读。
- implement 前：先直接发现当轮相关 `active` 文档——`listDocuments` 读解析后的 knowledge / specs / ADR 根并按 `documentKind` 与 frontmatter `lifecycle` 过滤（发现式阅读，不要求通读全库）；再按 metadata 的输入路径读取冻结输入；均与主 plan 核对。不得在未读链接文档的情况下**静默偏离**其中已写明的决策（需偏离时先回写 knowledge 或 plan 并走 PM/architect 门禁）。
- 文件即权威：删除或归档时只改文件（迁入归档树或删除，git history 保留）；没有需要同步的登记行，因此不存在「文件已删而登记仍 active」的漂移。

## 与 review bundle、residuals 的区分

- `{SDD_DIR}/review/`：审查**流程临时证据**（review package、QC1/2/3、consolidated、PM Acceptance），gitignored，可在 Done 后丢失。
- 主 plan **gate summary**：长期门禁决策摘要（verdict、review range、R#、PM Acceptance gate），随主 plan 追踪。
- `{PLAN_DIR}/residuals/<plan-id>/`：仍 open finding 的**长文补充**，与 plan-linked store issue 配套，**不替代** store issue 权威；命名 `<issue-id>-<short-label>.md`。先经 `mstar plan issue-add` / `mstar issue add` 捕获 issue，再附散文路径证据；issue 关闭后同批收口散文（迁入 `{HARNESS_DIR}/archived/knowledge/` 或在关闭证据写明最终路径），不留「issue 已关闭而散文仍声称 open」。
- 四者可互链，但职责不混写：knowledge 说经验，specs 说现状，ADR 说取舍，review bundle 说过程（三层语料边界 → **`mstar-doc-corpus`**）。

# 过程产物边界（Morning Star）

> **Load order**：写入或定位过程产物前，须已 Read **`mstar-harness-core`**（SKILL.md；分支门禁 → **`mstar-branch-worktree`**）。四层语料（`{KNOWLEDGE_DIR}` 工程经验、`{SPECS_DIR}` 当前状态、`{ADR_DIR}` 决策记录、`{DECISIONS_DIR}` 未来裁决规则）的边界、骨架与命名只在 **`mstar-doc-corpus`**；本文件只拥有**过程产物**。项目可在根 `AGENTS.md` 用一小段指向本分界。

**路径符号**：`{HARNESS_DIR}` 固定主 worktree 根下 `.mstar/`；`{RUNS_DIR}` 默认 `{HARNESS_DIR}/runs/`（`.mstarc runs_dir` 覆盖）；`{ITERATION_DIR}` 默认 `{HARNESS_DIR}/iterations/`；`{NOTES_DIR}` 默认 `{HARNESS_DIR}/notes/`（`.mstarc notes_dir` 覆盖）。写入前用 `mstar harness paths` 解析符号，不自行拼默认路径。

## 过程产物 vs 四层语料
过程产物**不进入**四层语料，四层内容也**不迁入**过程产物。**本表是过程产物边界表的唯一权威**；三写域可写性 → **`mstar-branch-worktree`** § Harness path SSOT under default gitignore。

| 过程产物 | 典型内容 | 权威 / 生命周期 |
|----------|----------|-----------------|
| `{ITERATION_DIR}/<iteration-id>/` | `delivery-compass.md`、`guides/`、`specs/`、`prototypes/` | Agent handoff 与迭代级草稿；specs/ADR 在收口提升；knowledge 在 plan `Done` 后 capture |
| `{PLAN_DIR}/` | 主 plan、durable gate summary | 计划执行输入与长期门禁决策留档，Git 跟踪；front matter `status` 为 authored 状态 |
| `{RUNS_DIR}/<run-id>/` | `ledger.json`、`ledger.md`、`merge.lock` | 文件原生 run 状态；只经 `mstar run` 动词写入，不迁入四层语料 |
| `{SDD_DIR}/review/` | review package、`code-review.md`、`pm-acceptance.md`、task 报告 | **流程临时证据**，gitignored，Done 后可丢失 |
| `{NOTES_DIR}/YYYY-MM-DD/<slug>.md` | surveys、epic roadmaps、第三方 notes、本地 handoff | gitignored、create-only、**无 DB/schema/gate** |
| `{PLAN_DIR}/residuals/<plan-id>/` | open finding 的可选长文补充 `<issue-id>-<label>.md` | 只补充、**不替代** collaboration issue；issue 关闭后同批归档或注明最终路径 |

**不应**放入 `docs/` 的内容：迭代 compass 正文、特定 plan 的评审过程报告、实施笔记、未稳定规格草案。人类文档（安装、quickstart、贡献指南）才放 `docs/`。

## `{ITERATION_DIR}` 与 `{NOTES_DIR}` 规则
- **`delivery-compass.md`**：唯一 canonical 路径 `{ITERATION_DIR}/<iteration-id>/delivery-compass.md`（authored 范围输入，frontmatter 标 `iteration_id`；非运行状态权威）。package `README.md` 与根 README 保留为散文，不维护登记行。
- **`{NOTES_DIR}`**：run-ledger/schema 门禁不读、不校验；dated 目录由写入者按需创建，`mstar harness paths --check` 只证明 `{NOTES_DIR}` 被 Git 忽略。`mstar view` 会索引其中 bundles/skill-drafts，`mstar verify` 读取 `{NOTES_DIR}/**/owner-decisions.md` Owner waiver receipts。三层记忆各自独立，不与过程草稿混写。

## 与 plan 输入及 review bundle 的链接
- plan 的权威设计输入写在正文链接或 frontmatter 来源引用（优先 `{SPECS_DIR}`、`{DECISIONS_DIR}`、compass `iteration_compass`、相关 knowledge/ADR 路径）。implement 前先读当轮相关 `active` 文档与链接输入，并与主 plan 核对；不得未读链接文档就静默偏离其中决策（需偏离先回写 knowledge/spec/decision 或 plan 并走 PM/architect 门禁）。
- 文件即权威：删除或归档文件直接改文件（迁入归档树或删除，Git history 保留），无登记行漂移。
- 三者职责不混写：主 plan **gate summary**（verdict、review range、issue ids/severity）随 plan 长期追踪；`{SDD_DIR}/review/` 说过程（临时可丢）；issue store 管 open findings（`mstar issue add` 捕获，散文补充不替代 issue）。knowledge/specs/ADR 边界 → **`mstar-doc-corpus`**。

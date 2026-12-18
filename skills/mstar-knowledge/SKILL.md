---
name: mstar-knowledge
description: "Use for `{KNOWLEDGE_DIR}` capture at a development plan's `Done` or on reusable Owner feedback, and for knowledge maintenance or bootstrap. Not for ordinary feature coding."
---

# mstar-knowledge（知识结晶与维护）

## Load order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the calling identity with `mstar-doc-corpus`; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict; paths → `mstar-conventions`.

## Purpose

One artifact family (`{KNOWLEDGE_DIR}` 文档 + `<repo-root>/CONCEPTS.md`), one document shape (**`mstar-doc-corpus`** → `mstar-doc-corpus/references/knowledge-format.md`、`mstar-doc-corpus/references/schema.yaml`、`mstar-doc-corpus/assets/knowledge-skeleton.md`；本 skill 不维护第二份字段表或骨架), two workflows: **Capture** 把已解决的问题沉淀为结构化知识文档，供未来的 plan 研究、debug 与实现检索复用；**Maintain** 让既有文档对抗代码漂移重新可信。Knowledge that isn't captured evaporates when the session ends; knowledge that is captured but not discoverable is equally lost; documents that are captured also age — code changes, conventions evolve, patterns become obsolete — so capture and maintenance are one skill over one artifact.

**Storage**: `{KNOWLEDGE_DIR}` defaults to `.agents/knowledge/`; a `.mstarc` `knowledge_dir` is authoritative over it and resolved relative to the `.mstarc` (resolve `.mstarc` or `mstar harness paths` instead of composing the default path → **`mstar-doc-corpus`** § Layout defaults). Knowledge docs → `{KNOWLEDGE_DIR}/<category>/<slug>.md`; CONCEPTS.md → `<repo-root>/CONCEPTS.md`; full discovery chain → **`mstar-conventions`**. 本 skill 产出的**工程经验与方法论**不是当前系统状态；三层语料边界 → **`mstar-doc-corpus`** SKILL.md § The three layers.

## Decision Rules

- **Capture trigger / skip**: use after every development plan `Done` (iteration row or standalone), after any non-trivial solution or major bug fix; skip when self-check ≤2 Yes, Q5 high overlap (update an existing doc instead), purely mechanical work, or unverified problems. Skipping capture never removes the per-plan disposition obligation — record a reasoned `skipped` in the plan's `## Review Gate Summary` (standalone also records `delivery.compound`). Full entry criteria, Owner feedback handling, Maintain triggers and mid-plan landing exception → **`references/capture-and-maintain-entries.md`**.
- **Maintain triggers**: Capture Phase 7 flag, scheduled maintenance, domain refactor, explicit user request, or project-knowledge bootstrap. A full Maintain audit (inventory → five outcomes → document-placement check) runs only from those entries; mid-plan overlap only updates the existing doc.
- **Evidence over opinion.** Signals are inputs, not a scorecard. Use engineering judgment.
- **Prefer no-write Keep.** Do not update a doc just to leave a review breadcrumb.
- **Match docs to reality.** When code differs from doc, update the doc — not ask whether the code change was "intentional."
- **Be decisive.** When evidence is clear (file renamed, class moved), apply. Only ask PM when genuinely ambiguous.
- **Avoid low-value churn.** Don't edit for typos, polish, or cosmetic changes that don't improve accuracy.
- **Delete, don't archive** — git history is the archive; `git log --diff-filter=D -- <path>` finds deleted docs. The one exception is bulk archiving, which exists only inside an iteration: when an iteration runs, its hygiene pass owns moving superseded/redundant knowledge/specs to `{HARNESS_DIR}/archived/knowledge|specs/`（**`mstar-iteration`** §1.6 corpus hygiene → `mstar-iteration/references/iteration-corpus-hygiene.md`）. Durable decision *reason* has its home in the ADR tree (`{ADR_DIR}`), not in a kept knowledge doc.
  > **Not adopted:** frozen-archive seal machinery, `Archived:` triplets, or a verifier — they contradict rule 6 (delete, don't archive; git history is the archive); do not reintroduce.
- **Evaluate document-set design.** Check whether two+ docs overlap and should be consolidated. Redundant docs silently drift apart.

### Never

- Do not create a doc for trivial fixes (typos, formatting, dep bumps)
- Do not write the doc before the solution is verified
- Do not skip the overlap check — creating duplicates degrades the knowledge store
- Do not edit AGENTS.md without user consent
- Do not create CONCEPTS.md entries for general programming vocabulary
- Do not modify product code — this skill writes documentation only
- Do not delete docs without checking for inbound links
- Do not "archive" — delete instead
- Do not ask PM about mechanical updates (path fixes, renamed modules)
- Do not change code to match outdated docs — update docs to match code
- Do not run without PM approval for destructive actions (Delete, Replace)

## Workflow

**Capture**（每个 development plan `Done` 后或独立触发；详情 → **`references/capture-workflow.md`**）: 自检门禁 Q1–Q8 → 选择 Bug / Knowledge track（`problem_type` → category）与 Full / Lightweight mode → Phase 1–7 Gather → Overlap → Write → Discoverability → CONCEPTS.md → Placement（`{KNOWLEDGE_DIR}/<category>/<slug>.md`，无登记步骤）→ Refresh trigger。知识文档是 Git 通道的 durable 产物，不属于 execution store；迭代写在 delivery worktree 并随 layer ref，独立 plan 写 delivery branch 并在 PR 定稿前记 `delivery.compound`。Owner feedback 走同一 Capture 步骤的 Lightweight mode，按 **`references/capture-and-maintain-entries.md`** 处理跟踪/恢复。

**Maintain**（仅从其 triggers 进入）: audit existing `{KNOWLEDGE_DIR}` documents against the current codebase until trustworthy; outcomes `Keep` / `Update` / `Consolidate` / `Replace` / `Delete`, the future-decision-value criterion, scope selection and Phase 1–6 procedure → **`references/maintain-classification.md`** 与 **`references/maintain-workflow.md`**；bootstrap mode → **`references/project-knowledge-bootstrap.md`**；CONCEPTS admission → **`references/concepts-vocabulary.md`**。

**Optional validator**: `mstar lint --type compound <doc-path>`（`validateSchemaYaml`、`assertKnowledgeDocumentCompleteness`）；`mstar lint --type knowledge [dir]` 发现配置 `{KNOWLEDGE_DIR}` 下每篇文档并按 schema 校验（需已解析 harness root，无 store、无登记步骤）。On `fail`, do not proceed — fix and re-run（契约 → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts）。

## Evidence

**Capture** — 正确结果 = 一篇**可发现**的结晶文档：`{KNOWLEDGE_DIR}/<category>/<slug>.md` 通过 **`mstar-doc-corpus`** `references/schema.yaml` frontmatter 校验 + 达标领域词入 `CONCEPTS.md` + 源文件（若有）标注 `Promoted to: <knowledge-path>` + 位于解析后的 `{KNOWLEDGE_DIR}` 下、可经 `listDocuments` / `getDocument` 发现（无登记步骤）。

**Maintain** — 正确结果 = 每篇候选文档有明确 verdict（Keep / Update / Consolidate / Replace / Delete）并落到产物：文档改动 + 维护报告（reviewed / kept / updated / consolidated / replaced / deleted / flagged）+ `CONCEPTS.md` 对账 + 落点核对（文档位于解析后的 `{KNOWLEDGE_DIR}`，frontmatter `lifecycle` 与正文现状一致；无登记行）。

## References

| 何时 | 打开 |
|------|------|
| Capture / Maintain 入口条件、Owner feedback 与触发时机 | `references/capture-and-maintain-entries.md` |
| Capture 完整步骤（Q1–Q8、决策矩阵、Phase 1–7、engine check） | `references/capture-workflow.md` |
| Capture 步骤细节（Q1–Q8 完整表、Phase 1–7、HEAD-resolvability 质量门与 mstar 泄漏分类） | `references/compound-workflow.md` |
| 知识文档形状（唯一 SSOT：frontmatter、两轨骨架、`problem_type` → `<category>`） | **`mstar-doc-corpus`** → `knowledge-format.md`、`schema.yaml`、`knowledge-skeleton.md`、`category-mapping.md` |
| CONCEPTS.md 准入规则 | `references/concepts-vocabulary.md` |
| Maintain Phase 1–6 详细步骤 / 分类与决策价值标准 / 项目知识 bootstrap | `references/maintain-workflow.md` / `references/maintain-classification.md` / `references/project-knowledge-bootstrap.md` |
| 路径发现链与其余路径符号（harness 运行时） | **`mstar-conventions`**（`path-resolution.md` / `artifact-storage-paths.md`） |
| execution 行 / store 文档存储边界（harness 运行时） | **`mstar-artifacts`**（`plan-workflow-lifecycle-contract.md`） |

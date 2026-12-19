---
name: mstar-knowledge
description: "Use for `{KNOWLEDGE_DIR}` capture at a development plan's `Done` or on reusable Owner feedback, and for knowledge maintenance or bootstrap. Not for ordinary feature coding."
---

# mstar-knowledge（知识结晶与维护）

## Load order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the calling identity with `mstar-doc-corpus`; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict; paths → `mstar-conventions`.

## Purpose

One artifact family (`{KNOWLEDGE_DIR}` + `<repo-root>/CONCEPTS.md`), one shape (`mstar-doc-corpus` → `knowledge-format.md`, `schema.yaml`, `knowledge-skeleton.md`; no duplicate field table or skeleton here), two workflows: **Capture** 记录已解决的问题供后续研究与实现复用；**Maintain** 让既有文档对抗代码漂移重新可信。

**Storage**: `{KNOWLEDGE_DIR}` defaults to `.agents/knowledge/`; a `.mstarc` `knowledge_dir` overrides it relative to the `.mstarc` (`mstar-doc-corpus` § Layout defaults). Docs live at `{KNOWLEDGE_DIR}/<category>/<slug>.md`; CONCEPTS.md at `<repo-root>/CONCEPTS.md`; discovery chain → `mstar-conventions`. 本 skill 产出工程经验而非当前系统状态；三层语料边界 → `mstar-doc-corpus` SKILL.md § The three layers.

## Decision Rules

- **Capture trigger / skip**: run after development plan `Done`, non-trivial solutions, or major bug fixes; skip when self-check ≤2 Yes, Q5 high overlap (update the existing doc), mechanical work, or unverified problems. Skipping still records a reasoned `skipped` in `## Review Gate Summary` (standalone also `delivery.compound`). Details → **`references/capture-and-maintain-entries.md`**.
- **Maintain triggers**: Capture Phase 7 flag, scheduled maintenance, domain refactor, explicit user request, or project-knowledge bootstrap. A full Maintain audit (inventory → five outcomes → document-placement check) runs only from those entries; mid-plan overlap only updates the existing doc.
- **Evidence over opinion.** Signals are inputs, not a scorecard. Use engineering judgment.
- **Prefer no-write Keep.** Do not update a doc just to leave a review breadcrumb.
- **Match docs to reality.** When code differs from doc, update the doc — not ask whether the code change was "intentional."
- **Be decisive.** When evidence is clear (file renamed, class moved), apply. Only ask PM when genuinely ambiguous.
- **Avoid low-value churn.** Don't edit for typos, polish, or cosmetic changes that don't improve accuracy.
- **Delete, don't archive** — git history is the archive (`git log --diff-filter=D -- <path>`). Exception: iteration corpus hygiene moves superseded docs to `{HARNESS_DIR}/archived/knowledge|specs/` (`mstar-iteration/references/iteration-corpus-hygiene.md`). Durable decision *reason* lives in `{ADR_DIR}`. (Not adopted: frozen-archive seals or `Archived:` triplets.)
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

**Capture**（详情 → **`references/capture-workflow.md`**）: 自检门禁 Q1–Q8 → Bug / Knowledge 轨与 Full / Lightweight 模式 → Phase 1–7 Gather → Overlap → Write → Discoverability → CONCEPTS.md → Placement（`{KNOWLEDGE_DIR}/<category>/<slug>.md`，无登记步骤）→ Refresh trigger。知识文档属 Git 通道，不属 execution store；迭代随 layer ref，独立 plan 在 PR 前记 `delivery.compound`。Owner feedback 走 Lightweight mode（`references/capture-and-maintain-entries.md`）。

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
| Periodic 50-PR recurring-bug regression promotion proposal (read-only) | `references/regression-promotion-loop.md` |
| 知识文档形状（唯一 SSOT：frontmatter、两轨骨架、`problem_type` → `<category>`） | **`mstar-doc-corpus`** → `knowledge-format.md`、`schema.yaml`、`knowledge-skeleton.md`、`category-mapping.md` |
| CONCEPTS.md 准入规则 | `references/concepts-vocabulary.md` |
| Maintain Phase 1–6 详细步骤 / 分类与决策价值标准 / 项目知识 bootstrap | `references/maintain-workflow.md` / `references/maintain-classification.md` / `references/project-knowledge-bootstrap.md` |
| 路径发现链与其余路径符号（harness 运行时） | **`mstar-conventions`**（`path-resolution.md` / `artifact-storage-paths.md`） |
| execution 行 / store 文档存储边界（harness 运行时） | **`mstar-artifacts`**（`plan-workflow-lifecycle-contract.md`） |

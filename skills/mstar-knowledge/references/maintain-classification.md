## Workflow — Maintain

**Stock workflow**: existing `{KNOWLEDGE_DIR}` documents show staleness signals, and the document set is audited against the current codebase until it is trustworthy again.

### 产物与操作路径

**操作面**: 本 skill 仅操作 `{KNOWLEDGE_DIR}/**/*.md` + `{KNOWLEDGE_DIR}/README.md`（**散文**，见 Phase 4）+ `<repo-root>/CONCEPTS.md`；知识关联用正文来源引用与指针，不写 status/snapshot metadata。**禁止**操作 `docs/`，以及 harness 运行时才存在的 plan / iteration / spec 树（`{PLAN_DIR}/`、`{ITERATION_DIR}/`、`{SPECS_DIR}/`）。完整解析链 → **`mstar-conventions`** `mstar-conventions/references/artifact-storage-paths.md`（仅当 harness 运行时）。

> **Engine check (optional validator):** run `mstar lint --type compound <doc-path>` (engine `validateSchemaYaml`, `assertKnowledgeDocumentCompleteness`) to validate the document against `mstar-doc-corpus` `references/schema.yaml`; `mstar lint --type knowledge [dir]` validates the discovered corpus under the configured knowledge root. The allowed scope above (`{KNOWLEDGE_DIR}/**`, `{KNOWLEDGE_DIR}/README.md`, `<repo-root>/CONCEPTS.md`) is the engine `scopeGuard` / `compoundRefreshScope` contract for knowledge writes and never authorizes ACTIVE status/snapshot writes; corpus validation needs a resolved harness root, but no store. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

### Bootstrap vs refresh

| Mode | When | Procedure |
|------|------|-----------|
| **Refresh** | `{KNOWLEDGE_DIR}` exists; audit accuracy, merge overlaps, delete stale docs | This skill `## Workflow — Maintain` (Phases 1–6) |
| **Bootstrap** | No knowledge scaffolding, or artifacts are absent/stale enough to warrant full distillation from codebase | **`references/project-knowledge-bootstrap.md`** (7-phase: survey → STRATEGY.md → CONCEPTS.md → baseline knowledge → indexing → opt-in harness init → commit) |

Read the bootstrap reference on demand; do not paste its body into this SKILL.md.

### Maintenance outcomes

For each candidate document, classify into one of five outcomes:

| Outcome | Meaning | Default action |
|---------|---------|----------------|
| **Keep** | Still accurate and useful | No edit; report reviewed |
| **Update** | Core solution correct, references drifted | In-place edits (paths, module names, code snippets) |
| **Consolidate** | Two+ docs overlap heavily, both correct | Merge unique content into canonical doc, delete subsumed |
| **Replace** | Old doc is misleading; known better replacement exists | Create trustworthy successor, then delete old |
| **Delete** | No longer useful, applicable, or distinct | Delete — git history preserves it |

**Future-decision-value criterion** — judge a document by the decision it still constrains, never by length or age: **delete** when that decision is closed and nothing in the body would guide a future change (git history preserves it, Core rule 6); **keep** when its rationale, negative guarantee or ownership boundary still constrains work, however long it is; **archive** only when the historical rationale warrants preservation, and only through the Phase 1 §1.6 gate's existing archive tree. **Never archive a live proposal**; keep a rejected approach only while the losing idea remains a tempting mistake.

**Calibration:** 9 size-divergent docs (36–78 lines) under `{KNOWLEDGE_DIR}/architecture-patterns/` were all kept by future value; length proved not to be a criterion.

### Scope selection

**Default: user-guided**

1. Ask PM for scope: "All knowledge docs, a specific category, or a keyword?"
2. If category: narrow to `{KNOWLEDGE_DIR}/<category>/`.
3. If keyword: search frontmatter (`module:`, `tags:`, `problem_type:`) and filenames.

**PM-directed: specific scope**

PM provides a scope hint (directory name, filename, module name, or keyword). Match in this order:
1. Directory match under `{KNOWLEDGE_DIR}/`
2. Frontmatter field match
3. Filename match
4. Content search

### Process

Inventory → assess → classify/act → document-placement check（无登记步骤）→ report → CONCEPTS.md reconciliation. Full Phase 1–6 procedure → **`references/maintain-workflow.md`**. CONCEPTS admission rules for Phase 6 → `references/concepts-vocabulary.md`.


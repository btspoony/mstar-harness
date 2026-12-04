# Maintain workflow (Phases 1–6)

> **Load when:** running `Workflow — Maintain` after scope selection and outcome vocabulary are clear, or reconciling document placement/`CONCEPTS.md` after Keep/Update/Consolidate/Replace/Delete actions.

#### Phase 1: Inventory

1. List all `.md` files under `{KNOWLEDGE_DIR}/` (excluding `README.md` and index files).
2. Read frontmatter of each candidate.
3. Group by `category` / `module` for impact clustering.

#### Phase 2: Assess per doc

For each doc, check:

1. **Referenced code still exists?** — grep for file paths, class names, function names mentioned.
2. **Referenced conventions still match?** — check against current `AGENTS.md`, `CONCEPTS.md`, lint configs.
3. **Solution still the recommended approach?** — has a newer pattern superseded it?
4. **Overlap with other docs?** — search for same module/tags to find duplicates.
5. **Future decision value?** — the Maintain criterion above decides Keep versus the Delete candidate pool; apply it to the decision in the body, not to age or word count.

#### Phase 3: Classify and act

Classify each doc → Keep / Update / Consolidate / Replace / Delete. Apply changes.

#### Phase 4: Verify document placement (no registration)

1. Every kept/updated/consolidated/replaced document lives under the resolved `{KNOWLEDGE_DIR}` so `listDocuments` / `getDocument` discover it; its frontmatter `lifecycle` (`active` / `archived` / `superseded`) matches the verdict. A doc deleted outside the iteration-start §1.6 archive gate leaves git history as its record — there is no row that could dangle.
2. A document under the configured root whose frontmatter omits or misstates its lifecycle is a schema gap the validator reports; fix the document, do not create a registry. `{KNOWLEDGE_DIR}/README.md` tables are **not** maintained as a register — README is prose.
3. Provenance and supersession are prose source references in the body. Snapshot `plans[].metadata.knowledge_refs` and root status knowledge metadata are migration-source read-only, not write targets.

#### Phase 5: Report

Produce a maintenance report:
- Docs reviewed (count)
- Docs kept (count)
- Docs updated (list with what changed)
- Docs consolidated (list with which canonical doc merged into)
- Docs replaced (list with successor path)
- Docs deleted (list with reason)
- Docs flagged for PM review (ambiguous cases)

#### Phase 6: CONCEPTS.md reconciliation

If `CONCEPTS.md` exists, reconcile it with the refreshed knowledge:
- Terms mentioned in updated/replaced docs may need updating in CONCEPTS.md
- Terms no longer referenced may be candidates for removal

If `CONCEPTS.md` doesn't exist but knowledge docs contain qualifying domain terms, propose bootstrapping it (full repo-wide seed). Read `references/concepts-vocabulary.md` (same skill directory) before Phase 6 for the rules.

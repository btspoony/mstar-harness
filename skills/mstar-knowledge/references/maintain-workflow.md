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
5. **Future decision value?** — the Maintain criterion above decides Keep versus Delete candidate pool; apply it to the body decision, not age or word count.

#### Phase 3: Classify and act

Classify each doc → Keep / Update / Consolidate / Replace / Delete. Apply changes.

#### Phase 4: Verify document placement (no registration)

Validator `mstar lint --type knowledge` emits non-blocking `compound.knowledge.stale`/`sync-commit-invalid`/`reference-missing` advisories; `--diff-base <ref>` escalates explicit-repo-path `reference-missing` on changed lines to exit 1.

1. Every kept/updated/consolidated/replaced doc lives under resolved `{KNOWLEDGE_DIR}` (discoverable via `listDocuments`/`getDocument`); deleted docs leave git history — no row dangles.
2. Knowledge frontmatter has no `lifecycle` field and the validator does not require one. README tables are **not** maintained as a register — README is prose; fix document placement directly.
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

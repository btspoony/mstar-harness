# Iteration package README (template)

Optional **prose** README inside `{ITERATION_DIR}/<iteration-id>/`. Copy when the package has more than a few files beyond `delivery-compass.md`.

It is a guide, not a register: which documents exist, where they live, what kind they are and who owns them is discovered from the files — path and frontmatter decide identity, document kind and lifecycle (`listDocuments` / `getDocument`). Nothing here is a duty — there is no "add a row when you add a file" obligation. Authority → `mstar-conventions` SKILL.md § Markdown 索引退役 and `mstar-conventions/references/artifact-storage-paths.md`.

```markdown
# <iteration-id>

Iteration package — retained `prototypes/` design context + formal `delivery-compass.md` and specs/guides. Not `{KNOWLEDGE_DIR}/`; knowledge is captured per plan, while eligible formal specs/ADR follow the iteration-close promotion rules.

## Orientation

- `delivery-compass.md` — scope, plans, acceptance criteria, branch policy.
- `prototypes/` — current design preview/revision, feedback and confirmation or autonomous disposition; design context, not specs/acceptance evidence.
- `guides/<name>.md` — <purpose>
- `specs/<name>.md` — <purpose>

## Promotion log (specs/ADR at iteration-close; knowledge per plan)

| Source | Promoted to | Date | Notes |
|--------|-------------|------|-------|
| | | | |
```

**Content of the copied README**: a one-line package description, prose pointers to the files a reader should open first, and the `Promoted to:` annotations written when the material is promoted (per-plan capture or Phase 3 specs/ADR promotion). It carries no Kind/Status columns and no one-row-per-document table — document identity belongs to the file path and frontmatter, not to this file.

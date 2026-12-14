---
name: mstar-doc-corpus
description: "Use for writing, auditing or maintaining the three-layer document corpus — `{KNOWLEDGE_DIR}` engineering knowledge, `{SPECS_DIR}` current-state specs and `{ADR_DIR}` decision records — covering layer boundaries, section skeletons, naming, lifecycle and the optional validator. No harness lifecycle or store is required."
---

# mstar-doc-corpus（三层文档语料契约）

One contract for three document layers: what each layer holds, the fixed shape of a document inside it, how documents are named, promoted, revised and retired. A project that only wants governed documentation reads this skill and the one layer reference it needs; nothing here assumes a harness, a plan, an iteration or a database.

## Purpose

Three layers, three jobs, one boundary: knowledge (`{KNOWLEDGE_DIR}`) carries what was learned, specs (`{SPECS_DIR}`) carry what is true now, ADRs (`{ADR_DIR}`) carry why a route was chosen and what it cost. This skill owns the boundary, the document shape inside each layer, and the lifecycle moves over them. The workflows that decide *what* to write (capture judgement, maintenance verdicts) belong to their own owners and are cited, never restated here.

## Standalone use

- **Required**: the three directories (defaults in「Layout defaults」) and these rules. Nothing else — no lifecycle state, no plan, no store.
- **Not required**: `{HARNESS_DIR}/store.db`, iteration close, plan registration, any gate. None of them gates a corpus write.
- **Files are the registry**: the directory tree and each file's own header carry identity; no registration row is owed and nothing blocks for want of a store.
- Harness obligations below are stated conditionally ("when the harness is active"); a project without the harness reads only the unconditional half of each rule.

## Load order

No harness: this skill plus the needed layer reference. Harness running on `lead`/`standard` startup: `mstar-harness-core` first; a `direct` unit takes Mode/Authority/Evidence from `drt` § Direct protocol; paths → `mstar-conventions`; process artifacts → `mstar-artifacts/references/knowledge-and-designs.md`.

## The three layers

| Layer | Job (one line) | Holds | Never holds | Update duty |
|-------|----------------|-------|-------------|-------------|
| **`{KNOWLEDGE_DIR}`** | Engineering experience and method distilled from work, reusable across plans | Patterns, lessons, how-to, analysis technique, validated trade-off experience | Current-state description, decision process, implementation plans | Written through `mstar-knowledge` capture at each development plan's `Done` when the harness is active, otherwise by direct authoring; delete when stale; keep an old copy as `-v<N>` only for comparison (the newer page states that it supersedes the old) |
| **`{SPECS_DIR}`** | Normative description of the project's currently valid state | Layering, boundaries, contracts, data flow, current paths and commands | Plan text, acceptance checklists, local plan/iteration ids, decision process | Updated in the same change as the code; delete when invalid; latest-only, no version suffix |
| **`{ADR_DIR}`** | One decision with its real alternatives and its cost | Problem, decision, alternatives, consequences | Current-state description, implementation plans, acceptance checklists | An implemented record stays true as facts drift; a changed decision gets a new record with both-way `Supersedes:`; a record that no longer guides future work is archived frozen, or deleted |

Specs say what is now, knowledge says how to work and what was learned, ADRs say why this route was chosen and what was given up. The only crossing rule: a spec may cite an ADR; an ADR never restates the current state; knowledge never describes it.

## Layout defaults

- Default: the repository's own `.agents/knowledge/`, `.agents/specs/`, `.agents/adr/` — one default whether or not a harness runs; tracked, with no ignore rule that would drop the corpus. "The repository's own" matters: callers pass the checkout as the anchor (`repoRoot`); only when it is unknown does the harness directory's parent stand in. The harness root is fixed at `<main worktree>/.mstar`, so the corpus is always inside that checkout.
- `.mstarc` keys `knowledge_dir` / `specs_dir` / `adr_dir` are authoritative over that default; the value resolves relative to the `.mstarc` file's directory (an absolute path is used as given). Resolve the symbol before writing (`mstar harness paths`) rather than composing the default path.
- A corpus write happens in the checkout that carries the target branch (the delivery worktree during an iteration, the delivery-branch checkout for a standalone plan); the control root writes only gitignored process state — `mstar worktree verify --control-clean` refuses a writable dispatch while the control root carries committable changes, and skips only a control root that resolves no `{HARNESS_DIR}` (`mstar-branch-worktree` § Worktree isolation layers).
- Candidates, in two classes that must not be confused: `docs/specs/`, repo-root `specs/` and `docs/adr/` are ordinary **writable** candidates — a repository may legitimately keep a corpus there, and a non-empty one wins whenever the `.agents/` default is absent or empty. `{HARNESS_DIR}/<kind>/` and `designs/` are no longer read at all.

## Layer references

| Layer | Shape contract | Supporting assets |
|-------|----------------|-------------------|
| Specs | `references/specs.md` — admission, five-section skeleton, naming, degradation, validator behaviour | — |
| ADRs | `references/adr.md` — directory shape, classes, header lines, skeletons, lifecycle, archive freeze | — |
| Knowledge | `references/knowledge-format.md` — path, two tracks, section structures, frontmatter fields | `references/schema.yaml` (field SSOT), `references/category-mapping.md` (`problem_type` → directory), `assets/knowledge-skeleton.md` (both track skeletons) |

## Workflow and rules — new / revise / archive / capture

1. **New** — place the document by layer: `{SPECS_DIR}/<class>/<topic>.md`, `{ADR_DIR}/{bucket}/{class}/yyyy-mm-dd-topic.md`, `{KNOWLEDGE_DIR}/<category>/<slug>.md`. The file is the registration; when the harness is active, the plan's `primary_spec` / `spec_refs` name it as an input.
2. **Revise** — knowledge and specs are edited in place (`last_updated` on a knowledge doc); an implemented ADR is edited in place while the facts drift. The file's path is its identity and an edit never changes it.
3. **Archive** — an ADR that still has historical value moves to `archived/<class>/` with an `Archived:` line and freezes; a spec or knowledge doc that is merely stale is deleted, since history lives in Git. An iteration-start hygiene pass, when an iteration runs, owns bulk corpus archiving (`mstar-iteration/references/iteration-corpus-hygiene.md`).
4. **Capture** — when the harness is active, each development plan's `Done` (an iteration row or a standalone development plan) invokes `mstar-knowledge` capture, which judges candidates (Q1–Q8), detects overlap and promotes eligible documents into `{KNOWLEDGE_DIR}`. Without the harness, capture is the author's own decision: a solved problem that fits the knowledge format is written directly. Capture judgement and maintenance verdicts are `mstar-knowledge`'s, not this skill's.

## Optional validators (evidence checks)

Three checks exist; each is optional, works with no store, and skipping all three owes nothing. The `adr` and `specs` checks and the `markdown` check each run the version-pin rule described below.

- `mstar lint <dir> --type adr --profile mstar` — an ADR tree: bucket and class membership, `Status` agreeing with the directory, the `Archived:` line, required and banned sections per bucket, filename shape, fence closure, no `INDEX.md`.
- `mstar lint <dir> --type specs --profile mstar` — a specs tree: each spec in a `<class>/` directory, no history directory, the five-section skeleton, no ADR-only section, no version suffix or date prefix, balanced fences, no local harness path. It also expects a `README.md` index linking every spec — that is what the validator looks for, not a writing obligation this contract imposes; a corpus without the index is complete, it simply fails that check.
- `mstar compound validate <doc>` — one knowledge document's frontmatter against `references/schema.yaml`. The `--knowledge-dir` variant additionally discovers every knowledge document under the configured root (`listDocuments` / `getDocument`) and holds each to the schema; it needs a resolved harness root, not a store.

**Version pins** (`lint.specs.version-pin`, `lint.adr.version-pin`, `lint.markdown.version-pin`). A narrative document must not copy a version a manifest owns: an exact pin, a caret/tilde range, a cohort line, a resolved patch or a toolchain floor becomes a second authority that drifts. Name the machine source instead (`package.json#engines`, `bun.lock`, `Cargo.toml#rust-version`, the declaring manifest). Two classes stay readable and are reported as exemptions, never silently dropped: archived ADR history under `{ADR_DIR}/archived/**`, and a document carrying the frozen marker `version-pin-exempt: observed-environment` (a record of what an environment actually ran). No grandfathering: `scripts/version-pin-baseline.json` names every pre-existing claim (`file`, `line`, `claim`, `category`), the lint reports those rows as `version-pin-migration` notices and passes them, and any claim text and category outside the set fails — a row is identity, not a line number, so a moved sentence keeps its status. Migrating a claim means deleting its row in the same change, so the set only shrinks: a row that no longer matches any claim in a document the current target reads fails as `lint.version-pin-baseline-stale`, and rows for files outside that target are not judged. Four contexts are excluded deliberately, because the digits there are numbers and not copied versions: a `§`/clause reference, a standard's own designation (`WCAG`, `RFC`, `ISO`), a manually numbered heading's leading number, and a document's own `version` field. Recovery names the file that owns the value — `package.json#engines` for the JS runtimes, `rust-toolchain.toml` / `Cargo.toml#rust-version`, `go.mod` or `pyproject.toml` for the others.

## Process artifacts are not corpus

Plans, review bundles, QC reports, iteration compasses and drafts never belong in the three layers, and layer content never migrates into them. When the harness is running, their boundaries and storage paths are `mstar-artifacts/references/knowledge-and-designs.md`.

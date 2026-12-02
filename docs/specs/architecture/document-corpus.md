# Architecture: document corpora and boundaries

## Scope

This page describes the tracked document corpora the harness maintains, what each one owns, how their directories resolve, and where registration lives. Path symbols (`{HARNESS_DIR}`, `{SPECS_DIR}`, `{KNOWLEDGE_DIR}`, `{ADR_DIR}`, `{ITERATION_DIR}`, `{PLAN_DIR}`, `{SDD_DIR}`, `{REVIEW_DIR}`, `{PROJECT_DIR}`, `{WORKFLOW_DIR}`) are resolved by `packages/engine/src/path.ts` and summarized in `skills/mstar-conventions/SKILL.md`. Process state is described in [store-authority.md](store-authority.md) (execution, including the document catalog) and [collaboration-authority.md](collaboration-authority.md) (issues, project identity, milestones).

## Current state

### The three tracked corpora

| Corpus | Default (this repo) | Owns | Never holds |
| --- | --- | --- | --- |
| Knowledge `{KNOWLEDGE_DIR}` | `docs/knowledge/` (via `.mstarc`) | Reusable agent engineering experience and methodology: patterns, lessons, implementation SSOT crystallized at iteration-close | Current-state descriptions of the system |
| Specs `{SPECS_DIR}` | `docs/specs/` (via `.mstarc`) | Accurate description of the present state: architecture, contracts, current paths/commands; updated in place | Experience writeups, decision rationale, per-iteration drafts |
| ADR `{ADR_DIR}` | `docs/adr/` (via `.mstarc`) | Decision records among real alternatives: `proposed/`, `implemented/`, `rejected/`, `archived/` buckets; contract in `mstar-doc-corpus/references/adr.md`, this repo's tree and gate in `docs/adr/README.md` | Behavior descriptions without a decision |

Routing between them: methodology → knowledge; "how it works today" → specs; "we chose X over Y and why" → an ADR. A spec may link an ADR for the rationale behind a stated behavior; it does not restate it.

The "Default" column shows this repository's declarations. With no `.mstarc`, each of the three resolves to `.agents/knowledge/`, `.agents/specs/`, `.agents/adr/` as its **preferred** default — never to a corpus inside the harness root. "Preferred" is exact: a non-empty `docs/specs/` or repo-root `specs/` still wins for `{SPECS_DIR}`, and a non-empty `docs/adr/` still wins for `{ADR_DIR}`, so an undeclared repository that already keeps a spec or ADR corpus where it is keeps resolving there; knowledge has no such secondary rung, so it lands in `.agents/knowledge/`.

### Process-local artifacts (not tracked)

The remaining harness directories are process artifacts, gitignored, with the store as their registry or state authority:

- `{PLAN_DIR}` (`{HARNESS_DIR}/plans/`) — authored main-plan Markdown and durable gate summaries; not state authority (the plan row in `execution_plans` is).
- `{ITERATION_DIR}` (`{HARNESS_DIR}/iterations/`) — per-iteration packages (`<iteration-id>/delivery-compass.md`, `guides/`, `specs/`); promoted at iteration-close.
- `{SDD_DIR}` (`{HARNESS_DIR}/sdd/<plan-id>/`) — SDD runtime scratch and the review bundle (`review/qc1.md`…`qc3.md`, `qc-consolidated.md`); ephemeral process evidence.
- `{WORKFLOW_DIR}` (`{HARNESS_DIR}/workflows/`) — retained workflow bodies, the append-only `notes.jsonl` ledger, workflow-owned `reports/`.
- `{REVIEW_DIR}` (`{HARNESS_DIR}/reviews/`) — review run trees for codebase audits and PR/branch/diff reviews (`mstar audit scaffold` writes; `mstar pr-review report-path` resolves).
- `{PROJECT_DIR}` (`{HARNESS_DIR}/projects/`) — project files including `<id>/references/` research corpora bound to one project.
- `{HARNESS_DIR}/store.db` — the execution authority itself, and the home of the document catalog (see [store-authority.md](store-authority.md)). The collaboration authority, a separate user-level database outside the harness root, owns issues, project identity and milestones (see [collaboration-authority.md](collaboration-authority.md)).

### Path resolution chains

Resolved by `trackedDirCandidates` and the corpus resolvers. A `.mstarc` directory key is the only path tried (resolved against the config file's directory; it skips the chain and the empty-dir rule). Otherwise each chain stops at the first directory that exists and holds files; an empty directory counts as absent. When every candidate is absent or empty, the resolver creates `<repo-root>/.agents/<kind>/` unless the caller passes `create: false`. `resolveSpecsDir` also creates a declared `specs_dir` when `create` is not false; `resolveKnowledgeDir` and `resolveAdrDir` return a declaration without creating it.

- `{SPECS_DIR}` (`resolveSpecsDir`): `.mstarc` `specs_dir` (authoritative, skips the chain) → `<repo-root>/.agents/specs/` → `docs/specs/` → repo-root `specs/`, then create `<repo-root>/.agents/specs/`.
- `{KNOWLEDGE_DIR}` (`resolveKnowledgeDir`): `.mstarc` `knowledge_dir` → `<repo-root>/.agents/knowledge/`, then create that directory.
- `{ADR_DIR}` (`resolveAdrDir`): `.mstarc` `adr_dir` → `<repo-root>/.agents/adr/` → `docs/adr/`, then create `<repo-root>/.agents/adr/`.
- `{HARNESS_DIR}` itself: fixed `<git main worktree>/.mstar/`; `harness_dir` and `MSTAR_HARNESS_DIR` are retired and ignored, and the legacy `.agents/` / `plans/` candidates are never probed — a checkout without `.mstar` resolves no harness root rather than an error.

Without a `.mstarc`, all three corpora therefore prefer `.agents/<kind>/`, outside the harness root: the tracked corpus survives a fully gitignored `.mstar/`. `<repo-root>` in those chains is the checkout the `.agents/` default belongs to: callers that know it pass `opts.repoRoot` (the CLI uses the start directory's Git top level, the scaffold uses its scaffold root, the catalog uses the main worktree that owns the harness); only when it is unknown does the harness directory's parent stand in. The harness root is fixed at `<git main worktree>/.mstar/`. This repository's `.mstarc` declares all three keys — `specs_dir=docs/specs`, `knowledge_dir=docs/knowledge`, `adr_dir=docs/adr` — so each resolution takes the declared value and skips its chain. `mstar path resolve` prints the resolved directories for all three corpora.

### Git tracking policy

Principle: process stays local; results are shared. Under the default layout, tracked results are `.agents/AGENTS.md`, `{KNOWLEDGE_DIR}/**`, `{SPECS_DIR}/**`, and `{ADR_DIR}/**` — the first lives in `.agents/` and the last three default to `.agents/<kind>/`, all outside `{HARNESS_DIR}`; everything under `{HARNESS_DIR}` (plans, iterations, sdd, workflows, projects, reviews, archived, `store.db`, `status.json`) is gitignored. Cross-clone handoff is therefore knowledge + specs + ADR + AGENTS layering; a finding that must cross clones is promoted into a tracked corpus or captured as a collaboration issue. In this repository the corpora resolve outside `{HARNESS_DIR}` (to `docs/`), so they follow normal branch tracking directly; `mstar path check` verifies the landed reality against Git, not directory names, and reports a gitignored result directory as a `path.result-ignored` warning (exit `0`) rather than a finding.

### Catalog registration

The registry for documents is the catalog domain of the control checkout's execution store — `catalog_entities`, `catalog_links`, `catalog_operations` in `{HARNESS_DIR}/store.db`, with `store_meta.catalog_revision` as the counter — in every collaboration mode (see [store-authority.md](store-authority.md)). The catalog kinds are `iteration`, `plan` and `document`:

- Queries go through `mstar catalog list` / `mstar catalog show`; registration through `mstar catalog register` / `mstar catalog link` or reviewed `mstar catalog discover` + `mstar catalog import`. `catalog list|show` also read a `staged` execution store and disclose `authorityState`; `register|update|link` require an `active` one.
- README files in any corpus (including this one) are prose navigation only — no table in them is a registry, and no document owes a README row.
- Catalog rows carry identity, path, kind, description, membership, relations, and lifecycle (`active` / `archived` / `superseded`); a revision is frozen into a plan's `execution_inputs` when registered as a plan input, so catalog edits never silently relocate an active plan. A pin resolves its `(kind, id)` against the catalog in the same store. A link to a project (`belongs-to`, `documents`) stores the project id as a logical reference: project identity is collaboration state (`mstar project register|update`; the `projects` view and `mstar project show` read it), `catalog register --kind project` refuses `catalog.invalid-entity`, and `catalog link` proves the project exists through a read-only collaboration lookup — the one catalog verb that opens the collaboration lane. `catalog list --project <id>` filters on those links in the execution store.
- Every catalog verb is an execution verb and behaves identically under `local`, `mirror` and `remote`; no catalog verb enqueues a provider intent. Receipts and pages carry `catalogRevision` and no `storeRevision`. A catalog write advances the catalog counter only, so it invalidates no coordinator token.
- Because the catalog lives in a per-checkout control store, tracked bodies alone cannot rebuild catalog history; transport is `catalog export` + reviewed `import`, whose receipt stamps one final `catalogRevision`. A collaboration lane that still holds the catalog is relocated once by `mstar store upgrade` ([collaboration-authority.md](collaboration-authority.md)); `catalog reconcile` and `catalog purge-registration` remain only to settle journal rows an earlier release left pending.

## Invariants

- **Disjoint ownership.** Each long-lived fact has one home: methodology in knowledge, current state in specs, decision rationale in an ADR. A page never assumes another layer's job.
- **Latest-only specs.** A spec describes the present; no version suffix, date prefix, or history directory is created for it.
- **Process local, results shared.** Tracked corpora are the cross-clone handoff; the execution store, the collaboration database, plans, iterations, and review trees stay local.
- **README is navigation.** No README table is a registry, and no document owes a README row for its existence.
- **Declared config wins.** A `.mstarc` directory key is authoritative and skips the candidate chain for that corpus.
- **The catalog is the only document registry**, and it lives in the control checkout's execution store in every mode; file layout alone never registers a document, and project identity is not a catalog kind.

## Where it lives

- Resolvers: `resolveSpecsDir`, `resolveKnowledgeDir`, `resolveAdrDir`, and `resolveHarnessDir` in `packages/engine/src/path.ts`; path symbols are summarized in `skills/mstar-conventions/SKILL.md`.
- Declared overrides: `.mstarc` `[config]` (`specs_dir`, `knowledge_dir`, `adr_dir`, plus the process-directory keys); `harness_dir` is parsed and ignored.
- Git reality check: `mstar path check`; the harness root is gitignored in this repository's `.gitignore`.
- Registration: the `catalog_*` tables in the control checkout's execution store (see [store-authority.md](store-authority.md)) and the `mstar catalog` verb family; project identity through `mstar project register|update` (see [collaboration-authority.md](collaboration-authority.md)).
- ADR contract: `mstar-doc-corpus/references/adr.md`; this repository's tree and gate: `docs/adr/README.md`, with records filed under `docs/adr/{bucket}/{class}/`.

## Change obligations

- **New, moved, or retired corpus** → update the corpora table, both resolution lists it belongs to, the `.mstarc` pin statement, and the tracking policy in the same PR.
- **New directory key in `.mstarc`** → add it to the resolution description and to `skills/mstar-conventions/SKILL.md`.
- **Change to a resolution chain or probe order** → update the affected chain here and in [store-authority.md](store-authority.md) when the harness root itself moves.
- **Change to catalog schema or verbs** → update catalog registration here, [store-authority.md](store-authority.md) (the owning tables and refusals), and [collaboration-authority.md](collaboration-authority.md) when the project boundary or the relocation changes.
- **Change to the ADR bucket set or record contract** → update this table, `mstar-doc-corpus/references/adr.md` (the contract), `docs/adr/README.md` (this repository's tree and gate) and the seeded consumer copy `ADR_README` in `packages/engine/src/path.ts` together.

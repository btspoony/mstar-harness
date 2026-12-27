# Architecture: document corpora and boundaries

## Scope

This page describes the tracked document corpora the harness maintains, what each one owns, how their directories resolve, and how documents are discovered. Path symbols (`{HARNESS_DIR}`, `{SPECS_DIR}`, `{KNOWLEDGE_DIR}`, `{ADR_DIR}`, `{ITERATION_DIR}`, `{PLAN_DIR}`, `{SDD_DIR}`, `{REVIEW_DIR}`, `{NOTES_DIR}`, `{WORKFLOW_DIR}`) are resolved by `packages/engine/src/kernel/path.ts` and summarized in `skills/mstar-conventions/SKILL.md`. Disposable execution state is described in [store-authority.md](store-authority.md); work items and repository milestones in [collaboration-authority.md](collaboration-authority.md).

## Current state

### Authority model: four lanes

Four lanes hold authority — Git documents, collaboration work items, the short-term planboard queue and disposable execution — and any cache or projection over them is derived. Each lane owns only the facts in its row:

| Time horizon | Authority | Owns |
| --- | --- | --- |
| Long term | Git | Knowledge, specs, ADRs, source and their reviewable history |
| Long term | Collaboration store, or the bound provider under `remote` | Issues and repository milestones |
| Short term | `{HARNESS_DIR}/planboard.md` | Issue pointers, ordering reasons and `review_after`; no status authority |
| Execution only | Local execution store | Active workflows, plans, sessions, leases, receipts and frozen Git inputs |
| Derived | Any cache or projection | Rebuildable read acceleration; never authority |

Routing between the tracked corpora: methodology → knowledge; "how it works today" → specs; "we chose X over Y and why" → an ADR. A spec may link an ADR for the rationale behind a stated behavior; it does not restate it.

### The three tracked corpora

| Corpus | Default (this repo) | Owns | Never holds |
| --- | --- | --- | --- |
| Knowledge `{KNOWLEDGE_DIR}` | `docs/knowledge/` (via `.mstarc`) | Reusable agent engineering experience and methodology: patterns, lessons, implementation SSOT crystallized at iteration-close | Current-state descriptions of the system |
| Specs `{SPECS_DIR}` | `docs/specs/` (via `.mstarc`) | Accurate description of the present state: architecture, contracts, current paths/commands; updated in place | Experience writeups, decision rationale, per-iteration drafts |
| ADR `{ADR_DIR}` | `docs/adr/` (via `.mstarc`) | Decision records among real alternatives: `proposed/`, `implemented/`, `rejected/`, `archived/` buckets; contract in `mstar-doc-corpus/references/adr.md`, this repo's tree and gate in `docs/adr/README.md` | Behavior descriptions without a decision |

The "Default" column shows this repository's declarations. With no `.mstarc`, each of the three resolves to `.agents/knowledge/`, `.agents/specs/`, `.agents/adr/` as its **preferred** default — never to a corpus inside the harness root. "Preferred" is exact: a non-empty `docs/specs/` or repo-root `specs/` still wins for `{SPECS_DIR}`, and a non-empty `docs/adr/` still wins for `{ADR_DIR}`, so an undeclared repository that already keeps a spec or ADR corpus where it is keeps resolving there; knowledge has no such secondary rung, so it lands in `.agents/knowledge/`.

### Process-local artifacts (not tracked)

The remaining harness directories are process artifacts, gitignored, with the store as their state authority:

- `{PLAN_DIR}` (`{HARNESS_DIR}/plans/`) — authored main-plan Markdown and durable gate summaries; not state authority (the plan row in `execution_plans` is).
- `{ITERATION_DIR}` (`{HARNESS_DIR}/iterations/`) — per-iteration packages (`<iteration-id>/delivery-compass.md`, `guides/`, `specs/`); promoted at iteration-close.
- `{SDD_DIR}` (`{HARNESS_DIR}/sdd/<plan-id>/`) — SDD runtime scratch and the review bundle (`review/qc1.md`, `review/qc2.md`, `qc-consolidated.md`); ephemeral process evidence.
- `{WORKFLOW_DIR}` (`{HARNESS_DIR}/workflows/`) — retained workflow bodies, the append-only `notes.jsonl` ledger, workflow-owned `reports/`.
- `{REVIEW_DIR}` (`{HARNESS_DIR}/reviews/`) — review run trees for codebase audits and PR/branch/diff reviews (`mstar audit report` writes; `mstar review report-path` resolves).
- `{NOTES_DIR}` (default `{HARNESS_DIR}/notes/`, overridden by `.mstarc` `notes_dir`) — Git-ignored local dated notes at `YYYY-MM-DD/<slug>.md`, including research, surveys and handoff notes. They are create-only files with no database table, frontmatter schema or engine gate. `mstar harness paths --check` proves only that the resolved directory is Git-ignored.
- `{HARNESS_DIR}/store.db` — the disposable execution authority (see [store-authority.md](store-authority.md)). It holds no document identity, path, kind or content registry. The collaboration authority, a separate user-level database outside the harness root, owns issues, repository milestones and the repository's optional GitHub/Linear provider binding (see [collaboration-authority.md](collaboration-authority.md)).

### Path resolution chains

Resolved by `trackedDirCandidates` and the corpus resolvers. A `.mstarc` directory key is the only path tried (resolved against the config file's directory; it skips the chain and the empty-dir rule). Otherwise each chain stops at the first directory that exists and holds files; an empty directory counts as absent. When every candidate is absent or empty, the resolver creates `<repo-root>/.agents/<kind>/` unless the caller passes `create: false`. `resolveSpecsDir` also creates a declared `specs_dir` when `create` is not false; `resolveKnowledgeDir` and `resolveAdrDir` return a declaration without creating it.

- `{SPECS_DIR}` (`resolveSpecsDir`): `.mstarc` `specs_dir` (authoritative, skips the chain) → `<repo-root>/.agents/specs/` → `docs/specs/` → repo-root `specs/`, then create `<repo-root>/.agents/specs/`.
- `{KNOWLEDGE_DIR}` (`resolveKnowledgeDir`): `.mstarc` `knowledge_dir` → `<repo-root>/.agents/knowledge/`, then create that directory.
- `{ADR_DIR}` (`resolveAdrDir`): `.mstarc` `adr_dir` → `<repo-root>/.agents/adr/` → `docs/adr/`, then create `<repo-root>/.agents/adr/`.
- `{NOTES_DIR}` (`resolveNotesDir`): `.mstarc` `notes_dir`, else `{HARNESS_DIR}/notes/`; resolution does not create it. `mstar harness init` creates the resolved directory. `mstar harness paths --check` refuses a notes directory that is not Git-ignored and names the `.gitignore`/`notes_dir` recovery.
- `{HARNESS_DIR}` itself: fixed `<git main worktree>/.mstar/`; `harness_dir` and `MSTAR_HARNESS_DIR` are retired and ignored, and the legacy `.agents/` / `plans/` candidates are never probed — a checkout without `.mstar` resolves no harness root rather than an error.

Without a `.mstarc`, all three corpora therefore prefer `.agents/<kind>/`, outside the harness root: the tracked corpus survives a fully gitignored `.mstar/`. `<repo-root>` in those chains is the checkout the `.agents/` default belongs to: callers that know it pass `opts.repoRoot` (the CLI uses the start directory's Git top level, the scaffold uses its scaffold root, document discovery uses its caller's checkout); only when it is unknown does the harness directory's parent stand in. The harness root is fixed at `<git main worktree>/.mstar/`. This repository's `.mstarc` declares all three keys — `specs_dir=docs/specs`, `knowledge_dir=docs/knowledge`, `adr_dir=docs/adr` — so each resolution takes the declared value and skips its chain. `mstar harness paths` prints the resolved values.

### Git tracking policy

Principle: process stays local; results are shared. Under the default layout, tracked results are `.agents/AGENTS.md`, `{KNOWLEDGE_DIR}/**`, `{SPECS_DIR}/**`, and `{ADR_DIR}/**` — the first lives in `.agents/` and the last three default to `.agents/<kind>/`, all outside `{HARNESS_DIR}`; everything under `{HARNESS_DIR}` (plans, iterations, sdd, workflows, notes, reviews, archived, `store.db`, `status.json`) is gitignored. Cross-clone handoff is therefore knowledge + specs + ADR + AGENTS layering or the collaboration records; a finding that must cross clones is promoted into a tracked corpus or captured as a collaboration issue. In this repository the corpora resolve outside `{HARNESS_DIR}` (to `docs/`), so they follow normal branch tracking directly; `mstar harness paths --check` verifies this layout.

### Document discovery

Documents are read directly from Git-tracked roots. There is no registration step: adding, editing, moving or deleting a document changes discovery results immediately.

`listDocuments` and `getDocument` in `packages/engine/src/kernel/documents.ts` walk the resolved knowledge, specs, ADR, plan and iteration roots without opening a store. A document's identity is its `rootKind` plus its repository-relative POSIX `path` (absolute only when no repository owns the root). A summary carries the working-tree `sha256`, the title (frontmatter `title`, else the first H1 outside a fence, else the file name), optional `description`, a derived `documentKind` (frontmatter `document_kind` when valid, else the root's kind, `compass` for `delivery-compass.md`, `other` for ADR and other iteration documents), and an optional frontmatter `lifecycle` (`active` / `archived` / `superseded`).

Discovery reads working-tree bytes, so uncommitted edits are visible. `commit` is HEAD only while the file is tracked at HEAD and clean; it is `null` for dirty, untracked, process-root and non-Git files. Ordering is fixed by root (knowledge, specs, adr, plans, iterations) and then by byte order of `path`. `README.md`, `INSTALL.md` and `index.md` are navigation, not documents. Symlinks are never followed: listings skip them and a detail read refuses `document.symlink-refused`; paths outside the requested root refuse `document.path-refused`.

One scan serves one read. A read that declares it needs documents (`withStoreRead` in `packages/engine/src/application/store-read.ts`) scans the roots the document-backed views consume — `plans` and `iterations` — before the view runs and again after it, and answers only when both scans agree; a query that declares no document need scans nothing. The agreed set is published on the read envelope as `documentToken`, a digest over each surviving document's root kind, path and `sha256` plus one `unreadable\0rootKind\0path\0code` fingerprint per document discovery isolated, so the payload states which set its rows were read from. A set that moved under the view is retried once; a set still moving after that retry refuses `store.read-unstable` instead of pairing rows with a token they were not read from. Discovery also reads each actively registered iteration's recorded compass pointer from the execution store, which the iterations root may not hold. A corpus root, or an entry that is not a document, that cannot be read fails the whole scan with `store.read-corpus-unavailable`, because the documents it hides are unknown; a markdown document that cannot be read is isolated instead, so its row is omitted while the list serves the survivors and the detail that addresses it reports `store.read-corpus-unavailable`.

### The seeded read-side retrieval skill

Scaffolding writes a project-level retrieval skill at `.agents/skills/corpus-discovery/SKILL.md` under the repository's main worktree root, so a repository carries instructions for finding its own corpora even when no Morning Star CLI, store or plugin is installed. `seedCorpusDiscoverySkill` in `packages/engine/src/application/scaffold.ts` creates the directory and writes the body through `writeIfAbsent`: an existing file — edited or not — is never overwritten, and the seed lives beside the corpora but outside `{HARNESS_DIR}`.

The body is static text embedded in that module (`CORPUS_DISCOVERY_SKILL`), bounded by tests at 40–60 lines and under 2.5 KB. Because it is static, moving a corpus root does not rewrite it; it instead teaches the reader to take `.mstarc` `[config]` keys first and otherwise follow the undeclared chains in “Path resolution chains”. That makes it a reader contract over those chains, and `packages/engine/test/path.test.ts` holds it there: the seed must name every declared key, every undeclared candidate the resolvers try, and the `CONCEPTS.md` location.

The boundary is retrieval only. The skill locates, reads and cites documents; it never creates, edits, validates or registers one, and it must not carry a second authoring contract — the frontmatter schema, body skeletons, ADR record contract and validators stay in `mstar-doc-corpus` (`references/schema.yaml`, `assets/knowledge-skeleton.md`, `references/adr.md`). A seeded file is a way to find the corpora, never an authoring source. The directory it lives in is not a corpus either: `.agents/skills/` is absent from the discovery roots, so the skill is never listed as a document and never becomes a corpus root.

Host support is stated only as strongly as the evidence: Codex project `.agents/skills` overlay loading is observed in this repository's recorded cohort evidence (`docs/specs/tooling/model-cohort-evidence.md`), Antigravity's project `.agents/skills` support is installer-only (`mstar-harness init --target agy`, per `skills/mstar-host/references/hosts/agy.md`), and Claude Code, Cursor, OpenCode, OMP and DSH are unverified — none of them may be described as a confirmed consumer. The seed is therefore a portable Git/file convention: its content is readable in any checkout, while automatic host discovery is asserted only where direct evidence exists.

This repository commits the seed it generates, `.agents/skills/corpus-discovery/SKILL.md`, as an ordinary Git file outside `{HARNESS_DIR}`: the read-side contract travels with the checkout, and because `writeIfAbsent` never overwrites, that committed copy is author-owned and survives re-scaffolding.

### Plan and workflow input pins

A prepared plan, workflow or iteration freezes its input documents as a Git pin rather than a catalog revision. `GitInputPin` is `{ commit, inputs: [{ path, sha256 }] }`; `freezeGitInputs` resolves the checkout root, freezes the caller-supplied commit (the admitted HEAD — it never re-reads HEAD, so a checkout advancing mid-prepare cannot change what the pin proves) and hashes each input with the exact `<commit>:<path>` blob bytes. Paths are canonicalized inside the checkout, deduplicated, sorted and must exist at the frozen commit; a commit the checkout does not hold refuses `git-input-pin.commit-unavailable`.

A pin has one commit root, so prepare freezes a declared input only while the resolved document's own `commit` equals the pin checkout's HEAD: a document owned by another Git checkout is never relativized into the prepared tree. A declared knowledge, specs or ADR input that is missing, untracked, edited or owned by another checkout refuses prepare (`document.missing` or `coordination.invalid-input`) instead of silently leaving the pin. `{PLAN_DIR}` and `{ITERATION_DIR}` documents are process-local, so they may stay unpinned by that policy.

The pin is stored as `execution_inputs.input_pin_json`. `verifyGitInputPin` re-hashes every pinned path at the frozen commit and returns `ok`, `commit-unavailable` or `changed` with the changed and missing paths; it never reads HEAD or the working tree and never auto-corrects drift. A dirty working tree can still be pinned to HEAD by design; the declared Git inputs themselves must be tracked and clean to be frozen.

### README files are navigation

README files in any corpus (including this one) are prose navigation only — no table in them is a registry, and no document owes a README row.

## Invariants

- **Git is the only document authority.** Document bodies and their derivable metadata (path, title, kind, content hash) come from tracked files; no store row copies them.
- **No document registry.** Discovery is a direct scan of the configured roots; there is no registration step, no catalog row, and no README row obligation.
- **Disjoint ownership.** Methodology lives in knowledge, current state in specs, decision rationale in an ADR, and work-item state in collaboration. A page never assumes another layer's job.
- **Latest-only specs.** A spec describes the present; no version suffix, date prefix, or history directory is created for it.
- **One version authority.** Governed prose names the manifest that owns a version (`package.json#engines`, `bun.lock`, `Cargo.toml#rust-version`) instead of copying the value; the version-pin rule rejects a copy on all three surfaces, and only archived ADR history and an explicitly marked observed-environment record are exempt.
- **Process local, results shared.** Tracked corpora and collaboration records are the cross-clone handoff; the execution store, plans, iterations and review trees stay local.
- **Declared config wins.** A `.mstarc` directory key is authoritative and skips the candidate chain for that corpus.
- **Inputs freeze Git facts.** A prepared plan's inputs are a commit, repository-relative paths and blob hashes; no catalog revision, binding or relation hash is involved.
- **Execution is disposable after promotion.** Workflows and plans are authoritative only while active; their durable results are promoted into Git or collaboration before the execution rows are discarded, so the execution store never becomes long-term memory.
- **The planboard is a pointer queue.** It names collaboration issue identities and ordering evidence only; it holds no document or issue state.
- **The seeded skill retrieves, never authors.** It reads the corpora through the documented chains and is never an authoring contract, a document, or a corpus root.
- **Host loading is evidence-bound.** The seed is a portable Git/file convention; no host is described as mounting it without direct repository or official evidence.

## Where it lives

- Resolvers: `resolveSpecsDir`, `resolveKnowledgeDir`, `resolveAdrDir`, `resolveNotesDir`, and `resolveHarnessDir` in `packages/engine/src/kernel/path.ts`; path symbols are summarized in `skills/mstar-conventions/SKILL.md`.
- Declared overrides: `.mstarc` `[config]` (`specs_dir`, `knowledge_dir`, `adr_dir`, plus the process-directory keys); `harness_dir` is parsed and ignored.
- Git reality check: `mstar harness paths --check`; the harness root is gitignored in this repository's `.gitignore`.
- Document discovery: `listDocuments` / `getDocument` in `packages/engine/src/kernel/documents.ts`.
- Seeded retrieval skill: `seedCorpusDiscoverySkill` and `CORPUS_DISCOVERY_SKILL` in `packages/engine/src/application/scaffold.ts`; its bounds, chain parity, rerun preservation and discovery exclusion are asserted in `packages/engine/test/path.test.ts`.
- Input pins: `freezeGitInputs` / `readGitInputPin` / `verifyGitInputPin` in `packages/engine/src/domains/workflow/git-input-pin.ts`; the value lives in `execution_inputs.input_pin_json` (see [store-authority.md](store-authority.md)).
- Work items, repository milestones and the optional GitHub/Linear provider binding: the collaboration lane (see [collaboration-authority.md](collaboration-authority.md)).
- ADR contract: `mstar-doc-corpus/references/adr.md`; this repository's tree and gate: `docs/adr/README.md`, with records filed under `docs/adr/{bucket}/{class}/`.

## Change obligations

- **New, moved, or retired corpus** → update the corpora table, both resolution lists it belongs to, the `.mstarc` pin statement, the tracking policy, and the discovery root list in the same PR.
- **A change to local dated notes** → update the process-artifact boundary, the `{NOTES_DIR}` resolution rule, the Git-ignore check and the engine discovery exclusion; research notes stay outside all three tracked corpora.
- **New directory key in `.mstarc`** → add it to the resolution description and to `skills/mstar-conventions/SKILL.md`.
- **Change to a resolution chain or probe order** → update the affected chain here and in [store-authority.md](store-authority.md) when the harness root itself moves.
- **Change to discovery metadata, root kinds, or detail refusals** → update “Document discovery” here and the `kernel/documents.ts` contract in the same change.
- **Change to the one-scan rule, the `documentToken`, or the retry** → update “Document discovery” here and `withStoreRead` in `packages/engine/src/application/store-read.ts` in the same change.
- **Change to the Git pin shape or verification states** → update “Plan and workflow input pins” here and the frozen-input description in [store-authority.md](store-authority.md).
- **Change to the ADR bucket set or record contract** → update this table, `mstar-doc-corpus/references/adr.md` (the contract), `docs/adr/README.md` (this repository's tree and gate) and the seeded consumer copy `ADR_README` in `packages/engine/src/kernel/path.ts` together.
- **Change to the version-pin rule, its exemption classes or the migration baseline** → update `mstar-doc-corpus/SKILL.md` and its `references/specs.md` / `references/adr.md`, the rule-profile table in `mstar-use-cli/references/checks-and-lints.md`, and the consumer contract in `docs/reusable-lint-workflow.md` together. `lint.specs.version-pin`, `lint.adr.version-pin` and `lint.markdown.version-pin` run inside the existing specs/ADR/markdown walks (`lintSpecsDoc`, `checkAdrRecord`, the `--type markdown` arm); `archived-adr` and `observed-environment` are the only exemption classes, and `scripts/version-pin-baseline.json` is the explicit legacy set, reported as `version-pin-migration` and never as a silent pass. Non-claim contexts are deliberate exceptions: a `§`/clause reference, a standard's own designation (`WCAG`, `RFC`, `ISO`), a manually numbered heading's leading number, and a document's own `version` field. Baseline rows are matched by repository-relative file, claim **text** and category — never by line, so a moved sentence keeps its migration status while an edited claim becomes new; a document repeating an already-recorded claim text of its own therefore passes, which is the named cost of not keying on line numbers. A row that no longer matches any claim in a document the current target reads is **stale** and fails (`lint.version-pin-baseline-stale`), which is what stops a migrated-then-reintroduced claim from riding the set; rows for files outside the target are not judged, so each per-tree invocation passes on its own. `.github/workflows/ci.yml` gates exactly five targets with the workspace CLI on every PR: `--type adr`, `--type specs`, and `--type markdown` over `docs/`, `skills/` and `packages/` — so no Rust or product build is added. Root-level Markdown files (`README.md`, `INSTALL.md`, `AGENTS.md`, `DESIGN.md`, `CONCEPTS.md`, `ATTRIBUTION.md`, `assets/`, `scripts/`, `.agents/`, `.qoder-plugin/`) are **not** gated: the markdown arm takes one directory target, so their baseline rows are a documented audit snapshot rather than a gate.
- **Change to the seeded retrieval skill's path, body, or taught fallback chains** → update “The seeded read-side retrieval skill” here, the seed in `packages/engine/src/application/scaffold.ts`, its tests, and the Discoverability step of `skills/mstar-knowledge` together.

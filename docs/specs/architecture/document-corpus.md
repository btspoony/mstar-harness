# Architecture: document corpora and boundaries

## Scope

This page describes the tracked document corpora the harness maintains, what each one owns, how their directories resolve, and how documents are discovered. Path symbols (`{HARNESS_DIR}`, `{SPECS_DIR}`, `{KNOWLEDGE_DIR}`, `{ADR_DIR}`, `{DECISIONS_DIR}`, `{ITERATION_DIR}`, `{PLAN_DIR}`, `{RUNS_DIR}`, `{REVIEW_DIR}`, `{NOTES_DIR}`) are resolved by `packages/engine/src/kernel/path.ts` and summarized in `skills/mstar-conventions/SKILL.md`. File-native run state is described in [store-authority.md](store-authority.md); work items and repository milestones in [collaboration-authority.md](collaboration-authority.md).

## Current state

### Authority model: four lanes

Four lanes hold authority — Git documents, collaboration work items, the short-term planboard queue and file-native run state — and any cache or projection over them is derived. Each lane owns only the facts in its row:

| Time horizon | Authority | Owns |
| --- | --- | --- |
| Long term | Git | Knowledge, specs, ADRs, decisions, source and their reviewable history |
| Long term | Collaboration store, or the bound provider under `remote` | Issues and repository milestones |
| Short term | `{HARNESS_DIR}/planboard.md` | Issue pointers, ordering reasons and `review_after`; no status authority |
| Run only | File-native run ledgers under `{RUNS_DIR}` and verification evidence under `{HARNESS_DIR}/evidence/` | Track ownership claims, landing proof, archive records, verification manifests and Steering Memos |
| Derived | Any cache or projection | Rebuildable read acceleration; never authority |

Routing between the tracked corpora: methodology → knowledge; "how it works today" → specs; "we chose X over Y and why" → an ADR; "which rule governs future choices" → decisions. A spec may link an ADR for the rationale behind a stated behavior; it does not restate it, and a decisions page never restates another layer's body.

### The four-question filing tree

When a settled conclusion needs a durable home, ask in order: (1) does it describe what the system does now → `{SPECS_DIR}`; (2) does it record why X was chosen over Y and what it cost → `{ADR_DIR}`; (3) is it reusable craft, a pitfall or a how-to → `{KNOWLEDGE_DIR}`; (4) is it a normative tie-breaker, subsystem goal or guardrail, autonomy rule or boundary ruling for future choices → `{DECISIONS_DIR}`. A specific active precedent refines a generic principle, so apply the precedent's boundary rather than guessing from generic wording.

`mstar skill-draft promote <draft> --to <precedent|knowledge|workflow-skill>` routes a promoted draft to the matching layer: `precedent` writes `{DECISIONS_DIR}/precedents/yyyy-mm-dd-<slug>.md`, `knowledge` writes `{KNOWLEDGE_DIR}/<category>/<slug>.md`, and `workflow-skill` writes `.agents/skills/<slug>/SKILL.md` only for an explicit multi-step workflow; `--target <dir>` stays explicit, and omitting both refuses `skill-draft.destination-required`.

### The four tracked corpora

| Corpus | Default (this repo) | Owns | Never holds |
| --- | --- | --- | --- |
| Knowledge `{KNOWLEDGE_DIR}` | `docs/knowledge/` (via `.mstarc`) | Reusable agent engineering experience and methodology: patterns, lessons, implementation SSOT crystallized at iteration-close | Current-state descriptions of the system |
| Specs `{SPECS_DIR}` | `docs/specs/` (via `.mstarc`) | Accurate description of the present state: architecture, contracts, current paths/commands; updated in place | Experience writeups, decision rationale, per-iteration drafts |
| ADR `{ADR_DIR}` | `docs/adr/` (via `.mstarc`) | Decision records among real alternatives: `proposed/`, `implemented/`, `rejected/`, `archived/` buckets; contract in `mstar-doc-corpus/references/adr.md`, this repo's tree and gate in `docs/adr/README.md` | Behavior descriptions without a decision |
| Decisions `{DECISIONS_DIR}` | `docs/decisions/` (via `.mstarc`) | Normative future tie-breakers (`principles.md`), subsystem goals (`goals.md`), `L0`/`L1` autonomy (`autonomy.md`), and incremental boundary precedents (`precedents/YYYY-MM-DD-<slug>.md`); contract in `mstar-doc-corpus/references/decisions.md` | Current-state description, plan text, one-off decision rationale |

The "Default" column shows this repository's declarations. With no `.mstarc`, each of the four resolves to `.agents/knowledge/`, `.agents/specs/`, `.agents/adr/`, `.agents/decisions/` as its **preferred** default — never to a corpus inside the harness root. "Preferred" is exact: a non-empty `docs/specs/` or repo-root `specs/` still wins for `{SPECS_DIR}`, a non-empty `docs/adr/` still wins for `{ADR_DIR}`, and a non-empty `docs/decisions/` still wins for `{DECISIONS_DIR}`, so an undeclared repository that already keeps a corpus where it is keeps resolving there; knowledge has no such secondary rung, so it lands in `.agents/knowledge/`.

### Process-local artifacts (not tracked)

The remaining harness directories are process artifacts, gitignored, with no database state authority:

- `{PLAN_DIR}` (`{HARNESS_DIR}/plans/`, or `.mstarc` `plan_dir`) — authored plan Markdown loaded by `mstar verify --plan`; not state authority.
- `{ITERATION_DIR}` (`{HARNESS_DIR}/iterations/`, or `.mstarc` `iteration_dir`) — per-iteration packages and review packets; promoted at iteration-close.
- `{RUNS_DIR}` (`{HARNESS_DIR}/runs/`, or `.mstarc` `runs_dir`) — file-native run directories `runs/<run-id>/{ledger.json,ledger.md,merge.lock}` plus host-local run state (for example dsh `agent-flow.jsonl`).
- `{HARNESS_DIR}/evidence/` — verification evidence per run (`evidence/<run-id>/` or `<run-id>/<plan-id>/`: `manifest.json`, packets, captures, Steering Memos, `visual-compare/index.html`) and host-local state such as `dsh-state.json`.
- `{REVIEW_DIR}` (`{HARNESS_DIR}/reviews/`, or `.mstarc` `review_dir`) — review run trees for codebase audits and PR/branch/diff reviews.
- `{NOTES_DIR}` (default `{HARNESS_DIR}/notes/`, overridden by `.mstarc` `notes_dir`) — Git-ignored local dated notes at `YYYY-MM-DD/<slug>.md`, including research, surveys, handoff notes and review packets. Create-only files with no database table, frontmatter schema or engine gate. `mstar harness paths --check` proves only that the resolved directory is Git-ignored.
- `{HARNESS_DIR}/planboard.md` — the short-term single-entry scratchpad managed by `mstar planboard` (see [store-authority.md](store-authority.md)).
- `{HARNESS_DIR}/collaboration-binding.json` and `collaboration-selector-observation.json` — checkout-local binding and selector evidence for the user-level collaboration lane (see [collaboration-authority.md](collaboration-authority.md)).

### Path resolution chains

Resolved by `trackedDirCandidates` and the corpus resolvers. A `.mstarc` directory key is the only path tried (resolved against the config file's directory; it skips the chain and the empty-dir rule). Otherwise each chain stops at the first directory that exists and holds files; an empty directory counts as absent. When every candidate is absent or empty, the resolver creates `<repo-root>/.agents/<kind>/` unless the caller passes `create: false`. `resolveSpecsDir` also creates a declared `specs_dir` when `create` is not false; `resolveKnowledgeDir`, `resolveAdrDir` and `resolveDecisionsDir` return a declaration without creating it (`resolveTrackedDirFact`).

- `{SPECS_DIR}` (`resolveSpecsDir`): `.mstarc` `specs_dir` (authoritative, skips the chain) → `<repo-root>/.agents/specs/` → `docs/specs/` → repo-root `specs/`, then create `<repo-root>/.agents/specs/`.
- `{KNOWLEDGE_DIR}` (`resolveKnowledgeDir`): `.mstarc` `knowledge_dir` → `<repo-root>/.agents/knowledge/`, then create that directory.
- `{ADR_DIR}` (`resolveAdrDir`): `.mstarc` `adr_dir` → `<repo-root>/.agents/adr/` → `docs/adr/`, then create `<repo-root>/.agents/adr/`.
- `{DECISIONS_DIR}` (`resolveDecisionsDir`): `.mstarc` `decisions_dir` (authoritative, skips the chain) → `<repo-root>/.agents/decisions/` → `docs/decisions/`, then create `<repo-root>/.agents/decisions/`.
- `{NOTES_DIR}` (`resolveNotesDir`): `.mstarc` `notes_dir`, else `{HARNESS_DIR}/notes/`; resolution does not create it. `mstar harness init` creates the resolved directory. `mstar harness paths --check` refuses a notes directory that is not Git-ignored and names the `.gitignore`/`notes_dir` recovery.
- `{RUNS_DIR}` (`resolveRunsDir`), `{PLAN_DIR}` (`resolvePlanDir`), `{ITERATION_DIR}` (`resolveIterationDir`), `{REVIEW_DIR}` (`resolveReviewDir`): `.mstarc` `[config]` overrides (`runs_dir`, `plan_dir`, `iteration_dir`, `review_dir`) else the defaults above under `{HARNESS_DIR}`.
- `{HARNESS_DIR}` itself: fixed `<git main worktree>/.mstar/`; `harness_dir` and `MSTAR_HARNESS_DIR` are retired and ignored, and the legacy `.agents/` / `plans/` candidates are never probed — a checkout without `.mstar` resolves no harness root rather than an error.

Without a `.mstarc`, all four corpora therefore prefer `.agents/<kind>/`, outside the harness root: the tracked corpus survives a fully gitignored `.mstar/`. `<repo-root>` in those chains is the checkout the `.agents/` default belongs to: callers that know it pass `opts.repoRoot` (the CLI uses the start directory's Git top level, the scaffold uses its scaffold root, document discovery uses its caller's checkout); only when it is unknown does the harness directory's parent stand in. This repository's `.mstarc` declares all four keys — `specs_dir=docs/specs`, `knowledge_dir=docs/knowledge`, `adr_dir=docs/adr`, `decisions_dir=docs/decisions` — so each resolution takes the declared value and skips its chain. `mstar harness paths` prints the resolved paths and their sources.

### Git tracking policy

Principle: process stays local; results are shared. Under the default layout, tracked results are `.agents/AGENTS.md`, `{KNOWLEDGE_DIR}/**`, `{SPECS_DIR}/**`, `{ADR_DIR}/**`, and `{DECISIONS_DIR}/**` — the first lives in `.agents/` and the last four default to `.agents/<kind>/`, all outside `{HARNESS_DIR}`; everything under `{HARNESS_DIR}` (plans, iterations, runs, evidence, notes, reviews, planboard, binding files) is gitignored. Cross-clone handoff is therefore knowledge + specs + ADR + decisions + AGENTS layering or the collaboration records; a finding that must cross clones is promoted into a tracked corpus or captured as a collaboration issue. In this repository the corpora resolve outside `{HARNESS_DIR}` (to `docs/`), so they follow normal branch tracking directly.

### Document discovery

Documents are read directly from Git-tracked roots. There is no registration step: adding, editing, moving or deleting a document changes discovery results immediately.

`listDocuments` and `getDocument` in `packages/engine/src/kernel/documents.ts` walk the resolved knowledge, specs, ADR, plan and iteration roots without opening a database. The decisions corpus is validated by `mstar lint --type decisions` and `mstar audit health` rather than by `listDocuments`; it has no discovery root kind. A document's identity is its `rootKind` plus its repository-relative POSIX `path` (absolute only when no repository owns the root). A summary carries the working-tree `sha256`, the title (frontmatter `title`, else the first H1 outside a fence, else the file name), optional `description`, a derived `documentKind` (frontmatter `document_kind` when valid, else the root's kind, `compass` for `delivery-compass.md`, `other` for ADR and other iteration documents), and an optional frontmatter `lifecycle` (`active` / `archived` / `superseded`).

Discovery reads working-tree bytes, so uncommitted edits are visible. `commit` is HEAD only while the file is tracked at HEAD and clean; it is `null` for dirty, untracked, process-root and non-Git files. Ordering is fixed by root (knowledge, specs, adr, plans, iterations) and then by byte order of `path`. `README.md`, `INSTALL.md` and `index.md` are navigation, not documents. Symlinks are never followed: listings skip them and a detail read refuses `document.symlink-refused`; paths outside the requested root refuse `document.path-refused`.

One scan serves one read. A read that declares it needs documents (`withStoreRead` in `packages/engine/src/application/collaboration-read.ts`) scans the roots the document-backed views consume before the view runs and again after it, and answers only when both scans agree; a query that declares no document need scans nothing. The agreed set is published on the read envelope as `documentToken`, a digest over each surviving document's root kind, path and `sha256` plus one `unreadable\0rootKind\0path\0code` fingerprint per document discovery isolated, so the payload states which set its rows were read from. A set that moved under the view is retried once; a set still moving after that retry refuses `store.read-unstable` instead of joining rows and documents from two scans.

### The seeded read-side retrieval skill

Scaffolding writes a project-level retrieval skill at `.agents/skills/corpus-discovery/SKILL.md` under the repository's main worktree root, so a repository carries instructions for finding its own corpora even when no Morning Star CLI, store or plugin is installed. `seedCorpusDiscoverySkill` in `packages/engine/src/application/scaffold.ts` creates the directory and writes the body through `writeIfAbsent` by default: an existing file — edited or not — is preserved, and the seed lives beside the corpora but outside `{HARNESS_DIR}`. `mstar harness init --refresh-skills` (`refreshSkills: true`) explicitly overwrites the built-in template.

The body is static text embedded in that module (`CORPUS_DISCOVERY_SKILL`), bounded by tests at 40–60 lines and under 2.5 KB. Because it is static, moving a corpus root does not rewrite it; it instead teaches the reader to take `.mstarc` `[config]` keys first and otherwise follow the undeclared chains in "Path resolution chains". That makes it a reader contract over those chains, and `packages/engine/test/path.test.ts` holds it there: the seed must name every declared key, every undeclared candidate the resolvers try, and the `CONCEPTS.md` location.

The boundary is retrieval only. The skill locates, reads and cites documents; it never creates, edits, validates or registers one, and it must not carry a second authoring contract — the frontmatter schema, body skeletons, ADR record contract and validators stay in `mstar-doc-corpus` (`references/schema.yaml`, `assets/knowledge-skeleton.md`, `references/adr.md`). A seeded file is a way to find the corpora, never an authoring source. The directory it lives in is not a corpus either: `.agents/skills/` is absent from the discovery roots, so the skill is never listed as a document and never becomes a corpus root.

Host support is stated only as strongly as the evidence: Codex project `.agents/skills` overlay loading is observed in this repository's recorded cohort evidence (`docs/specs/tooling/model-cohort-evidence.md`), Antigravity's project `.agents/skills` support is installer-only (`mstar-harness init --target agy`, per `skills/mstar-host/references/hosts/agy.md`), `omp` natively discovers `<cwd>/.agents/skills/*/SKILL.md` through its `agents` provider (isolated test: `packages/omp/test/workspace-skills.test.ts`), `dsh` exposes project `.agents/skills` through a separate `mstar-workspace` provider while keeping the `mstar` provider isolated at `includeDefaultRoots: false` (isolated test: `packages/dsh/tests/workspace-skills.spec.ts`), and `opencode-v2` loads project `.agents/skills/*/SKILL.md` in `registerAssets()` without colliding with bundled skills or following symlinks (isolated test: `packages/opencode-v2/src/entry.test.ts`). Unmanaged hosts (Claude Code, Cursor) remain unverified for automatic `.agents/skills` mounting and rely on the root `AGENTS.md` `<!-- mstar:repo-skills:start/end -->` index block (`mstar harness sync-agents --apply`, distinct from `.agents/AGENTS.md` harness-layer notes). The seed is therefore a portable Git/file convention readable in any checkout.

This repository commits the seed it generates, `.agents/skills/corpus-discovery/SKILL.md`, as an ordinary Git file outside `{HARNESS_DIR}`: the read-side contract travels with the checkout, and because `writeIfAbsent` preserves existing files by default, that committed copy is author-owned and survives ordinary re-scaffolding unless `--refresh-skills` is passed.

### The fixed static decision router

`.agents/skills/project-decision/SKILL.md` is the fixed read-side router for `{DECISIONS_DIR}`: zero CLI, never embeds mutable rules, and is never edited when rules grow. `seedProjectDecisionSkill` and `renderProjectDecisionSkill` in `packages/engine/src/application/scaffold.ts` write the static body (`mstar harness init --decisions` or `scaffoldHarness({ decisions: true })`); like the corpus-discovery seed it uses `writeIfAbsent` by default, so an existing file is preserved unless `--refresh-skills` (`refreshSkills: true`) passes `force: true` and overwrites the built-in template. The body resolves `{DECISIONS_DIR}` (`.mstarc` `decisions_dir` → `.agents/decisions/` → `docs/decisions/`), requires reading `principles.md`, `goals.md` and `autonomy.md` in order before choosing options, checks active `precedents/` matching the decision, and requires exact file-and-rule citations. `mstar lint --type repo-skills` treats `corpus-discovery` and `project-decision` as static built-in skills exempt from `sync_commit` while keeping structure, budget, link and AGENTS-index checks; `mstar audit health` advises `decisions.router-missing` when the router file is absent.

### Conditionally seeded project skills

Two further `.agents/skills/` seeds are written only when their condition or command requests them, under the checkout's main worktree root outside `{HARNESS_DIR}`:

- `.agents/skills/design-system/SKILL.md` — `seedDesignSystemSkill` / `renderDesignSystemSkill` in `packages/engine/src/application/scaffold.ts`. `scaffoldHarness` seeds it only when `hasDesignSystemSurface(repoRoot)` finds `DESIGN.md` or a `design-system/` surface (passing `force: refreshSkills`); `mstar design-md init-skill [--force]` (`packages/commands/src/families/design-md.ts`) is the explicit CLI entry, using `seedDesignSystemSkill` and refreshing an existing root `AGENTS.md` `mstar:repo-skills` marker block when present. The read-only template carries `sync_commit` and `covered_paths` (`DESIGN.md`, `design-system/**`) frontmatter and never requires a plugin or CLI at read time.
- `.agents/skills/verify-<app>/SKILL.md` — seeded by `mstar verify bootstrap [--project-dir <abs>] [--app <name>] [--force]` together with `features/README.md` (`packages/commands/src/families/verify.ts`). The generated `SKILL.md` frontmatter carries `kind: "verify"`, `sync_commit`, and starter `covered_paths`; existing files are preserved unless `--force` is passed, `<app>` defaults to the project directory basename when omitted, and an existing root `AGENTS.md` `mstar:repo-skills` marker block is refreshed. `mstar verify doctor` checks `.agents/skills/verify-<app>/` structure, `sync_commit` drift and hermetic-isolation cues read-only, matches declared `covered_paths` as glob and brace-glob patterns, and reports the `covered-paths` / `covered-paths-missing` checks. Like the other `.agents/skills/` seeds, these directories are outside document discovery roots and are never listed as corpus documents.

### README files are navigation

README files in any corpus (including this one) are prose navigation only — no table in them is a registry, and no document owes a README row.

## Invariants

- **Git is the only document authority.** Document bodies and their derivable metadata (path, title, kind, content hash) come from tracked files; no store row copies them.
- **No document registry.** Discovery is a direct scan of the configured roots; there is no registration step, no catalog row, and no README row obligation.
- **Disjoint ownership.** Methodology lives in knowledge, current state in specs, one-off decision rationale in an ADR, normative future rules in decisions, and work-item state in collaboration. A page never assumes another layer's job.
- **Fixed static router.** The decision router skill retrieves `{DECISIONS_DIR}` and never embeds mutable rules; growing rules land in `{DECISIONS_DIR}/precedents/` or the core files, not in `.agents/skills/`.
- **Latest-only specs.** A spec describes the present; no version suffix, date prefix, or history directory is created for it.
- **One version authority.** Governed prose names the manifest that owns a version (`package.json#engines`, `bun.lock`, `Cargo.toml#rust-version`) instead of copying the value; the version-pin rule rejects a copy on all three surfaces, and only archived ADR history and an explicitly marked observed-environment record are exempt.
- **Process local, results shared.** Tracked corpora and collaboration records are the cross-clone handoff; runs, evidence, plans, iterations and review trees stay local.
- **Declared config wins.** A `.mstarc` directory key is authoritative and skips the candidate chain for that corpus.
- **Run state is disposable after promotion.** Run ledgers and evidence are authoritative only while the work is active; their durable results are promoted into Git or collaboration before the run is archived, so the harness root never becomes long-term memory.
- **The planboard is a pointer queue.** It names collaboration issue identities and ordering evidence only; it holds no document or issue state.
- **The seeded skill retrieves, never authors.** It reads the corpora through the documented chains and is never an authoring contract, a document, or a corpus root.
- **Host loading is evidence-bound.** The seed is a portable Git/file convention; no host is described as mounting it without direct repository or official evidence.

## Where it lives

- Resolvers: `resolveSpecsDir`, `resolveKnowledgeDir`, `resolveAdrDir`, `resolveDecisionsDir`, `resolveNotesDir`, `resolvePlanDir`, `resolveIterationDir`, `resolveRunsDir`, `resolveReviewDir`, and `resolveHarnessDir` in `packages/engine/src/kernel/path.ts`; path symbols are summarized in `skills/mstar-conventions/SKILL.md`.
- Declared overrides: `.mstarc` `[config]` (`specs_dir`, `knowledge_dir`, `adr_dir`, `decisions_dir`, plus `plan_dir`, `sdd_dir`, `iteration_dir`, `runs_dir`, `notes_dir`, `review_dir`, and `design_system_check`); `harness_dir` is parsed and ignored. `sdd_dir` sets the SDD base directory (`sddBaseDir`, default `{HARNESS_DIR}/sdd`); `design_system_check` is parsed into `config.designSystemCheck` and surfaced as `configuredCheck` in `mstar lint --type design-md` output (`packages/commands/src/families/validation.impl.ts`).
- Git reality check: `mstar harness paths --check`; the harness root is gitignored in this repository's `.gitignore`.
- Document discovery: `listDocuments` / `getDocument` in `packages/engine/src/kernel/documents.ts`.
- Seeded retrieval skill: `seedCorpusDiscoverySkill` and `CORPUS_DISCOVERY_SKILL` in `packages/engine/src/application/scaffold.ts`; its bounds, chain parity, rerun preservation and discovery exclusion are asserted in `packages/engine/test/path.test.ts`.
- Repo-skills lint and root `AGENTS.md` index sync: `lintRepoSkills` (`mstar lint --type repo-skills`) in `packages/engine/src/domains/lint/repo-skills.ts` and `syncAgentsRepoSkillsIndex` (`mstar harness sync-agents [--project-dir <abs>] [--apply]`) in `packages/engine/src/application/scaffold.ts`.
- Decisions corpus and fixed router: `resolveDecisionsDir` in `packages/engine/src/kernel/path.ts`; `lintDecisionsCorpus` (`mstar lint --type decisions`) in `packages/engine/src/domains/lint/decisions.ts`; `checkCompassHealth` (`mstar audit health`) in `packages/engine/src/domains/run/compass-health.ts`; `renderProjectDecisionSkill` / `seedProjectDecisionSkill` / `seedDecisionsCorpus` in `packages/engine/src/application/scaffold.ts`; `skill-draft promote --to` in `packages/engine/src/domains/skill-draft/promote.ts`; this repository's corpus is `docs/decisions/` (declared by `.mstarc` `decisions_dir=docs/decisions`).
- Run ledgers and evidence: `{RUNS_DIR}/<run-id>/` and `{HARNESS_DIR}/evidence/` (see [store-authority.md](store-authority.md)).
- Work items, repository milestones and the optional GitHub/Linear provider binding: the collaboration lane (see [collaboration-authority.md](collaboration-authority.md)).
- ADR contract: `mstar-doc-corpus/references/adr.md`; this repository's tree and gate: `docs/adr/README.md`, with records filed under `docs/adr/{bucket}/{class}/`.

## Change obligations

- **New, moved, or retired corpus** → update the corpora table, both resolution lists it belongs to, the `.mstarc` pin statement, the tracking policy, and the discovery root list in the same PR.
- **A change to local dated notes** → update the process-artifact boundary, the `{NOTES_DIR}` resolution rule, the Git-ignore check and the engine discovery exclusion; research notes stay outside all four tracked corpora.
- **New directory key in `.mstarc`** → add it to the resolution description and to `skills/mstar-conventions/SKILL.md`.
- **Change to a resolution chain or probe order** → update the affected chain here and in `skills/mstar-conventions/references/path-resolution.md`.
- **Change to discovery metadata, root kinds, or detail refusals** → update "Document discovery" here and the `kernel/documents.ts` contract in the same change.
- **Change to the one-scan rule or the `documentToken`** → update "Document discovery" here and `withStoreRead` in `packages/engine/src/application/collaboration-read.ts` in the same change.
- **Change to the ADR bucket set or record contract** → update this table, `mstar-doc-corpus/references/adr.md` (the contract), `docs/adr/README.md` (this repository's tree and gate) and the seeded consumer copy `ADR_README` in `packages/engine/src/kernel/path.ts` together.
- **Change to the version-pin rule, its exemption classes or the migration baseline** → update `mstar-doc-corpus/SKILL.md` and its `references/specs.md` / `references/adr.md`, the rule-profile table in `mstar-use-cli/references/checks-and-lints.md`, and the consumer contract in `docs/reusable-lint-workflow.md` together. `lint.specs.version-pin`, `lint.adr.version-pin` and `lint.markdown.version-pin` run inside the existing specs/ADR/markdown walks (`lintSpecsDoc`, `checkAdrRecord`, the `--type markdown` arm); `archived-adr` and `observed-environment` are the only exemption classes, and `scripts/version-pin-baseline.json` is the explicit legacy set, reported as `version-pin-migration` and never as a silent pass.
- **Change to the decisions corpus, its filing tree or the fixed router** → update `{DECISIONS_DIR}` layout and resolution here, `mstar-doc-corpus/references/decisions.md`, `skills/mstar-conventions` path resolution and `docs/decisions/` in the same change.
- **Change to `skill-draft promote` destinations** → update the filing tree here, `mstar-doc-corpus/references/decisions.md`, `mstar-use-cli/references/checks-and-lints.md` and `docs/runtime-reference.md` together.
- **Change to the seeded retrieval skill's path, body, or taught fallback chains** → update "The seeded read-side retrieval skill", the seed in `packages/engine/src/application/scaffold.ts`, its tests, and the Discoverability step of `skills/mstar-knowledge` together.

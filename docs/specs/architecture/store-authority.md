# Architecture: execution state authority

## Scope

This page describes the execution half of durable harness state: where `{HARNESS_DIR}/store.db` lives, how that location resolves, what each table domain owns, how execution state is modeled, and how the store refuses work it cannot do safely. Execution state is a disposable working set: it is authoritative while work is active, but it is not long-term product memory. Tracked documents belong to Git ([document-corpus.md](document-corpus.md)); issues, milestones and project identity belong to the collaboration authority ([collaboration-authority.md](collaboration-authority.md)), which under `remote` delegates to the bound provider and keeps only an observation cache and outbox locally.

## Current state

### Location and resolution

`{HARNESS_DIR}/store.db` is the control checkout's SQLite database for execution state, projections, host state, store meta, and the cross-domain bookkeeping beside them. The harness root is fixed: `packages/engine/src/path.ts` (`resolveHarnessDir`) derives `<git main worktree root>/.mstar/` from Git and nothing else. `harness_dir` and `MSTAR_HARNESS_DIR` are retired and ignored; the legacy `.agents/`, `.plans/` and `plans/` candidates are never probed, and a checkout without `.mstar` resolves no harness root rather than an error. `.mstarc` supplies subdirectory keys and corpus layout only; it cannot move the root. `mstar path resolve` prints the resolved values.

Schema creation is owned by `packages/engine/src/store-db.ts`; `store.ts`, `store-read.ts`, and `store-migrate.ts` layer the read and migration surfaces on it. A fresh store is created at the single version-1 `execution-base` schema, which carries the current non-catalog tables directly. The historical migration ladder and its normalization/settlement machinery no longer exist: an execution database recorded at an earlier generation, or at a version newer than this build, refuses `store.schema-unsupported` and is left byte-identical. Old execution state is discarded rather than upgraded.

### Table domains

- **Execution authority** (`EXECUTION_TABLE_NAMES`): `execution_meta`, `execution_workflows`, `execution_registry`, `execution_plans`, `execution_sessions`, `execution_integration_leases`, `execution_inputs`, `execution_operations`, `execution_migrations`. These are the only execution authority; ACTIVE execution reads never fall back to leftover root/snapshot/session files.
- **Frozen inputs**: `execution_inputs.input_pin_json` stores a `GitInputPin` — a commit plus the repository-relative path and blob SHA-256 of every frozen input. No catalog table, catalog counter, catalog pin or catalog binding exists in a fresh store.
- **Legacy-input retirement ledger**: `legacy_input_retirement` (`from_path` primary key, `kind`, `to_path`, `sha256`, `state` `pending`|`moved`, `cause`, `moved_at`) records each blocking legacy input `store init --discard-legacy` moves under `<harness>/retired-legacy/<epoch>/`; a `pending` row is resumable work and a `moved` row is the audit record.
- **Cross-domain bookkeeping**: `execution_collaboration_intents` (the `prepared` / `declined` / `confirmed` reservations of the composites that write issues — `residual-add`, `residual-close` and the per-phase `issue-move` ones; `kind` is closed by a CHECK), `execution_collaboration_intents_legacy` (the archive v24 makes of every terminal registration or minimal-import composite an earlier release wrote; read by the execution export, written by nothing) and `collaboration_cutover` (the single-row fence ledger recording manifest identity, the exact source generation, the target stamp and the retained pre-fence image). Collaboration-owned tables — `issues`, `occurrences`, `issue_transitions`, `relations`, `provenance`, `issue_project_moves`, `project_bindings`, milestones, mirror ledgers and the project table — do not live in this file.
- **Projections**: `projection_meta`, `projection_sources`, `projection_workflows`, `projection_plans`, `projection_compasses`, `projection_leases` — read-side projections (e.g. dashboard views) rebuilt from sources; projections never reset runtime state. `projection_roadmaps` is migration history only; no projection table carries collaboration content.
- **dsh host state**: `dsh_session_bindings`, `dsh_accepted_identities`, `dsh_ledger_events`, `dsh_scan_bounds`, `dsh_status_emissions`.
- **Store meta**: `store_meta`, `store_operations`, `migration_receipts`. Mirror run leases and cursors (`sync_runs`, `sync_cursor`) belong to the collaboration authority, not this file.

### Execution lifecycle model

A registered workflow is one row in `execution_workflows` with its phase/status, branch anchors (`branch.base` / `branch.target` / `branch.integration`), delivery kind, and completion state. Plans are rows in `execution_plans` (state, progress, task list, QC/PM Acceptance, done timestamps, source branch/worktree, revision counter) keyed to their workflow. `execution_sessions` tracks the active coordinator binding per workflow (one active coordinator row enforced by a partial unique index). Registered inputs — e.g. a plan's frozen `primary_spec` / `spec_refs` / iteration compass references — live in `execution_inputs`; their documents are pinned as a `GitInputPin`, not as a catalog revision. Integration is serialized by `execution_integration_leases`; the append-only operation record is `execution_operations`. Registration writes the workflow or iteration row, its plan rows, the selected inputs and the receipt in one ACTIVE execution-store transaction; it writes no document registry.

### Bootstrap and pre-activation state

Bootstrap is `mstar harness scaffold` (authored directories; no store) followed by `mstar store init` (creates and activates the execution store at the single current schema). A reviewed migration may leave a **staged** collaboration store; `store activate` is the separate publication step, and no deferred catalog delta exists to apply. `store upgrade --operator <name>` imports recognized file-era workflow state into a fresh execution store; it does not advance an older execution schema and moves no catalog. `store init --discard-legacy` retires inputs that would block initialization through the `legacy_input_retirement` ledger. Both `store init` and `store upgrade` establish the repository's collaboration authority before the execution half reports anything ([collaboration-authority.md](collaboration-authority.md)).

### Read/write refusal surface

The store refuses rather than guessing; its stable codes are declared in `packages/engine/src/execution-store.ts` and `packages/engine/src/host-state-store.ts`:

- `store.not-initialized` — no execution store exists where one is required; execution queries refuse instead of answering an empty result.
- `store.not-active` — a staged or not-yet-activated execution store: ordinary mutations and authority-shaped reads refuse.
- `store.schema-unsupported` — the database records an earlier execution generation or a version newer than this build; the read or write refuses before admitting a handle, and the file is left untouched. Recovery is a fresh `mstar store init`, not an upgrade.
- `store.schema-drift` — a store at the current base version is missing a required execution table.
- `store.corrupt` — the file or a required row is unreadable or inconsistent for its recorded shape.
- `collaboration.cutover-required` — this checkout still owns a combined source that holds collaboration rows, so neither runtime collaboration traffic nor the store bootstrap verbs proceed; hand that authority on with `mstar store collaboration plan`, then `apply`, then `activate` (see [collaboration-authority.md](collaboration-authority.md)). The collaboration lane's own codes (`not-initialized`, `not-active`, `unreadable`, `stale-binding`, `cutover-*`, `operation-partial`, `observation-*`, `backup-incomplete`) are declared in `collaboration-store.ts` and `collaboration-cutover.ts` and described there.
- `store.direct-write-refused` — a host write gate vetoed a direct write to the store (or its `-wal`/`-shm` sidecars). Every host imports the single-sourced path glue in `packages/engine/src/host-gate-paths.ts`: the landed-path resolver (chained realpath, case-folded, ancestor-walked) classifies a write target as store / retired project register (`project.register.retired`) / legacy fall-through before any document judgment; the same glue protects any path carrying the reserved `collaboration.db` basename. Enforcing hosts (`dsh`, `omp`, the ZCode hook, and `opencode-v2`) veto in both enforcement modes; the OpenCode v1 `tool.execute.before` surface is warn-only by documented contract. A symlink chain that cannot resolve refuses as `write.symlink-resolution-required`.
- `store.upgrade-composite-open` — `store upgrade` found an `execution-register` or `execution-import` reservation an earlier release left `prepared`; it names every row in `details.open_composites` and refuses before either file moves. Recovery: release each with `mstar store composite-abandon --harness <abs> --operation <id> --operator <name> --reason <text>`, then retry.
- `store.upgrade-state-changed` — with reason `discard-legacy-not-applicable`, `store init --discard-legacy` refused in a state other than a missing store beside an ACTIVE collaboration lane whose recorded activation describes the live generation, before anything is created or moved.
- `execution.composite-not-found`, `execution.composite-not-abandonable` — `store composite-abandon` addressed an absent row, or a `confirmed` one whose workflow closes through its own lifecycle (the persisted receipt is in `details`). A releasable row answers a `declined` receipt; the refusal `collaboration.operation-partial` it can raise while a provider effect is unsettled is described in [collaboration-authority.md](collaboration-authority.md).

## Invariants

- **One execution store per workspace, on the control checkout.** No feature worktree resolves, creates, or writes its own store; a linked worktree is never a second process SSOT.
- **Three authorities, one owner each.** Git owns documents; collaboration (or the bound provider under `remote`) owns issues, milestones and project identity; the execution store owns only the active working set. No authority serves another's facts, and no document metadata is copied into the store.
- **ACTIVE means the store only.** Once a store is active, execution authority reads come from the `execution_*` tables; no root file, snapshot, or session envelope becomes a live fallback.
- **Refusal over guessing.** A missing, inactive, unreachable, or unsupported store produces a named refusal code, never an empty result or a silent write.
- **File-era state is a read-only migration input.** `status.json`, workflow snapshots, and session envelopes are not a writable execution route.
- **Staged is not active.** An applied but unactivated store refuses ordinary mutations until activation.
- **Schema changes are versioned migrations.** A fresh store carries one version-1 base and `execution_migrations` records it; there is no ad-hoc DDL path and no historical ladder inside this build.
- **Execution is disposable.** Workflows and plans are authoritative only while active. Their durable results are promoted into Git or collaboration before the rows are discarded; no long-term execution history, cross-clone transport, or document registry is retained.

## Where it lives

- Schema and the single base migration: `packages/engine/src/store-db.ts`; read and migration surfaces in `store.ts`, `store-read.ts`, `store-migrate.ts`.
- Root resolution: `resolveHarnessDir` in `packages/engine/src/path.ts`; the root is fixed at `<main worktree>/.mstar`, and `.mstarc` no longer declares it.
- Documents and input pins: `listDocuments` / `getDocument` in `packages/engine/src/documents.ts`; `freezeGitInputs` / `verifyGitInputPin` in `packages/engine/src/git-input-pin.ts`; the value is `execution_inputs.input_pin_json`.
- Collaboration authority: identity, lane, binding, cutover and backup pair in `collaboration-identity.ts`, `collaboration-store.ts`, `collaboration-cutover.ts`, and `store-activation.ts`; current state in [collaboration-authority.md](collaboration-authority.md).
- Refusal codes: declared in `execution-store.ts`, `host-state-store.ts`, and the collaboration lane modules.
- Host write classification: `packages/engine/src/host-gate-paths.ts`, imported by every host gate.
- Lifecycle commands: `mstar harness scaffold`, `mstar store init`, `mstar store upgrade --operator <name>`, `mstar store activate`, `mstar store backup --out <abs-manifest>`, `mstar path resolve`.
- Removed surfaces: the catalog domain modules and the `mstar catalog` command family no longer exist; no catalog table, revision counter, pin, binding or relation is created or read.

## Change obligations

- **A migration that adds, renames, or drops a table** → update the table domains here in the same PR, and [collaboration-authority.md](collaboration-authority.md) when the change touches the collaboration lane's tables, the fence ledger, or the execution-side pins.
- **A new refusal code** → add it to the refusal surface with its trigger and scope; a collaboration-lane code is documented in [collaboration-authority.md](collaboration-authority.md).
- **A change to override precedence or probe order** → update location and resolution; a change that affects corpora also updates [document-corpus.md](document-corpus.md).
- **A change to the frozen-input pin shape or verification states** → update the frozen-input domain here and [document-corpus.md](document-corpus.md).
- **A new execution concept or column group** → describe it in the execution lifecycle model and keep the model consistent with `EXECUTION_TABLE_NAMES`.
- **A change to the execution side of the backup pair or the fence** → update Bootstrap, the table domains, and the cutover description in [collaboration-authority.md](collaboration-authority.md).
- **Reasons behind a schema or authority decision** → an ADR under `docs/adr/`; this page states the resulting behavior only.

# ADR: Retire the execution-state store for file-native runs

Status: implemented — execution state is now file-native under `{RUNS_DIR}` and the collaboration lane stays the only runtime SQLite authority.
Date: 2026-12-29
Supersedes: docs/adr/archived/architecture/2026-09-17-standalone-development-completion.md, docs/adr/archived/process/2026-11-11-acceptance-carrier-rename.md, docs/adr/archived/process/2026-12-21-rc7-light-ceremony-convergence.md (execution-store lifecycle surfaces)

## Problem

The engine carried two runtime databases: a user-level collaboration lane for issues and milestones, and a per-checkout execution-state `store.db` that held active workflows, plans, sessions, leases, coordinator bindings, projections and host state. The execution store forced every multi-step operation through a second SQLite authority with its own schema ladder, CAS tokens, session reservation, two-phase cross-database composites and permanent zero-row tables (`execution_integration_leases`, `dsh_*`, `projection_*`). It also kept an execution-oriented command vocabulary (`plan`, `workflow`, `session`, `iteration`, `sdd`, `persist`) that duplicated what a few plain files could answer, while the collaboration lane already owned the durable work items.

Without a recorded decision, the cheapest-looking next change reintroduces the pattern: a new stateful verb backed by another table, a compatibility alias for a retired execution command, or a fallback reader for retired coordination documents.

## Decision

The execution-state `store.db` stack is retired with no compatibility shim or alias. Runtime state has two homes and only two:

- **File-native run state** under `{RUNS_DIR}` = `{HARNESS_DIR}/runs/<run-id>/`: `ledger.json` (run id, base, target, mode `single|multi|stack`, optional linked plan id, track list, landing proof, archive record), its generated `ledger.md` summary, and a short-lived `O_EXCL` `merge.lock` holding `{pid, trackId, acquiredAt, host}`. `mstar run init|track|status|land|archive` owns the files and writes them atomically (tmp + rename). Verification evidence lives under `{HARNESS_DIR}/evidence/<run-id>/`.
- **Collaboration authority** in the user-level `collaboration.db` lane per canonical repository (`local`/`mirror`) or the bound provider scope with a read-only observation cache (`remote`). Issues, milestones, provider binding, `issue-sync`, backup and restore are unchanged.

`mstar run` keeps four high-value capabilities that the execution store used to provide:

1. **Ownership exclusion** — `run track` mechanically refuses overlapping `worktree`, `branch` or `owned_paths` claims among non-landed tracks with `run.ownership-conflict`; landing releases the claims.
2. **Stack order and a merge lock** — `run land` enforces predecessor order (`run.stack-order-violation`) and holds `merge.lock`; stale recovery requires `--force-stale-lock` and still refuses a live same-host holder (`run.merge-lock-live`).
3. **Pure-Git landing proof** — `proveLandedDelivery` accepts ordinary merge ancestry, first-parent squash tree equality, or accepted-snapshot path content and refuses an unproven or rewound head (`run.land-unproven`, `run.head-rewound`).
4. **One-command cold resume** — `run status` aggregates the ledger, live Git state, open verification Steering Memos and pending view decisions without opening a retired store.

The execution command families (`plan`, `workflow`, `session`, `iteration` including `iteration.planboard`, `sdd`, `persist`) are removed as unknown commands. `{WORKFLOW_DIR}`/`workflows/` becomes `{RUNS_DIR}`/`runs/`; `mstar verify --workflow` becomes `mstar verify --run`; the MCP tool `mstar_plan` becomes `mstar_run`; the engine subpath `@mstar-harness/engine/workflow` becomes `@mstar-harness/engine/run`. Direct Contract single-track work never creates `runs/`.

`{HARNESS_DIR}/planboard.md` is promoted to top-level `mstar planboard show|add|done|prune` with no execution-store dependency, forming the short-term tier beside dated notes (`{NOTES_DIR}`) and the collaboration lane. Host plugins and hooks stop carrying durable execution bindings: they use stateless write gates (`evaluateHostWriteGate`) that refuse direct writes to runtime-owned database files and validate retired coordination documents, plus host-local file state under `{HARNESS_DIR}/evidence/` and `{RUNS_DIR}/<run-id>/`. The legacy two-phase cross-database composites, `store composite-abandon`, `issue move`, and pre-5.0 combined-store cutover branches are removed.

## Alternatives considered

- **Keep `store.db` behind a compatibility shim or alias layer.** Lost: the dual-authority tax stays, every reader keeps a second path to maintain, and retired execution commands keep inviting execution-state writes that no skill uses. A shim also defeats the point of a clean cut: the command surface, docs and tests would keep describing two worlds.
- **Move execution state into `collaboration.db` tables.** Lost: it merges disposable working state with durable work items in one user-level database, re-couples every run operation to the collaboration lane's schema ladder and locks, and gives file-era cleanup no simple disposal story. The user-level lane is shared across clones; run state is per-checkout.
- **Store run state as a single JSON file or as Markdown only.** Lost: a single shared file creates write contention across concurrent tracks and makes per-run locking meaningless; Markdown-only cannot enforce mechanical ownership checks or record landing proofs reliably. One directory per run with one JSON ledger plus a generated Markdown summary keeps the lock and proof mechanical while staying human-readable.
- **Retire execution state with no replacement for landing proof.** Lost: "the branch merged" would be asserted from memory or PR status instead of proved from Git, letting a stale or rewritten head mark a track landed. Pure-Git `proveLandedDelivery` keeps the proof without a database.
- **Drop `planboard.md` and rely on dated notes plus issues.** Lost: the short-term "what do I do right now" scratchpad has no single-entry home; notes are dated long-term records and `collaboration.db` is structured work-item state. The three tiers answer different questions.

## Consequences

- **Migration is a clean cut.** Existing execution `store.db` files are never read or upgraded; a leftover file is refused by host write gates and can be moved aside once kept as history. Collaboration data needs no migration step, and operators keep a verified collaboration backup (`mstar store backup`) before upgrading.
- **Durable work items are unaffected.** `local`/`mirror`/`remote` modes, GitHub/Linear `issue-sync`, milestones and the `mstar view` Issues/Milestones panels keep their contracts; `store upgrade --operator <name>` remains the collaboration schema route.
- **Disposability has a clear boundary.** Run ledgers and verification evidence are authoritative only while work is active; durable results are promoted into Git or collaboration before `mstar run archive` marks the run terminal. Host gates still protect runtime-owned database bytes and retired coordination documents in every enforcement mode.
- **Command and package surface shrinks.** The surviving surface is `run`, top-level `planboard`, `verify --run`, `issue`, `milestone`, `issue-sync`, `store`, `view`, `status snapshot`, and the existing review/audit/pr/worktree/lint/host/harness families. Engine consumers import run helpers from `@mstar-harness/engine/run`; any downstream code importing the retired workflow subpath must migrate.
- **Host plugins carry less state.** dsh keeps host-local bindings and status emissions in `{HARNESS_DIR}/evidence/dsh-state.json` and agent-flow rows in `{RUNS_DIR}/<run-id>/agent-flow.jsonl`; omp registers no dedicated host tool. A damaged state file degrades instead of blocking a gate.
- **Documentation and skills follow the code.** The 27 runtime skills, README pair, `INSTALL.md`, `CONCEPTS.md`, `docs/commands.md`, `docs/runtime-reference.md`, `docs/specs/`, and the workflow diagrams describe the file-native surface; `docs/migration-7.0.md` records the retired-to-current command map and recovery.
- **Risk: the lock is not a Git merge lock.** `merge.lock` serializes `mstar run land` and `mstar run archive` ledger writes only; it does not serialize external Git merges. Operators still follow the forge's merge order and the stacked predecessor rule.
- **Risk: a hand-edited ledger is not guarded like a database.** `ledger.json` is a plain file; `mstar run` validates shape and refuses corrupt or unproved input, but no host gate blocks a manual edit. The generated `ledger.md` is never hand-edited, and the public verbs stay the only supported mutation path.

## Addendum (2026-12-31)

- **Collaboration schema upgrade from the 6-series is explicit.** The Consequences bullet saying "Collaboration data needs no migration step" is true only for data values on an already-current schema. `DECLARED_COLLABORATION_SCHEMA_VERSION` in `packages/engine/src/kernel/collaboration-identity.ts` is `14`; an existing 6-series local or mirror `collaboration.db` on schema `v13` fails closed on ordinary reads with `collaboration.upgrade-required` until the operator runs `mstar store upgrade --operator <name>` once (`v13` → `v14`, after taking a verified `mstar store backup --out <abs-manifest>`). Remote observation caches are replaced through a reviewed `mstar store collaboration remote bind --harness <abs> --input <file|->` followed by a fresh observation. `docs/migration-7.0.md` owns the operator runbook.
- **Supersession scope.** The `Supersedes:` header links the archived execution-store completion record (`docs/adr/archived/architecture/2026-09-17-standalone-development-completion.md`), the archived acceptance-carrier record (`docs/adr/archived/process/2026-11-11-acceptance-carrier-rename.md`, whose store `acceptance`/`qa` columns died with `store.db`), and the execution-lifecycle surfaces of `docs/adr/archived/process/2026-12-21-rc7-light-ceremony-convergence.md` (archived in full alongside the single-UI and Strict Review-Once replacements).

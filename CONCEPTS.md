# CONCEPTS.md

Project-specific vocabulary for the Morning Star harness. Terms here carry precise meaning in this codebase; skills and knowledge docs cite them without redefinition. General programming vocabulary lives elsewhere.

## Harness workflow

### Programmatic split
The partition of `mstar-*` skill content into **programmatic** rules (deterministic, machine-checkable: schemas, state machines, path conventions, pass/fail gates) and **judgment** behavior (tone, identity, review verdicts, conversation) — the programmatic subset is implemented by the shared TS engine while skills remain the semantic SSOT for both halves.

An **Engine check callout** is the advisory blockquote (`> **Engine check:** …`) a skill uses to point at the checkable surface. It is never a load-order dependency: the skill body states every rule in prose and works fully with the engine absent. Each callout names its command, the engine export behind it where one exists, and its own fail sentence, then points at the single availability/fallback contract in `mstar-use-cli` `references/checks-and-lints.md` § Engine check callouts; `scripts/drift-lint.ts` keeps those commands and exports real and rejects a duplicated callout, and `scripts/standalone-smoke.ts` proves the pointer and the fallback survive.

### Harness root
`{HARNESS_DIR}`, fixed at `<git main worktree>/.mstar/`. It owns the project's harness process artifacts and anchors harness path resolution. A `.mstarc` `harness_dir`, `MSTAR_HARNESS_DIR`, and the legacy `.agents/` / `.plans/` / `plans/` candidates are ignored. A probe failure or a missing `.mstar` returns no root (fail-closed — never a substituted root); a linked worktree never resolves or creates harness trees under the feature checkout.

### Enforcement flag
An opt-in declaration that escalates engine validators from warn-only to blocking gates for one dispatch or one iteration. Scope is strict: an Assignment flag is read from the header region only (body examples never count), and a compass flag counts only while the iteration is `active` or `locked` — a completed iteration can never keep the repo hardened. Rollback is always unsetting the flag, and the flag is inert when the engine is absent.

### Review seat layers (L1–L4)
The four verification responsibilities in a plan's chain: **L1** implementer (code + affected execution evidence), **L2** task reviewer (`code-reviewer` by default — spec/quality for one task, diff-first and fresh), **L3** independent plan QC (`qc-specialist` / `-2` — branch diff/logic/risk lenses, no suites), **L4** PM Acceptance (primary PM — per-AC evidence/result/applicability and issue disposition). L2/L3 remain independent read-only review seats; QC approval is not runtime proof. PM's only direct execution exception is a named short bounded acceptance check, not implementation, test authoring, long suites or ops.

### Final range alignment
The per-report declaration that closes QC/acceptance review-basis drift: after a fix wave, each seat appends `## Final range alignment` with the same final `Review range / Diff basis` as the PM acceptance record and accounts for each reviewed segment (initial range plus revalidated fix deltas) as contiguous. The alignment gate compares those fields as text. This is accounting over already-reviewed work, not a re-review or a verdict change.
*Avoid:* re-range, range re-baseline.

### Authority lanes
The four authority lanes, each authoritative only for what it owns: **Git documents** (knowledge, specs, ADRs, source and their reviewable history, discovered by reading the configured roots directly — no registration step or catalog row), **collaboration work items** (issues, findings, repository milestones and the optional `0..1` Linear binding in the one user-level database per canonical repository, or the bound provider under `remote` with that database as observation cache and outbox), **the planboard queue** (`{HARNESS_DIR}/planboard.md` — issue pointers, ordering reasons and `review_after` only; no status authority), and **disposable execution** (active workflows, plans, sessions, leases, receipts and frozen Git inputs in the ACTIVE `store.db`). A finished lifecycle promotes every durable result into Git or collaboration before its execution rows are discarded; caches and projections are derived, never authority. Related: Three-domain write model, Workflow lifecycle, Project register.

### Three-domain write model
The ownership partition of a repo running the harness: **process SSOT** (the `store.db` execution authority plus harness-dir plans/iterations/workflows/sdd — lives on the control worktree's filesystem, never Git blobs), **tracked results** (repo files that follow Git branches: contract homes, knowledge, specs, ADRs), and **product source** (feature-worktree edits only). Each domain has one writable home and one authority; a linked worktree never bootstraps a second process SSOT, and control worktrees never take product edits. Related: Harness root, Workflow lifecycle, Authority lanes.

### Workflow lifecycle
An orchestrated flow (single-plan or iteration) treated as a first-class runtime entity: execution state (workflow/plan rows and registers, phase machine, integration leases/execution policy, and sessions) is authoritative in the ACTIVE `store.db` execution tables. Root `status.json`, workflow snapshots (`workflows/<id>/snapshot.json`), and session envelopes (`sessions/*.json`) are retired file-era documents that are neither read nor imported in 6.0 (leftover files block a fresh `store init`; recover via the prior release line bridge in `docs/migration-6.0.md` or move them aside first); the ACTIVE root register keeps only active lifecycle entries and removes them at terminal state. Workflow logs remain file-native on the ACTIVE route, including the append-only per-workflow notes ledger; notes are not DB events. One lifecycle may be shared by multiple concurrent sessions; terminal state needs no compaction ceremony, and its rows are disposable once the durable results are promoted. Not a *session*: a session is one agent conversation and is shorter than a lifecycle.

### Project register
A retired migration-history document, not a live writable home. The durable home for cross-lifecycle debt and direction is the repository-scoped collaboration lane: open residuals are issues (with severity and lifecycle provenance) and repository identity is the canonical repository scope; there is no project tier or project-level fallback. Closing a residual is an issue lifecycle change, not a register write or status-key shuffle. The v1 root `residual_findings` array was retired in the v3 release.

### Closure-verification plan
A plan whose residual's fix may already have landed — grep the current checkout (CLI surface, docs, skill callouts) before planning a re-implementation; if the work is done, re-scope to verification-only: smoke the real artifact, confirm no stale import-only callouts, fill the changeset gap if missing, close the residual in place. Prevents re-implementing a command that already exists.

### Row revision and artifact version
A **row revision** is the ACTIVE store row `coordination.revision`: a monotonic counter on one plan row, advanced only when that row changes, so two sessions mutating different rows both persist and only a re-write of the same row conflicts. An **artifact version** is the hash of a retired file-era document's exact on-disk bytes (`absent` when the file is missing) — root `status.json`, a workflow snapshot, or a session envelope — and does not authorize a write or migration import in 6.0. A caller passes the row revision to plan mutations; a missing token is refused rather than read as "replace whatever is there", and a stale token is a loud conflict carrying expected and actual values. Related: Workflow lifecycle, Project register.
*Avoid:* document revision (ambiguous between the two), mtime or date as a version.

### Consulted header set
The plan's declarations are its front matter — `plan_id`, `title`, `execution`, `working_branch`, `main_worktree_branch`, `delivery_kind`, `verification_surface`, `verification_cadence`, `verification_confirmation`, `status`, `goal_contract_revision`, `goal_contract_confirmed_revision`, `goal_contract_confirmation`, `goal_contract_confirmed_at`, `prototype_revision`, `prototype_confirmation`. The body carries no declarations: gated Markdown sections such as the Goal Contract and Acceptance Criteria are machine-read content, but a body label is never a declaration. Task briefs inherit `goal_contract_revision` from the plan's front matter and `satisfies` from the plan's shared visible task trace. A confirmed prototype revision is a separate design baseline; final scenario evidence compares both revisions and reports separate results. The canonical block lives in `mstar-artifacts/templates/plan.main.md`; the accepted values are `execution` ∈ `sdd` / `inline`, `delivery_kind` ∈ `development` / `verification/report-only`, `verification_surface` ∈ `visual` / `behavioral` / `none`, `verification_cadence` ∈ `final` / `sync-checkpoint` / `async-sidecar` / `external-e2e` (with `verification_confirmation: owner-confirmed` required for `visual` and `behavioral`), and `status` ∈ `Todo` / `InProgress` / `InReview` / `Done` / `Blocked`, pinned by the plan schema in `packages/engine/src/kernel/document-schema.ts`. The reader matches those keys **exactly**, never by prefix: a lookalike key such as `working_branch_policy` cannot alias a real declaration, and the refusal it produces names the declaring document. Growing the contract means adding a field to the schema deliberately — the declared field set is the contract, not the header region. Related: Row revision and artifact version, Enforcement flag.
*Avoid:* plan header (ambiguous with the Assignment header block), reserved fields.

### Delivery kind
The purpose declaration a registered workflow carries at registration (`development` vs `verification/report-only`), recorded by the register producer and consumed by the delivery tail: development workflows owe PR submission + verified merge + evidence-backed terminal close; verification/report-only workflows follow their explicitly recorded alternative completion policy. Absence of `branch.target` is not an implicit exemption, and `plan-row Done` never implies `workflow completed`. Related: Task budget, Workflow lifecycle.

### Task budget (implement / ops rounds)
The implementer-side capacity contract field on a canonical Assignment — the front matter key `task_budget`: **one implementer round** within which the declared Files list and verification gates close, citing the existing Effort band — never a wall-clock target or numeric-minutes table. Presence is enforced fail-level by the dispatch validator for the implement/ops complement (`assignment.field.task-budget-missing`, severity `high`); review/audit rounds keep their separate `budget` / `return_shape` keys, and orientation roles are not exempt. A multi-session estimate is not an exemption — the plan declares a split point — and budget pressure never shortens assigned scoped verification. Related: Review seat layers.

## Identity and entry vocabulary

Single glossary for Morning Star execution identities, entries, roles, and layer labels. Runtime permission enforcement belongs in `mstar-dispatch-gates`; entry loading belongs in `mstar-harness-core`.

### Execution identity (`identity`)
One caller identity declared in `DISPATCH_CALLER_IDENTITIES` (`orche`, `pm+orche`, `mgr`, `pm`, `drt`). Distinct from a **runtime entry** (the skill or command a user invokes, such as `pm-iteration` selecting the `pm` identity) and from a **wire actor** (the persisted actor enum `pm | mgr | orche` used on wire and store records).

### Leaf role
One of the canonical subagent role IDs listed in `CANONICAL_ROLE_IDS` (for example `architect`, `fullstack-dev`, `code-reviewer`, `qc-specialist`, `verifier`, `writing-specialist`). Leaf roles execute assigned bounded work and never dispatch subagents.

### Seat
One dispatched instance of a leaf role or review lens (for example, a single `qc-specialist` review seat or an L1 implementer seat). One leaf role can fill more than one seat across waves or parallel tracks.

### Coordinator
The `pm` session bound to an active workflow. The wire and store value `role: "coordinator"` is retained as-is and is not renamed.

### Delegating identity
A member of `DELEGATING_IDENTITIES` (`orche`, `mgr`, `pm`) — the execution identities permitted to delegate work to other sessions or leaf roles. `DELEGATING_IDENTITIES` is the clean-cut rename replacing the retired `LEAD_IDENTITIES` constant.

### Layer 0 / 2 / 3
The architecture uses three numbered layers — there is **no Layer 1**:
- **Layer 0** — runtime execution identities and thin entry skills (`orche`, `mgr`, `pm`, `pm-iteration`, `drt`).
- **Layer 2** — delivery and external forge/PR layer skills (such as `mstar-delivery`).
- **Layer 3** — lifecycle-independent pure domain methods (such as `mstar-prepare`, `mstar-conventions`, `mstar-collaboration`, `mstar-man`, `mstar-blast-radius`, `mstar-perf`, `mstar-use-cli`).

### `drt`
The retained Layer 0 label for the leaf runtime and direct single-seat unit entry. `drt` carries zero delegation authority and never dispatches another role or seat.

### `pm-iteration`
A delivery entry skill that selects the `pm` execution identity for multi-plan iterations (Phase 1 direction lock or autonomous execution through Workflow Close Out). It is **not** a separate execution identity.

### `pm+orche`
A composite caller identity declared only in environments without a separate `orche` orchestrator session, explicitly authorizing `pm` to spawn `mgr`. It is a **caller identity only** — not a wire actor (wire actors remain `pm | mgr | orche`).

### `orchestrator`
The OpenCode primary overlay alias (`packages/opencode-v2/agents/orchestrator.md`, `mode: primary`) that loads the `orche` skill. It is not a canonical role in `ALL_ROLES` and exists only as an OpenCode entry overlay.

### `Blocked` return target
When a leaf role or dispatched unit stops as `Blocked`, it always returns to its **`dispatcher`** — never hardcoded to `pm` or `mgr`.

### Plan-scoped issues
Issues bound to a specific plan inside the repository-scoped collaboration lane. This phrase replaces the retired "Layer 2 issues" label.

### Retired terms

| Retired term | Canonical replacement |
| --- | --- |
| `LEAD_IDENTITIES` | `DELEGATING_IDENTITIES` (`orche`, `mgr`, `pm`) |
| `Layer 2 issues` | `plan-scoped issues` |
| `middle-layer lead` / `middle-layer` (for `mgr`) | non-delivery orchestration lead (persistent multi-`drt` non-delivery lead; note `middle-lead` remains the `## Entry` machine `Mode` enum token) |
| `Closure: lead` (entry inventory) | `Closure: layer0` |
| `pm-iteration` as a separate identity | `pm-iteration` entry selecting the `pm` identity |
| hardcoded `Blocked` → `pm` / `mgr` | `Blocked` → `dispatcher` |
| `orchestrator` in `ALL_ROLES` | OpenCode primary overlay alias loading `orche` |

## Governance store

### Staged store
A `{HARNESS_DIR}/store.db` that exists but is not yet activated. It refuses ordinary execution mutations **and** authority-shaped reads (`store.not-active`) and owns execution state only: issue and milestone writes always belong to the repository-scoped collaboration lane (or the bound provider under `remote`), whether or not the execution store is activated. Two live bootstrap/upgrade commands are distinct and do **not** create an inactive staged execution store:

- **Execution store bootstrap.** `mstar store init` creates and activates a fresh execution store at the active schema (it reads no file-era inputs and retires nothing; leftover file-era files must be bridged on the prior release line or moved aside first).
- **Collaboration lane schema upgrade.** `mstar store upgrade` advances an admitted older collaboration lane to the current schema version (or publishes the lane for this repository scope when none exists); it never imports or upgrades execution state.

The file-era migration verbs (`store migrate`, `store activate`, `store retire`, and the legacy-discarding form of `store init`) were removed in 6.0; repositories still holding file-era registers use the prior release-line bridge described in `docs/migration-6.0.md` before running `mstar store init|upgrade`.

A staged store never supersedes live authority, and no capture window exists between staging and activation (post-activation findings record their occurrence at capture time, never back-dated). Related: Authority route, Authority lanes.

### Maintenance exclusion
The single outermost lock key an engine-side lifecycle operation (store activation, restore, migration) holds so that **no cooperative writer in any package** can append into the window it guards. Every cooperative writer takes it before its own per-artifact lock, and a writer that already holds it refuses new writes with a named reason instead of proceeding. It is distinct from the per-artifact lockdir, which only serializes writers of one file: the exclusion crosses package boundaries, so a writer honouring only its own file's lock is not participating. It is a coordination discipline, not an authority — holding it does not unify file append with DB authorization. Related: Staged store, Authority route.
*Avoid:* maintenance lock (ambiguous with the per-workflow lock), global lock.

### Authority route
The classification every host write gate runs **before** document judgment: a write target resolves to the execution store (`store.db` incl. `-wal`/`-shm`), the collaboration database (`collaboration.db` and its sidecars), or a retired coordination document (`status.json` or a workflow `snapshot.json`) — case-folded, ancestor-walked, and realpath-canonicalized so sidecars, case variants, and symlinks cannot bypass it. Enforcing hosts (dsh, omp, ZCode hook) veto `store.direct-write-refused` / `execution.direct-write-refused` / `store.authority-unavailable` in both enforcement modes; a host without a refusal channel (OpenCode `tool.execute.before`) is **warn-only** by documented contract. Every host gate imports that classification from `packages/engine/src/domains/workflow/host-gate-paths.ts`. Related: Staged store, Three-domain write model, Authority lanes.

**Read side.** The same classification precedes every execution read: a path that will refuse opens no file, and a target is classified by its **landed** identity (`realpath`), not only by the caller's textual path. Root `status.json`, workflow snapshots, and session envelopes (`sessions/*.json`) are retired file-era documents that are neither read nor imported in 6.0; an absent store refuses (`execution.consumer-not-ready`) and an unreadable store fails closed, instead of answering from those files. A synchronous surface reuses the engine's synchronous guard instead of reimplementing one. Related: Authority route, Staged store.

## External system mirroring

### Host-owned provider I/O
The ownership split for mirroring a local authority into an external system the agent's host already reaches through its MCP tools: the local side keeps only the ledger, field mapping, and payload verbs (plan out, results in), while transport, auth, and tool discovery belong entirely to the host — no request, token, or socket lives in the local code. Not applicable when the host has no MCP tool for the system, when local write-back is required, or when a true bidirectional merge is needed.

### Correlation marker
The identity a pushed record carries back to its local row: repository identity (`repo`), local issue id (`local`), and the pushing checkout's git author. Decoded last-match-wins; association is recorded in the ledger only, and an unmarked or foreign record is reported, never adopted by title or description. Prose is never identity.

## Agent list (dsh panel)

### Emphasis
The time-dimension opacity tier of an agent card in the agents grouped list: `current` (the iteration's current phase's expected roles — full chrome strength), `next` (later-phase roles — mid transparency), `off` (already-passed or stage-less on-demand/general roles — low transparency), `null` (no active iteration — no override). Orthogonal to the spatial `bucket` and `zone` dimensions.

Emphasis fades card chrome only, by alpha-mixing toward the layer background — never whole-card `opacity`; the status point and the running ring/glow stay full-opacity (highest-priority rule). A settled entity shows the green done frame + ✓ only when `emphasis ≠ 'off'` — the completed state never appears on an off-tier role.


### SDD sub-bucket
The implementor / reviewer partition of the `sdd-implement` stage group in the agents grouped list (`data-sub-bucket`) — a layout dimension **orthogonal to expectedness**: the implementor sub-bucket also holds the on-demand ops-engineer / prompt-engineer roles, which stay outside the expected-role union (their event-log unexpected badge is unchanged). Related: Review seat layers (L1–L4).

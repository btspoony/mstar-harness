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
The four verification responsibilities in a plan's chain: **L1** implementer (code + affected execution evidence), **L2** task reviewer (`code-reviewer` — spec/quality for one task, diff-first and fresh; one optional unified static review round under Strict Review-Once), **L3** independent review under Strict Review-Once (one bounded read-only `verifier` for functional and visual judgment; PR-bot repositories run zero local static seats after writing), **L4** PM Acceptance (primary PM — per-AC evidence/result/applicability and issue disposition). L2/L3 remain independent read-only review seats; a `verifier` verdict and PM Acceptance are not runtime proof. PM's only direct execution exception is a named short bounded acceptance check, not implementation, test authoring, long suites or ops.

### Final range alignment
The PM acceptance check that closes review-basis drift: the acceptance record states the final `Review range / Diff basis` and matches it text-identically against the locked review scope and checkout, accounting for a fix wave's revalidated range as contiguous with the initial range. This is accounting over already-reviewed work, not a re-review or a verdict change.
*Avoid:* re-range, range re-baseline.

### Authority lanes
The four authority lanes, each authoritative only for what it owns: **Git documents** (knowledge, specs, ADRs, decisions, source and their reviewable history, discovered by reading the configured roots directly — no registration step or catalog row), **collaboration work items** (issues, findings, repository milestones and the optional `0..1` GitHub or Linear provider binding in the one user-level database per canonical repository, or the bound provider under `remote` with that database as a verified read-only observation cache), **the planboard queue** (`{HARNESS_DIR}/planboard.md` — issue pointers, ordering reasons and `review_after` only; no status authority), and **disposable execution** (file-native run ledgers under `{RUNS_DIR}/<run-id>/{ledger.json,ledger.md,merge.lock}` plus verification evidence under `{HARNESS_DIR}/evidence/`). A finished run promotes every durable result into Git or collaboration before its ledger is archived; caches and projections are derived, never authority. Related: Three-domain write model, Run ledger, Project register.

### Three-domain write model
The ownership partition of a repo running the harness: **process SSOT** (harness-dir process artifacts — `{RUNS_DIR}` ledgers, `{HARNESS_DIR}/planboard.md`, dated notes, verification evidence and reviews — plus the user-level collaboration database for issues and milestones; lives on the control worktree's filesystem and the user store, never Git blobs), **tracked results** (repo files that follow Git branches: contract homes, knowledge, specs, ADRs, decisions), and **product source** (feature-worktree edits only). Each domain has one writable home and one authority; a linked worktree never bootstraps a second process SSOT, and control worktrees never take product edits. Related: Harness root, Run ledger, Authority lanes.

### Run ledger
The file-native record of a multi-track or stacked delivery under `{RUNS_DIR}/<run-id>/`: `ledger.json` (machine-readable run id, base, target, mode, tracks and landing proof) and its generated `ledger.md` summary, written atomically (tmp + rename) through `mstar run init|track|status|land|archive`. Ownership claims (worktree, branch, owned paths) are mechanically checked for overlap on `mstar run track`; a short-lived `O_EXCL` `merge.lock` serializes landing and archive; `mstar run init --plan` runs the plan-quality bar and returns non-blocking `advisories[]` (including `lint.plan.verification.checkpoint-goal`); `mstar run land` refuses with `coordination.steering-unresolved` while an open Steering Memo exists and proves the track landed in Git through `proveLandedDelivery` (ordinary merge, ancestry, squash tree equality, or accepted-snapshot path content); `mstar run archive` marks the run terminal (`completed`, `stopped`, or `failed`) after refusing an active lock and open Steering Memos (`coordination.steering-unresolved`), and leaf-seat sessions refuse `run.archive` with `run.leaf-seat-forbidden`. `mstar run status` is the one-command cold resume aggregating the ledger, live Git state, open verification Steering Memos and pending view decisions. Direct Contract single-track work never creates `runs/`. Related: Three-domain write model, Ownership claim, Merge lock.

### Project register
A retired migration-history document, not a live writable home. The durable home for cross-lifecycle debt and direction is the repository-scoped collaboration lane: open residuals are issues (with severity and lifecycle provenance) and repository identity is the canonical repository scope; there is no project tier or project-level fallback. Closing a residual is an issue lifecycle change, not a register write or status-key shuffle. The v1 root `residual_findings` array was retired in the v3 release.

### Closure-verification plan
A plan whose residual's fix may already have landed — grep the current checkout (CLI surface, docs, skill callouts) before planning a re-implementation; if the work is done, re-scope to verification-only: smoke the real artifact, confirm no stale import-only callouts, fill the changeset gap if missing, close the residual in place. Prevents re-implementing a command that already exists.

### Ownership claim and merge lock
An **ownership claim** is the triple a run track records — `worktree`, `branch`, and `owned_paths[]` — that `mstar run track` compares against every non-landed track in the same ledger; an overlapping claim refuses `run.ownership-conflict` naming both tracks and the conflicting field, and a landed track releases its claims. A **merge lock** is the short-lived `O_EXCL` `merge.lock` file inside `{RUNS_DIR}/<run-id>/` holding `{pid, trackId, acquiredAt, host}`: it serializes `mstar run land` and `mstar run archive` writes, refuses `run.merge-lock-active` while held, refuses `run.merge-lock-live` when a forced recovery targets a live same-host pid, and recovers a dead holder only with `--force-stale-lock`. Related: Run ledger.
*Avoid:* document revision, mtime or date as a version.

### Consulted header set
The plan's declarations are its front matter — `plan_id`, `title`, `execution`, `working_branch`, `main_worktree_branch`, `delivery_kind`, `verification_surface`, `verification_cadence`, `verification_confirmation`, `status`, `goal_contract_revision`, `goal_contract_confirmed_revision`, `goal_contract_confirmation`, `goal_contract_confirmed_at`, `prototype_revision`, `prototype_confirmation`. The body carries no declarations: gated Markdown sections such as the Goal Contract and Acceptance Criteria are machine-read content, but a body label is never a declaration. Task briefs inherit `goal_contract_revision` from the plan's front matter and `satisfies` from the plan's shared visible task trace. A confirmed prototype revision is a separate design baseline; final scenario evidence compares both revisions and reports separate results. The canonical block lives in `mstar-artifacts/templates/plan.main.md`; the accepted values are `execution` ∈ `sdd` / `inline`, `delivery_kind` ∈ `development` / `verification/report-only`, `verification_surface` ∈ `visual` / `behavioral` / `none`, `verification_cadence` ∈ `final` / `sync-checkpoint` / `async-sidecar` / `external-e2e` (with `verification_confirmation: owner-confirmed` required for `visual` and `behavioral`), and `status` ∈ `Todo` / `InProgress` / `InReview` / `Done` / `Blocked`, pinned by the plan schema in `packages/engine/src/kernel/document-schema.ts`. The reader matches those keys **exactly**, never by prefix: a lookalike key such as `working_branch_policy` cannot alias a real declaration, and the refusal it produces names the declaring document. Growing the contract means adding a field to the schema deliberately — the declared field set is the contract, not the header region. Related: Ownership claim and merge lock, Enforcement flag.
*Avoid:* plan header (ambiguous with the Assignment header block), reserved fields.

### Run mode
The shape a run ledger declares at `mstar run init --mode`: `single` (one track), `multi` (independent parallel tracks), or `stack` (tracks whose `dependsOn` predecessors must land first, enforced by `run.stack-order-violation` on `mstar run land`). Related: Run ledger, Task budget.

### Task budget (implement / ops rounds)
The implementer-side capacity contract field on a canonical Assignment — the front matter key `task_budget`: **one implementer round** within which the declared Files list and verification gates close, citing the existing Effort band — never a wall-clock target or numeric-minutes table. Presence is enforced fail-level by the dispatch validator for the implement/ops complement (`assignment.field.task-budget-missing`, severity `high`); review/audit rounds keep their separate `budget` / `return_shape` keys, and orientation roles are not exempt. A multi-session estimate is not an exemption — the plan declares a split point — and budget pressure never shortens assigned scoped verification. Related: Review seat layers.

## Identity and entry vocabulary

Single glossary for Morning Star execution identities, entries, roles, and layer labels. Runtime permission enforcement belongs in `mstar-dispatch-gates`; entry loading belongs in `mstar-harness-core`.

### Execution identity (`identity`)
One caller identity declared in `DISPATCH_CALLER_IDENTITIES` (`orche`, `pm+orche`, `mgr`, `pm`, `drt`). Distinct from a **runtime entry** (the skill or command a user invokes, such as `pm-iteration` selecting the `pm` identity) and from a **wire actor** (the persisted actor enum `pm | mgr | orche` used on wire and store records).

### Leaf role
One of the canonical subagent role IDs listed in `CANONICAL_ROLE_IDS` (for example `architect`, `fullstack-dev`, `code-reviewer`, `verifier`, `writing-specialist`). Leaf roles execute assigned bounded work and never dispatch subagents.

### Seat
One dispatched instance of a leaf role or review lens (for example, a single `code-reviewer` review seat or an L1 implementer seat). One leaf role can fill more than one seat across waves or parallel tracks.

### Coordinator
A legacy session-identity label for a delivery lead session. Multi-track execution today is coordinated through file-native run ledgers (`mstar run`) under the `pm` delivery identity rather than retired execution-store workflows; the `role: "coordinator"` value itself remains declared in `packages/engine/src/kernel/session-identity.ts` and is not renamed.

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
A delivery entry skill that selects the `pm` execution identity for multi-plan iterations (Phase 1 direction lock or autonomous execution through Run Close Out). It is **not** a separate execution identity.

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
| `qc-specialist` / `qc-specialist-2` / `qc-specialist-3` | `Review-Once` (one bounded read-only `verifier`; optional unified `code-reviewer` without a PR bot) |
| `mstar-review-qc` | `mstar-audit` (`code-reviewer` with the relocated review lenses) |

## Governance store

### Collaboration store
This build has no execution store; `{RUNS_DIR}/<run-id>/` (default `{HARNESS_DIR}/runs/<run-id>/`) holds file-native run ledgers and the user-level `collaboration.db` lane owns issues and repository milestones. `mstar store upgrade --operator <name>` advances an admitted older collaboration lane to the current schema version (or publishes the lane for this repository scope when none exists); it never imports or upgrades execution state. `mstar store backup --out <abs-manifest>` publishes a verified collaboration image and `mstar store collaboration restore` restores it create-only into an absent target. Related: Authority route, Authority lanes, Run ledger.

### Authority route
The classification every host write gate runs **before** document judgment: a write target's landed real path is checked against symlink resolution (`write.symlink-resolution-refused`), active tamper-locked paths and an invalid tamper-lock manifest (`write.tamper-lock`, `write.tamper-lock.manifest-invalid`), a runtime-owned database (a reserved `collaboration.db` basename or sidecar anywhere, or `store.db` and its sidecars at a harness root), protected verification state (`runs/<id>/ledger.json`, `evidence/<run>[/<plan>]/manifest.json`, `evidence/<run>[/<plan>]/steering/*.md` → `write.verification-state-protected`), or a retired coordination document (`status.json` or a run `snapshot.json`) — case-folded, ancestor-walked, and realpath-canonicalized so sidecars, case variants, and symlinks cannot bypass it. Enforcing hosts (dsh, omp, OpenCode through `opencode-v2`, ZCode hook) veto these authority codes (`store.direct-write-refused`, `write.symlink-resolution-refused`, `write.tamper-lock`, `write.tamper-lock.manifest-invalid`, `write.verification-state-protected`) in both enforcement modes; `opencode-v2` refuses with a `Tool.Error` rather than warning. Every host gate calls `evaluateHostWriteGate` from `packages/engine/src/domains/run/host-write-gate.ts`, which imports the classification from `packages/engine/src/domains/run/host-gate-paths.ts`. Related: Collaboration store, Three-domain write model, Authority lanes.

**Retired documents.** Root `status.json` and run `snapshot.json` are retired coordination documents; under hard enforcement a host write gate validates their content and vetoes an invalid write (an already-invalid document may still take the repair escape on the content-blind intent seam). Related: Authority route, Collaboration store.

## External system mirroring

### Host-owned provider I/O
The ownership split for mirroring a local authority into an external system the agent's host already reaches through its MCP tools: the local side keeps only the ledger, field mapping, and payload verbs (plan out, results in), while transport, auth, and tool discovery belong entirely to the host — no request, token, or socket lives in the local code. Not applicable when the host has no MCP tool for the system, when local write-back is required, or when a true bidirectional merge is needed.

### Correlation marker
The last-line HTML comment marker on a synced native issue body in current v14 `issue-sync`: `<!-- mstar:issue id=<id> [bundle=<uri> sha256=<hex>] -->`, where `id` is the local issue id and optional `bundle` and `sha256` name a Portable Artifact Bundle URI and its lowercase SHA-256 digest. Decoded only from the last body line by `issue-sync ingest`, which associates by `id` against a local issue in this store. An unmarked or malformed native record is cached without being associated and is reported as unmanaged, and a record is never adopted by title or prose. Prose is never identity. The superseded pre-v14 git-identity marker (`repo`, `local`, and `author` fields) is retired and is not part of this contract.


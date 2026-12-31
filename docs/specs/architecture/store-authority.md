# Architecture: file-native run authority and collaboration store boundary

## Scope

This page describes where runtime state lives after the execution-state `store.db` stack was retired: the file-native run ledger under `{RUNS_DIR}`, the short-term planboard, the verification evidence tree, and the boundary between those files and the retained collaboration database. It also states the host write-gate authority route that protects runtime-owned database bytes. Collaboration semantics (issues, milestones, provider binding, `issue-sync`, backup and restore) live in [collaboration-authority.md](collaboration-authority.md); tracked documents live in [document-corpus.md](document-corpus.md).

## Current state

### Two runtime homes

| State | Home | Authority |
| --- | --- | --- |
| Multi-track / stacked run state | Resolved runs root `{RUNS_DIR}` (default `{HARNESS_DIR}/runs/`, `.mstarc` `runs_dir` override); per-run directory `{RUNS_DIR}/<run-id>/` holds `ledger.json`, `ledger.md`, short-lived `merge.lock` | The ledger files themselves, written atomically (tmp + rename) through `mstar run`; no SQLite, no session reservation, no two-phase commit |
| Issues, milestones, provider bindings | User-level `collaboration.db` lane per canonical repository (or the bound provider under `remote`) | The collaboration lane (see [collaboration-authority.md](collaboration-authority.md)) |

There is no execution-state database. A leftover `{HARNESS_DIR}/store.db` from an earlier release is never opened or upgraded; host write gates refuse direct writes to it. Direct Contract single-track work never creates `runs/`.

### File-native `mstar run`

`mstar run` owns five verbs over `{RUNS_DIR}/<run-id>/`:

- `init --id <id> [--base <ref>] [--target <branch>] [--mode single|multi|stack] [--plan <id>]` — creates the run directory under an `O_EXCL` `merge.lock` and writes `ledger.json` + `ledger.md`; an existing id refuses `run.already-exists`, and an unsafe id refuses `run.invalid-id`. When `--plan` names an existing `{HARNESS_DIR}/plans/<id>.md`, `planQualityBar` runs and returns non-blocking `advisories[]` (including `lint.plan.verification.checkpoint-goal` and unified checkpoint parsing across bullets, headings, and tables).
- `track --run <id> --track <id> [--worktree <abs>] [--branch <branch>] [--paths p1,p2] [--depends-on t1,t2] [--status planned|active|blocked|landed] [--pr <n>] [--head <sha>]` — adds or updates a track and mechanically refuses an overlapping `worktree`, `branch`, or `owned_paths` claim against any non-landed track with `run.ownership-conflict`; predecessor ids are validated (`run.dependency-invalid`, `run.dependency-unknown`).
- `status --run <id>` — read-only cold resume returning `runStatus(harnessDir, id)` (the `ledger.json` record, merge-lock state, live Git state per track (worktree presence, HEAD, branch, dirty flag, target head), and open `mstar verify` Steering Memos found under `{HARNESS_DIR}/evidence/<run-id>/`) plus pending `mstar view` owner decisions collected by `pendingDecisionsFor(harnessDir, status.run.id)` from run evidence packets (`pendingDecisions` array of `{bundleId, decisionKey, kind, title}`) and optional non-blocking `pendingDecisionWarnings` when a packet, evidence manifest or view index cannot be read.
- `land --run <id> --track <id> [--merge-commit <sha>] [--target <branch>]` — acquires `merge.lock`, refuses with `coordination.steering-unresolved` while the run has an open Steering Memo, enforces stacked predecessor order (`run.stack-order-violation`), proves the track landed in Git through `proveLandedDelivery`, and records `{mergeCommit, target, route, landedAt}` on the track. A recorded head that neither the delivery tip contains nor shares a tree with refuses `run.head-rewound`; a failed proof refuses `run.land-unproven`.
- `archive --run <id> --outcome completed|stopped|failed --reason <text>` — marks the run terminal in `ledger.json` and `ledger.md`; an empty `--reason` is refused at admission as `command.invalid-input`, an active live lock refuses `run.merge-lock-active`, open Steering Memos refuse `coordination.steering-unresolved`, and a leaf-seat session refuses `run.leaf-seat-forbidden`.

The ledger shape is `{version: 1, id, createdAt, updatedAt, base, target, mode, plan, status: "active" | outcome, archived, tracks[]}`; each track carries `{id, worktree, branch, ownedPaths, dependsOn, status, pr, head, landed}`. `ledger.md` is a generated summary and is never hand-edited.

### Merge lock

`merge.lock` is a short-lived `O_EXCL` file holding `{pid, trackId, acquiredAt, host}`. A live lock refuses `run.merge-lock-active`; `--force-stale-lock` recovers only when the recorded holder is not a live process on this host, and a live same-host holder refuses `run.merge-lock-live`. The lock serializes `mstar run land` and `mstar run archive` ledger writes; it is not a Git merge lock.

### Planboard and evidence

- `{HARNESS_DIR}/planboard.md` is the short-term single-entry scratchpad managed by top-level `mstar planboard show|add|done|prune` (see [commands.md](../../commands.md)). It is gitignored local state, never mirrored to a provider, and holds no status authority.
- `{HARNESS_DIR}/evidence/<run-id>/` (or `<run-id>/<plan-id>/`) holds verification manifests, blind packets, captures and Steering Memos written by `mstar verify`.

### Host write-gate authority route

`evaluateHostWriteGate` in `packages/engine/src/domains/run/host-write-gate.ts` is the single write-gate entry for host plugins and hooks (`dsh`, `omp`, `opencode-v2`, the ZCode/Qoder hooks). It runs before any document judgment:

1. **Landed identity.** `landedPathOf` resolves the target's real path through symlink chains (refusing a cycle/overflow with `write.symlink-resolution-refused`).
2. **Tamper-lock.** `evaluateTamperLock` refuses active tamper-locked paths (`write.tamper-lock`) and self-protects the manifest itself; an invalid working manifest fails closed with `write.tamper-lock.manifest-invalid`. The supported unlock is `mstar verify unlock-tests --paths <path> --reason "<why>"`.
3. **Runtime-owned databases.** `isStoreAuthorityTarget` refuses `store.direct-write-refused` for any reserved `collaboration.db` basename or sidecar (`-wal`, `-shm`, `-journal`) anywhere, and for `store.db` and its sidecars sitting at a harness root. This refusal is unconditional in both enforcement modes.
4. **Protected verification state.** `protectedVerificationStateKind` refuses `write.verification-state-protected` for `runs/<id>/ledger.json`, `evidence/<run>[/<plan>]/manifest.json`, and `evidence/<run>[/<plan>]/steering/*.md`.
5. **Retired coordination documents.** Root `status.json` and run `snapshot.json` classify case-insensitively against the nearest ancestor harness root; their content is validated and a violation blocks under `enforcement: hard` while soft mode logs a warning.
6. **Edit post-state.** For `edit` calls the gate synthesizes the post-state when the literal replacement composes and otherwise validates the pre-edit disk state.

A refusal is returned as data (`{blocked: true, code, message, violations, logs}`); each host maps it to its own refusal channel (`Tool.Error`, `PreToolUse` block, `StatusVetoError`, `{block: true, reason}`).

### Refusal surface

- Run ledger: `run.invalid-id`, `run.invalid-mode`, `run.invalid-track`, `run.invalid-status`, `run.already-exists`, `run.not-found`, `run.corrupt`, `run.archived`, `run.already-archived`, `run.ownership-conflict`, `run.dependency-invalid`, `run.dependency-unknown`, `run.track-reopen-required`, `run.unknown-track`, `run.stack-order-violation`, `run.merge-lock-active`, `run.merge-lock-live`, `run.worktree-missing`, `run.branch-missing`, `run.head-missing`, `run.head-rewound`, `run.target-missing`, `run.merge-commit-not-on-target`, `run.land-unproven`, plus the shared steering gate `coordination.steering-unresolved` on `run land` and `run archive`, and the leaf-seat refusal `run.leaf-seat-forbidden` on `run archive`.
- Host write gate: `store.direct-write-refused`, `write.symlink-resolution-refused`, `write.tamper-lock`, `write.tamper-lock.manifest-invalid`, `write.verification-state-protected`, plus coordination-document validation codes from `validateStatusWriteDoc`.

Every refusal carries a supported recovery naming the next executable command.

## Invariants

- **One run directory per run id, on the control checkout.** No feature worktree bootstraps its own `runs/` tree.
- **Atomic ledger writes.** `ledger.json` and `ledger.md` are written to a temporary sibling and renamed; a reader never observes a partial ledger.
- **Ownership is mechanical.** Overlapping worktree, branch, or owned-path claims among non-landed tracks refuse before any write; landing a track releases its claims.
- **Landing is proven from Git.** `mstar run land` records a landing only after `proveLandedDelivery` proves the track's head is contained in the target (or carries an equal tree for squash/accepted-snapshot landings); it never trusts a recorded status alone.
- **Locks are explicit and recoverable.** Stale lock recovery requires `--force-stale-lock`; a live holder is never force-released.
- **Runtime databases and protected state are not hand-writable.** `collaboration.db`, a harness-root `store.db`, active tamper-locked targets, `runs/<id>/ledger.json`, `evidence/<run>[/<plan>]/manifest.json`, and `evidence/<run>[/<plan>]/steering/*.md` refuse direct host writes in every enforcement mode.
- **No hidden second authority.** There is no execution store, no JSON mirror of collaboration rows, and no fallback reader for retired `status.json` or `snapshot.json`.
- **Disposable state is not history.** Run ledgers are archived, not merged into long-term memory; durable results live in Git or collaboration.

## Where it lives

| Concern | Location |
| --- | --- |
| Run ledger, lock, ownership, landing, status | `packages/engine/src/domains/run/ledger.ts`, `lock.ts`, `ownership.ts`, `land.ts`, `delivery-proof.ts`, `status.ts`, `types.ts`, `errors.ts` |
| Run directory resolution | `resolveRunsDir` in `packages/engine/src/kernel/path.ts` |
| Run commands | `packages/commands/src/families/run.ts` (`run.init`, `run.track`, `run.status`, `run.land`, `run.archive`) |
| Planboard | `packages/engine/src/domains/collaboration/planboard.ts`; `packages/commands/src/families/planboard.ts` |
| Host write gate and path classification | `packages/engine/src/domains/run/host-write-gate.ts`, `host-gate-paths.ts`, `gates.ts`, `harness-status.ts` |
| Control-plane snapshot | `packages/commands/src/families/status.ts` (`status.snapshot`: active run ledgers + store-free review bundles and pending owner decisions) |
| Collaboration lane | `packages/engine/src/kernel/collaboration-store.ts`, `collaboration-identity.ts`, `collaboration-v14.ts`, `sqlite-runtime.ts`; see [collaboration-authority.md](collaboration-authority.md) |
| Host gates | `packages/dsh/src/gates/status.ts`, `packages/omp/src/hooks/pre/mstar-gates.ts`, `packages/opencode-v2/src/gates/write.ts`, `hooks/src/mstar-write-gate.ts` |

## Change obligations

- **A new run-ledger field or verb** → update `types.ts`, the command family, `skills/mstar-iteration` / `skills/mstar-use-cli`, and this page together.
- **A new refusal code** → add it to the run error surface here and to the owning skill's recovery table; a host-gate code also updates [refusal-recovery.md](refusal-recovery.md).
- **A change to ownership comparison, landing proof routes, or lock recovery** → update the matching section here and the affected tests.
- **A change to the host authority classification** → update the authority route here, [refusal-recovery.md](refusal-recovery.md), and every host gate importer.
- **A change to `{RUNS_DIR}` resolution or `.mstarc` layout keys** → update `kernel/path.ts`, `mstar-conventions`, and [document-corpus.md](document-corpus.md).
- **A schema or identity change in the collaboration lane** → update [collaboration-authority.md](collaboration-authority.md), not this page.

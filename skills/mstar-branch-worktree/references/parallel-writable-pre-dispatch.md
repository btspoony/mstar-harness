# Parallel writable pre-dispatch gate (PM)

## Layer: L2 (within-plan)

This reference is **L2** worktree isolation: **same `plan_id`**, **same business repo**, **≥2 concurrent writable implement tracks**; cross-plan isolation never substitutes for it.

**L1 (cross-plan)** is separate and stacks on top when iteration Phase 2 defaults apply:

- The **control root** is the primary checkout (main worktree) — the process-SSOT holder whose residency is recorded as **`Main worktree branch`** in the main plan header. The **integration worktree** (`integration_worktree_path`, checked out to `spec_integration_branch`) is the sole merge cwd; status/SDD coordination reads/writes run via absolute control-root paths.
- Each ready row uses a distinct metadata.worktree_path/source branch, different from main/control and integration; verify actual checkout before writable dispatch. This applies to serial as well as concurrent product edits.
- Ordinary coordinator configuration/atomic writes/serial merge rules → mstar-iteration/references/phase-2-worktree-lease.md.

## Why this exists

Host dispatch can satisfy **「N Assignments ⇒ N invokes in one message」** while every writer still shares **one checkout directory**. That may satisfy `mstar-dispatch-gates` tool concurrency but **violates** same-repo write isolation.

**N parallel invokes ≠ parallel-safe.** Worktree isolation is a **separate, earlier** gate.

## Mode switch (do not carry single-track habits)

Serial single-plan waves (one feature branch, one feature worktree, PM merging via the integration worktree) do **not** authorize multi-writer parallel tracks without re-running this **L2** gate.

When the round adds a second **concurrent** writable implement track on the **same business repo** within one plan, treat it as a **mode switch** — even if earlier plans in the iteration were serial or L1 already assigned each plan its own feature worktree.

## Pre-dispatch checklist (HARD)

Before the **first** concurrent writable implement dispatch in a round:

1. **Re-read repo parallel rules** — root `AGENTS.md` and `{HARNESS_DIR}/AGENTS.md` for branch / worktree / merge-order constraints not duplicated in harness skills.
2. **Confirm PM checkout** — PM thread operates the **integration worktree** (dedicated checkout on `spec_integration_branch`); the primary checkout (main worktree) keeps its recorded **`Main worktree branch`** and never switches. **Do not** `checkout` topic / feature branches in the PM **primary cwd** to "help" implementers.
3. **Create isolation** — from the realpath of the Git top-level, for each writable track: `mkdir -p ../<repo>.worktrees && git worktree add ../<repo>.worktrees/<track-slug> <branch>` (or equivalent checkout-isolation capability) **before** dispatch. `<repo>` is the repo basename; create a new branch with `-b <branch>` when needed. Each writable track's Assignment front matter **must** declare its absolute `worktree_path`.
4. **Verify paths exist** — for each track: directory exists; `git -C <path> branch --show-current` matches the Assignment's `working_branch`.
5. **Commit-boundary check (HARD, two checkpoints)** — path/branch alignment is not readiness, and a new wave's commits do not exist yet: (a) before dispatch, run `mstar worktree check --commit-boundary <json>` over an existing `base..head` range the wave inherits, fixes or must publish (commits already on a track branch, or a candidate range destined for a layer) with one caller-supplied scoped `testCommand` (no payload member may contain NUL); a wave with no commits yet records the boundary as **pending** in the dispatch record and may not claim full L2 readiness — isolation may be green while the boundary is pending, and dispatch proceeds only with that pending state declared. (b) After each new commit, and before task completion, dependency release or publication, rerun the check over `base..HEAD`; every commit must pass the command from its own fresh detached worktree, so install/build prerequisites belong to the command and are never inherited from an existing checkout. The range is enumerated once with a bounded reverse-topological walk (`rev-list --topo-order --reverse`): the Git probe bound is the traversal bound, and a walk — or the ancestry check — past it is `worktree.commit.range-timeout` (narrow `base..HEAD`, or raise `MSTAR_GIT_PROBE_TIMEOUT_MS` up to 2147483647 ms); `maxCommits` caps the checked boundaries after enumeration, and `worktree.commit.range-too-large` recovers by cause — a walk count above the 1500 ceiling can only narrow or split, a count within 1500 that exceeds `maxCommits` may raise it to at least that count (≤1500) or split the range, and a Git id-budget overflow can only narrow or split because raising `maxCommits` does not widen the fixed id budget. The first red boundary — or a cleanup failure — stops the run, blocks that release and names the failed commit, the command and its exit/signal (fix that commit, or squash the interleaved history, then rerun). Bounds recover explicitly: raise `maxCommits` (1..1500, default 50) or `timeoutMs` (1..2147483647 ms, default 10000, independent of the Git probe bound), or narrow the range (an id-budget overflow has no cap to raise); a cleanup refusal names the leftover worktree to remove. Cancelling the run schedules no later boundary, attempts to terminate the active command tree and returns a cancelled refusal; the bounded return does not confirm a descendant exited, and cleanup is attempted with a leftover reported separately as cleanup-failed; a termination is only attempted (POSIX process-group SIGKILL, direct child on win32), a descendant left without a delivered signal is unconfirmed, and a `setsid` escapee is bounded only by the grace timer — a returned run is not proof that every descendant terminated. An explicitly serial wave replaces parallel isolation, not the boundary check.
6. **Retain track ownership** — before L2 dispatch, PM records every track's Assignment `working_branch` in the governing plan row **`metadata.track_branches: string[]`** (ACTIVE: store execution authority graph). Retain these branches while the lifecycle is active; the main-residency check consumes this record. Tracks hold no row-level execution leases.
7. **Assignment declaration** — the parallel shape is the schema's own front-matter list: `worktree_path` (one absolute checkout per track) plus `working_branch` (one entry per track, or one shared value for all); ≥2 `worktree_path` entries is the only parallel declaration a gate reads — no marker key exists.
8. **Merge order** — when tracks may touch overlapping paths (shared packages, migrations, lockfiles), PM assigns **explicit sequential merge order** before dispatch.

## PM primary cwd invariants

| Allowed (PM thread) | Forbidden (PM thread) |
|---------------------|----------------------|
| operate the **integration worktree** (dedicated checkout on `spec_integration_branch`) for merges and tracked-result commits | `git checkout` any branch in the **primary cwd** — the main worktree never leaves its recorded **`Main worktree branch`** |
| `git worktree add` / `list` / `remove` | `commit` product code in the main or integration checkout (product source → feature worktree) |
| read-only inspection inside worktrees | switch primary cwd to an implementer feature branch |

## Leaf implementer invariants

- **Before first** repo `Write` / `commit`: `cd` to the Assignment's `worktree_path`.
- **Never** implement in PM's integration checkout when Assignment names a different `worktree_path`.
- Completion Report: **`Worktree path used`** (absolute) + **`Working branch used`**.

## Common anti-patterns

| Looks compliant | Actually wrong |
|----------------|----------------|
| Two Task invokes in one message | Both writers share the default repo root checkout, or their distinct paths and branches are read as readiness while a commit boundary is red |
| Assignment declares only `working_branch` | No `worktree_path`; subagent inherits PM cwd |
| `git checkout -b feature/...` on shared checkout | Branch exists but **no** directory isolation |
| Sibling worktree root exists | Per-track subdirs missing — empty root ≠ isolation |
| Prior serial plans succeeded | Assumes parallel needs no worktree setup, or that a serial wave waives the boundary check |

## Emit-zero until ready

If worktrees are not created and verified, **`Subagent invokes issued: 0`** for that implement batch — same discipline as `mstar-dispatch-gates` emit-zero for incomplete parallel QC batches.

## After parallel dev (pointer)

Before plan QC tri: merge all tracks to one **`Working branch` `HEAD`** — parent skill §「单一待审 Git 快照」.

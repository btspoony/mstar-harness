# Parallel writable pre-dispatch gate (PM)

## Layer: L2 (within-plan)

This reference is **L2** worktree isolation: **same `plan_id`**, **same business repo**, **≥2 concurrent writable implement tracks**; cross-plan isolation never substitutes for it.

**L1 (cross-plan)** is separate and stacks on top when iteration Phase 2 defaults apply:

- The **control root** is the primary checkout (main worktree) — the process-SSOT holder whose residency is recorded as **`Main worktree branch`** in the main plan header. The **delivery worktree** (`delivery_worktree_path`, detached at the recorded delivery line) is the sole merge cwd; status/SDD coordination reads/writes run via absolute control-root paths.
- Each ready row uses a distinct metadata.worktree_path/source branch, different from main/control and the delivery worktree; verify actual checkout before writable dispatch. This applies to serial as well as concurrent product edits.
- Ordinary coordinator configuration/atomic writes/serial merge rules → mstar-iteration/references/phase-2-worktree-lease.md.

## Why this exists

Host dispatch can satisfy **「N Assignments ⇒ N invokes in one message」** while every writer still shares **one checkout directory**. That may satisfy `mstar-dispatch-gates` tool concurrency but **violates** same-repo write isolation.

**N parallel invokes ≠ parallel-safe.** Worktree isolation is a **separate, earlier** gate.

## Mode switch (do not carry single-track habits)

Serial single-plan waves (one feature branch, one feature worktree, PM merging via the delivery worktree) do **not** authorize multi-writer parallel tracks without re-running this **L2** gate.

When the round adds a second **concurrent** writable implement track on the **same business repo** within one plan, treat it as a **mode switch** — even if earlier plans in the iteration were serial or L1 already assigned each plan its own feature worktree.

## Pre-dispatch checklist (HARD)

Before the **first** concurrent writable implement dispatch in a round:

1. **Re-read repo parallel rules** — root `AGENTS.md` and `{HARNESS_DIR}/AGENTS.md` for branch / worktree / merge-order constraints not duplicated in harness skills.
2. **Confirm PM checkout** — PM thread operates the **delivery worktree** (dedicated detached checkout at the delivery line); the primary checkout (main worktree) keeps its recorded **`Main worktree branch`** and never switches. **Do not** `checkout` topic / feature branches in the PM **primary cwd** to "help" implementers.
3. **Create isolation** — from the realpath of the Git top-level, for each writable track: `mkdir -p ../<repo>.worktrees && git worktree add ../<repo>.worktrees/<track-slug> <branch>` (or equivalent checkout-isolation capability) **before** dispatch. `<repo>` is the repo basename; create a new branch with `-b <branch>` when needed. Each writable track's Assignment front matter **must** declare its absolute `worktree_path`.
4. **Verify paths exist** — for each track: directory exists; `git -C <path> branch --show-current` matches the Assignment's `working_branch`.
5. **Final-tree readiness (HARD, two checkpoints)** — path/branch alignment proves isolation, not readiness. Before dispatch, validate the existing candidate final tree with `mstar worktree verify --delivery-check <json>`; a new wave with no commits yet records the final-tree check as **pending** and may claim only isolation readiness. After the wave produces its final HEAD, and before task completion, dependency release or publication, run the final-tree check once on that HEAD with a command that installs dependencies, builds and runs scoped tests. Intermediate commits do not block dispatch or publication; explicit per-commit validation is a local bisect/release diagnostic only.
6. **Retain track ownership** — before L2 dispatch, PM records every track's Assignment `working_branch` in the governing plan row **`metadata.track_branches: string[]`** (ACTIVE: store execution authority graph). Retain these branches while the lifecycle is active; the main-residency check consumes this record. Tracks hold no row-level execution leases.
7. **Assignment declaration** — the parallel shape is the schema's own front-matter list: `worktree_path` (one absolute checkout per track) plus `working_branch` (one entry per track, or one shared value for all); ≥2 `worktree_path` entries is the only parallel declaration a gate reads — no marker key exists.
8. **Merge order** — when tracks may touch overlapping paths (shared packages, migrations, lockfiles), PM assigns **explicit sequential merge order** before dispatch.

## PM primary cwd invariants

| Allowed (PM thread) | Forbidden (PM thread) |
|---------------------|----------------------|
| operate the **delivery worktree** (dedicated detached checkout at the delivery line) for merges and tracked-result commits | `git checkout` any branch in the **primary cwd** — the main worktree never leaves its recorded **`Main worktree branch`** |
| `git worktree add` / `list` / `remove` | `commit` product code in the main or delivery checkout (product source → feature worktree) |
| read-only inspection inside worktrees | switch primary cwd to an implementer feature branch |

## Leaf implementer invariants

- **Before first** repo `Write` / `commit`: `cd` to the Assignment's `worktree_path`.
- **Never** implement in PM's delivery checkout when Assignment names a different `worktree_path`.
- Completion Report: **`Worktree path used`** (absolute) + **`Working branch used`**.

## Common anti-patterns

| Looks compliant | Actually wrong |
|----------------|----------------|
| Two Task invokes in one message | Both writers share the default repo root checkout, or their distinct paths and branches are read as readiness while the final-tree check is red |
| Assignment declares only `working_branch` | No `worktree_path`; subagent inherits PM cwd |
| `git checkout -b feature/...` on shared checkout | Branch exists but **no** directory isolation |
| Sibling worktree root exists | Per-track subdirs missing — empty root ≠ isolation |
| Prior serial plans succeeded | Assumes parallel needs no worktree setup, or that a serial wave waives the final-tree check |

## Emit-zero until ready

If worktrees are not created and verified, **`Subagent invokes issued: 0`** for that implement batch — same discipline as `mstar-dispatch-gates` emit-zero for incomplete parallel QC batches.

## After parallel dev (pointer)

Before verification or optional unified review: merge all tracks to one **`working_branch` HEAD** — parent skill §「单一待审 Git 快照」.

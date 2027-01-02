# Worktree isolation layers (L1 vs L2)

Two complementary **worktree** isolation layers coexist. Do **not** conflate them with SDD **review** layers (implementation, bounded verification, optional unified review, and activated acceptance).

| Layer | Scope | When | Mechanism |
|-------|-------|------|-----------|
| **L1** | Cross-plan (iteration Phase 2) | Ready tracks implement concurrently | **Main-worktree control root** (process SSOT) + **delivery worktree** (PM-designated detached checkout) + distinct **feature worktrees** from run ledger `tracks[].worktree` / `tracks[].branch`; `merge.lock` coordination |
| **L2** | Within-plan | Same `plan_id`, same business repo, **≥2 concurrent writable implement tracks** | **`references/parallel-writable-pre-dispatch.md`** — distinct absolute **`worktree_path`** per track |

**Stacking rules**

- Default **L1** capacity is **one writable track per plan**. If one plan runs **≥2** concurrent writable tracks, each track **also** satisfies **L2**; L1 does **not** replace L2.
- L1 applies to iteration Phase 2 source/delivery isolation unless an explicit applicable `Worktree mode: waived` exception exists. Any single-plan wave with multiple writable tracks still satisfies L2; run ledger track fields, not a per-row lease, supply track checkout facts.
- Cross-plan **delivery merge** onto the delivery line (run `target`, layer ref, or the base ref before the first accepted layer) remains **serial** (run `merge.lock` and `mstar run land`) even when L1 feature implementation runs in parallel.

### Main-worktree control root, delivery worktree, feature worktree (iteration / L1)

The delivery checkout is established at Phase 2 entry; the bounded Phase 1 uncommitted-document exception does not switch main. Track fields are recorded with `mstar run track`; field semantics → `mstar-artifacts`. No per-plan claim/bind session protocol.

| Checkout | Checked-out branch | Path recorded | Writable role |
|----------|-------------------|---------------|---------------|
| **Control root** = the **primary checkout** (main worktree) | the plan's front matter `main_worktree_branch` (never a lifecycle-owned branch; never switched) | derived from Git (`readMainWorktree`); branch expectation recorded as `main_worktree_branch: <branch>` in the plan front matter | **Forbidden** for product edits — process-SSOT holder + Git-control cwd only |
| **Delivery worktree** | **None — detached** at the delivery line (run `target` / current layer ref, else run `base`) | PM-designated absolute path in run/plan coordination note and Assignments (repository sibling path, not `{HARNESS_DIR}`) | Sole merge cwd for serial delivery merges (serialized by `merge.lock` / `mstar run land`) + tracked-result commits (compound and Phase 3 specs/ADR promotion); **no product-source edits** |
| **Feature worktree** (per track) | Track `branch` from run ledger | Run ledger `tracks[].worktree` (and Assignment `worktree_path`), recorded via `mstar run track --run <id> --track <id> --worktree <abs> --branch <branch>` | **Required cwd** for product/source edits |

**Feature-worktree dependency readiness:** a feature worktree may resolve shared dependencies (installed `node_modules`, another package's built `dist`) from another checkout — a false-green risk recorded in `docs/knowledge/tooling-decisions/worktree-dependency-dist-isolation.md`; before accepting plan evidence run the task's own module-resolution check (dependency presence in that checkout plus the consuming package's build/import), and no generic launch refusal is imposed, since it would reject legitimate git/node-only commands — this is the recorded explicit waiver of the probe-enforcement demand.

### Harness path SSOT under default gitignore (L1) — three write domains

Default process artifacts are **gitignored** (`mstar-conventions`「Git 跟踪策略」); `git worktree add` does **not** copy them into a new checkout. A worktree's `.mstar/` is **not** categorically non-writable — writability is decided per domain. This is the **sole** three-domain statement in the skill corpus; other skills point here instead of restating it.

**Process coordination files** (gitignored: `runs/` (`{RUNS_DIR}` — `ledger.json` / `ledger.md` / `merge.lock`), `planboard.md`, `notes/` (`{NOTES_DIR}`), authored `plans/`, `sdd/`, `iterations/`) live at the control root = the **primary checkout** (main worktree) and are **never** written directly from a feature checkout: address them only through absolute control-root paths or `mstar run` / `mstar planboard` public verbs, and never bootstrap a second process copy under any worktree. Repository `collaboration.db` is written only through `mstar issue` / `mstar milestone` / `mstar store collaboration` verbs, never by hand-editing DB files. **Tracked results** (Git-following: `{KNOWLEDGE_DIR}`, `{SPECS_DIR}`, `{HARNESS_DIR}/AGENTS.md`, `CONCEPTS.md`) are readable from any worktree and written where the target branch is checked out (per-plan compound and Phase 3 specs/ADR promotion → the delivery worktree), then committed on that branch. **Product source** (repository code) is writable in the feature worktree on its track branch only.

**Control harness root** = `<main-repo-root>/{HARNESS_DIR}/` — resolved from Git (the main worktree), never from a recorded state field. Discover it instead of guessing: `mstar harness paths` reports `controlRoot` / `controlHarnessDir` / `linkedWorktree` (resolution order → **`mstar-conventions/references/path-resolution.md` § Harness root**). A linked checkout without `.mstar/` is **not** an uninitialized harness.

**Hard rules**

- The PM-designated delivery worktree path **MUST** differ from the main worktree (control root) and from every run ledger track worktree — never merge from the main checkout, never product-edit the delivery checkout.
- Main-worktree residency (engine check below): the main worktree's attached branch must equal the plan front matter's `main_worktree_branch` (recorded before lifecycle work; never invented from the current branch at check time) and must not be claimed by another active run track. Never create a branch or switch main to make a residency check pass; `base` is a creation/merge anchor, never a residency fact.
- A feature worktree's same-looking `{HARNESS_DIR}` path is **not** the SSOT — **never** treat it as the source of plans/notes/SDD, and **never** bootstrap a second process copy there.
- Before writable dispatch, absolute `worktree_path` and `working_branch` appear in leaf Assignments and run ledger track fields (`mstar run track`). Missing/corrected track fields are updated with `mstar run track` while matching real checkout ownership.
- Plan Path and SDD dir are absolute control-root paths; do not resolve a feature checkout's ignored harness as process SSOT.
- Validate the actual source checkout/branch and run ledger track ownership (`merge.lock` for serialized ledger mutations), not a per-plan session/holder or ceremonial lease.

#### Worktree mode: waived — anti-pattern (forbidden)

- Inferring `Worktree mode: waived` because “feature worktree has no plans” under default gitignore. Correct response: keep feature worktrees; route harness I/O through control absolute paths. Missing shared safe coordination authority → **`Plan parallelism: serial`** only — that is a **separate** gate and does **not** waive worktree isolation.

**Naming conventions (PM / ops; examples only — paths MUST be canonical absolute)**

1. **Control root** — always the **primary checkout** (main worktree), derived from Git (`readMainWorktree`); never a PM-designated alternative checkout; PM passes the recorded **`main_worktree_branch`** unchanged in writable Assignments.
2. **Delivery worktree** — one dedicated **detached** linked checkout at the delivery line, distinct from the main worktree and every track worktree, recorded in the run/plan coordination note; sole merge cwd for the iteration.
3. **Feature worktree (per track)** — `../<repo>.worktrees/` (outside the checkout, e.g. `../<repo>.worktrees/<track-id>-<slug>`) is the recommended default for self-created worktrees. From the realpath of the Git top-level create with `mkdir -p ../<repo>.worktrees && git worktree add ../<repo>.worktrees/<track-id>-<slug> -b <branch>` and record with `mstar run track --run <id> --track <track-id> --worktree <abs> --branch <branch>`. Host-managed linked worktrees outside that root are also valid writable checkouts because the primary checkout (`main`) remains the sole control-root SSOT (never bootstrap `.mstar/` inside any worktree); delete non-main worktrees only after landing. In-repo `.worktrees/` is a legal explicit override. Assignment `worktree_path` / `working_branch` must match ledger `tracks[].worktree` / `tracks[].branch` and actual checkout facts; corrections use `mstar run track`, never manual ledger edits.
4. **L2 track worktrees (within-plan)** — additional distinct directories per parallel implement track under the **same** plan (see **`references/parallel-writable-pre-dispatch.md`**), each with its own PM-approved **`working_branch`**.

> **Engine check (isolation modes):** `mstar worktree verify --entry --run <id>` checks run-entry branch scope (`base` / `target` / first track branch), plan header `main_worktree_branch`, main-worktree residency and active run-track branch conflicts (accepts `--run` only; refuses plan selectors and `--main-branch`). `mstar worktree verify <plan-id> --run <id>` (or `--plan <plan-id> --run <id>`) checks L1 facts from that ledger track: track present, main residency, `tracks[].worktree` non-empty and distinct from main, checkout branch matching `tracks[].branch` (override main expectation with `--main-branch <branch>`). Standalone L1 passes no delivery path to the engine check, so PM still proves delivery-worktree distinctness by Git path/HEAD inspection.

> **Engine check (exclusive sibling modes):** each of `--l2 --tracks <json>` (L2 parallel writable tracks; refuses `--run`, `--plan` and `--main-branch`), `--delivery-check <json>` (final PR tree `{repo, head, testCommand, timeoutMs?}` in one temporary detached checkout; conflicts with every other selector) and `--control-clean [--harness <path>]` is exclusive. `--control-clean` checks the main worktree's tracked-change gate (`worktree.main.tracked-changes`) before writable dispatch and compound/close commits: committable tracked changes in main fail every linked checkout, ignored paths never count, and a control root resolving no `{HARNESS_DIR}` skips; it accepts only `--harness` as an anchor. Serial delivery-merge exclusion is separately enforced by `merge.lock` / `mstar run land`. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

# Worktree isolation layers (L1 vs L2)

Two complementary **worktree** isolation layers coexist. Do **not** conflate them with SDD **review** layers (implementation, bounded verification, optional unified review, and activated acceptance).

| Layer | Scope | When | Mechanism |
|-------|-------|------|-----------|
| **L1** | Cross-plan (iteration Phase 2) | Ready rows implement concurrently | **Main-worktree control root** (process SSOT) + **delivery worktree** (`delivery_worktree_path`) + distinct **feature worktrees** from ordinary row source metadata; atomic coordination |
| **L2** | Within-plan | Same `plan_id`, same business repo, **≥2 concurrent writable implement tracks** | **`references/parallel-writable-pre-dispatch.md`** — distinct absolute **`worktree_path`** per track |

**Stacking rules**

- Default **L1** capacity is **one writable track per plan**. If one plan runs **≥2** concurrent writable tracks, each track **also** satisfies **L2**; L1 does **not** replace L2.
- L1 applies to iteration Phase 2 source/delivery isolation unless an explicit applicable `Worktree mode: waived` exception exists. Any single-plan wave with multiple writable tracks still satisfies L2; source metadata, not a per-row lease, supplies row checkout facts.
- Cross-plan **delivery merge** onto the delivery line (`delivery.head_ref`, or the registered `branch.base` before the first accepted layer) remains **serial** (store.db `execution_integration_leases`) even when L1 feature implementation runs in parallel.

### Main-worktree control root, delivery worktree, feature worktree (iteration / L1)

The delivery checkout is established at Phase 2 entry; the bounded Phase 1 uncommitted-document exception does not switch main. Source metadata and direct completion procedure → `mstar-iteration/references/phase-2-worktree-lease.md`; field semantics → `mstar-artifacts`. No per-plan claim/bind protocol.

| Checkout | Checked-out branch | Path recorded | Writable role |
|----------|-------------------|---------------|---------------|
| **Control root** = the **primary checkout** (main worktree) | the plan's front matter `main_worktree_branch` (never a lifecycle-owned branch; never switched) | **not a recorded state field** — derived from Git (`readMainWorktree`); the branch is recorded once as `main_worktree_branch: <branch>` in the plan front matter | **Forbidden** for product edits — process-SSOT holder + Git-control cwd only |
| **Delivery worktree** | **None — detached** at the recorded delivery line (`delivery.head_ref`, else `delivery.base_sha`, else the registered `branch.base` commit) | `delivery_worktree_path` (ACTIVE store-backed workflow view) — canonical **repository root** (not `{HARNESS_DIR}`) | Sole merge cwd for serial delivery merges (store `execution_integration_leases`) + tracked-result commits (per-plan compound and Phase 3 specs/ADR promotion); **no product-source edits** — merge-ready fixes use a feature worktree |
| **Feature worktree** (per plan) | Plan's Working branch | Row `metadata.worktree_path` (ACTIVE plan view) | **Required cwd** for product/source edits |

**Feature-worktree dependency readiness:** a feature worktree may resolve shared dependencies (installed `node_modules`, another package's built `dist`) from another checkout — a false-green risk recorded in `docs/knowledge/tooling-decisions/worktree-dependency-dist-isolation.md`; before accepting plan evidence run the task's own module-resolution check (dependency presence in that checkout plus the consuming package's build/import), and no generic launch refusal is imposed, since it would reject legitimate git/node-only commands — this is the recorded explicit waiver of the probe-enforcement demand.

### Harness path SSOT under default gitignore (L1) — three write domains

Default process artifacts are **gitignored** (`mstar-conventions`「Git 跟踪策略」); `git worktree add` does **not** copy them into a new checkout. A worktree's `.mstar/` is **not** categorically non-writable — writability is decided per domain. This is the **sole** three-domain statement in the skill corpus; other skills point here instead of restating it.

**Process SSOT** (gitignored: `store.db`, `notes/` (`{NOTES_DIR}`), authored `plans/`, `sdd/`, `iterations/`, `archived/`; retired `status.json` / workflow snapshots / legacy session JSON have no reader or writer and are never imported) lives at the control root = the **primary checkout** (main worktree) and is **never** writable from a worktree: address it only through absolute control-root paths, and never bootstrap a second process-SSOT copy under any worktree. **Tracked results** (Git-following: `{KNOWLEDGE_DIR}`, `{SPECS_DIR}`, `{HARNESS_DIR}/AGENTS.md`, `CONCEPTS.md`) are readable from any worktree and written where the target branch is checked out (per-plan compound and Phase 3 specs/ADR promotion → the delivery worktree), then committed on that branch. **Product source** (repository code) is writable in the feature worktree on `working_branch` only.

**Control harness root** = `<main-repo-root>/{HARNESS_DIR}/` — resolved from Git (the main worktree), never from a recorded state field. Discover it instead of guessing: `mstar harness paths` reports `controlRoot` / `controlHarnessDir` / `linkedWorktree` (resolution order → **`mstar-conventions/references/path-resolution.md` § Harness root**). A linked checkout without `.mstar/` is **not** an uninitialized harness.

**Hard rules**

- Registered `delivery_worktree_path` (ACTIVE store-backed workflow view) **MUST** differ from the main worktree (control root) and from row `metadata.worktree_path` — never merge from the main checkout, never product-edit the delivery checkout.
- Main-worktree residency (engine check below): the main worktree's attached branch must equal the plan front matter's `main_worktree_branch` (recorded before the lifecycle writes; never invented from the current branch at check time) and must not be owned by any non-terminal workflow (delivery, plan or track). Never create a branch or switch main to make a residency check pass; `branch.base` is a creation/merge anchor, never a residency fact.
- A feature worktree's same-looking `{HARNESS_DIR}` path is **not** the SSOT — **never** treat it as the source of plans/status/SDD, and **never** bootstrap a second process-SSOT copy there.
- Before writable dispatch, absolute Worktree path/Working branch appear in leaf Assignments and ordinary row source metadata. Missing/corrected facts use revisable prepare.
- Plan Path and SDD dir are absolute control-root paths; do not resolve a feature checkout's ignored harness as process SSOT.
- Validate the actual source checkout/branch and atomic coordination authority, not a per-plan session/holder or ceremonial prepare record.

#### Worktree mode: waived — anti-pattern (forbidden)

- Inferring `Worktree mode: waived` because “feature worktree has no plans” under default gitignore. Correct response: keep feature worktrees; route harness I/O through control absolute paths. Missing shared safe coordination authority → **`Plan parallelism: serial`** only — that is a **separate** gate and does **not** waive worktree isolation.

**Naming conventions (PM / ops; examples only — paths MUST be canonical absolute)**

1. **Control root** — always the **primary checkout** (main worktree), derived from Git (`readMainWorktree`); never a PM-designated alternative checkout, never a recorded state field; PM passes the recorded **`main_worktree_branch`** unchanged in writable Assignments.
2. **Delivery worktree** — one dedicated **detached** linked checkout at the delivery line, distinct from the main worktree, recorded once as registered `delivery_worktree_path` (ACTIVE store-backed workflow view); sole merge cwd for the iteration.
3. **Feature worktree (per plan)** — one distinct subdirectory under the sibling root **`../<repo>.worktrees/`**, outside the checkout, per active `plan_id` (e.g. `../<repo>.worktrees/<plan-id>-<slug>`). The root is `<parent-of-repo-root>/{repo-basename}.worktrees/`, where repo root is the realpath of the Git top-level. From that repo root, create with `mkdir -p ../<repo>.worktrees && git worktree add ../<repo>.worktrees/<plan-id>-<slug> -b <branch>`. This keeps linked checkouts out of the repository scan/edit surface. In-repo `.worktrees/` remains a legal explicit override; registered absolute source and cleanup paths are location-agnostic. Assignment `worktree_path` / `working_branch` must match row `metadata.worktree_path` / `metadata.working_branch` and actual checkout facts; missing/corrected source scope uses ordinary prepare, never a holder or claim.
4. **L2 track worktrees (within-plan)** — additional distinct directories per parallel implement track under the **same** plan (see **`references/parallel-writable-pre-dispatch.md`**), each with its own PM-approved **`working_branch`**.

> **Engine check:** `mstar worktree verify` owns the engine-enforced checkout facts — workflow entry (`--workflow <id> --entry`: branch metadata, main residency, recorded delivery checkout exists detached at the recorded delivery line and clean, merge-lease state), per-plan L1 (`--workflow <id> --plan <plan-id>`: main residency; main/control, source-metadata and delivery checkouts pairwise distinct; actual branch alignment; plus the workflow's merge-lease fact) and L2 (`--l2 --tracks <json>`: parallel writable tracks). These are factual isolation checks scoped to that engine-enforced subset, not per-row session/lease/seal admission, and not clearance of the full pre-dispatch checklist. `--control-clean` checks the control root's tracked-change gate: run it before a writable dispatch and before compound/close commits — it refuses with `worktree.main.tracked-changes` while the main worktree carries committable changes, a verdict that is repository-global: it is read from the one Git main worktree every linked checkout and factory cell shares — so any committable tracked change in that main checkout fails every cell — while ignored paths (`.mstar/**`) never count and any work — committed or uncommitted — in a linked feature/delivery checkout is that checkout's business, and a cell that cannot prove its control root refuses `worktree.main.unresolved`; it refuses every other selector (`--plan`, the plan-id argument, `--workflow`, `--l2`, `--tracks`, `--entry`, `--main-branch`, `--control`) instead of silently skipping it, and only `--harness` combines (it names the harness asked about). A control root that resolves no `{HARNESS_DIR}` (`.mstarc` `harness_dir` → `.mstar/` → `.agents/` → `.plans/`/`plans/`) has no control-root contract and skips. Workflow-wide delivery merge exclusion and serial real merge proof remain distinct requirements. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

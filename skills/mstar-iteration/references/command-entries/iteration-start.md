# `iteration-start` command entry

Shared invariants remain in `command-shared-invariants.md`; phase procedures remain in their owning references.

### Arguments

`/iteration-start [direction] [pause]` — a token exactly `pause` (case-insensitive) stops after Phase 1 (lock + delivery worktree) so `/iteration-drive` can resume later; the remaining tokens join into `direction`, a free-text hint that narrows the candidates and seeds `grill-me` without locking the direction. Without `pause`, auto-continue through execute, iteration-close, whole-chain proof and Workflow Close Out.

### Completion and execution

Phase 1 is complete only when the current prototype design is approved, the selected Review & Edit roles have returned (writing-specialist last) and PM locks the package — not when the files are first written.

1. In a Plan-mode session, execute the active host reference's plan-mode bridge for `mstar-iteration` Phase 1 instead of the non-Plan step, then continue. A session-plan carrier is UX, not a formal draft, and design approval is not Build authorization.
2. On the non-Plan path, execute `mstar-iteration/references/phase-1-prepare.md` §1.1–§1.6 end to end: research → 2–4 candidates → interactive direction lock through bundled `skills/grill-me/SKILL.md` (seed with `direction`; never auto-lock; never default branch policy to `main`/`master`; confirm `pr_merge_policy` — `reviewed-auto` / `reviewed-bot` / `owner-gated`, never defaulted, recorded in compass frontmatter and `## Decisions` with `source`) → retained prototype approved at its current revision → formal compass/plans → workflow registration + coordinator seat → `direction-lock` host action → selected Review & Edit (product-manager → architect → writing-specialist) → PM lock.
3. Print the §1.6 checklist in full; clear pre-delivery-worktree items before the delivery step, then mark the delivery item once the detached delivery checkout is recorded.
4. **Assignment preflight** before every role invoke → `mstar-iteration/references/command-shared-invariants.md`.
5. Build the delivery worktree from `mstar-iteration/references/phase-2-worktree-lease.md` §2.3 steps 1–6 plus the `phase-1-lock` anchor at its tail. Branch anchors live in compass frontmatter and the ACTIVE workflow; the plan header records the actual main worktree branch; nothing is pushed.
6. Without `pause`, continue through `iteration-drive`; with `pause`, stop and say `/iteration-drive` resumes.

### Report

Iteration id, locked direction and branch policy, recorded `pr_merge_policy`, plan list, role selection (include/skip reasons with actual returns) and Phase 1 lock evidence — or, with `pause`, the resume instruction.

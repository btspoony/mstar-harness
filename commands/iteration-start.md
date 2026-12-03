---
name: iteration-start
description: "Start a new harness iteration — research, interactive direction lock, retained design prototype and confirmation, compass/plans, selected specialist Review & Edit, PM lock, detached delivery worktree — then auto-continue through execute, iteration-close, whole-chain proof and Workflow Close Out unless `pause` is given."
input: "[direction] [pause]"
---

# Start Iteration

## Entry

- Work mode: `lead`
- View: `project-manager`
- Boot: `mstar-harness-core` → `references/entry-contract.md` → `mstar-roles` → `references/project-manager.md` → `mstar-iteration` (route map: **start** → `references/phase-1-prepare.md`) → `mstar-phase-gates` + `mstar-dispatch-gates` → `mstar-conventions` / `mstar-artifacts` → `mstar-host` → active host reference (a host Plan-mode session also loads that host's plan-mode bridge)
- Exit: lifecycle completion (start locked, then execute → iteration-close → whole-chain proof → Workflow Close Out)

Phase 1 of a new iteration. **Phase 1 is complete only when the current prototype design is approved, the selected Review & Edit roles have returned (writing-specialist last) and PM locks the package — not when the files are first written.**

## Args

`/iteration-start [direction] [pause]` — a token exactly `pause` (case-insensitive) stops after Phase 1 (lock + delivery worktree) so `/iteration-drive` can resume later; the remaining tokens join into `direction`, a free-text hint that narrows the candidates and seeds `grill-me` **without** locking the direction. Without `pause`, auto-continue through execute, iteration-close, whole-chain proof and Workflow Close Out.

## Execute

1. **Plan-mode session?** Execute the active host reference's plan-mode bridge for `mstar-iteration` Phase 1 **instead of step 2**, then continue with steps 3–6. A session-plan carrier is UX, not a formal draft, and design approval is not Build authorization.
2. **Phase 1 (non-Plan path)** — execute **`mstar-iteration/references/phase-1-prepare.md`** §1.1–§1.6 end to end: research → 2–4 candidates → **interactive** direction lock through the bundled `skills/grill-me/SKILL.md` (seed it with `direction`; never auto-lock; never default the branch policy to `main`/`master`; confirm `pr_merge_policy` — `reviewed-auto` (local `mstar-pr-loop`) / `reviewed-bot` (attached bot reviews per its trigger mode) / `owner-gated`, never defaulted, recorded in compass frontmatter and `## Decisions` with `source`) → retained prototype approved at its current revision → formal compass/plans → workflow registration + coordinator seat → `direction-lock` host action → selected Review & Edit (product-manager → architect → writing-specialist last) → PM lock.
3. **Phase 1 completion checklist** — print the §1.6 checklist in full; clear its pre-delivery-worktree items before step 5, then mark the delivery item once the detached delivery checkout is recorded in step 5.
4. **Assignment preflight** before every role invoke → **`mstar-iteration/references/command-shared-invariants.md`**.
5. **Delivery worktree** → **`mstar-iteration/references/phase-2-worktree-lease.md`** §2.3 checklist steps 1–6 plus the `phase-1-lock` anchor at its tail; branch anchors live in the compass frontmatter and the ACTIVE workflow, the plan header records the actual `Main worktree branch`, and nothing is pushed (the delivery line advances only through completion).
6. **Continue**: no `pause` → execute **`iteration-drive`** for the lifecycle: execute (including layer publication) → iteration-close → whole-chain proof → Workflow Close Out. With `pause` → stop here and say `/iteration-drive` resumes.

## Report

Iteration id, locked direction and branch policy, the recorded `pr_merge_policy`, plan list, role selection (include/skip reasons with the actual returns) and Phase 1 lock evidence — or, with `pause`, the resume instruction.

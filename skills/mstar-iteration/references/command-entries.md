# Iteration command entries

This reference owns the command-specific arguments, completion boundaries and report shapes for `iteration-start`, `iteration-drive` and `iteration-loop`. Shared invariants remain in `command-shared-invariants.md`; phase procedures remain in their owning references.

## `iteration-start`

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

## `iteration-drive`

### Arguments and completion

Accepts no arguments: reject a nonempty invocation before boot and name the supported no-argument form. A leaf executor that receives this command refuses it on role grounds (`mstar-dispatch-gates`) and never promotes itself to PM.

Drive the selected iteration to completion with one primary coordinator. Not Done until whole-chain proof and Workflow Close Out; iteration-close, an open layer PR, a merge-ready exit or a single merge is not delivery.

### Execution

Follow `mstar-iteration` § Phase route map / Phase transition gates: execute (including layer publication) → iteration-close → whole-chain proof → Workflow Close Out, loading only the current action's detail and printing its required headers. Optional PR helper discovery → `mstar-iteration/references/pr-helper-discovery.md`; non-`mstar-*` helpers stay out of the `mstar-*` load order. Continuous execution → `mstar-iteration` §2.6.

When every row is Done and the compass `PR stack` record shows a reviewed range that is not published, load the delivery-only recovery in `mstar-iteration/references/phase-2-worktree-lease.md` §2.0「Resume with every row Done」for that range.

Merge is authorized by the compass `pr_merge_policy`, never by flow completeness. `reviewed-auto` requires a settled, posted `ship it` report for the current head and, when an external bot is attached, that bot's own passing verdict on the same head; neither substitutes for the other. `reviewed-bot` starts no local loop and uses the attached bot's newest passing review on the current head. `owner-gated` requires the human owner's explicit approval for the current head. The exact predicate, waiver and unresolved-thread gate live in `mstar-roles/references/project-manager/pr-delivery.md`.

### Report

Iteration id, plans completed, compound summary, layer PRs and per-layer merge-ready evidence, recorded `pr_merge_policy`, the merge-authorization evidence, unresolved-conversation thread enumeration and any two confirmations, and Workflow Close Out evidence (`completed` + `ended_at`, root unregister, projections consistent).

## `iteration-loop`

### Arguments

`/iteration-loop [direction] [scale]` — a trailing token exactly `S` / `M` / `L` / `XL` (case-insensitive) is `scale`, default `M`; the remaining text is `direction` (a lone scale token means empty direction). Scale budgets business plans only (`S` 1 / `M` 2–3 / `L` 3–4 / `XL` >4); rules and exclusions → `mstar-iteration/references/autonomous-direction-lock.md` § Scale budget.

### Completion and execution

The explicit autonomous opt-in replaces the interactive direction dialogue. Sibling entries: `/iteration-start` locks interactively; `/iteration-drive` resumes a locked iteration. Done = whole-chain proof + Workflow Close Out.

1. Execute `mstar-iteration/references/phase-1-prepare.md` §1.1–§1.6 with `Direction lock mode: autonomous` (ranking, branch + `pr_merge_policy` policy resolution, prototype disposition → `references/autonomous-direction-lock.md`). Retain a prototype with format rationale and autonomous disposition; never fabricate user approval. Do not read `skills/grill-me/SKILL.md`.
2. Host Plan-mode permissions still apply. Print the §1.6 checklist, clear pre-delivery items before the §2.3 checklist, and mark delivery once the detached checkout is recorded. Session todo `phase-1-autonomous-start` closes when the compass is locked and delivery worktree recorded.
3. With no credible candidate and no `direction`, STOP and escalate; never invent a direction or default branch policy.
4. Continue through `iteration-drive` exactly. Continuous execution and STOP rules → `mstar-iteration` §2.6 + `command-shared-invariants.md`.

### Report

Iteration id, locked direction and scale, plans completed, compound summary, layer PRs, whole-chain proof and Workflow Close Out evidence.

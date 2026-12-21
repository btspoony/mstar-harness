# pm-iteration entry modes

Mode details for the `pm-iteration` skill entry; shared PM invariants, Assignment preflight, progress milestones and STOP rules live in `mstar-iteration/references/command-shared-invariants.md`. Mode resolution order is owned by `skills/pm-iteration/SKILL.md`.

## Resume and drive (active locked iteration)

An active/locked iteration exists and the user did not ask to start a new one. Invent no scope; a leaf executor that receives this route refuses on role grounds (`mstar-dispatch-gates`) and never promotes itself to PM.

Drive the selected iteration to completion with one primary coordinator. Not Done until whole-chain proof and Workflow Close Out; iteration-close, an open layer PR, a merge-ready exit or a single merge is not delivery.

Follow `mstar-iteration` § Phase route map / Phase transition gates: execute (including layer publication) → iteration-close → whole-chain proof → Workflow Close Out, loading only the current action's detail and printing its required headers. Optional PR helper discovery → `mstar-iteration/references/pr-helper-discovery.md`; non-`mstar-*` helpers stay out of the `mstar-*` load order. Continuous execution → `mstar-iteration` §2.6.

When every row is Done and the compass `PR stack` record shows a reviewed range that is not published, load the delivery-only recovery in `mstar-iteration/references/phase-2-worktree-lease.md` §2.0「Resume with every row Done」for that range.

Merge is authorized by the compass `pr_merge_policy`, never by flow completeness. `reviewed-auto` requires a settled, posted `ship it` report for the current head and, when an external bot is attached, that bot's own passing verdict on the same head; neither substitutes for the other. `reviewed-bot` starts no local loop and uses the attached bot's newest passing review on the current head.

`owner-gated` requires the human owner's explicit approval or recorded opt-in Owner-delegated `orche` PR Merge Sign-Off naming the exact PR and current head SHA. Exact predicates, waivers and unresolved-thread gates live in `mstar-roles/references/project-manager/pr-delivery.md`.

## Autonomous Phase 1

Only on an explicit user autonomous/unattended opt-in or an explicit scale token `S` / `M` / `L` / `XL` (case-insensitive, default `M`). `direction` is the remaining free text; a lone scale token means empty direction. Scale budgets business plans only (`S` 1 / `M` 2–3 / `L` 3–4 / `XL` >4); rules and exclusions → `mstar-iteration/references/autonomous-direction-lock.md` § Scale budget.

The explicit autonomous opt-in replaces the interactive direction dialogue. Interactive Phase 1 locks interactively; resume/drive resumes a locked iteration. Done = whole-chain proof + Workflow Close Out.

1. Execute `mstar-iteration/references/phase-1-prepare.md` §1.1–§1.6 with `Direction lock mode: autonomous` (ranking, branch + `pr_merge_policy` policy resolution, prototype disposition → `mstar-iteration/references/autonomous-direction-lock.md`). Retain a prototype with format rationale and autonomous disposition; never fabricate user approval. Do not read `skills/grill-me/SKILL.md`.
2. Host Plan-mode permissions still apply. Print the §1.6 checklist, clear pre-delivery items before the §2.3 checklist, and mark delivery once the detached checkout is recorded. The `phase-1-autonomous-start` milestone in Morning Star's own progress tracking closes once the compass is locked and the delivery worktree is recorded (do not invoke host Todo tools).
3. With no credible candidate and no `direction`, STOP and escalate; never invent a direction or default branch policy.
4. Continue through the resume/drive route exactly. Continuous execution and STOP rules → `mstar-iteration` §2.6 + `command-shared-invariants.md`.

## Interactive Phase 1

The default when no active locked iteration exists and the user did not opt into autonomous mode.

Phase 1 is complete only when the current prototype design is approved, the selected Review & Edit roles have returned (writing-specialist optional, last when selected) and PM locks the package — not when the files are first written.

1. In a Plan-mode session, execute the active host reference's plan-mode bridge for `mstar-iteration` Phase 1 instead of the non-Plan step, then continue. A session-plan carrier is UX, not a formal draft, and design approval is not Build authorization.
2. On the non-Plan path, execute `mstar-iteration/references/phase-1-prepare.md` §1.1–§1.6 end to end: research → 2–4 candidates → interactive direction lock through bundled `skills/grill-me/SKILL.md` (seed with `direction`; never auto-lock; never default branch policy to `main`/`master`; confirm `pr_merge_policy` — `reviewed-auto` / `reviewed-bot` / `owner-gated`, never defaulted, recorded in compass frontmatter and `## Decisions` with `source`) → retained prototype approved at its current revision → formal compass/plans → workflow registration + coordinator seat → `direction-lock` host action → selected Review & Edit (architect optional → writing-specialist) → PM lock.
3. Print the §1.6 checklist in full; clear pre-delivery-worktree items before the delivery step, then mark the delivery item once the detached delivery checkout is recorded.
4. **Assignment preflight** before every role invoke → `mstar-iteration/references/command-shared-invariants.md`.
5. Build the delivery worktree from `mstar-iteration/references/phase-2-worktree-lease.md` §2.3 steps 1–6 plus the `phase-1-lock` anchor at its tail. Branch anchors live in compass frontmatter and the ACTIVE workflow; the plan header records the actual main worktree branch; nothing is pushed.
6. After the Phase 1 lock, ask the user whether to continue into execute or stop at Phase 1. Continue → resume/drive route. Stop → end the turn with the Phase 1 report and the resume instruction (the `pm-iteration` entry resumes the locked iteration later).

## Report

Iteration id, mode (resume / autonomous Phase 1 / interactive Phase 1), locked direction and scale where applicable, branch policy, recorded `pr_merge_policy`, plan list, role selection (include/skip reasons with actual returns), Phase 1 lock evidence or resume/delivery evidence, layer PRs and per-layer merge-ready evidence, compound summary, the merge-authorization evidence, unresolved-conversation thread enumeration and any two confirmations, whole-chain proof and Workflow Close Out evidence (`completed` + `ended_at`, root unregister, projections consistent) as applicable.

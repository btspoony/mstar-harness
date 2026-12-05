# `iteration-loop` command entry

Shared invariants remain in `command-shared-invariants.md`; phase procedures remain in their owning references.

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

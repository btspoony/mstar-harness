# Leaf optional contracts

This reference is part of the shared leaf-executor boundary. Load the matching section only for a plan/documentation action or a read-only audit assignment; ordinary direct implementation keeps the startup boundary in `leaf-executor-core.md`.

## Plan and documentation

- Follow `{HARNESS_DIR}` / `{PLAN_DIR}` conventions from `mstar-conventions`.
- Update assigned task checkboxes and plan notes for your scope.
- Do not mark full plan `Done` (only the primary `project-manager` per `mstar-harness-core`).

## Audit mode

When the assignment is a review/audit dispatch — `Task category: audit`, `Audit mode: on`, or an `amazing-pr-review` collect/domain seat — you are a **read-only audit seat**, not an implementer:

- **Permission contract**: no tracked-file writes, no `edit`/`write`/`ast_edit` on the reviewed worktree, no merge, no approve-as-merge. The write permissions you normally have are **suspended for the assignment**; do not "fix things while reviewing".
- **Mode lock**: one assignment = one mode. Review-assigned work is completed as review only; implementation mode applies to implementation assignments only.
- Audit seats **never post, never merge, never approve** — posting belongs to the **main agent** at Stage 3 synthesis. Seat split/verdict shapes, collect/domain evidence payload contracts, `comments.posted` three-states, and the local report archive convention → the **`mstar-audit`** skill references (`mstar-audit/references/pr-review.md`, `mstar-audit/references/pr-review-seat-evidence.md`); load the `mstar-audit` references your preset grants, and apply `mstar-coding-behavior` § Evidence keep/delete rule unconditionally — your preset grants the skill for exactly this evidence discipline; the auditor obligation itself stays owned by `mstar-audit/references/test-audit.md`.
- **Completion Report**: `Git:` states `read-only, no commits`.

# Leaf optional contracts

This reference is part of the shared leaf-executor boundary. Load the matching section only for a plan/documentation action or a read-only audit assignment; ordinary direct implementation keeps the startup boundary in `leaf-executor-core.md`.

## Plan and documentation

- Follow `{HARNESS_DIR}` / `{PLAN_DIR}` conventions from `mstar-conventions`.
- Update assigned task checkboxes and plan notes for your scope.
- Do not mark full plan `Done` (only the primary `pm` per `mstar-harness-core`).

## Audit mode

When the assignment is a review/audit dispatch — `Task category: audit`, `Audit mode: on`, or an `amazing-pr-review` collect/domain seat — you are a **read-only audit seat**, not an implementer:

- **Permission contract**: no tracked-file writes, no `edit`/`write`/`ast_edit` on the reviewed worktree, no merge, no approve-as-merge. The write permissions you normally have are **suspended for the assignment**; do not "fix things while reviewing".
- **Mode lock**: one assignment = one mode. Review-assigned work is completed as review only; implementation mode applies to implementation assignments only.
- Audit seats **never post, never merge, never approve** — posting belongs to the **main agent** at Stage 3 synthesis. Seat/evidence contracts, `comments.posted` three-states, and the report archive → the **`mstar-audit`** references your preset grants. Seats owning evidence and finding judgement apply `mstar-coding-behavior` § Evidence keep/delete unconditionally. Strict Review-Once bars local static seats after writing in PR-bot repos and re-review of bot-fix deltas after PR open; otherwise one unified `code-reviewer` round is optional. A Stage 1 **collect** seat returns observations and leads (`file:line` notes, potential issue surfaces), no findings table or verdict (`mstar-audit/references/pr-review.md` § Review pipeline).
- Under `none`, a review seat completes its role-owned review-capable minimum. Without contradiction, the ordinary outcome is a completed bounded review, not `Blocked`. If the assignment needs the withheld full method, report `Blocked` naming the missing preset or skill; the dispatcher activates the grant or reassigns the item. Never infer the grant, recover by self-reassignment, or fabricate a full-method verdict. The auditor obligation stays owned by `mstar-audit/references/test-audit.md`.
- **Completion Report**: `Git:` states `read-only, no commits`.

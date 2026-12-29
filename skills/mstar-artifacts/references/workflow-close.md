# Run Close Out after a verified merge

> Responsibility: close a file-native run once its route's completion prerequisite is satisfied — a verified delivery merge for a PR route, or QC and PM Acceptance under the registered completion policy for a report-only workflow — writing the terminal ledger state, then handing off cleanup explicitly. Callers: iteration route (`mstar-iteration` SKILL.md「Phase route map」Workflow Close Out) and standalone routes in `mstar-artifacts/references/plan-management.md`. **Read `mstar-harness-core` first.** For a merge route `mergeable` ≠ merged — the engine cannot probe remote PR state, so the caller supplies the verified merge evidence.

| Route | Entry fact |
|---|---|
| Standalone development | Its own PR is merged; the caller verifies the merge association before closing. |
| Report-only | QC and PM Acceptance under the registered completion policy, with no PR and no merge. |
| Iteration | Every delivery PR is merged and accepted content is on `branch.target`; the primary coordinator owns per-PR evidence and `mstar-delivery/references/pr-delivery.md` gates. |

## Entry

1. Print `## Workflow Close Out`.
2. **Iteration:** Track the `workflow-close` milestone on Morning Star's own progress board without invoking host Todo tools; a standalone development close has no such milestone.
3. Resumable: close may run in a later session, and it is idempotent against an already archived run.

Ordered pipeline (HARD — fixed order, no skipping or inversion): **Terminal write → Projection reconciliation → Cleanup handoff.**

## Terminal write

```text
mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text> [--harness <abs>]
```

- Archive reads `{HARNESS_DIR}/runs/<id>/ledger.json`, marks the run terminal, and writes `ledger.md` atomically. An active `merge.lock` refuses with `run.merge-lock-active`; inspect the run with `mstar run status --run <id>` and resolve the holder first.
- Track scope is recorded with `mstar run track --run <id> --track <track-id> --worktree <abs> --branch <branch>`; the ledger is the authority, never hand-edit it.
- A completed close records the verified merge proof supplied by the caller; `failed`/`stopped` need no delivery evidence.

## Projection reconciliation

Align only the projections the selected route actually has to the archived ledger state:

1. the `{PLAN_DIR}` authored plan — every route
2. compass `## Plans` — an iteration route only; the iteration README is prose only, with no status registration rows
3. the collaboration issue rollup — where the project has issues
4. **Iteration only:** the compass `delivered` marker with its `## Roadmap Position` row and the milestone rollup, through the existing `mstar-collaboration` operations

- **Never** forge a `Done` row or close an open residual to match, and never slip new tracked product or documentation commits into the close — a newly found product fix opens its own authorized run.

## Cleanup handoff

Physical cleanup (delivery worktree / local branch / remote branch deletion) is an **explicit separate step** after Terminal write → Projection reconciliation — timing lane 2: the delivery surface is cleaned only after a valid terminal close plus a verified merge. It covers only the merge-backed resources of the development routes: a report-only close has none and records the handoff as not applicable. This file fixes only the order and the guards; it does not implement deletion:

- Cleanup is **never automatic** and never bypasses ownership or merge-evidence guards. The contract body (ownership, merge evidence, refusals, apply order) has one home → **`mstar-branch-worktree`**「Worktree / branch cleanup」; this section is only the call site.
- Inspect the archived run with `mstar run status --run <id>` and `mstar worktree verify --run <id>` before deleting anything; a squash-merged branch deletes only through the exact-proof cleanup route and **never** `git branch -D`. Missing or unverified proof → STOP → residue.
- Cleanup/close never releases an exclusion to force eligibility. Never hand-edit state or revive a transfer sequence.

The close-state gate checks **local state only** (valid terminal ledger shape); it does **not** verify remote merged evidence and does **not** check whether physical cleanup happened.

> **Engine check:** run `mstar run status --run <id>` (engine `readRunLedger`) — a read-only close-state probe over the local post-merge ledger state. On refusal, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Standalone plans and abandonment

A standalone run uses the same `mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text>` command — after its PR merges (`development`), or under its registered completion policy (`verification/report-only`).

## Evidence

Close is complete when the archived `{HARNESS_DIR}/runs/<id>/ledger.json` records the terminal outcome and narrative projections match. `mstar status snapshot` and `mstar run status --run <id>` are diagnostic/recovery reads rather than mandatory post-close steps. Record `workflow-close` complete on Morning Star's own progress board once verified.

## References

- When routing the close or judging a phase-transition boundary: route / transition-gate SSOT → `mstar-iteration` SKILL.md「Phase route map」+「Phase transition gates」; standalone routes → `mstar-artifacts/references/plan-management.md`
- Open when writing a close receipt, judging terminal ledger state, or needing lease semantics: `mstar-artifacts/references/status-and-residuals.md`
- Cleanup ownership / guard contract body (two timing lanes) → `mstar-branch-worktree`「Worktree / branch cleanup」

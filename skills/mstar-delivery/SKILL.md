---
name: mstar-delivery
description: "PR delivery: publish a PR, write or refresh its description, enforce push cadence, collect review/bot evidence, drive merge-ready, verify merge authorization, pass the unresolved conversation gate, and reconcile the head before merge. Read when publishing, landing, or closing out a PR."
---

# Morning Star Delivery (Layer 2 · PR delivery)

Owns external forge/PR interaction only. In-repo plans, ledgers, review artifacts and close → `mstar-artifacts` (`mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out); worktrees → `mstar-branch-worktree`; review loops → `mstar-pr-loop`.

## Load order

Read `mstar-harness-core` first for lifecycle and authorization. Read `mstar-branch-worktree` for branch/worktree needs, `mstar-host` for dispatch/host behavior, and `mstar-iteration/references/pr-stack.md` for iteration stacking.

## Workflow

- **OD-004:** `ADR: <path|none>` + Spec + Knowledge + `mstar audit health` + `mstar verify status --run <slug>`; persist packet/memo via `mstar verify init --run <slug>`.

1. Resolve the route and authorization source (`references/pr-delivery.md`, **Authorization source**); missing policy or approval is STOP.
2. Publish the PR on the registered head and base (`references/pr-delivery.md` § Publish the PR) with the body written from `references/pr-description.md`.
3. Observe CI/bot waves, batch fixes, push when idle, repeat merge-ready. No local re-review of bot-fix deltas.
4. Drive merge-ready, auth, thread gate, and head reconciliation; close via `mstar-artifacts` § Run Close Out and `mstar run archive`. At PR close, check OD-4 (`ask-first`; opt-in `skill_promotion_delegated` → `mstar-knowledge/references/regression-promotion-loop.md`).

## Decision Rules

- Merge-ready, green CI, bot success, or `ship it` alone never authorizes merge; each recorded policy keeps its own predicate in `references/pr-delivery.md` § Merge authorization.
- Once attached, a review bot stays a mandatory surface; standalone has no bot-score waiver. A bot finding is never waived by local `ship it`.
- Batch fixes (`references/pr-delivery.md` § Push cadence); verify idle CI/review waves before pushing.
- External forge/PR actions stay in this skill; in-repo plan, run-ledger, review-bundle and close artifacts stay with `mstar-artifacts`.

## Evidence

Record PR URL/number + head SHA, required CI and settled review/bot evidence on that head, declared `rollout_safety` evidence, merge-ready checklist, merge authorization source and conversation-gate result before merge. Report unresolved blockers with owner and recovery; merge is not lifecycle end.

## References

| When | Open |
|---|---|
| Publishing a PR, driving the merge-ready loop, reading review/bot evidence, checking merge authorization, the unresolved conversation gate, or head reconciliation | `references/pr-delivery.md` |
| Writing or refreshing the PR body (First line, Evidence, Visual evidence, Try, Untested, Open findings, Merge danger, iteration additions) | `references/pr-description.md` |

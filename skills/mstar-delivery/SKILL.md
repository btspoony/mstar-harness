---
name: mstar-delivery
description: "PR delivery: publish a PR, write or refresh its description, enforce push cadence, collect review/bot evidence, drive merge-ready, verify merge authorization, pass the unresolved conversation gate, and reconcile the head before merge. Read when publishing, landing, or closing out a PR."
---

# Morning Star Delivery (Layer 2 · PR delivery)

Owns external forge/PR interaction only. In-repo plan files, execution store rows, review artifacts, and Workflow Close Out belong to `mstar-artifacts` (`mstar-artifacts/references/workflow-close.md`); branch/worktree mechanics → `mstar-branch-worktree`; PR review loops → `mstar-pr-loop`.

## Load order

Read `mstar-harness-core` first for lifecycle and authorization authority. Read `mstar-branch-worktree` when a branch or worktree is needed (fix checkouts, push safety, cleanup); read `mstar-host` when dispatch or host behavior affects the turn. Iteration stacking → `mstar-iteration/references/pr-stack.md`.

## Workflow

1. Resolve the route and authorization source (`references/pr-delivery.md`, **Authorization source**); missing policy or approval is STOP.
2. Publish the PR on the registered head and base (`references/pr-delivery.md` § Publish the PR) with the body written from `references/pr-description.md`.
3. Observe CI/bot waves, batch fixes, push when idle, repeat merge-ready. No local re-review of bot-fix deltas.
4. Drive the merge-ready checklist, merge authorization, unresolved conversation gate, and head reconciliation in order; hand off post-merge close to `mstar-artifacts/references/workflow-close.md`.

## Decision Rules

- Merge-ready, green CI, bot success, or `ship it` alone never authorizes merge; each recorded policy keeps its own predicate in `references/pr-delivery.md` § Merge authorization.
- Once attached, a review bot stays a mandatory surface; standalone has no bot-score waiver. A bot finding is never waived by local `ship it`.
- Batch fixes per `references/pr-delivery.md` § Push cadence; verify idle CI/review waves before every push, and leave CI workflows untouched unless authorized.
- External forge/PR actions stay in this skill; in-repo plan, store, review-bundle, and close artifacts stay with `mstar-artifacts`.

## Evidence

Record the PR URL/number and current head SHA, required CI and settled review/bot evidence bound to that head, `rollout_safety` tier evidence when declared (`feature-flagged` / `reversible-migration` / `irreversible-contract`), merge-ready checklist status, exact merge authorization source, and conversation-gate result before merge. Report unresolved blockers with owner and recovery; merge is not lifecycle end.

## References

| When | Open |
|---|---|
| Publishing a PR, driving the merge-ready loop, reading review/bot evidence, checking merge authorization, the unresolved conversation gate, or head reconciliation | `references/pr-delivery.md` |
| Writing or refreshing the PR body (First line, Evidence, Visual evidence, Try, Untested, Open findings, Merge danger, iteration additions) | `references/pr-description.md` |

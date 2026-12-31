---
name: mstar-delivery
description: "PR delivery: publish a PR, write/refresh its description, enforce push cadence, collect review/bot evidence, drive merge-ready, verify merge authorization, pass the conversation gate, and reconcile the head. Read when publishing, landing, or closing a PR."
---

# Morning Star Delivery (Layer 2 · PR delivery)

Owns forge/PR interaction. In-repo plans, ledgers, review and close → `mstar-artifacts` (§ Run Close Out); worktrees → `mstar-branch-worktree`; loops → `mstar-pr-loop`.

## Load order

Read `mstar-harness-core` for lifecycle/authorization; `mstar-branch-worktree`, `mstar-host`, and `mstar-iteration/references/pr-stack.md` for worktrees, dispatch and stacking.

## Workflow

- **OD-004:** `ADR: <path|none>` + Spec + Knowledge + `mstar audit health` + `mstar verify status --run <slug>`; persist packet/memo via `mstar verify init --run <slug>` (ledger-free; no `mstar run init`).

1. Resolve the route and authorization source (`references/pr-delivery.md`, **Authorization source**); missing policy or approval is STOP.
2. Publish the PR on its head/base (`references/pr-delivery.md` § Publish the PR) with body from `references/pr-description.md`.
3. Observe CI/bot waves, batch fixes, push when idle, repeat merge-ready. No local re-review of bot-fix deltas.
4. Drive merge-ready, auth, thread gate (`mstar pr merge-gate --pr <n> [--run <id>]`) and head reconciliation; close via `mstar-artifacts` § Run Close Out. `mstar run archive` applies only to active run-ledger work; ledger-free Direct Contract records Knowledge disposition + `mstar verify doctor --app <app>`. Check OD-4 at PR close (`ask-first`; opt-in `skill_promotion_delegated` → `mstar-knowledge` regression-promotion-loop).

## Decision Rules

- Merge-ready, green CI, bot success, or `ship it` alone never authorizes merge; each policy keeps its predicate in `references/pr-delivery.md` § Merge authorization. `coordination.steering-unresolved` hard-blocks `run land`/`run archive`/`pr merge-gate`.
- Once attached, a review bot stays a mandatory surface; standalone has no bot-score waiver. A bot finding is never waived by local `ship it`.
- Batch fixes (`references/pr-delivery.md` § Push cadence); verify idle CI/review waves before pushing.
- External forge/PR actions stay here; in-repo plan, ledger, review-bundle and close artifacts stay with `mstar-artifacts`.

## Evidence

Record PR URL/number + head SHA, required CI and settled review/bot evidence on that head, `rollout_safety` evidence, merge-ready checklist, authorization source and conversation-gate result before merge. Report blockers with owner/recovery; merge is not lifecycle end.

## References

| When | Open |
|---|---|
| Publishing a PR, driving the merge-ready loop, reading review/bot evidence, checking merge authorization, the conversation gate, or head reconciliation | `references/pr-delivery.md` |
| Writing or refreshing the PR body (First line, Evidence, Visual evidence, Try, Untested, Open findings, Merge danger, iteration additions) | `references/pr-description.md` |

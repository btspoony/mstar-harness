# Iteration PR stack

Extends `mstar-delivery/references/pr-delivery.md`, which owns publish, push cadence, review, merge-ready, authorization and thread gates per PR. Read `mstar-harness-core` first.

## Layer

- A layer is one coherent task-reviewed range with one accountable plan; not every commit is a layer. A plan-scoped layer is published before the plan is `Done`; after merge, `mstar run land` proves the landing and then the plan is marked `Done`; its final layer carries tracked compound output.
- Close layers carry corpus promotion, split by document owner when oversized. A close layer requires the Phase 3 exit checklist and `completed`/`end_date`.
- Refs use `iteration-stack/<run-id>/sNN`, never a child of `branch.target`. The coordinator alone writes compass `## PR stack`.

## Sizing

- Measure with `mstar review size --base <previous-layer> --head <layer>` and read `changedLines`. Below 2,500 publishes; 2,500–5,000 publishes with a written split/coherence assessment; above 5,000 stops unless the owner records a written exception in `Size`.
- Before creating a ref, run the declared build (`cargo check`, manifest `typecheck`/`build`, or `go build ./...`) and `mstar worktree verify --delivery-check <json>` on the final tree against its predecessor. The JSON test command installs dependencies, builds and runs scoped tests in one temporary detached checkout.
- Both gates pass before writing `Build: pass (<command>)` and pushing. Pending/red blocks publication. A failing probe merges the adjacent compile unit and remeasures; an unsplittable `Done` task needs the written size exception.
- No silent base-versus-target absorption: reconcile anchors or make prerequisite work explicit.

## Opening

1. Write a pending `PR stack` row with accountable plan, refs, measured base/head, size and build evidence.
2. Push the layer ref, then open the PR. First open layer targets `branch.target`; upper layers target their live predecessor.
3. PR body follows `mstar-delivery/references/pr-description.md` plus iteration id, order, predecessor PR and accountable plan.
4. Record the real PR number and `mstar run track --run <id> --track <track-id> --head <sha> --pr <n>`.
5. A close-delta opens only after every code layer is merged and target is refreshed; first close PR targets target, later close layers target their predecessor. Close PRs contain no product/test changes.

## Tracking

- One tracker per plan observes checks and review, returning `Settled` (head/checks/verdict/findings) or `Blocked` (specific recovery). It has no dispatch, merge, authorization, waiver or chain-write authority.
- Prefer a native background carrier when available; otherwise observe at rescheduling triggers. Carrier failure means the coordinator observes directly, not that the tracker gains authority.
- Dispatch independent ready work continuously; only real dependencies and stack order serialize it. Use `mstar pr checks --pr <n>` and `mstar pr merge-gate --pr <n> [--run <id>]` (open Steering Memo refuses `coordination.steering-unresolved`; unreadable ledger refuses `pr.merge-gate.run-unreadable`).

## Landing

- Land the contiguous ready prefix bottom-up. Each layer must be safe on `branch.target` alone; use merge commits unless project policy explicitly resolves another method.
- Before merge, re-read live head/base/candidate. Changed head, unexpected base transition or non-equivalent candidate invalidates review/CI/authorization evidence until refreshed.
- One `owner-gated` written approval may name a ready prefix (repo, PRs, exact heads, observed bases/SHAs, intended target); any changed tuple needs fresh authorization. Do not require a retargeted base SHA to equal predecessor head.
- After merge, fetch target and run `mstar run land --run <id> --track <track-id> [--merge-commit <sha>]`. Pure Git `proveLandedDelivery` checks accepted content on target; only success records `landed` in the run ledger; open Steering Memos refuse `coordination.steering-unresolved`. Fill merge/landed evidence in the row.

## Propagation

- Fix the layer owning the finding. Serialize the delivery-line update, then give each affected upper layer one pusher to fast-forward or merge its predecessor in an isolated checkout under the PR push cadence.
- No rebase, force-push, branch replacement or moving an active task's base. Compare live base/head and actual check inputs (`git merge-tree --write-tree`, `git patch-id`), not only the displayed diff; refresh invalidated evidence.

## Retraction and records

- Permanent folding of a published layer records `Superseded by`, closes its PR and keeps the ref as history; it never satisfies publication proof. Never close/reopen the same content as a replacement without explicit human owner approval.
- Resume by reconciling exact refs and existing PRs, never title or newest PR. Missing row/ref/build evidence for a `Done` plan is disclosed and repaired before claiming whole-chain proof.
- Empty/pending cells are not evidence. Published rows start `Build` with `pass (<command>)`; retracted rows supply no merge proof.

## Whole-chain proof and close

- Seal the expected rows and final accepted content. Every row needs real PR/merge evidence and every track needs `mstar run land` success. Retracted rows are excluded in favor of the absorbing layer.
- Compare target with the final accepted chain over affected paths: removed required content is loss and must be landed again; replacement by an accepted later layer is not loss.
- A partly merged chain returns to Landing; never close it out or create empty PRs.
- After Phase 3 close-delta lands (if any), record the final proof. Then follow `mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out: `mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text>` (open Steering Memos refuse `coordination.steering-unresolved`), projection alignment and cleanup handoff.
- Cleanup only after terminal archive. Reconcile each actual local/remote ref and head with `PR stack` before deletion; retain missing, moved, unmatched, open-PR-base or unverifiable refs as residue. Local deletion requires ancestor proof or exact squash-merge incarnation proof; remote deletion requires merged PR evidence. Never force-delete.

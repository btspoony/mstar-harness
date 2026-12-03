# ADR: The latest layer ref is the integration point; delivery happens in a detached worktree

Status: proposed — the engine, CLI, skills corpus and a store migration all still name `branch.integration`; nothing here is implemented
Date: 2026-12-03
Scope: iteration registration and workflow snapshot (`packages/engine/src/workflow.ts`), plan completion (`execution-coordination.ts`, `coordination-transitions.ts`), whole-chain proof (`coordination.ts`), worktree checks and cleanup (`worktree.ts`, `cleanup.ts`), the store (`store-db.ts`, `migrate.ts`), the CLI verbs, and the `mstar-iteration`, `mstar-branch-worktree`, `mstar-artifacts` and `mstar-conventions` skills.
Builds on: `docs/adr/implemented/architecture/2026-09-17-standalone-development-completion.md`, `docs/adr/implemented/process/2026-11-23-shared-pr-delivery-and-stacked-iterations.md`.

## Problem

A stacked iteration today carries two mutable pointers for the same content. Every landed layer is a ref under `iteration-stack/<workflow-id>/sNN` (`skills/mstar-iteration/references/pr-stack.md:8`), and every one of those layers is also merged into the long-lived `branch.integration`, which stays "the single integration writer's target" (`docs/adr/implemented/process/2026-11-23-shared-pr-delivery-and-stacked-iterations.md`, Decision). The second pointer buys nothing a layer ref does not already hold, and it costs in four places:

1. **Two branch-attached checkouts.** The integration checkout must exist, sit on `branch.integration` and be clean before any plan completes (`packages/engine/src/worktree.ts:350-358`, violation codes `worktree.entry.integration-path-missing` and `worktree.entry.integration-branch-probe-failed`); `integrationAnchors` refuses `coordination.integration-unresolved` without it (`packages/engine/src/coordination-transitions.ts:312-320`). A branch-attached checkout is a second place where commits can land outside a reviewed feature source.
2. **A per-plan copy of a workflow anchor.** Registration writes `branch.integration` into every row as both `spec_integration_branch` and `merge_target` (`packages/engine/src/workflow.ts:1386-1389`), and Phase 2 entry must prove all active plans resolve to the same value (`skills/mstar-iteration/references/phase-2-worktree-lease.md:66-70`). The check exists only because the value is duplicated.
3. **A remote branch nobody reviews.** Phase 1 pushes the integration branch upstream (`phase-2-worktree-lease.md:101-113`) and every serial write re-syncs it (`phase-2-worktree-lease.md:161`), yet it is never a PR head once stacking applies (`pr-stack.md:19`).
4. **An unrepairable anchor.** `branch.integration` is admitted only at iteration registration; a wrong value means closing the workflow `failed` and re-registering (`worktree.ts:302-316`).

The whole-chain proof also reads the wrong pointer: `iterationDeliveryViolations` (`packages/engine/src/coordination.ts:1686`) proves that the `branch.integration` tip is an ancestor of `branch.target` through the recorded integration checkout, while the content that was actually reviewed and merged is the stack of layer refs.

## Proposal

1. **Retire the anchor.** New iteration registrations stop taking `branch.integration`; `RegisterIterationWorkflowOptions.branch` becomes `{ base, target }` (today `packages/engine/src/workflow.ts:1242-1243` requires all three), `iterationWorkflowSnapshot` (`workflow.ts:1355`) stops writing `branch.integration`, and rows stop carrying `metadata.spec_integration_branch`. The latest layer ref `iteration-stack/<workflow-id>/sNN` is the serial integration point and is recorded as `delivery.head_ref` on the workflow execution row.

2. **A detached delivery worktree.** `integration_worktree_path` is replaced by `delivery_worktree_path`: one dedicated linked checkout created with `git worktree add --detach <path> <delivery.head_ref>`, never on a branch, never a PR head. It is the sole merge cwd for serial integration merges, per-plan compound commits and close-delta commits — the same role the integration checkout holds today (`skills/mstar-branch-worktree/SKILL.md:136`), minus the attached branch. It still must differ from the main worktree and every row `metadata.worktree_path` (`SKILL.md:151`). After each merge the worktree is advanced to the new result commit; nothing is ever committed while detached except through the merge or the named tracked-result commit.

3. **`plan complete` on the integration route.** The coordinator merges the reviewed feature source into `delivery.head_ref` inside the detached worktree, then creates or advances the next layer ref to the merge result and supplies `delivery: {base_sha, result_sha, layer_ref}` in the complete operation (today `integration.base_sha` / `integration.result_sha`, required at `execution-coordination.ts:2172-2177`). The engine reads `delivery.head_ref` and `delivery_worktree_path` instead of `integrationAnchors`, asserts the worktree HEAD equals `delivery.head_ref`, and verifies `result_sha` has exactly the parents `[base_sha, source_sha]` — the check `assertExactMergeResult` performs today (`execution-coordination.ts:1982-2023`) — plus `layer_ref` resolving to `result_sha`. `branch.integration` is not read anywhere on this path. The `--integration-base-sha` / `--integration-result-sha` CLI flags are renamed to `--delivery-base-sha` / `--delivery-result-sha` / `--delivery-layer-ref` in the same change; no aliases.

4. **Whole-chain proof.** A terminal close requires the final `delivery.head_ref` (the last layer ref) to be an ancestor of `branch.target`, read from `delivery_worktree_path`. This replaces the `branch.integration` tip check. `PHASE6_DELIVERY_MERGE_UNPROVEN` keeps its code but its producer and messages stop naming an integration tip; every doc that states the integration-tip reading is rewritten (`pr-stack.md:56`, `skills/mstar-iteration/SKILL.md:70`, `skills/mstar-roles/references/project-manager/plan-management.md:70`, `workflow-close.md:9,28`). Per-PR merge evidence and the compass `PR stack` reconciliation are unchanged.

5. **Layer refs are the only PR heads.** A compound or close commit updates the current layer ref before that layer is published, or creates the next layer ref once the current one has a PR. Retraction keeps `Superseded by` pointing at the fresh ref (`pr-stack.md:25`). The push cadence and one-pusher-per-head rules are unchanged.

6. **Store migration.** See "Migration" below.

7. **Naming.** `delivery.head_ref`, `delivery_worktree_path`, `delivery` block on the complete operation. The merge lease is called the delivery merge lease in docs; its DB storage name `execution_integration_leases` may stay as is (`skills/mstar-branch-worktree/SKILL.md:127`).

### Migration

- **Store upgrade.** One new schema migration drops `branch.integration` from every stored workflow execution row and `metadata.spec_integration_branch` / `metadata.merge_target` from every stored plan row, adds `delivery: { head_ref }` (nullable only while a workflow has no layer ref yet) and renames `integration_worktree_path` to `delivery_worktree_path` on the same row. The legacy `control_worktree_path` in-memory normalisation (`workflow.ts:831-881`, `migrate.ts:552`) moves with it: the v1 lift reads `metadata.control_worktree_path` into `delivery_worktree_path`. `migrate.ts:540`'s `["integration", "spec_integration_branch"]` row copy is deleted. `delivery-anchors` stops accepting `integration`; `mstar workflow integration-worktree` becomes `mstar workflow delivery-worktree`.
- **No active integration workflow** (no workflow of `type: iteration` in a non-terminal status): the upgrade migrates in place, nothing else runs.
- **An active integration workflow whose aggregate PR is not open**: it is either finished on the previous release before upgrading, or recorded `mstar workflow lifecycle --workflow <id> --status stopped --reason <why>` and re-registered under the new registration shape. The upgrade refuses a non-terminal iteration that carries no `delivery.head_ref` after migration and has no open aggregate PR, with that message.
- **An active integration workflow whose aggregate PR is open** (head `branch.integration`, `pr-stack.md:64`): it may finish under the contract that opened it, on the previous release only. It cannot be completed under the new schema; after the upgrade it is `stopped` and its content is delivered through a new iteration.
- **Terminal rollout, not a compatibility layer.** The release that carries this change is the last one that completes an aggregate-PR iteration. The release after it deletes any code path that still reads `branch.integration`. No dual route and no legacy reader survive that release.

## Alternatives considered

- **Keep the integration branch and rename it "delivery branch".** Same cost, clearer name. Rejected: the second mutable pointer remains, so a layer ref and the integration tip can still diverge and one of them still has to be chosen as the chain top.
- **Merge feature branches straight to `branch.target` with no integration point.** Simplest graph. Rejected: reviewed content has nowhere to stage serially before publication, and a stacked PR needs a local predecessor ref that holds the already accepted range; without one, upper layers cannot target a live base (`pr-stack.md:19`).
- **An ephemeral per-merge worktree with no recorded path.** Nothing to keep clean between merges. Rejected: `plan complete`, `mstar worktree check --entry` and cleanup all need one recorded checkout they can verify (`worktree.ts:350-358`); creating and removing a checkout per merge adds churn for no benefit.
- **Keep `branch.integration` for aggregate-PR iterations permanently.** No forced stop. Rejected: it is a permanent dual route — two completion predicates, two whole-chain proofs, two worktree checks — which is exactly the drift the 2026-11-23 record refused.

## Acceptance criteria

- A new iteration registers with `branch: {base, target}` and no `branch.integration`; `mstar workflow show` reports `delivery.head_ref` after the first plan completes.
- `mstar plan complete` with a `delivery` block whose `result_sha` is not the exact two-parent merge is refused `coordination.integration-diverged`; one whose `layer_ref` does not resolve to `result_sha` is refused likewise.
- `mstar worktree check --workflow <id> --entry` fails when `delivery_worktree_path` is attached to a branch, and passes when it is detached at `delivery.head_ref`.
- A terminal close is refused `PHASE6_DELIVERY_MERGE_UNPROVEN` while the last layer ref is not an ancestor of `branch.target`.
- No engine source, skill, command or hook under `packages/engine/src`, `skills/`, `commands/` or `docs/` reads `branch.integration` or `integration_worktree_path` after the release following the migration.
- An upgraded store with no active iteration completes a new iteration end to end; an aggregate-PR iteration cannot complete.

## Consequences

- **Engine surface.** Workflow schema and registration (`workflow.ts`), coordination completion (`execution-coordination.ts`, `coordination-transitions.ts`), whole-chain proof (`coordination.ts`), `mstar iteration gate`, `mstar worktree check/cleanup` (`worktree.ts`, `cleanup.ts`, `lifecycle-branches.ts`), `mstar store upgrade` (`store-db.ts`, `migrate.ts`), the CLI verbs (`plan complete` flags, `workflow integration-worktree`, `workflow delivery-anchors`), the skills corpus (`mstar-iteration`, `mstar-branch-worktree`, `mstar-artifacts`, `mstar-conventions`, `mstar-roles` project-manager references) and the hooks all change in one release.
- **The layer ref is load-bearing before publication.** It must exist at plan complete time, so early-ref creation moves from publication into completion. The build and commit-boundary gates that precede a ref (`pr-stack.md:13,19`) therefore run at completion, not at PR open.
- **Delayed publication still works.** The ref exists locally and the PR opens later; the `PR stack` row obligations — row created when the ref is created, `Build` cell, accountable-plan coverage of earlier Done plans (`execution-coordination.ts:1751`) — are unchanged.
- **Detached checkout.** `git worktree add --detach` becomes the creation command; every "checkout is on `<branch>`" check (`worktree.ts:358`, `phase-2-worktree-lease.md:78,97`) becomes "checkout HEAD equals `delivery.head_ref`".
- **No remote integration branch.** Phase 1's `git push -u origin <integration>` step and the `phase-1-lock` anchor that depends on it (`phase-2-worktree-lease.md:101-122`) retire; the per-write integration ref sync (`phase-2-worktree-lease.md:161`) is replaced by pushing the layer ref under the ordinary push cadence.
- **Aggregate-PR iterations are terminal-legacy.** An iteration whose PR head is `branch.integration` cannot continue under the new schema.

## Risks

- **A detached HEAD is easier to lose.** A merge commit made in the detached worktree is reachable only through the layer ref; if the ref is not created before an interruption, the commit is orphaned. Mitigation: `plan complete` takes the ref name and verifies it in the same operation, and the engine refuses a complete whose `layer_ref` is missing.
- **Migration forces a stop.** Any in-flight iteration without an open aggregate PR must finish or be re-registered. Mitigation: the refusal names the workflow and the lifecycle command; the release notes state it as a breaking change.
- **Two releases with residual reads.** The rollout release still carries the aggregate-PR path. Mitigation: the following release deletes it, and the acceptance criterion above is a grep over the tree.
- **Review latency is unchanged.** Each layer still pays its own CI run and review wave, as the 2026-11-23 record already states; this proposal moves the integration point, it does not change the stack shape.

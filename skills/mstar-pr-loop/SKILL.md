---
name: mstar-pr-loop
description: "Use only when the user explicitly starts a review→fix loop on an existing ready PR, or Phase 1 records `pr_merge_policy: reviewed-auto`. Never under `reviewed-bot`, and never for routine one-shot review requests."
---

# PR Review-Fix Loop

## Load Order

Read `mstar-harness-core` first, then the required set: `mstar-audit` (`pr` variant → `mstar-audit/references/pr-review.md`), `mstar-roles/references/project-manager/pr-delivery.md`, `mstar-branch-worktree`, `mstar-dispatch-gates`.

The external review-seat channel is optional; the default path stays complete without it. PM orchestrates, implementers fix, review seats remain read-only.

## Scope

Enter only on the user's explicit request to loop review → fix on an existing ready PR, or when the active iteration recorded `pr_merge_policy: reviewed-auto` at its Phase 1. Not under `reviewed-bot`: that policy makes an attached review bot the PR's review producer, so this loop must not start, and its findings are triaged like any third-party reviewer's under `mstar-roles/references/project-manager/pr-delivery.md`「Review paths and surfaces」. This is not routine review, and the loop never starts on its own initiative.

Under a recorded `reviewed-auto` this loop is that iteration's review gate, and its `ship it` row is the merge authorization `mstar-roles/references/project-manager/pr-delivery.md`「Merge authorization」reads. Outside such a recorded policy a `ship it` exit authorizes nothing: no merge, no lifecycle Done.

- Resolve `pr:<n>` preferentially, otherwise a branch with an open PR. If resolution fails or the PR is not ready, refuse with the actual cause and accepted forms: `pr:<n>` or a branch with an open, ready PR; supply that target or make the existing PR ready, then retry this entry.
- Accept one optional tier: `quick`, `default` or `deep`; otherwise use the review's own inference ladder (§ Review depth (tiers)), not a loop-specific default.
- Default round budget is `max_rounds = 3` (explicitly overridable by the user/caller, e.g. `--max-rounds <n>` or an explicit round-cap instruction). When the budget is exhausted or interrupted before `ship it`, stop as Blocked with a crisp summary (latest report path, residual findings, and exact blocker) and name the user action needed to resume or raise the cap.

The loop does not own CI babysitting, third-party review threads (those an external reviewer/bot opened, which the iteration's review path / its separately discovered babysit helper triages) or the merge-ready gate; the review's own thread lifecycle (step 3: resolve this flow's `fixed` threads, fold its superseded bodies) is not that. Never submit `APPROVE` or `REQUEST_CHANGES`, merge a PR, or close a finding-capture issue. A deferred-PR tracking issue must still be closed through the existing closure authority at that PR's review completion (`mstar-audit` → `mstar-audit/references/pr-review.md` § Batch sibling PRs). A `ship it` exit is review-loop success, never lifecycle Done, and it authorizes a merge only where a recorded `pr_merge_policy: reviewed-auto` names it as that authorization.

## Workflow

One round is a review and its tally-derived transition, followed by a qualifying fix batch when required:

1. Check the current head's push gate (`mstar iteration push-check`) using「Push cadence」. Local diagnosis and fix commits may proceed while waves run, but head updates wait for idle CI and AI-review waves.
   - When an authorized independent `mgr` review session is available (or the current session holds launch permission under the Layer 0 matrix), steps 2–3 (review, tally, synthesis and posting) run inside that `mgr` session: this session sends the target, optional tier and explicit Owner publishing authorization, reads the archived report, and coordinates fixes for step 1, step 4 and the round loop. When no launch right and no existing authorized `mgr` session exist, run the ordinary in-session path; never send the direct `/amazing-pr-review` card as a substitute.
2. Run the `mstar-audit` `pr` variant against the resolved PR head. Round 1 is a full review. Round 2 onward follows § Re-review (same target, later head): a settled ancestor report permits the covering path, revalidation of prior findings and the increment pack; otherwise review the full diff and state why. Use § Local report archive for `report.md` / `report-rN.md` and immutable evidence paths; do not overwrite prior reports.
3. Synthesize the current tally and verdict through § Verdict synthesis. In a publish-authorized round (explicit Owner posting authorization, or a recorded `reviewed-auto` loop that requires a posted `ship it`), post a new `COMMENT` review, run the thread lifecycle (resolve `fixed` threads, fold superseded review bodies — `mstar-audit` → `mstar-audit/references/pr-review.md` § Comment posting — Thread lifecycle), and save the report under § Comment posting / § Local report archive; without publication authorization record a local-report round (`comments: n/a-not-authorized`). Inline comments of still-open findings are never edited. Posting failure retains the local report and error, not a success claim.
4. Apply the verdict transition table. For dispatchable findings, follow `mstar-dispatch-gates` § PR feedback ownership (PM only), naming the finding, fix sketch, authorized branch, absolute fix-worktree path and scoped verification. Implementers commit locally at the fix site below; the PM performs any iteration delivery merge serially. After the push gate is idle, batch the local fixes into one push, wait for the new head's waves, and begin the next review round.

> **Engine check:** use `mstar review report-path`, `mstar review tally`, `mstar review verify`, `mstar review prepare`, `mstar review seat-prompt`, `mstar pr review post`, `mstar review budget`, and `mstar iteration push-check` for the corresponding existing review and push checks. Read current verb help for arguments; a failed check requires repairing its cause and rerunning it, not bypassing the contract. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Decision Rules

### External-seat channel

1. The seat session is the round's main agent; this session never synthesizes, posts or re-verifies findings.
2. Fixes remain dispatched Assignments (§ Fix sites unchanged); the coordinator does not edit the PR.
3. Reuse the same channel session for the whole loop — a later round is a re-review of the same target, and the command resolves the prior report.
4. Read the archived report file before any transition; pane output alone is not evidence.

### Verdict transitions

| Verdict | Transition |
| --- | --- |
| `ship it` | Exit success only when the report is settled, `comments: posted`, and its `head` equals the current PR head. Otherwise repair posting/evidence or review the current head before claiming success. |
| `incomplete` | Never a fix round. Repair the cause/coverage recorded in `incomplete_reason` and `unscanned`, then rerun the same round without consuming a fix round. If unrepairable, stop as Blocked with recovery. No implementation dispatch. |
| `needs fixes` | Dispatch fixes only for qualifying findings under the fixable-finding rule below, then re-review the updated PR head. |
| `blocked` | Triage each finding, not a blanket keep-fixing instruction: only `file:line` + fix sketch + merge class `must-fix` / `should-fix` is dispatchable. Product, permission or external decisions stop the loop and are reported to their decision owner. |

Leftover `unmet` acceptance criteria are separate tally increments, not findings (§ Linked-issue hygiene in `mstar-audit` → `mstar-audit/references/pr-review.md`). If they produce `needs fixes` or `blocked`, even with zero findings, stop as Blocked naming each criterion, its responsible owner and the recovery: that owner authorizes and completes the missing implementation or supplies the required decision, then rerun this entry against the current PR head. Never emit a duplicate Merge-class finding for the same criterion.

### Fix sites

| PR context | Head and fix site |
| --- | --- |
| Iteration PR | PR head = that PR's layer ref `iteration-stack/<workflow-id>/sNN`; edit and commit in a fix feature worktree, then that PR's single pusher merges the fix into its layer ref and the coordinator propagates the delivery-line update to affected upper layers per `mstar-iteration/references/pr-stack.md`「Propagation」. Follow `mstar-roles/references/project-manager/pr-delivery.md`「Fix boundary」. |
| Standalone `development` plan | PR head = registered `branch.work`; commits land in a dedicated worktree checked out on that branch, never the primary checkout. |

The iteration merge ritual is not generalized to standalone plans.

Who fixes an attached bot's findings: the coordinator confirms the finding and dispatches its fix to the owning implementer; this loop owns only the fixes for its own review findings, and every head update goes through that PR's single pusher.

### Fixable findings and push discipline

- Dispatch only findings with `file:line`, a fix sketch and merge class `must-fix` or `should-fix`; do not dispatch `may-fix` or `nit` by default. Missing evidence returns to review triage, not speculative implementation. Findings requiring product, permission or external decisions stop and report the decision needed.
- Cap non-blocking `nit` findings at **5 max per review round** (`nit <= 5`, aligned with `REVIEW.md`); drop lower-value style remarks beyond that cap so nit churn never extends or distorts the review loop.
- Fix commits stay local in the fix worktree until CI and AI-review waves are idle (「Push cadence」); then push one batch. Do not rebase or force-push inside the loop: rewritten history degrades the next round to a full review (§ Re-review).
- Keep product edits out of the primary checkout; review worktrees stay read-only. Report/evidence placement follows the review archive contract and `mstar-branch-worktree`'s three-domain statement, not the fix-worktree location.

### Stop and recovery

Reuse `mstar-iteration` → `mstar-iteration/references/command-shared-invariants.md` § Continuous execution STOP list: real conflict, secrets, an irreversible scope gap, repeated failure to converge, or exhausting `max_rounds` (default `3`, overridable) means Blocked. Report a crisp summary — latest review path, residual finding list, rounds completed, and actual blocker — without exposing secret values.

Name the recovery path: the responsible owner resolves the conflict, rotates/removes exposed secrets, decides the scope gap, supplies the missing decision/permission, or explicitly raises `max_rounds`; then rerun this entry against the current PR head. Unrepairable coverage or posting failures likewise retain the report and name the concrete repair needed; the round cap bounds runaway churn without replacing these STOP conditions.

## Evidence

Return the PR identity and current head, latest report path and review URL, tally-derived verdict, fix commits and scoped checks actually exercised, plus residual findings (issue id and revalidated state when captured; `none` when empty). Also report the PR body's `Door` and `Blast radius` when present, and report them missing when absent. Success requires the `ship it` row's complete predicate. Blocked or budget-limited exits include unresolved state and a named recovery path; fixed findings do not authorize issue closure.

## References

- open when running a review seat or synthesizing its verdict — Review, tier inference, revalidation, settlement, tally, new COMMENT posting and report archival → `mstar-audit` → `mstar-audit/references/pr-review.md` §§ Re-review (same target, later head), Verdict synthesis, Review depth (tiers), Comment posting, Local report archive.
- open when a verdict turns into an iteration fix batch — Iteration-only delivery fix and shared push timing → `mstar-roles` → `mstar-roles/references/project-manager/pr-delivery.md`「Fix boundary」/「Push cadence」; legal STOP semantics → `mstar-iteration/references/command-shared-invariants.md`.
- Checkout/write-domain ownership → `mstar-branch-worktree`; Assignment and dispatch shape → `mstar-dispatch-gates`.
- open when the review runs on a separate live seat — External review-seat channel round contract → `references/external-review-seat.md`; carrier mechanics → `orche/references/channel.md`.

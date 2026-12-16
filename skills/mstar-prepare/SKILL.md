---
name: mstar-prepare
description: Use when the primary PM prepares or materially revises a development outcome for a standalone plan or an iteration. Not for direct units, report-only work, compressed hotfixes or unchanged execution resumes.
---

# Prepare a development outcome

## Load Order

Read `mstar-harness-core` first. Use inside the PM's `lead` session with `mstar-phase-gates`. This is the work behind `specify → clarify → plan`, not a new command, lifecycle stage or replacement for `mstar plan prepare`. Keep the selected route's registration, permission and lock order.

## Workflow

1. **Research.** Locate the user's original request and corrections, the affected behavior and its consumers. Check relevant specs, active knowledge, decisions and prior trials. Record what applies, what was rejected and why, or an honest empty recall. Iteration §1.1 supplies the wider candidate research; don't repeat it per plan.
2. **Goal.** Describe the actor, costly moment, observable before/after, success signal and exclusions independently of any requested mechanism. Separate assumptions from owner statements. Resolve consequential gaps using `mstar-phase-gates` § A; reuse settled answers. In an iteration follow §1.2: Plan-mode feedback can use a provisional trial to shape direction; settle direction before the formal design checkpoint.
3. **Explore.** Where the solution is open, contrast materially different ways to change that moment, including removing a step. Name the constraint or trade-off that separates them. For an owner decision use `mstar-solution-options`. Use the PM's **Goal checkpoints** for role selection: default to `prototyper` for an open experience, not a production implementer.
4. **Prototype.** Present the smallest trial that exposes the decision, including an important failure and recovery. Show the proposed outcome, scope, non-goals and trade-offs in user terms. Use the route below. An existing example can serve if it shows the current decision; identify its source and revision.
5. **Verify the proposal before implementation.** For each promise predict the observation that would disprove it. Try a wrong design that still matches the trial and a wrong implementation that still passes the proposed check. If either survives, revise the trial or the check. For example, two successful retries do not prove one export: compare the retained file identities after replay. Ask a read-only `verifier` when goal fit or evidence sufficiency remains in doubt. Distinguish missing evidence from failure. Proposed inputs are not test results.
6. **Hand off for lock.** Once blocking questions are settled, map the outcome and trial to the existing plan fields below. Use one plan for a coherent delivery; if the work needs independently scheduled plans, surface that choice before changing the authorized route. Do not create a compass for a single plan. PM applies the existing lock gate, not a specialist vote. Declare an optional `## Goal Checkpoints` section only for high-risk pivot boundaries (first exercise of a load-bearing Assumption, cross-plan contract handoff, or irreversible/expensive-to-unwind integration point); each CP names its slice boundary, first-tested `G<N>` items and Assumptions, one discriminating development-layer probe with a disproving observation, gated dependents, In-slice claims and Deferred-to-later-CP exclusions per `mstar-verification/references/shared/evidence-contract.md` § Goal checkpoints — omit the section otherwise, leaving the continuous flow unchanged. Also declare `## Evidence Surface` in the plan body before lock: `evidence_surface` (`visual-server` | `behavioral-cli` | `N/A`), immutable `base_sha` reference (`branch.base` / `delivery.base_sha`), deterministic local `bootstrap` and `probe` (`visual-server` requires ephemeral port + isolated temp state dir + real local visuals; `behavioral-cli` a deterministic command/state probe), paired `scenarios`, `redaction`, and `reason` when `N/A` (skips shadow worktrees); contract → `mstar-verification/references/shared/async-sidecar.md` § Evidence Surface.

## Decision Rules

- **Standalone.** Use a journey or HTML for an interaction, CLI transcript, API example, state transition, measurement with a failure threshold, or a failing regression case as appropriate. A small example can live in the plan itself; retain larger previews at the standalone location in `mstar-conventions`. No mandatory HTML, specialist chain or extra approval round. When the owner confirms the goal, include any material design choice and explicitly identify any prototype revision and UI mode requiring confirmation.
- **Iteration.** Use the format, timing and disposition in `mstar-iteration/references/phase-1-prepare.md` §1.2.5. Reuse the shared decisions and trial by reference. For each plan identify its slice, dependencies, exclusions and additional failure cases. Confirm only uncovered decisions; a shared confirmation applies only to the exact content and revisions it explicitly covers. A compass link alone cannot satisfy a plan's Goal Contract.
- **Feedback.** Present the trial by accessible preview or link. Discuss feedback, update the same trial, preserve prior decisions and show the revised version. Silence, feedback and approval of an older version do not confirm the current one. PM records the source, revision, decision and remaining questions. A design disposition is not owner confirmation of a goal, permission to enter Build or permission to implement.
- **Change or resume.** Reuse unaffected decisions and evidence. If a goal changes, reopen that promise with the owner; if only the design changes, revisit the affected trial and checks. Update every dependent plan, criterion and task before resuming affected work. A change only to an assumption needs no new goal revision; investigate if it invalidates a decision. A missing confirmation goes back to its owner, never to an inferred default.

## Evidence

A fresh implementer can follow the original need through `## Goal Contract` → goal item → `## Acceptance Criteria` → task `Satisfies` and tell which observation rules out a plausible failure. In `## Architecture` include the trial or its location, applicable revision, feedback outcome and the decision it supports. In each criterion's Definition state the input or condition and the observable result. Preserve the recall receipt. No parallel checklist, store record or new confirmation field.

## References

- When assigning a trial or independent challenge → `mstar-roles/references/project-manager/routing-and-dev-allocation.md` § Goal checkpoints; when deriving visual test inputs → `mstar-design-system/references/prototype-handoff.md`.
- When retaining a trial → `mstar-conventions/references/artifact-storage-paths.md`; when host Plan mode is active → `mstar-host/references/plan-mode-bridge.md`.
- When writing the contract → `mstar-artifacts/references/plan-quality-bar.md` item 1; when declaring UI evidence → `mstar-phase-gates/references/ui-verification-mode.md`; for admission and hotfix eligibility → `mstar-phase-gates`.

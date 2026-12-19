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
3. **Explore.** Where the solution is open, contrast materially different ways to change that moment, including removing a step. Name the constraint or trade-off that separates them. For an owner decision use `mstar-solution-options`. Use the PM's **Verification framing** for role selection: default to `prototyper` for an open experience, not a production implementer.
4. **Prototype.** Present the smallest trial that exposes the decision, including an important failure and recovery. Show the proposed outcome, scope, non-goals and trade-offs in user terms. Use the route below. An existing example can serve if it shows the current decision; identify its source and revision.
5. **Verify the proposal before implementation (Acceptance-Tests-First + Tamper-Lock).** For each promise predict the observation that would disprove it. Try a wrong design that still matches the trial and a wrong implementation that still passes the proposed check; if either survives, revise the trial or check (e.g., compare retained file identities after replay rather than counting two successful retries). Ask a read-only `verifier` when goal fit or evidence sufficiency remains in doubt; proposed inputs are not test results.
   - For non-trivial behavioral/feature work, author and review executable acceptance/regression tests before implementation, then lock those verification assets via `MSTAR_LOCKED_PATHS` or `.mstar/locked-paths.json` (enforced by `hooks/src/mstar-write-gate.ts`, backed by GitHub branch protection's required `.github/CODEOWNERS` review, not `scripts/check.sh` CI scripts) so implementers fix real code instead of weakening checks. Trivial and docs-only tasks stay lightweight with no forced test-lock ceremony.
6. **Hand off for lock.** Once blocking questions are settled, map the outcome and trial to the plan fields below (one plan per coherent delivery; surface independent scheduling choices before changing route; no compass for a single plan). PM applies the lock gate, not a specialist vote.
   - Declare orthogonal `verification_surface` (`visual` | `behavioral` | `none`) × `verification_cadence` (`final` | `sync-checkpoint` | `async-sidecar` | `external-e2e`; `external-e2e` only in a separately authorized `mstar-e2e` workflow). `visual`/`behavioral` require `verification_confirmation: owner-confirmed`; `visual` also declares confirmed `prototype_revision`; `none` allows only `final`.
   - Under `sync-checkpoint`, declare `## Verification Checkpoints` only for high-risk pivot boundaries (slice boundary, first-tested `G<N>`/Assumptions, discriminating probe + disproving observation, gated dependents, In-slice/Deferred exclusions → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints).
   - Under `async-sidecar`, declare `## Async Verification` with immutable `base_sha`, deterministic local `bootstrap`/`probe`, paired `scenarios`, and `redaction` (`mstar-verification/references/shared/async-sidecar.md`). `final` omits both sections. Matrix/boundary → `mstar-phase-gates/references/verification.md`.

## Decision Rules

- **Standalone.** Use a journey or HTML for an interaction, CLI transcript, API example, state transition, measurement with a failure threshold, or a failing regression case as appropriate. A small example can live in the plan itself; retain larger previews at the standalone location in `mstar-conventions`. No mandatory HTML, specialist chain or extra approval round. When the owner confirms the goal, include any material design choice and explicitly identify any prototype revision, verification surface/cadence and confirmation requiring owner confirmation.
- **Iteration.** Use the format, timing and disposition in `mstar-iteration/references/phase-1-prepare.md` §1.2.5. Reuse the shared decisions and trial by reference. For each plan identify its slice, dependencies, exclusions and additional failure cases. Confirm only uncovered decisions; a shared confirmation applies only to the exact content and revisions it explicitly covers. A compass link alone cannot satisfy a plan's Goal Contract.
- **Feedback.** Present the trial by accessible preview or link. Discuss feedback, update the same trial, preserve prior decisions and show the revised version. Silence, feedback and approval of an older version do not confirm the current one. PM records the source, revision, decision and remaining questions. A design disposition is not owner confirmation of a goal, permission to enter Build or permission to implement.
- **Change or resume.** Reuse unaffected decisions and evidence. If a goal changes, reopen that promise with the owner; if only the design changes, revisit the affected trial and checks. Update every dependent plan, criterion and task before resuming affected work. A change only to an assumption needs no new goal revision; investigate if it invalidates a decision. A missing confirmation goes back to its owner, never to an inferred default.

## Evidence

A fresh implementer can follow the original need through `## Goal Contract` → goal item → `## Acceptance Criteria` → task `Satisfies` and tell which observation rules out a plausible failure. In `## Architecture` include the trial or its location, applicable revision, feedback outcome and the decision it supports. In each criterion's Definition state the input or condition and the observable result. Preserve the recall receipt. No parallel checklist, store record or new confirmation field.

## References

- When assigning a trial or independent challenge → `mstar-roles/references/project-manager/routing-and-dev-allocation.md` § Verification framing; when deriving visual test inputs → `mstar-design-system/references/prototype-handoff.md`.
- When retaining a trial → `mstar-conventions/references/artifact-storage-paths.md`; when host Plan mode is active → `mstar-host/references/plan-mode-bridge.md`.
- When writing the contract → `mstar-artifacts/references/plan-quality-bar.md` item 1; when declaring verification surface/cadence → `mstar-phase-gates/references/verification.md`; for admission and hotfix eligibility → `mstar-phase-gates`.

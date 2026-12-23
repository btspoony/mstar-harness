---
name: mstar-prepare
description: "Layer 3 outcome framing: upstream Anchor Bundles for orchestrators (orche/mgr/pm/pm-iteration) and downstream PM plan-lock binding. Excludes direct units, report-only work, compressed hotfixes, and unchanged resumes."
---

# Prepare a development outcome

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the calling identity; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict. Behind `specify → clarify → plan`, not a new command or replacement for `mstar plan prepare`; callers keep their route's registration, permission and lock order.

## Workflow

**Upstream Anchor Framing (Steps 1–5 → Anchor Bundle `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`):**
1. **Research.** Locate the user's request, corrections, affected behavior, specs, active knowledge, decisions and prior trials (use bundled `why` when commit/PR rationale is unclear). Record what applies, what was rejected and why, or an honest empty recall. Iteration §1.1 supplies wider research; don't repeat per plan.
2. **Goal (`rN`).** Describe the actor, costly moment, observable before/after, success signal and exclusions independently of mechanism (use bundled `reframe` / `sharpen` when the problem lacks crisp vocabulary, or `grill-me` to stress-test open branches). Separate assumptions from owner statements; resolve gaps via `mstar-phase-gates` § A. Iteration §1.2 settles direction before formal design.
3. **Explore.** Contrast materially different approaches, including removing a step, naming the constraint or trade-off. For owner decisions use `mstar-solution-options`. Default to `prototyper` for open experiences, not a production implementer.
4. **Prototype (`pN`).** Present the smallest trial exposing the decision, including a key failure and recovery, with scope, non-goals and trade-offs. An existing example serves if it shows the current decision; cite source and revision.
5. **Pre-impl falsification.** Predict what disproves each promise; test a wrong design and wrong implementation against the proposed check and revise if either survives. Ask read-only `verifier` when goal fit or evidence stays doubtful. Record falsifiers in the route's bundle (upstream Anchor Bundle, `{ITERATION_DIR}/<iteration-id>/prototypes/`, or `{SDD_DIR}/prototypes/`; zero tracked edits upstream; executable tests and tamper-lock belong to Step 6).
**Downstream Plan-Lock Binding (Step 6 → `pm` / `pm-iteration` inherit-or-author):**
6. **Hand off for lock.** Inherit an Owner-confirmed upstream Anchor Bundle (`goal_contract_revision`, `prototype_revision`, `prototype_confirmation: owner-confirmed`) by reference without re-interviewing, or author Steps 1–5 inline. Map into plan fields (one plan per delivery; no compass for a single plan). PM applies the lock gate; for non-trivial behavioral work, author/review executable acceptance tests and lock via `MSTAR_LOCKED_PATHS` or `.mstar/locked-paths.json` (`hooks/mstar-write-gate.mjs`, source `hooks/src/mstar-write-gate.ts`, `.github/CODEOWNERS` review; trivial/docs skip).
   - Declare `verification_surface` (`visual`|`behavioral`|`none`) x `verification_cadence` (`final`|`sync-checkpoint`|`async-sidecar`|`external-e2e`; `external-e2e` only via `mstar-e2e`). Defaults: `pm-iteration`/multi-track/`>=3` UI -> `async-sidecar` + `mgr` (fallback `sync-checkpoint`); 1-2 UI/contract/pivot -> `sync-checkpoint` + `verifier`; docs/fixes/unit -> `final`. `visual`/`behavioral` need `verification_confirmation: owner-confirmed`; `visual` needs `prototype_revision`; `none` allows `final` only.
   - `sync-checkpoint`: `## Verification Checkpoints` (CP, `G<N>`, probe, gated dependents, In-slice/Deferred; `mstar verify` -> `evidence-contract.md`). `async-sidecar`: `## Async Verification` (`base_sha`, `bootstrap`, `probe`, `scenarios`, `redaction`; -> `async-sidecar.md`). Matrix -> `mstar-phase-gates/references/verification.md`.

## Decision Rules

- **Standalone.** Use a journey or HTML, CLI transcript, API example, state transition, measurement with a failure threshold, or failing regression case. A small example can live in the plan itself; retain larger previews at the standalone location in `mstar-conventions`. No mandatory HTML, specialist chain or extra approval round. When the owner confirms the goal, include any material design choice and explicitly identify any prototype revision, verification surface/cadence and confirmation requiring owner confirmation.
- **Iteration.** Use the format, timing and disposition in `mstar-iteration/references/phase-1-prepare.md` §1.2.5. Reuse the shared decisions and trial by reference. For each plan identify its slice, dependencies, exclusions and additional failure cases. Confirm only uncovered decisions; a shared confirmation applies only to the exact content and revisions it explicitly covers. A compass link alone cannot satisfy a plan's Goal Contract.
- **Feedback.** Owner-facing session with CLI reachable: proactively lead with `mstar-harness view serve --target <selector>` as default Owner preview/decision surface; never ask first; raw path fallback only if CLI/port binding unavailable. `--bind tailscale` on Tailscale `100.64.0.0/10`/remote else `127.0.0.1`, `--lang <zh|en>` Owner language; reuse an active listener only if reachable this session and its target/config includes the requested bundle and settings (target, bind, lang, read-only, trust-proxy), else start one. Lead with tokenized workbench URL; stop on Owner confirm/close. Discuss feedback, update trial, keep decisions, show revisions; silence/old approval never confirms. PM records source/revision/decision/questions. Read via `mstar-harness view decisions` (`notes`/`evidence` pending `decisions`, `records` (`receiptId`); never `iterations`); newer approval/Revise supersedes the latest active same-key receipt. Appended to `owner-decisions.md`; no Build/lifecycle authority; design ≠ goal/implementation permission.
- **Change or resume.** Reuse unaffected decisions and evidence. If a goal changes, reopen that promise with the owner; if only the design changes, revisit the affected trial and checks. Update every dependent plan, criterion and task before resuming affected work. A change only to an assumption needs no new goal revision; investigate if it invalidates a decision. A missing confirmation goes back to its owner, never to an inferred default.

## Evidence

A fresh implementer can follow the original need through `## Goal Contract` → goal item → `## Acceptance Criteria` → task `Satisfies` and tell which observation rules out a plausible failure. In `## Architecture` include the trial or its location, applicable revision, feedback outcome and the decision it supports. In each criterion's Definition state the input or condition and the observable result. Preserve the recall receipt. No parallel checklist, store record or new confirmation field.

## References

- When assigning a trial or independent challenge → `mstar-roles/references/project-manager/routing-and-dev-allocation.md` § Verification framing; when deriving visual test inputs → `mstar-design-system/references/prototype-handoff.md`.
- When retaining a trial → `mstar-conventions/references/artifact-storage-paths.md`; when host Plan mode is active → `mstar-host/references/plan-mode-bridge.md`.
- When writing the contract → `mstar-artifacts/references/plan-quality-bar.md` item 1; when declaring verification surface/cadence → `mstar-phase-gates/references/verification.md`; for admission and hotfix eligibility → `mstar-phase-gates`.

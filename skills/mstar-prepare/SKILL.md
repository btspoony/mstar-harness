---
name: mstar-prepare
description: "Layer 3 outcome framing: upstream Anchor Bundles for coordinating leads (orche/mgr/pm via pm or pm-iteration) and downstream PM plan-lock binding. Excludes direct units, report-only work, compressed hotfixes, and unchanged resumes."
---

# Prepare a development outcome

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand; read `mstar-harness-core` only for lifecycle/authorization conflict. Behind `specify → clarify → plan`; callers keep registration, permission and lock order.

## Workflow

**Upstream Anchor Framing (Steps 1–5 → Anchor Bundle `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`):**
1. **Research.** Locate the user's request, corrections, affected behavior, specs, active knowledge, decisions and prior trials (use bundled `why` when commit/PR rationale is unclear). Record what applies, what was rejected and why, or an honest empty recall. Iteration §1.1 supplies wider research; don't repeat per plan.
2. **Goal (`rN`).** Describe the actor, costly moment, observable before/after, success signal and exclusions independently of mechanism (use bundled `reframe` / `sharpen` when the problem lacks crisp vocabulary, or `grill-me` to stress-test open branches). Separate assumptions from owner statements; resolve gaps via `mstar-phase-gates` § A. Iteration §1.2 settles direction before formal design.
3. **Explore.** Contrast materially different approaches, including removing a step, naming the constraint or trade-off. For owner decisions use `mstar-solution-options`. Default to `prototyper` for open experiences, not a production implementer.
4. **Prototype (`pN`).** Present the smallest trial exposing the decision, including a key failure and recovery, with scope, non-goals and trade-offs. An existing example serves if it shows the current decision; cite source and revision.
5. **Pre-impl falsification.** Predict what disproves each promise; test a wrong design and wrong implementation against the proposed check and revise if either survives. Ask read-only `verifier` when goal fit or evidence stays doubtful. High-risk/irreversible designs may take one pre-implementation challenge here; it adds no post-write seat. Record falsifiers in the route's bundle (upstream Anchor Bundle, `{ITERATION_DIR}/<iteration-id>/prototypes/`, or `{SDD_DIR}/prototypes/`; zero tracked edits upstream; executable tests and tamper-lock belong to Step 6).

**Downstream Plan-Lock Binding (Step 6 → `pm` / `pm-iteration` inherit-or-author):**

6. **Hand off for lock.** Inherit an Owner-confirmed upstream Anchor Bundle (`goal_contract_revision`, `prototype_revision`, `prototype_confirmation: owner-confirmed`) by reference (no re-interview), or author Steps 1–5 inline. Map to plan fields (one plan/delivery; no single-plan compass). PM applies the lock gate; for non-trivial behavior, author/review failing black-box contracts (`contract-integration` or local `hermetic-e2e`; `invariant-unit` only with zero mocks) in owning layer (no twin files or `>1500L` pileups), and lock via `mstar verify lock-tests --paths <p1,p2,...>` / `hooks/mstar-write-gate.mjs` (`mstar verify unlock-tests --paths <path>|--all --reason <text>` + CI `mstar lint --type locked-paths --diff-base <ref>`; trivial/docs skip).
   - Declare `verification_surface` (`visual`|`behavioral`|`none`) x `verification_cadence` (`final`|`sync-checkpoint`|`async-sidecar`|`external-e2e`; the last only via `mstar-e2e`). Optional `rollout_safety`: `feature-flagged`, `reversible-migration`, or `irreversible-contract`; matrix and confirmation requirements → `mstar-phase-gates/references/verification.md`. Defaults: multi-track/`>=3` UI -> `async-sidecar` + `mgr` (fallback `sync-checkpoint`); 1-2 UI/contract/pivot -> `sync-checkpoint` + `verifier`; docs/fixes -> `final`. `visual`/`behavioral` need `verification_confirmation: owner-confirmed`; `visual` needs `prototype_revision`; `none` allows `final` only.
   - `sync-checkpoint`: `## Verification Checkpoints` (CP, probe, gated dependents). `async-sidecar`: `## Async Verification` (`base_sha`, `bootstrap`, `probe`, `scenarios`, `redaction`). Contracts → `mstar-verification/references/shared/{evidence-contract,async-sidecar}.md`.

## Decision Rules

- **Standalone.** Use a journey, CLI transcript, API example, state transition, measurement, or failing regression. No mandatory HTML, specialist chain, or extra approval round. Record material design choices, revisions, surface/cadence and confirmation. Direct Contract: one PR/track, zero mandatory `store.db` / `plan run` / `sdd workspace` / `pm-acceptance.md`; Coordination Ledger only for `N >= 2` writers, stacked iterations, or recovery, recording ownership/interfaces/merge order. Strict Review-Once: PR-bot zero local static seats after writing and no bot-fix re-review after PR open; no-bot/offline one optional unified round.
- **Iteration.** Format/timing/disposition → `mstar-iteration/references/phase-1-prepare.md` §1.2.5. Reuse shared decisions/trials by reference. For each plan name slice, dependencies, exclusions and extra failure cases; confirm only uncovered decisions (a shared confirmation covers only its exact revisions). A compass link alone cannot satisfy a plan's Goal Contract.
- **Feedback.** Owner-facing session with CLI reachable: proactively lead with `mstar-harness view serve --target <selector>` as default Owner preview/decision surface; never ask first; raw path fallback only if CLI/port binding unavailable. `--bind tailscale` on Tailscale `100.64.0.0/10`/remote else `127.0.0.1`, `--lang <zh|en>` Owner language; reuse an active listener only if reachable this session and its target/config includes the requested bundle and settings (target, bind, lang, read-only, trust-proxy list), else start one. Lead with tokenized workbench URL; stop on Owner confirm/close. Discuss feedback, update trial, keep decisions, show revisions; silence/old approval never confirms. PM records source/revision/decision/questions. Read via `mstar-harness view decisions` (`notes`/`evidence` pending `decisions`, `records` (`receiptId`); never `iterations`); newer approval/Revise supersedes the latest active same-key receipt. Appended to `owner-decisions.md`; no Build/lifecycle authority; design ≠ goal/implementation permission.
- **Change or resume.** Reuse unaffected decisions and evidence. If a goal changes, reopen that promise with the owner; if only the design changes, revisit the affected trial and checks. Update every dependent plan, criterion and task before resuming affected work. A change only to an assumption needs no new goal revision; investigate if it invalidates a decision. A missing confirmation goes back to its owner, never to an inferred default.

## Evidence

A fresh implementer can trace the need through `## Goal Contract` → goal item → `## Acceptance Criteria` → task `Satisfies` and see what rules out a plausible failure. In `## Architecture` cite trial/location, revision, feedback and decision. Each criterion's Definition gives input/condition and observable result. Keep the recall receipt. No parallel checklist, store record or extra confirmation field. Prose follows `mstar-conventions` process lane (keys/paths ASCII).

## References
- When retaining a trial → `mstar-conventions/references/artifact-storage-paths.md`; when host Plan mode is active → `mstar-host/references/plan-mode-bridge.md`.
- When writing the contract → `mstar-artifacts/references/plan-quality-bar.md` item 1; when declaring verification surface/cadence → `mstar-phase-gates/references/verification.md`; for admission and hotfix eligibility → `mstar-phase-gates`.

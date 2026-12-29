---
name: mstar-prepare
description: "Use before any non-trivial feature, change or fix, for standalone core Direct Contract and coordinating leads: lock a 1-page Goal Contract (outcome, before/after, non-goals, assumptions), pre-impl falsifiers and failing black-box tests; also carries upstream Anchor Bundles and PM plan-lock binding. Excludes trivial edits, report-only queries and unchanged resumes."
---

# Prepare a development outcome

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand; read `mstar-harness-core` only on lifecycle/authorization conflict. Behind `specify → clarify → plan`; callers keep lock order.

## Workflow

**Upstream Anchor Framing / Direct Contract (Steps 1–5 → Anchor Bundle `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}` or 1-page Goal Contract + Pre-impl Falsifiers + failing black-box tests; no run registration or SDD workspace required):**
1. **Research.** Locate request, corrections, behavior, specs, knowledge/pitfalls (`corpus-discovery`, max 2 reads) and prior trials (`why` if unclear). Note what applies, was rejected, or empty recall.
2. **Goal (`rN`).** Describe actor, costly moment, observable before/after, success signal and exclusions apart from mechanism (use `reframe` / `sharpen` when vocabulary is unclear, or `grill-me` for branches). Separate assumptions from owner statements; resolve gaps via `mstar-phase-gates` § A. Iteration §1.2 settles direction. Later comments refine scope but never silently drop the original request's core promises unless explicitly excluded.
3. **Explore.** Contrast approaches, including removing a step or naming the constraint/trade-off. Owner decisions use `mstar-solution-options`; open experiences default to `prototyper`.
4. **Prototype (`pN`).** Present the smallest trial exposing the decision, with key failure/recovery, scope, non-goals and trade-offs. An existing example serves if it shows the decision; cite source/revision. For UI changes, after Owner confirms `pN`, sync one-way prototype → fixture → `DESIGN.md` and declare visual surface, `prototype_revision`, `prototype_file` (`references/visual-delivery.md`).
5. **Pre-impl falsification.** Predict what disproves each promise; test a wrong design/implementation against the check, revise if either survives. Ask read-only `verifier` when goal fit or evidence is doubtful. High-risk/irreversible designs may take one pre-implementation challenge (no post-write seat). For UI work, after implementation and BEFORE `verifier`, capture rendered prototype/base/CP stills via `mstar-verification` § `Execution`, pack `--surface visual` (`references/visual-delivery.md`). Record falsifiers in the route bundle (upstream Anchor Bundle, `{ITERATION_DIR}/<iteration-id>/prototypes/`, or `{SDD_DIR}/prototypes/`; Anchor Bundle framing makes zero tracked edits upstream; standalone Direct Contract writes and tamper-locks failing black-box tests at Step 5, plan-bound lifecycles at Step 6).

**Downstream Plan-Lock Binding (Step 6 → `pm` / `pm-iteration` inherit-or-author):**

6. **Hand off for lock.** Inherit an Owner-confirmed upstream Anchor Bundle (`goal_contract_revision`, `prototype_revision`, `prototype_confirmation: owner-confirmed`) or author Steps 1–5 inline (one plan/delivery; no single-plan compass). PM locks; for non-trivial behavior, author/review failing black-box contracts (`contract-integration`/`hermetic-e2e`; `invariant-unit` zero-mock only) in owning layer (no twin files/`>1500L` pileups, no single-call-site wrappers/test-only overrides; host/state→output follows `mstar-coding-behavior/references/evidence-selection.md`). Lock via `mstar verify lock-tests --paths <p1,p2,...>` / `hooks/mstar-write-gate.mjs` (`unlock-tests --paths <p>|--all --reason <text>` + CI `mstar lint --type locked-paths --diff-base <ref>`; trivial/docs skip).
   - Declare `verification_surface` (`visual`|`behavioral`|`none`) x `verification_cadence` (`final`|`sync-checkpoint`|`async-sidecar`|`external-e2e`; the last only via `mstar-e2e`). `rollout_safety`: `feature-flagged`, `reversible-migration`, `irreversible-contract`; matrix/confirmation → `mstar-phase-gates/references/verification.md`. Defaults: multi-track/`>=3` UI -> `async-sidecar` + `mgr` (else `sync-checkpoint`); 1-2 UI/contract/pivot -> `sync-checkpoint` + `verifier`; docs/fixes -> `final`. `visual`/`behavioral` need `verification_confirmation: owner-confirmed`; `visual` needs `prototype_revision`; `none` allows `final` only.
   - `sync-checkpoint`: `## Verification Checkpoints` (CP, probe, gated dependents). `async-sidecar`: `## Async Verification` (`base_sha`, `bootstrap`, `probe`, `scenarios`, `redaction`). Contracts → `mstar-verification/references/shared/{evidence-contract,async-sidecar}.md`.

## Decision Rules

- **Standalone.** Use a journey, CLI transcript, API example, state transition, measurement or failing regression (no mandatory HTML/specialist chain/approval). Record choices, revisions, surface/cadence, confirmation. Direct Contract: 1 PR/track, no run/SDD/report; Coordination Ledger only for `N>=2` writers/stacked/recovery. Strict Review-Once: PR-bot zero local static seats post-write, no bot-fix re-review; offline optional 1 round.
- **Iteration.** Format/timing/disposition → `mstar-iteration/references/phase-1-prepare.md` §1.2.5. Reuse shared decisions/trials. Name each plan's slice, dependencies, exclusions and extra failure cases; confirm only uncovered decisions (shared confirmation covers only exact revisions). A compass link alone cannot satisfy a plan's Goal Contract.
- **Feedback.** Owner-facing session with CLI reachable: proactively lead with `mstar-harness view serve --target <selector>` as default Owner preview/decision surface; never ask first; raw path fallback only if CLI/port unavailable. `--bind tailscale` on Tailscale `100.64.0.0/10`/remote else `127.0.0.1`, `--lang <zh|en>` Owner language; reuse an active listener only if reachable this session and its target/config includes the requested bundle and settings (target, bind, lang, read-only, trust-proxy list), else start one. Lead with tokenized workbench URL; stop on Owner confirm/close. Discuss feedback, update trial, keep decisions; silence/old approval never confirms. PM records source/revision/decision/questions. Read via `mstar-harness view decisions` (`notes`/`evidence` pending `decisions`, `records` (`receiptId`); never `iterations`); newer approval/Revise supersedes the latest active same-key receipt. Appended to `owner-decisions.md`; no Build/lifecycle authority; design ≠ goal/implementation permission.
- **Change or resume.** Reuse unaffected decisions/evidence. Goal changes reopen that promise with owner; design-only changes revisit trial/checks. Update dependent plan/criterion/task before resuming. Assumption-only changes need no new revision unless invalidating a decision. Missing confirmations return to their owner, never inferred.

## Evidence

A fresh implementer traces need through `## Goal Contract` → goal item → `## Acceptance Criteria` → task `Satisfies` to see what rules out a plausible failure. In `## Architecture` cite trial/location, revision, feedback, decision. Each criterion Definition gives input/condition and observable result. Keep the recall receipt; no parallel checklist, store record or extra confirmation field. Prose follows `mstar-conventions` process lane (keys/paths ASCII).

## References
- When retaining a trial → `mstar-conventions/references/artifact-storage-paths.md`; host Plan mode → `mstar-host/references/plan-mode-bridge.md`.
- When writing contract → `mstar-artifacts/references/plan-quality-bar.md`; surface/cadence → `mstar-phase-gates/references/verification.md`; admission → `mstar-phase-gates`. Owner decisions → `references/decision-bundle.md`. UI/visual → `references/visual-delivery.md`, `mstar-design-system/references/prototype-handoff.md`, `mstar-design-md`.

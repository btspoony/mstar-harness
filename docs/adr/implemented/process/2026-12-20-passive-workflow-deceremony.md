# ADR: Passive workflow deceremony and standalone verification steering memos
Status: implemented — the workflow is a passive ledger with three Red hard lines, Yellow ceremony gates soft-land as advisory warnings, and `mstar verify` plus Steering Memos run standalone without a workflow or plan.
Date: 2026-12-20
Scope: `skills/mstar-phase-gates`, `skills/mstar-sdd`, `skills/mstar-iteration`, `skills/mstar-artifacts`, `skills/mstar-roles/references/project-manager/acceptance.md`, `skills/mstar-verification/references/shared/async-sidecar.md`, `skills/mgr`, `skills/drt`, `skills/mstar-use-cli`, `skills/pm`, `skills/orche`, `.agents/skills/skills-routing-eval`, and `docs/runtime-reference.md`.

## Problem

The workflow had become a synchronous approval police instead of a ledger. A clean plan paid a long bind/claim/prepare/progress ceremony ladder, and non-safety ceremony gates blocked `plan done` and `workflow close` even when no safety or evidence invariant was at stake:

1. **Ceremony cost per plan.** Typical delivery spent about fifteen lifecycle CLI calls per plan on coordinator binds, prepare records, progress updates, and retries over fields with safe defaults.
2. **Non-safety hard refusals.** Missing or lint-imperfect local QC and PM Acceptance reports, plan-quality lints, `delivery-compass.md` header mismatches (`Plan` vs `Accountable plan`), missing checkpoints or `manifest.json`, redundant `--reason` on fresh bind, missing local layer refs, and squashed PR landings produced hard refusals instead of advisory warnings. Quality was already backstopped by PR CI, `mstar-inspector`, and Steering Memos.
3. **Verification coupled to lifecycle state.** `mgr` and `drt` could not open or resolve a Steering Memo without a registered workflow, a plan file, and an active `store.db`, so standalone shadow verification or a direct verification unit forced lifecycle rows purely to run `mstar verify`.

## Decision

The workflow is a passive ledger with three hard Red lines, everything else soft-landing as Yellow advisories, and verification decoupled from lifecycle state:

- **Passive workflow happy path.** `plan run` and `iteration run` auto-bind the coordinator and auto-prepare; direct progress defaults `evidence_paths` to `[]` and allows direct Done; `plan done --file` is optional and returns `derived: { git, evidence, sdd / sdd_plan_ids }`; fresh-bind `workflow resume --reason` records rather than refuses. The required lifecycle CLI calls on a clean plan are at most two to three (`plan run`, optional `plan progress`, `plan done`).
- **Three Red hard lines only.** Hard refusals are limited to: safety, merge, and store-integrity boundaries (no direct feature commits to `main`, no unauthorized PR merge, atomic write locks and path containment); unambiguous blind-packet contamination (`verify.packet-contaminated`); and explicitly opened, undisposed Steering Memos (`coordination.steering-unresolved`).
- **Yellow advisory soft-landings.** Every other ceremony gate emits `recovery.warnings[]` and lets the operation proceed: local QC, PM Acceptance, and layer advisories at `plan done` (`completion.qc-advisory`, `completion.acceptance-advisory`, `completion.layer-advisory`, recording truthful metadata when supplied); plan-quality lints (`lint.plan-quality.*`); `delivery-compass.md` header tolerance; missing checkpoints or `manifest.json` (`verification.incomplete`); optional-field defaults; redundant `--reason` on fresh bind; missing local iteration layer refs; and suspected squash landings at `workflow close` (`delivery.merge-unverified-locally`). Quality is backstopped by PR CI, `mstar-inspector`, and Steering Memos.
- **Standalone `mstar verify` and Steering Memos.** `mgr`/`drt` run `mstar verify init|packet|record|resolve-memo|status` with no `store.db`, workflow register, or plan file: `init --workflow <id> [--plan <id>|--plan-file <abs-path>|--goal <text>|--goal-file <abs>]` loads `<harness>/plans/<plan>.md` when `--plan` is passed and `--plan-file` is omitted and the file exists (deriving a plan id when only `--plan-file` is supplied), otherwise writes an ad-hoc manifest (`plan_id: "ad-hoc"`, goal persisted); `packet`/`record` accept `--goal`/`--goal-file` and lazy-auto-init a missing manifest with `"Auto-initialized ad-hoc verification workspace."` (plan-backed manifests still refuse missing plan files in packet builds); `record` opens a Steering Memo on `impl-drift` or `goal-or-assumption-break`; `resolve-memo` disposes manifest and disk-only memos with auto-binding or `--reason`; `status` reports open memos, attempts, and goal.
- **Inline direct role resolution.** `mstar roles direct --role <id>|--request-kind <kind>` resolves a direct role closure without a temporary Assignment file, while `--assignment <file>` stays authoritative for dispatched seats.
- **Skills, evals, and docs aligned to the contract.** Lifecycle skills state the three-line Red/Yellow rule in place of rigid ceremony checklists; CLI and verification references document standalone verify and inline direct resolution; the routing-eval corpus adds regression cases for standalone verify with Steering Memo, Yellow soft-landing versus Red Steering Memo refusal, and the passive happy path; `docs/runtime-reference.md` summarizes the changed command facts.

## Alternatives considered

- **Keep synchronous approval gates and strengthen reminders.** Rejected because reminders do not reduce ceremony cost and non-safety blocks interrupt engineering without protecting a real invariant; deterministic gates remain where they guard a safety or evidence boundary.
- **Remove all gates, including safety, contamination, and Steering Memo checks.** Rejected because it permits direct default-branch writes, unauthorized merges, contaminated blind packets, and unresolved drift memos slipping past acceptance.
- **Keep `mstar verify` dependent on a workflow row and plan file while simplifying prose.** Rejected because `mgr`/`drt` would still need lifecycle registration just to open and resolve a Steering Memo, defeating standalone shadow verification.
- **Keep missing local QC/PM Acceptance reports as hard refusals and downgrade only lints.** Rejected because it duplicates the PR CI and `mstar-inspector` backstop while blocking Done over missing local report files that do not change delivered quality.

## Consequences

- A clean plan reaches Done in two to three lifecycle CLI calls; acceptance and close rely on PR CI, `mstar-inspector`, and Steering Memos for quality, with every Yellow gap still visible in `recovery.warnings[]`.
- Safety, merge, and store-integrity boundaries keep mechanical hard refusals with named recovery, blind-packet contamination stays refused, and open Steering Memos still block `plan done` until resolved.
- `mgr`/`drt` verification runs with no store or plan dependency while sharing the same state machine and `{HARNESS_DIR}/evidence/<workflow-id>/` layout; ad-hoc manifests use `plan_id: "ad-hoc"` and plan-based flows retain plan parsing when `--plan`/`--plan-file` is supplied.
- The skill corpus shrinks without widening budgets or adding roles or schema keys; the routing-eval seed grows to the stated forty-case cap; no release version surface changes.
- Reconsider this decision if removing a ceremony gate lets an explicitly opened Steering Memo, a contaminated blind packet, or a direct default-branch write through, or breaks workflow status recovery after restart.

# Evidence contract

Use with the owning report; adds no new report or evidence file.

## Producer observation

Per scenario, retain in existing SDD/E2E fields:

- Scenario/criterion IDs, goal item, contract/prototype revisions, evidence kind, build/head, environment, tool/version, viewport/theme; input data, before state (or why unavailable), driven steps, reached state, expected/observed results, outcome, artifact refs, coverage/exclusions.

Count **owed**/**reached**/**compared** separately; keep failed/blocked attempts. Exclude secrets/credentials/PII; if redaction hides a decisive fact, report the gap. Reuse evidence only with original input identity, provenance and applicability reason; changed build/input/revision/runtime requires recapture or re-judgment.

## Existing report mappings

- **SDD visual:** independent `Contract result`/`Prototype result` (`match | mismatch | missing`); `mstar-sdd` owns syntax, `mstar-phase-gates` captures.
- **E2E:** `passed | failed | not-run | blocked` with build/env and links (`mstar-e2e` owns auth/report).
- **Unit/component/integration:** exact command/selector/result, no scenario/visual claim.

Unrun build/test/runtime claims (incl. shell-less verifier) stay `missing`/unverified — never `on-track`/`match` or silent `PASS`; return to the coordinator for an authorized producer. Verifiers stay read-only and never delegate/run tests. Full reports stay outside blind packets.

## Cell-level citations

Hand-authored cells need pointers (`path:line@sha`, `URL`, artifact ID) or `unknown`/`missing`; no unsourced numbers/zero-fill. Engine-generated `diff-index.md`: row links/metadata suffice; do not hand-edit.

## Blind packet

`mstar-roles/references/verifier-methods.md` § Blind packet owns inputs, exclusions, eligibility and missingness. Cross-check original request/issue (or confirmed Goal Contract) against `non-goals` first (anti-rubber-stamp).

Exclude historical scorecards/scores and markers `scorecard.json`, `verify-scorecard-v<n>`, `health_pct`, `Health: <n>/100`; `verify packet`/`verify record` refuse them as `verify.packet-contaminated`. Generate scorecards from frozen blind rows after judgment, outside the packet.

Workflow: `verify record --scorecard-file <abs-path> --min-confidence <0..100>`. Invalid input refuses `verify.scorecard-invalid`; on `on-track`, blocker mismatch always refuses `verify.confidence-below-floor`; missing scorecard/low confidence refuses only with `--min-confidence` (non-`on-track` unblocked), without persisting. `beta / uncalibrated` scores never auto-release.

## Hard blockers

Canonical list (see `SKILL.md` and `evaluation/methodology.md`). Never emit `on-track`/`match` (or ad-hoc `PASS-WITH-NOTES`); emit `impl-drift`/`mismatch`/`evidence-missing` for supplied evidence of these, route blind-omitted diff-only checks to the diff-aware producer/coordinator:

- Undeclared runtime dependencies, `peerDependencies`, or lockfile contract violations (even if workspace builds transitively).
- Untested core entry wiring (`apply()`/mount/CLI dispatch) where deleting or breaking wiring leaves new tests green.
- Single-event happy-path tests missing multi-event sequences and negative no-op controls for stateful, repeated, or conditional flows.
- Speculative wrappers, dead exported/passed fields, or test-only production overrides/toggles without a current requirement.

## Verification checkpoints

Defaults: 1-2-task UI/contract/pivot (`verification_cadence: sync-checkpoint` + `## Verification Checkpoints`; no-channel fallback `async-sidecar`); `final` for docs/small fixes/unit-only. Evidence: `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/{base,cp-<k>}/<attempt>/` (`captures/<scenario-id>.png`; bundle `evidence:<run>` or `evidence:<run>/<plan>`), never `{SDD_DIR}/`, via `mstar verify init|status` (MCP `mstar_verify`); gates → `mstar-phase-gates/references/verification.md`. Each checkpoint declares slice boundary (`delivery.head_ref` inter-plan), first-tested `G<N>`/Assumptions, one discriminating probe (expected + disproving observation; no mock-only rerun, live provider, deploy, device or auth), gated dependents, In-slice claims and Deferred-to-later-CP exclusions.

Capture Base before Task 1 in `base/<attempt>/`; if absent, pass `--base-status feature-absent --base-reason "<proof>"` (`visual` refuses `verify.base-missing`). On landing, capture `cp-<k>/<attempt>/`. Blind packet supplies Goal Contract rev, prototype slice/`N/A`, probe observation, In-slice/Deferred claims (no self-assessment, source, diff, symlinks or `{SDD_DIR}/`); paired Base+CP yield `diff-index.md`. Orchestration → `mgr/references/async-shadow-verification.md`. Deferred ≠ drift; missing → `evidence-missing`.

Canonical `mstar verify packet` provenance: on `visual`/`behavioral`, `record --verdict on-track` requires `--packet <abs>` from it (journey exempt); forged/replayed/stale packets and contaminated observations (`code-review.md`, source extensions, `diff --git `, `@@ -`, prior verdict/score markers) refuse `verify.packet-contaminated`; `--in-slice`/`--deferred` waivers refuse `verify.prototype-waiver-unattested` without active Owner receipt.

States:
- `on-track`: auto-proceed; tag observation reusable L4 for CP scope (attempts stamp revisions; prior-revision passes/`owner-waived` memos and later scope commits invalidate).
- `impl-drift`: halt gated dependents, surgical fix, re-run affected probe (§ Hard blockers).
- `goal-or-assumption-break`: halt work, reopen via `mstar-phase-gates` §B / `mstar-prepare`; escalate only for material changes to the 5 owner-confirmed Goal Contract fields or `Blocked`.
- `evidence-missing`: halt dependent scope; producer repairs/re-runs probe.

Unrelated work stays parallel. Inter-plan checkpoints check `delivery.head_ref` (`mstar-iteration` § Phase 2 stays scheduling-only). PM Acceptance is L4 authority; `verifier` stays read-only; review-seat selection, budgets and truncation are untouched.

## Async shadow sidecar

→ `mstar-verification/references/shared/async-sidecar.md`: `mgr` runs sanitized Base vs CP-k/`diff-index.md` under `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/` with a fresh verifier and four-input packet, sharing § Producer observation and § Blind packet.

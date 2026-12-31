# Evidence contract

Use with the owning report; adds no new report or evidence file.

## Producer observation

Retain per scenario in existing SDD/E2E report fields:

- Scenario/criterion IDs, goal item, contract/prototype revisions, evidence kind, build/head, environment, tool/version, viewport/container and theme where applicable.
- Input data, before state (or why unavailable), driven steps, reached state, expected/observed results, outcome, stable artifact refs, coverage and exclusions.

Count **owed**/**reached**/**compared** separately; keep failures/blocked attempts. Exclude secrets/credentials/PII at capture; if redaction hides a decisive fact, report the gap.

Reuse evidence only with original input identity, provenance and applicability reason. Changed build/input/revision/runtime invalidates affected observations: recapture or re-judge, never relabel.

## Existing report mappings

- **SDD visual:** `Contract result`/`Prototype result` independent (`match | mismatch | missing`); `mstar-sdd` owns syntax, `mstar-phase-gates` capture obligations.
- **E2E:** outcome `passed | failed | not-run | blocked` with build/env identity, actions/artifact links (`mstar-e2e` owns auth/report).
- **Unit/component/integration:** exact command/selector/observed result, no scenario block or visual claim.

Unrun build/test/runtime claims (incl. shell-less verifier) stay `missing`/unverified limitations — never `on-track`/`match` or silent `PASS` — and return to the coordinator for an authorized producer (verifiers stay read-only and never delegate or run tests/builds). Full SDD/E2E reports are never blind packets.

## Cell-level citations

Hand-authored factual/numeric cells need verifiable pointers (`path:line@sha`, `URL`, artifact ID) or explicit `unknown`/`missing`; no unsourced numbers or silent zero-fill. Engine-generated `diff-index.md`: row links/metadata suffice; do not hand-edit.

## Blind packet

`mstar-roles/references/verifier-methods.md` § Blind packet owns three inputs, exclusions, eligibility and missingness table. Before ticking producer promises, verifier cross-checks the original request/issue (or confirmed Goal Contract) against declared `non-goals` first (anti-rubber-stamp).

## Hard blockers

Canonical hard-blocker list (referenced by `SKILL.md` and `evaluation/methodology.md`). Never emit `on-track`/`match` (or ad-hoc `PASS-WITH-NOTES`); emit `impl-drift`/`mismatch`/`evidence-missing` when supplied evidence exposes any of these, and route diff-only checks omitted from blind packets to the diff-aware producer/coordinator:

- Undeclared runtime dependencies, `peerDependencies`, or lockfile contract violations (even if workspace builds transitively).
- Untested core entry wiring (`apply()`/mount/CLI dispatch) where deleting or breaking wiring leaves new tests green.
- Single-event happy-path tests missing multi-event sequences and negative no-op controls for stateful, repeated, or conditional flows.
- Speculative wrapper modules, dead exported/passed fields, or test-only production overrides/toggles added without a current requirement.

## Verification checkpoints

Defaults: 1-2-task UI/contract/pivot (`verification_cadence: sync-checkpoint` + `## Verification Checkpoints`; no-channel fallback `async-sidecar`); `final` for docs/small fixes/unit-only. Evidence: `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/{base,cp-<k>}/<attempt>/` (`captures/<scenario-id>.png`; bundle id `evidence:<run>` or multi-plan `evidence:<run>/<plan>`), never `{SDD_DIR}/`, via `mstar verify init|status` (MCP `mstar_verify`). Gates → `mstar-phase-gates/references/verification.md`.

Each checkpoint declares: slice boundary (`delivery.head_ref` inter-plan); first-tested `G<N>`/Assumptions; one discriminating dev-layer probe (expected + disproving observation; no mock-only rerun, live provider, deploy, real device or auth account); gated dependents; In-slice claims; Deferred-to-later-CP exclusions.

Capture Base before Task 1 (detached worktree if needed) into `base/<attempt>/`; if absent, pass `--base-status feature-absent --base-reason "<proof>"` (`visual` refuses `verify.base-missing`). On landing, capture `cp-<k>/<attempt>/`. Blind packet supplies Goal Contract rev, prototype slice/`N/A`, probe observation, In-slice/Deferred claims (no self-assessment, source, diff, symlinks or `{SDD_DIR}/`); paired Base+CP yield `diff-index.md`. Coordinator orchestration → `mstar-phase-gates/references/verification.md`, `mstar-dispatch-gates/SKILL.md`, `mgr/references/async-shadow-verification.md`. Deferred ≠ drift; missing → `evidence-missing`.
Canonical `mstar verify packet` provenance: on `visual`/`behavioral`, `record --verdict on-track` requires `--packet <abs>` from it (journey exempt); forged/replayed/stale packets and contaminated observations (`code-review.md`, source extensions, `diff --git `, `@@ -`, prior verdict/score markers) refuse `verify.packet-contaminated`; `--in-slice`/`--deferred` waivers refuse `verify.prototype-waiver-unattested` without active Owner receipt.

States and recovery:
- `on-track`: auto-proceed; tag observation reusable L4 for its CP scope (attempts stamp revisions; prior-revision passes/`owner-waived` memos and later commits touching scope invalidate).
- `impl-drift`: halt gated dependents, surgical fix, re-run affected probe (see § Hard blockers above).
- `goal-or-assumption-break`: halt affected work, reopen via `mstar-phase-gates` §B / `mstar-prepare`; escalate only for material changes to the 5 owner-confirmed Goal Contract fields or `Blocked`.
- `evidence-missing`: halt dependent scope; producer repairs/re-runs probe.

Unrelated work stays parallel. Inter-plan checkpoints check cumulative `delivery.head_ref` alignment (`mstar-iteration` § Phase 2 stays scheduling-only). PM Acceptance is sole L4 authority; `verifier` stays read-only; review-seat selection, budgets and truncation are untouched.

## Async shadow sidecar

→ `mstar-verification/references/shared/async-sidecar.md`: `mgr` runs paired sanitized Base vs CP-k/`diff-index.md` under `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/` and dispatches fresh read-only verifier with the four-input packet, sharing § Producer observation and § Blind packet.

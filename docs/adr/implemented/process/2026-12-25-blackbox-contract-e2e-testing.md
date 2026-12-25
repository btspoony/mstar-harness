# ADR: Invert default testing pyramid to tamper-locked black-box contracts and hermetic E2E

Status: implemented — white-box same-source unit mirrors dominated the suite without preventing integration drift; default verification now centers on tamper-locked black-box contract tests, local hermetic E2E, deterministic static constraints, and `rollout_safety` tiering, with zero-mock pure-core `invariant-unit` as an explicit exception.
Date: 2026-12-25

## Problem

Under the prior `src/<module>.test.ts` mirror default, test volume grew faster than production code while concentrating verification inside same-source white-box unit suites. Measured at commit `fb6a20506`, the repository held `280,909` test lines against `226,862` production lines (`55.3%` test share, `1.24:1` test-to-production ratio) across `497` test files: `163` `src/` mirror unit files (`99,755` lines), `182` `test/` cross-module files (`114,719` lines), and `152` remaining files (`66,435` lines).

Because implementation authors also wrote and modified the mirroring unit tests against the same source assumptions, a generic `test` evidence type allowed blind unit-only deliveries to satisfy plan gates even when cross-module contracts, CLI/store boundaries, or end-to-end journeys were untested. Meanwhile, test tamper-lock remained opt-in, so implementers could silently weaken failing tests rather than fixing production code, and plans carried no risk-tier declaration linking rollout reversibility to verification depth.

## Decision

### 1. Inverted verification hierarchy

Default verification for behavioral changes moves from white-box same-source unit mirrors to:

1. **Pre-written, tamper-locked black-box contract integration tests (`contract-integration`)** living outside internal module mirrors (typically `test/`), asserting public inputs, outputs, store rows, exit codes, and error contracts across module boundaries.
2. **Local isolated hermetic E2E (`hermetic-e2e`)** exercising real end-to-end journeys with ephemeral ports, temporary state directories, and seeded fixtures.
3. **Deterministic static and architectural constraints** (typechecks, drift/contract lints, refusal/reachability checks) replacing prose-only reminders where enforceable.
4. **Zero-mock pure-core invariants (`invariant-unit`)** as a narrow exception layer reserved for pure mathematical, parsing, serialization, or state-machine invariants with zero mocks and documented justification.

### 2. Three-tier explicit `Evidence type` enum (clean cut)

Plan `## Acceptance Criteria` rows replace the generic `test` label with the explicit enum:

`hermetic-e2e | contract-integration | invariant-unit | trace | screenshot/video | manual checklist`

Generic `test` is removed rather than aliased so plan lock and review seats immediately expose whether a criterion relies on end-to-end proof, cross-module contract proof, or a narrow pure-core invariant.

### 3. Default-on tamper-lock and audited recovery

Non-trivial behavioral changes default to pre-written failing black-box contracts locked before implementation begins:

- **Lock:** `mstar verify lock-tests` records the protected test paths in `{HARNESS_DIR}/locked-paths.json` (`.mstar/locked-paths.json` in default layout).
- **Enforcement:** Hook-backed hosts block edits to locked test paths during implementation via `hooks/mstar-write-gate.mjs` (source `hooks/src/mstar-write-gate.ts`); hookless hosts and PRs are covered by the symmetric CI diff-gate.
- **Recovery:** When a contract genuinely changes or a pre-written test is proven wrong, operators unlock explicitly via `mstar verify unlock-tests --reason <text>`, which appends an audited entry under `unlocked_records` in `locked-paths.json`. Hand-editing lock state or silently weakening a locked test during implementation is forbidden; trivial and docs-only changes remain exempt.

### 4. `rollout_safety` optional plan frontmatter matrix

Plans may declare optional `rollout_safety` in front matter to tie verification depth to rollback cost:

| `rollout_safety` | Minimum verification obligation |
|---|---|
| `feature-flagged` | Concise core-journey `hermetic-e2e` proving the flagged path and default-off isolation |
| `reversible-migration` | `contract-integration` across old/new boundaries plus a rollback probe |
| `irreversible-contract` | Full `contract-integration` + `hermetic-e2e` + explicit Ability-to-Fail proof before merge |

### 5. `hermetic-e2e` vs `external-e2e` boundary

- **`hermetic-e2e`** runs locally inside development plans using ephemeral ports, temporary state directories, and seeded fixtures, with zero production access, physical devices, live providers, authenticated accounts, or installed external artifacts.
- **`external-e2e`** covers real-environment verification (devices, deployed environments, live providers, named/authenticated accounts, installed artifacts) and remains exclusive to separately Owner-authorized `mstar-e2e` workflows. Development plans never assign `external-e2e` tasks or gates.

### 6. `/codebase-test-rebalance` governance model

Existing white-box mirror bloat is governed incrementally rather than via destructive rewrites. `/codebase-test-rebalance` pairs with read-only `/amazing-test-audit` and an incremental ratchet, classifying test suites into five dispositions (`Delete`, `Promote -> Contract Integration`, `Promote -> Hermetic E2E`, `Consolidate -> Invariant Unit`, `Promote -> Static Check`) under five guardrails: Home-First + Ability-to-Fail proof before deleting promoted legacy tests, Chesterton's Fence red-baseline freeze for pre-existing failures, closed batches (escalating missing global E2E harnesses or cross-subsystem destructive refactors to `pm`/`pm-iteration`), targeted verification boundaries, and an auditable exit bill with a Contract Keeper map and split Test/Production LOC `git diff --numstat`.

## Alternatives considered

- **Keep `src/<module>.test.ts` as default and rely on review comments to limit mock bloat.** Rejected because review prose failed to arrest the `55.3%` test-to-code share or stop same-source white-box unit suites from standing in for contract proof.
- **Keep generic `test` as an alias alongside the three new tiers.** Rejected under the repository clean-cut rule: retaining `test` lets plans hide white-box unit-only delivery behind ambiguous labels.
- **Require `external-e2e` (live providers/devices/deployments) inside ordinary development plans.** Rejected because it couples local iteration to flaky external credentials and infrastructure; `hermetic-e2e` captures deterministic end-to-end behavior locally while `mstar-e2e` isolates real-environment runs.
- **Block test edits unconditionally with no supported unlock path.** Rejected because pre-written tests can contain genuine specification bugs; `mstar verify unlock-tests --reason` pairs tamper-lock with an auditable recovery path.

## Consequences

- **Stronger signal with lower coupling:** New features and bug fixes ship with pre-written, tamper-locked black-box contracts or hermetic E2E rather than mock-heavy mirror suites, reducing refactors that break dozens of implementation-coupled tests while missing real boundary bugs.
- **Higher upfront Prepare/SDD discipline:** Non-trivial tasks author and lock failing contract tests before implementer dispatch, and hookless environments rely on the symmetric CI diff-gate for parity.
- **Baseline metrics (pending first sample):**
  - `Blind-Unit-Only Delivery Rate`: `unknown` (measured once plans adopt the explicit `Evidence type` enum).
  - 14-day escaped integration regression rate: `unknown` (baseline to be captured after the first post-rollout window).
- **Reconsider if** (kill/change-mind triggers): `hermetic-e2e` execution time or flake rate routinely blocks single-round task closure without isolating real contract bugs; `unlock-tests --reason` usage spikes because pre-written contracts lack enough design fidelity; or 14-day escaped integration regressions fail to decline relative to the first measured baseline.

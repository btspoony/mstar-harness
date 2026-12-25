# ADR: Invert default testing pyramid to tamper-locked black-box contracts and hermetic E2E

Status: implemented — inverted verification protocol, three-tier `Evidence type` enum, enforced `rollout_safety` matrix, `mstar verify lock-tests` / `unlock-tests`, hook enforcement (`hooks/mstar-write-gate.mjs`), CI diff-gate (`mstar lint --type locked-paths`), `AGENTS.md`, and V2 `/codebase-test-rebalance` are shipped and active.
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

- **Lock (shipped/active):** `mstar verify lock-tests` writes locked paths to `{HARNESS_DIR}/locked-paths.json` (also readable via `MSTAR_LOCKED_PATHS`) consumed by `hooks/mstar-write-gate.mjs` (source `hooks/src/mstar-write-gate.ts`).
- **Enforcement (shipped/active):** Hook-backed hosts block edits to listed locked paths during implementation via `hooks/mstar-write-gate.mjs` (returning inactive when the manifest and env var are absent). The symmetric CI diff-gate `mstar lint --type locked-paths --diff-base <ref>` enforces the same manifest on hookless hosts and pull requests.
- **Recovery (shipped/active):** Unlock through audited `mstar verify unlock-tests --paths <path>|--all --reason <text>`, which removes the path from `paths[]` (unblocking `hooks/mstar-write-gate.mjs`) and appends `unlocked_records[]` entries (shape-validated by the hook and matched by the CI diff-gate `mstar lint --type locked-paths --diff-base <ref>`). Clearing `MSTAR_LOCKED_PATHS` outside the turn or setting `MSTAR_WRITE_GATE=off` remains available as a session escape for hook-backed hosts. Silently weakening a locked test during implementation is forbidden; trivial and docs-only changes remain exempt.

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

Existing white-box mirror bloat is governed incrementally rather than via destructive rewrites. `/codebase-test-rebalance` pairs with read-only `/amazing-test-audit` and incremental `test-hygiene` ratchets; V1 established five dispositions and five guardrails, extended to seven dispositions, vertical-domain single-owner consolidation, and six guardrails in § 7 below.

### 7. V2 Anti-Accretion & Vertical-Domain Single-Owner Governance

After initial rollout showed that relocation-heavy cleanup fails to reduce total test mass or stop twin-file creation, V2 adds deterministic anti-accretion ratchets and vertical-domain single-owner governance.

#### `.mstarc [testing]` configuration contract

| Key | Allowed values | Default | Repo `.mstarc` |
| --- | --- | --- | --- |
| `ratchet` | `warn \| error \| off` | `warn` | `error` |
| `invariant_paths` | comma-separated globs | empty | `packages/engine/src/kernel/**` |
| `twin_file` | `error \| warn \| off` | inherits `ratchet` | `error` |
| `bloated_file_growth` | `warn \| error \| off` | `warn` | `warn` |
| `max_test_file_lines` | positive integer (`/^[1-9]\d*$/`) | `1500` | `1500` |
| `accretion_ratio` | `warn \| error \| off` | `warn` | `warn` |
| `max_test_to_prod_ratio` | positive finite decimal (`/^(?:\d+(?:\.\d+)?|\.\d+)$/`, rejecting `2e0` / `+1.5`) | `1.5` | `1.5` |

- **Master switch:** `ratchet = off` disables ALL `test-hygiene` checks.
- **Anti-noise floor for `accretion_ratio`:** `MIN_ACCRETION_NET_TEST_LINES = 80`. The ratio check evaluates only when `diffTotals.prodAdded > 0` (added non-test production lines only, excluding deletions) AND `netTestLines = diffTotals.testAdded - diffTotals.testDeleted >= 80` AND `netTestLines / diffTotals.prodAdded > max_test_to_prod_ratio`.

#### Diagnostic kinds and codes

- `kind: "twin-file"` / `code: "lint.test-hygiene.twin-file"`
- `kind: "bloated-file-growth"` / `code: "lint.test-hygiene.bloated-file-growth"`
- `kind: "accretion-ratio"` / `code: "lint.test-hygiene.accretion-ratio"`

#### Single-Owner Layer Contract

| Layer | Owns | Must NOT duplicate |
| --- | --- | --- |
| `engine` | Domain state transitions, storage/SQLite invariants, pure parsers/lints, concurrency/idempotency | CLI formatting or argv parsing |
| `commands` | Verb schema admission, routing/family wiring, refusal envelope shaping | Engine edge matrices already proven in `engine` |
| `cli` | Argv parsing, stdout/stderr formatting, exit codes, built-CLI `hermetic-e2e` journeys | Internal engine/command permutations |
| `hosts` | Thin host adapter / hook integration | Core business rules or CLI dispatch matrices |

#### V2 `/codebase-test-rebalance`

- **Vertical-domain mode:** `--domain <name>` scans BOTH `test/` and `src/` across `engine`, `commands`, `cli`, and `hosts` to consolidate redundant coverage into its single owning layer.
- **Seven dispositions:** `Delete`, `Promote -> Contract Integration`, `Promote -> Hermetic E2E`, `Consolidate -> Invariant Unit`, `Promote -> Static Check`, `Deduplicate -> Single Owner` (requires **Cross-Layer Ability-to-Fail proof**: mutate production behavior, observe the surviving single owner turn red, restore green, then delete duplicate layer copies), and `Compress -> Table-Driven / Journey` (fold repetitive per-case `mkdtemp`/`spawn` blocks into table-driven or multi-step journey suites).
- **Six guardrails:** retains Home-First + Ability-to-Fail, Chesterton's Fence red-baseline freeze, Closed Batch escalation, targeted verification boundaries, and auditable exit bills (`AC | Evidence | Result`, Contract Keeper map, split Test/Prod LOC `git diff --numstat`), and adds **Hard Guardrail 6 — Anti-Relocation-Only Gate**: a rebalance round achieving `< 15%` net Test LOC reduction where `>= 80%` of file changes are pure `git mv` relocations, OR creating any same-package twin file (`*-family.test.*`, etc.), is classified **`Layout-Only (Rebalance Incomplete)`** rather than a completed rebalance.

## Alternatives considered

- **Keep `src/<module>.test.ts` as default and rely on review comments to limit mock bloat.** Rejected because review prose failed to arrest the `55.3%` test-to-code share or stop same-source white-box unit suites from standing in for contract proof.
- **Keep generic `test` as an alias alongside the three new tiers.** Rejected under the repository clean-cut rule: retaining `test` lets plans hide white-box unit-only delivery behind ambiguous labels.
- **Require `external-e2e` (live providers/devices/deployments) inside ordinary development plans.** Rejected because it couples local iteration to flaky external credentials and infrastructure; `hermetic-e2e` captures deterministic end-to-end behavior locally while `mstar-e2e` isolates real-environment runs.
- **Block test edits unconditionally with no supported unlock path.** Rejected because pre-written tests can contain genuine specification bugs; tamper-lock pairs with the shipped audited recovery path (`mstar verify unlock-tests --paths <path>|--all --reason <text>` removing the path from `paths[]` and appending `unlocked_records[]`).

## Consequences

- **Stronger signal with lower coupling:** New features and bug fixes ship with pre-written, tamper-locked black-box contracts or hermetic E2E rather than mock-heavy mirror suites, reducing refactors that break dozens of implementation-coupled tests while missing real boundary bugs.
- **Higher upfront Prepare/SDD discipline:** Non-trivial tasks author and lock failing contract tests before implementer dispatch, enforced by `mstar verify lock-tests --paths <p1,p2,...>` / `mstar verify unlock-tests --paths <path>|--all --reason <text>`, `hooks/mstar-write-gate.mjs`, and CI `mstar lint --type locked-paths --diff-base <ref>`.
- **Baseline metrics:**
  - `Blind-Unit-Only Delivery Rate`: `4/30 (13.3%)` (measured 30-PR baseline under the explicit `Evidence type` enum).
  - Prior relocation-heavy rebalance pass (2026-12-25 snapshot): `-301` net Test LOC (`295,130 -> 294,829`, `-0.1%`), with `~99.4%` pure `git mv` relocations and `7` same-package twin pairs introduced. Whole-repo snapshot stood at `517` test files, `294,829` Test LOC vs `234,312` Prod LOC (`55.7%` test share, `1.26:1` ratio), `1,314` `mkdtemp`, `1,239` `spawn`, `180` `git init`, and `173` total mock/spy calls.
  - 14-day escaped integration regression rate: `unknown` (baseline to be captured after the first post-rollout window).
- **Reconsider if** (kill/change-mind triggers): `hermetic-e2e` execution time or flake rate routinely blocks single-round task closure without isolating real contract bugs; tamper-lock unlocks spike because pre-written contracts lack enough design fidelity; or 14-day escaped integration regressions fail to decline relative to the first measured baseline.

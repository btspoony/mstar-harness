# Direct test rebalance (V2)

Detail for `/codebase-test-rebalance` (loaded inside `Closure`). `--domain <name>` enables vertical-domain mode, scanning both `test/` and `src/` across layers.

## Keep/delete criteria

- **Delete (zero unique contract):** tautological mocks, self-comparisons, identity copiers, copied manifests/export lists, exact source/import greps, private predicates covered at a boundary, duplicate invocations, test-only seams, or negative controls failing on an unrelated guard.
- **Retain/promote:** public API, CLI, protocol, config, migration, storage, security, platform, default, release, or architecture contracts, observable ordering, or regressions. Freeze baseline-failing tests as suspected bugs.

## Single-Owner Layer Contract

| Layer | Owns | Must NOT duplicate |
| --- | --- | --- |
| `engine` | Domain state transitions, storage/SQLite invariants, pure parsers/lints, concurrency/idempotency | CLI formatting or argv parsing |
| `commands` | Verb schema admission, routing/family wiring, refusal envelope shaping | Engine edge matrices already proven in `engine` |
| `cli` | Argv parsing, stdout/stderr formatting, exit codes, built-CLI `hermetic-e2e` journeys | Internal engine/command permutations |
| `hosts` | Thin host adapter / hook integration | Core business rules or CLI dispatch matrices |

## Seven disposition paths

| Disposition | Target | Execution sequence |
| --- | --- | --- |
| `Delete` | Junk, tautological mock, redundant test | Confirm zero unique contract; delete test and unlocked seams. |
| `Promote -> Contract Integration` | Mock hiding real rules | Add black-box boundary test, prove A2F, delete legacy test/seams. |
| `Promote -> Hermetic E2E` | Fragmented flow tests | Add isolated journey, pass + prove A2F, delete cluster. |
| `Consolidate -> Invariant Unit` | Pure core, parser, state machine | Strip mocks into zero-mock table/property invariants. |
| `Promote -> Static Check` | Naming/export/shape rule | Enforce in types or lint, verify rejection, delete test. |
| `Deduplicate -> Single Owner` | Cross-layer duplicate | **Cross-Layer A2F:** mutate prod -> surviving owner RED -> restore -> GREEN -> delete dupes. |
| `Compress -> Table-Driven / Journey` | Repeated `mkdtemp`/`spawn` blocks | Fold cases into table-driven or multi-step journey suite. |

## Six hard guardrails

1. **Home-First + Ability-to-Fail (A2F).** `Promote` builds the new keeper first, breaks prod to turn it RED, restores prod to GREEN, then deletes legacy code/seams. `Deduplicate -> Single Owner` requires Cross-Layer A2F against the surviving owner before deleting layer copies.
2. **Chesterton's Fence.** Pre-existing failing tests are suspected product bugs; freeze and report rather than deleting or rewriting to green.
3. **Closed Batch.** Finish coherently or abort without half-migrating. Escalate missing global E2E harness, cross-subsystem destructive refactors, or product/architecture decisions to `pm` / `pm-iteration`.
4. **Targeted verification.** Run affected path, old/new keepers, package typecheck, and changed-line lint ratchet only (no full-repo suite).
5. **Auditable exit bill.** Close with `AC | Evidence | Result`, Contract Keeper map (`Legacy | Disposition | Owner / check | A2F proof`), and `git diff --numstat` split Test vs Prod LOC delta.
6. **Anti-Relocation-Only Gate.** A round with `< 15%` net Test LOC reduction where `>= 80%` of file changes (by changed file count) are pure `git mv` relocations, OR creating any same-package twin file (`*-family.test.*`, etc.), is classified **`Layout-Only (Rebalance Incomplete)`**.

## Dry-run and stop

In `dry-run`, output the seven-disposition plan with zero edits and no LOC claim. Stop when recon is incomplete, no candidate clears guardrails, `rounds` is spent, or escalation fires. No plan/workflow row, merge, or issue write occurs here.

# Direct test rebalance

Detail for the `/codebase-test-rebalance` writable pack (loaded inside `Closure`).

## Keep/delete classification criteria

- **Delete (zero unique contract):** tautological mocks, self-comparisons, identity copiers, copied fixtures/manifests/export lists, exact source/import greps, private predicates covered at a real boundary, duplicate contract invocations, test-only exports/wrappers/dead code, or negative controls failing on an unrelated guard.
- **Retain or promote:** public API, CLI, protocol, config, migration, storage, security, platform, default, release, or architecture contracts, observable ordering, or credible regressions; never delete a baseline-failing test without reproducing and routing it as a suspected product bug.

## Five disposition paths

Every candidate test cluster in scope (from recon or `--from-audit <report>`) maps to exactly one disposition path:

| Disposition | Target shape | Required execution sequence |
| --- | --- | --- |
| `Delete` | Pure junk, tautological mock, or already covered by a stronger owner | Confirm zero unique contract, delete the legacy test, and remove unlocked test-only exports or dead code. |
| `Promote -> Contract Integration` | White-box mock hiding real business rules | Write a black-box contract integration test at a clear I/O boundary, run Ability-to-Fail mutation proof, then delete the legacy test and test seams. |
| `Promote -> Hermetic E2E` | Fragmented unit tests stitching a user, CLI, or API flow | Add a local isolated `verify-<app>` journey, pass and run Ability-to-Fail proof, then delete the legacy test cluster. |
| `Consolidate -> Invariant Unit` | Pure core, security, parser, or state machine | Strip mocks and consolidate into zero-mock table-driven or property-based invariant unit tests. |
| `Promote -> Static Check` | Micro-architecture, naming, or export discipline | Move the rule to the type system or a static lint, verify it rejects violations, then delete the legacy unit test. |

## Five hard guardrails

1. **Home-First + Ability-to-Fail Gate.** Every `Promote` builds its new keeper home first, deliberately introduces a broken production variant that turns the keeper red, restores the production code cleanly so the keeper passes, and only then deletes the legacy test or its seams.
2. **Chesterton's Fence red-baseline freeze.** Pre-existing failing legacy tests are treated as suspected product bugs; freeze and report them for owner repair rather than silently deleting or rewriting them to green.
3. **Closed Batch.** Finish one coherent batch completely or abort without half-migrating. If a batch hits a missing global E2E harness, a cross-subsystem destructive refactor, or a product/architecture decision, stop immediately and escalate to the `pm` skill or `pm-iteration` skill.
4. **Targeted verification boundary.** Run only the affected path, old and new keeper tests, affected package typecheck, and changed-line lint ratchet; never run a full-repo test suite inside a direct rebalance round.
5. **Auditable exit bill.** Close every writable round with the `AC | Evidence | Result` table, a Contract Keeper mapping table (`Legacy test | Disposition | New keeper / static check | Ability-to-Fail proof`), and `git diff --numstat` splitting Test LOC net delta from Production LOC net delta.

## Dry-run and stop conditions

In `dry-run`, complete recon and output the candidate table with one of the five dispositions per cluster, zero file edits, and no LOC claim. Stop a writable round when recon is incomplete, no surviving candidate passes the guardrails, the `rounds` budget is spent, or an escalation trigger fires. No plan row, workflow row, merge, or issue store write occurs inside this pack; capture needs return to the caller.

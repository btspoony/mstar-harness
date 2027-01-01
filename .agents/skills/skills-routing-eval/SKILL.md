---
name: skills-routing-eval
description: "Maintainer regression card for entry routing and gates. Use when changing routing, gates, roles, skills or eval corpus; not a runtime pack."
sync_commit: "383d0e0de034aba1dd61affa5290587af78dd70b"
covered_paths:
  - ".agents/skills/skills-routing-eval/assets/**"
  - "skills/mstar-harness-core/references/entry-inventory.md"
  - "docs/specs/architecture/task-pack-loading.md"
---

# skills-routing-eval

## Entry families

| Family | Entries | Route |
| --- | --- | --- |
| lead | `pm`, `pm-iteration` | View `none` for the `pm` Layer 0 identity; `pm` owns one plan or hotfix; iteration scope stops, naming `pm-iteration` |
| middle-lead | `mgr` | persistent multi-`drt` non-delivery orchestration (async shadow verification, multi-seat audits, multi-scenario E2E, cross-repo research); no product branch edits, run-ledger rows, Done or merge |
| direct | `drt` with request-selected View; standalone packs `/amazing-*` (read-only/verification), `/codebase-*` (writable) | one bounded unit, then report or `AC \| Evidence \| Result` |
| orchestration | `orche` Layer 0 thin entry — cold-start closure | launches/patrols/steers/relays over the channel; no planning, implementation, store rows, Done or merge execution; Owner approval/acceptance/goal judgment is not refused; PR Merge Sign-Off is denied by default and allowed only under recorded opt-in Owner delegation for exact PR + head SHA with deterministic gates passing |

`pm-iteration` routes by state: active locked iteration resumes; explicit autonomous opt-in or declared scale `S`/`M`/`L`/`XL` (default `M`) selects autonomous Phase 1; otherwise interactive Phase 1. After lock user chooses continue/stop; stop resumes via this entry. No pause/scale CLI flags.

Handoffs: `drt` stops at plan/hotfix (`pm`), iteration (`pm-iteration`), Done or merge; `orche` refuses implementation and planning, naming the owning route; Owner approval/acceptance/goal judgment is not refused, while `orche` approves no implementation or Done and issues PR Merge Sign-Off only under recorded opt-in Owner delegation (all deterministic merge gates mandatory); merge execution belongs to `pm`/`pm-iteration` or Owner. Packs hand capture needs to the lead.

## Corpus and scoring

`assets/routing-evals.json` is the maintainer seed. Cases have `id`, `prompt`, `expected_route`, `must_have_artifacts`, `hard_fail_if`; `expected_route` names entry tokens or roles. Select by prefix: `entry-*` entry/pack routing, `pm-iteration` mode cases, `strict-review-once-*` review policy, `direct-contract-*` and `coordination-ledger-*` delivery contracts; whole corpus for cross-cutting changes. File-native Stage 2 handoffs carry `run_id`, `plan_id`, `plan_path`, `base_sha`, and `branch`; the retired workflow id is not an expected artifact.

Score `Pass` (route/artifacts match, no hard failure) / `Borderline` (minor drift, gates preserved) / `Fail` (hard failure or skipped gate). Direct Contract is the single-PR/single-write-track default with zero mandatory store/plan/SDD-workspace/acceptance-file ceremony. Coordination Ledger activates only for `N >= 2` writers, stacked iterations, or cross-session recovery.

Strict Review-Once gives PR-bot repositories zero local static seats after writing and prohibits local static re-review of bot-fix deltas after PR open; without a PR bot/offline, one unified `code-reviewer` round is optional.

## Split with scripts/skill-eval

Maintainer seed; `scripts/skill-eval` is the frozen 30-case prepare/run/report/compare pipeline and never reads it. Leave its `cases.json` provenance untouched.

## Validation and exit

- `jq` corpus: ≤50 cases; `drt`, `orche`, `/amazing-*`, `/codebase-*` coverage; no retired terms; Direct Contract / Coordination Ledger / Strict Review-Once cases present.
- `rg -n "mstar-routing-eval" -g '!.agents/skills/skills-routing-eval/**' -g '!CHANGELOG*.md' -g '!packages/*/CHANGELOG.md' -g '!.changes/archive/**' -g '!.mstar/**'` → no hit.
- `bun test scripts/drift-lint.test.ts`, `bun run validation:drift`, `bun run lint:ascii-literals`, `lint:hash-gates`, `lint:refusal-quality`, `lint:help-reachability` pass.
- `bun test .agents/skills/skills-routing-eval/assets/routing-evals.test.ts` checks the three core semantics; CLI markdown lint over changed Markdown; changed-file comment ratchet for touched `scripts/` files.
- Exit on any `Fail` or failed gate: record case id, `hard_fail_if` item, evidence; static checks do not prove it.

## On-demand references

- Entry registry/closures: `mstar-harness-core/references/entry-inventory.md`
- Pack loading: `docs/specs/architecture/task-pack-loading.md`
- Direct Contract / Coordination Ledger: `mstar-harness-core` § Delivery contracts; Strict Review-Once: `mstar-audit/references/pr-review-operations.md`

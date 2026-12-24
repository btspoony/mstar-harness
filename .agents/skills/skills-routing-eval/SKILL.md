---
name: skills-routing-eval
description: "Maintainer regression card for entry routing and gates. Use when changing routing, gates, roles, skills or eval corpus; not a runtime pack."
---

# skills-routing-eval

## Entry families

| Family | Entries | Route |
| --- | --- | --- |
| lead | `pm`, `pm-iteration` | View `none` for the `pm` Layer 0 identity; `pm` owns one plan or hotfix; iteration scope stops, naming `pm-iteration` |
| middle-lead | `mgr` | persistent multi-`drt` non-delivery orchestration (async shadow verification, multi-seat audits, multi-scenario E2E, cross-repo research); no product branch edits, `store.db` rows, Done or merge |
| direct | `drt` with request-selected View; standalone packs `/amazing-*` (read-only/verification), `/codebase-*` (writable) | one bounded unit, then report or `AC \| Evidence \| Result` |
| orchestration | `orche` Layer 0 thin entry — cold-start closure | launches/patrols/steers/relays over the channel; no planning, implementation, store rows, Done or merge execution; Owner approval/acceptance/goal judgment is not refused; PR Merge Sign-Off is denied by default and allowed only under recorded opt-in Owner delegation for exact PR + head SHA with deterministic gates passing |

`pm-iteration` routes by state: active locked iteration resumes; explicit autonomous opt-in or declared scale `S`/`M`/`L`/`XL` (default `M`) selects autonomous Phase 1; otherwise interactive Phase 1. After lock user chooses continue/stop; stop resumes via this entry. No pause/scale CLI flags.

Handoffs: `drt` stops at plan/hotfix (`pm`), iteration (`pm-iteration`), Done or merge; `orche` refuses implementation and planning, naming the owning route; Owner approval/acceptance/goal judgment is not refused, while `orche` approves no implementation or Done and issues PR Merge Sign-Off only under recorded opt-in Owner delegation (all deterministic merge gates mandatory); merge execution belongs to `pm`/`pm-iteration` or Owner. Packs hand capture needs to the lead.

## Corpus and scoring

`assets/routing-evals.json` is the maintainer seed. Cases have `id`, `prompt`, `expected_route`, `must_have_artifacts`, `hard_fail_if`; `expected_route` names entry tokens or roles. Select by prefix: `entry-*` entry/pack routing, `pm-iteration` mode cases, `qc-*` QC seats, rest lead/PM gates; whole corpus for cross-cutting changes.

Score `Pass` (route/artifacts match, no hard failure) / `Borderline` (minor drift, gates preserved) / `Fail` (hard failure or skipped gate). QC is PR-bot-aware (`--pr-bot` + `risks: []` → 0 local seats); without a PR bot, default is single `qc-specialist`, Seat-2 risks add `qc-specialist-2`, and dual-review runs only under explicit `--dual "<owner>: <reason>"` naming `qc-specialist`, `qc-specialist-2`.

## Split with scripts/skill-eval

Maintainer seed; `scripts/skill-eval` is the frozen 30-case prepare/run/report/compare pipeline and never reads it. Leave its `cases.json` provenance untouched.

## Validation and exit

- `jq` corpus: ≤45 cases; `drt`, `orche`, `/amazing-*`, `/codebase-*` coverage; no retired terms; single-seat default QC.
- `rg -n "mstar-routing-eval" -g '!.agents/skills/skills-routing-eval/**' -g '!CHANGELOG*.md' -g '!packages/*/CHANGELOG.md' -g '!.changes/archive/**' -g '!.mstar/**'` → no hit.
- `bun test scripts/drift-lint.test.ts`, `bun run validation:drift`, `bun run lint:ascii-literals`, `lint:hash-gates`, `lint:refusal-quality`, `lint:help-reachability` pass.
- CLI markdown lint over changed Markdown; changed-file comment ratchet for touched `scripts/` files.
- Exit on any `Fail` or failed gate: record case id, `hard_fail_if` item, evidence; static checks do not prove it.

## On-demand references

- Entry registry/closures: `mstar-harness-core/references/entry-inventory.md`
- Pack loading: `docs/specs/architecture/task-pack-loading.md`
- QC seats, `--pr-bot`, and `--dual`: `mstar-review-qc`

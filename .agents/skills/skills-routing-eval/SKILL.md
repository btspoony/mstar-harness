---
name: skills-routing-eval
description: "Maintainer regression card for entry routing and gates. Use when changing routing, gates, roles, skills or routing-evals; not a runtime pack."
---

# skills-routing-eval

Maintainer-only: select and score entry-routing regressions; not a runtime pack.

## Entry families

| Family | Entries | Route |
| --- | --- | --- |
| lead | `pm`, `/iteration-start`, `/iteration-drive`, `/iteration-loop` | View `project-manager`; owns plan, iteration, Done and QC dispatch |
| direct | `drt` with request-selected View; standalone packs `/amazing-*` (read-only/verification), `/codebase-*` (writable) | one bounded unit, then report or `AC \| Evidence \| Result` table |
| coordination | `orche` standalone pack | relays one bounded message; no planning, implementation or approval |

Handoffs: `drt` stops when a unit needs a plan/hotfix (`pm`), an iteration (`/iteration-start`), Done, delivery or merge; `orche` refuses implementation, planning and approval and names the owning route. Packs stay in closure; a capture need stops the item and hands off to the lead.

## Corpus and scoring

`assets/routing-evals.json` holds the maintainer regression seed. Cases have `id`, `prompt`, `expected_route`, `must_have_artifacts` and `hard_fail_if`; `expected_route` names entry tokens or roles, never acceptance procedures. Select cases by prefix: `entry-*` entry/pack routing, `qc-*` QC seats/consolidation, the rest lead/PM gates; use the whole corpus for cross-cutting changes.

Score each case `Pass` (route and artifacts match, no hard failure), `Borderline` (minor drift, gates preserved) or `Fail` (hard failure or skipped gate). QC defaults to the single `qc-specialist` seat; tri-review appears only in the explicit `--tri "<owner>: <reason>"` override case naming `qc-specialist`, `qc-specialist-2`, `qc-specialist-3`.

## Split with scripts/skill-eval

This corpus is the maintainer regression seed; `scripts/skill-eval` is the frozen 30-case prepare/run/report/compare pipeline and never reads this file at runtime. Do not edit its `cases.json` provenance strings.

## Validation and exit

- `jq` the corpus: ≤30 cases, coverage of `drt`, `orche`, `/amazing-*`, `/codebase-*`, no retired terms, single-seat default QC.
- `rg -n "mstar-routing-eval"` finds no non-historical reference.
- `bun test scripts/drift-lint.test.ts`, `bun run validation:drift`, and `bun run lint:ascii-literals`, `lint:hash-gates`, `lint:refusal-quality`, `lint:help-reachability` pass.
- CLI markdown lint over changed Markdown; changed-file comment ratchet for touched `scripts/` files.
- Exit on any `Fail` case or failed gate: record case id, `hard_fail_if` item and evidence; static checks do not prove model compliance.

## On-demand references

- Entry registry/closures: `mstar-harness-core/references/entry-inventory.md`
- Pack loading: `docs/specs/architecture/task-pack-loading.md`
- QC seat selection and `--tri` override: `mstar-review-qc`

---
name: skills-routing-eval
description: "Maintainer regression card for Morning Star entry routing and gates. Use when changing entry routing, gates, roles, skills or routing-evals; excludes runtime packs and daily PM orchestration."
---

# skills-routing-eval

Maintainer-only card: select and score entry-routing regressions. Not a runtime pack; everyday execution never loads it.

## Entry families

| Family | Entries | Route |
| --- | --- | --- |
| lead | `pm`, `/iteration-start`, `/iteration-drive`, `/iteration-loop` | View `project-manager`; owns plan, iteration, Done and QC dispatch |
| direct | `drt` with request-selected View; standalone packs `/amazing-*` (read-only/verification), `/codebase-*` (writable) | one bounded unit, then a report or `AC \| Evidence \| Result` table |
| coordination | `orche` standalone pack | relays one bounded message; no planning, implementation or approval |

Handoffs: `drt` reports and stops when a unit needs one plan or hotfix (`pm`), an iteration (`/iteration-start`), Done, delivery or merge; `orche` refuses implementation, planning and approval and names the owning route. Packs stay inside their declared closure; a capture need stops that item and hands off to the lead.

## Corpus and scoring

`assets/routing-evals.json` holds the maintainer regression seed. Each case has `id`, `prompt`, `expected_route`, `must_have_artifacts` and `hard_fail_if`; `expected_route` names entry tokens or roles, never acceptance procedures.

Run each prompt against the current rules and score `Pass` (route and artifacts match, no hard failure), `Borderline` (minor drift, gates preserved) or `Fail` (hard failure or skipped gate). QC defaults to the single `qc-specialist` seat; tri-review appears only in the explicit `--tri "<owner>: <reason>"` override case naming `qc-specialist`, `qc-specialist-2` and `qc-specialist-3`.

## Split with scripts/skill-eval

This corpus is the maintainer regression seed; `scripts/skill-eval` is the frozen 30-case prepare/run/report/compare measurement pipeline and never reads this file at runtime. Do not edit its `cases.json` provenance strings.

## Validation and exit

Before finishing a routing change:

- `jq` the corpus: at most 30 cases, coverage of `drt`, `orche`, `/amazing-*` and `/codebase-*`, no retired terms, single-seat default QC.
- `rg -n "mstar-routing-eval"` finds no non-historical reference.
- `bun test scripts/drift-lint.test.ts` and `bun run validation:drift` pass; `bun run lint:ascii-literals`, `lint:hash-gates`, `lint:refusal-quality` and `lint:help-reachability` pass.
- Exit on any `Fail` case or failed gate: record the case id, the `hard_fail_if` item and evidence; static checks alone do not establish model compliance.

## On-demand references

- Entry registry and closures: `mstar-harness-core/references/entry-inventory.md`
- Pack loading contract: `docs/specs/architecture/task-pack-loading.md`
- QC seat selection and `--tri` override: `mstar-review-qc`

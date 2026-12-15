---
name: skills-routing-eval
description: "Maintainer regression card for entry routing and gates. Use when changing routing, gates, roles, skills or routing-evals; not a runtime pack."
---

# skills-routing-eval

Maintainer-only: select and score entry-routing regressions; not a runtime pack.

## Entry families

| Family | Entries | Route |
| --- | --- | --- |
| lead | `pm`, `/iteration-*` | View `project-manager`; owns plan, iteration, Done, QC dispatch |
| direct | `drt` with request-selected View; standalone packs `/amazing-*` (read-only/verification), `/codebase-*` (writable) | one bounded unit, then report or `AC \| Evidence \| Result` table |
| coordination | `orche` standalone pack | one bounded message; no planning, implementation or approval |

Handoffs: `drt` stops at plan/hotfix (`pm`), iteration (`/iteration-start`), Done, delivery or merge; `orche` refuses implementation, planning and approval and names the owning route. Packs stop a capture need and hand off to the lead.

## Corpus and scoring

`assets/routing-evals.json` holds the maintainer regression seed. Cases have `id`, `prompt`, `expected_route`, `must_have_artifacts`, `hard_fail_if`; `expected_route` names entry tokens or roles. Select by prefix: `entry-*` entry/pack routing, `qc-*` QC seats/consolidation, rest lead/PM gates; whole corpus for cross-cutting changes.

Score `Pass` (route and artifacts match, no hard failure) / `Borderline` (minor drift, gates preserved) / `Fail` (hard failure or skipped gate). QC defaults to single `qc-specialist`; tri-review only in the explicit `--tri "<owner>: <reason>"` override case naming `qc-specialist`, `qc-specialist-2`, `qc-specialist-3`.

## Split with scripts/skill-eval

This corpus is the maintainer seed; `scripts/skill-eval` is the frozen 30-case prepare/run/report/compare pipeline and never reads this file. Do not edit its `cases.json` provenance strings.

## Validation and exit

- `jq` corpus: ≤30 cases; coverage of `drt`, `orche`, `/amazing-*`, `/codebase-*`; no retired terms; single-seat default QC.
- `rg -n "mstar-routing-eval" -g '!.agents/skills/skills-routing-eval/**' -g '!CHANGELOG*.md' -g '!packages/*/CHANGELOG.md' -g '!.changes/archive/**' -g '!.mstar/**'` → no hit.
- `bun test scripts/drift-lint.test.ts`, `bun run validation:drift`, `bun run lint:ascii-literals`, `lint:hash-gates`, `lint:refusal-quality`, `lint:help-reachability` pass.
- CLI markdown lint over changed Markdown; changed-file comment ratchet for touched `scripts/` files.
- Exit on any `Fail` case or failed gate: record case id, `hard_fail_if` item and evidence; static checks do not prove model compliance.

## On-demand references

- Entry registry/closures: `mstar-harness-core/references/entry-inventory.md`
- Pack loading: `docs/specs/architecture/task-pack-loading.md`
- QC seats and `--tri`: `mstar-review-qc`

# Plan harness file templates

Templates in this directory are authored plan shapes, not execution-authority seeds. Path symbols (`{HARNESS_DIR}`, `{RUNS_DIR}`, `{PLAN_DIR}`, …) → **`mstar-conventions`**. Severity and findings cleanup → **`mstar-artifacts/references/severity-and-findings.md`**. Read-only open-issue rollup: `mstar issue tech-debt`.

Bootstrap is `mstar harness init` (plus `mstar store upgrade` only when a collaboration database schema needs upgrading). Plan state lives in front matter `status`; optional file-native run state lives in `{RUNS_DIR}/<run-id>/ledger.{json,md}` written by `mstar run` verbs. There is no empty status template.

| File | Use | Notes |
|------|-----|-------|
| `plan.main.md` | main plan shape under `{PLAN_DIR}` | Goal Contract, Global Constraints, AC table and task Steps skeleton. Authored document, not a run ledger. |

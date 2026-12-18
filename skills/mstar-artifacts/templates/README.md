# Plan harness file templates

Templates in this directory are authored plan shapes, not execution-authority seeds. Path symbols (`{HARNESS_DIR}`, `{PLAN_DIR}`, …) → **`mstar-conventions`**. Field semantics and residual lifecycle → **`mstar-artifacts/references/status-and-residuals.md`**. Optional rollup: `mstar issue tech-debt` (read-only open-issue rollup over the issue store; see that reference).

Bootstrap is `mstar harness init` then `mstar store init`. Scaffold does not write a root `status.json`. Historical v1/v2 execution files are never imported: active-only execution; a workspace holding them uses the prior release line bridge in `docs/migration-6.0.md` or moves them aside — this build never reads or retires them. There is no empty status template.

| File | Use | Notes |
|------|-----|--------|
| `plan.main.md` | main plan shape under `{PLAN_DIR}` | Global Constraints and Interfaces skeleton. Not an execution-state file. |

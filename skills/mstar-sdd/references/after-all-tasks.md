# After all SDD tasks

## After all tasks

1. `mstar sdd review-package MERGE_BASE HEAD` → branch diff in `{SDD_DIR}/review/`
2. Package-code: run affected packages' `typecheck`/`typecheck:src` on the integrated branch before plan QC; else generated prereqs + `bunx tsc --noEmit` in each package; build only if it runs tsc afterward; record exact command/result.
3. PM dispatches **plan QC (L3)** over the integrated deliverable — seats from `mstar review seats` (`--risks`; `--handoffs` selects a task review; `--tri "<owner>: <reason>"` is the only tri override) — with review-package and report paths under `{SDD_DIR}/review/`; PM writes `qc-consolidated.md` there (every selection) and the durable main-plan gate summary. Layer SSOT → **`mstar-review-qc/references/review-responsibility-boundaries.md`**.
4. Critical/Important QC findings → ownership/dependency-partitioned fix assignments, then targeted re-review; independent fixes run concurrently while PM retains the full findings ledger. Fix rounds use four mechanics (`references/file-handoffs.md`), shared with the per-task loop:
    - **Unverified rounds count**: a fix round without verification evidence (unconfirmed reviewer or missing report) is **not clean** — recount, never enter convergence.
    - **Complete ledger, scoped dispatch**: PM retains every open finding, including unverified ones; each fix assignment carries only its owned findings and delta. Unrelated findings do not expand a leaf task.
    - **Capped cross-round excerpt**: from round ≥2, the fix dispatch attaches only relevant prior findings and dispositions (advisory: ~500 words/round, ~1500 total, not hard limits).
    - **Honest non-convergence**: open findings at wave close → list them in detail and state the disposition — re-feed to the next round **or** transfer to residual tracking — never silently close.
5. PM Acceptance → `mstar-harness-core` Done rules + `mstar-roles/references/project-manager/acceptance.md`. The primary coordinator completes with independent QC, acceptance and declared-route proof: iteration verifies the serial merge; standalone development its source; report-only only registered-policy QC/PM Acceptance without invented Git. Task ledger completion is not row Done; row Done does not discharge delivery → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`.

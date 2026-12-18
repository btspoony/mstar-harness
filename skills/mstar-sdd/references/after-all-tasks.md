# After all SDD tasks

## After all tasks

1. `mstar sdd review-package MERGE_BASE HEAD` → branch diff in `{SDD_DIR}/review/`
2. PM dispatches **plan QC (L3)** over the integrated deliverable — seats from `mstar review seats` (`--risks`; `--handoffs` selects a task review; `--tri "<owner>: <reason>"` is the only tri override) — with branch review-package path and report paths under `{SDD_DIR}/review/`; every selection writes `qc-consolidated.md`. Layer SSOT → **`mstar-review-qc/references/review-responsibility-boundaries.md`**. PM writes `{SDD_DIR}/review/qc-consolidated.md` and durable main-plan gate summary.
3. Critical/Important QC findings → fix assignments partitioned by ownership/dependency, then targeted re-review. Independent fixes run concurrently; PM retains the complete findings ledger. Fix rounds run on four mechanics — the per-task fix loop applies the same (`references/file-handoffs.md`):
    - **Unverified rounds count**: a fix round without verification evidence (reviewer not confirmed / report not on disk) is **not clean** — re-check and count the round; never enter the convergence branch.
    - **Complete ledger, scoped dispatch**: PM retains every open finding, including unverified items; each fix assignment carries only its owned findings and relevant fix delta. Unrelated findings do not expand a leaf task.
    - **Capped cross-round excerpt**: from round ≥2, the fix dispatch attaches only relevant prior findings and dispositions (advisory caps: ~500 words per round, ~1500 total — suggested values, not hard limits).
    - **Honest non-convergence**: open findings at wave close → list them in detail and state the disposition — re-feed to the next fix round **or** transfer to residual tracking — never silently close.
4. PM Acceptance → `mstar-harness-core` Done rules and `mstar-roles/references/project-manager/acceptance.md`. The primary coordinator then uses direct complete with independent QC, acceptance and declared-route proof: iteration verifies the real serial merge; standalone development verifies registered source; report-only needs QC/PM Acceptance under the policy declared at registration without invented Git. Task ledger completion is not row Done, and row Done does not discharge workflow delivery → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`.

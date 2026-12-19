# After all SDD tasks

## After all tasks

1. `mstar sdd review-package MERGE_BASE HEAD` -> diff in `{SDD_DIR}/review/`.
2. Package-code: run affected `typecheck`/`typecheck:src` on the integrated branch before QC (else `bunx tsc --noEmit`); build only if it runs tsc afterward; record command/result.
3. Dispatch **plan QC (L3)** -- seats from `mstar review seats` (`--risks`; `--handoffs`; `--tri "<owner>: <reason>"` only) -- paths under `{SDD_DIR}/review/`; write `qc-consolidated.md` and main-plan gate summary (`mstar-review-qc/references/review-responsibility-boundaries.md`).
4. Critical/Important QC findings -> partitioned fixes + targeted re-review (PM keeps full ledger). Mechanics (`references/file-handoffs.md`):
    - **Unverified rounds count**: missing reviewer/report is **not clean**; recount.
    - **Complete ledger, scoped dispatch**: each fix carries only its owned findings and delta.
    - **Capped cross-round excerpt**: round >=2 attaches only relevant prior findings/dispositions (advisory: ~500 words/round, ~1500 total, not hard limits).
    - **Honest non-convergence**: disclose open findings and disposition (next round or residual), never silently close.
5. Before PM Acceptance / `mstar plan done`, run `mstar verify status --workflow <id>` (soft lint with `warnings[]` and `next` hints) and close open memos via `mstar verify resolve-memo` (`plan done` soft-lands incomplete verification via `recovery.warnings` `code: "verification.incomplete"`, and hard-refuses only `coordination.steering-unresolved`). Acceptance -> `mstar-harness-core` + `mstar-roles/references/project-manager/acceptance.md`. Row Done does not discharge delivery -> `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`.

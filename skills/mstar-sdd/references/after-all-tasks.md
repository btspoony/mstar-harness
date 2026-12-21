# After all SDD tasks

## After all tasks

1. Build the branch diff package: `mstar sdd review-package MERGE_BASE HEAD` → `{SDD_DIR}/review/` (optional helper when a packaged diff is useful).
2. Package-code: run affected `typecheck`/`typecheck:src` on the integrated branch (else `bunx tsc --noEmit`); build only if it runs tsc; record command/result.
3. Dispatch **plan QC (L3)** — seats from `mstar review seats` (`--risks`; `--handoffs`; `--pr-bot`; `--dual "<owner>: <reason>"` only) — write `qc-consolidated.md` and main-plan gate summary (`mstar-review-qc/references/review-responsibility-boundaries.md`).
4. Critical/Important QC findings → partitioned fixes + targeted re-review: unverified rounds count; each fix carries only its owned findings/delta; round ≥2 attaches a capped excerpt of relevant prior findings; honest non-convergence discloses open findings and disposition, never silently closes.
5. Before PM Acceptance / `mstar plan done`, check `mstar verify status --workflow <id>` and resolve open memos via `mstar verify resolve-memo`.
   - **Yellow soft-landing:** local QC / PM Acceptance reports are advisory at `plan done` — supplied reports record truthful metadata; absent or lint-imperfect reports and incomplete verification (`verification.incomplete`) emit `recovery.warnings[]` instead of blocking; PR CI + `mstar-inspector` + Steering Memo backstop quality.
   - **Red hard stop:** an explicitly opened, undisposed Steering Memo (`coordination.steering-unresolved`) refuses `plan done`. Acceptance → `mstar-harness-core` + `mstar-roles/references/project-manager/acceptance.md`. Row Done does not discharge delivery → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`.

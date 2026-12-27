# After all SDD tasks

## After all tasks

1. Choose tier → `skills/pm/references/routing-and-dev-allocation.md` § Verification Tier. Bounded single-issue/single-module low-risk fix: `mstar-core` (Goal Contract + locked failing contract test + fast read-only independent `verifier`) → PM Acceptance, no mandatory blocking dual-seat QC. Multi-task/cross-domain/high-risk/security-sensitive plan: full dual-seat QC by default via `mstar review seats --dual "<owner>: <reason>"` (`qc-specialist` + `qc-specialist-2`); other/PR-bot-aware flows follow seat rules.
2. Package code: run affected `typecheck`/`typecheck:src` (else `bunx tsc --noEmit`); build only if it runs tsc; record command/result.
3. Expanded QC: dispatch **plan QC (L3)** with both seats; write `qc-consolidated.md` + main-plan summary (`mstar-review-qc/references/review-responsibility-boundaries.md`).
4. QC findings → owned fixes + targeted re-review; unverified rounds count; round ≥2 attaches capped prior findings; non-convergence discloses open findings/disposition.
5. Before acceptance/Done: `mstar verify status --workflow <id>`; resolve memos via `mstar verify resolve-memo`. Acceptance → `skills/pm/references/acceptance.md`; Done does not discharge delivery → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`.
   - **Yellow:** absent/imperfect QC or acceptance reports and incomplete verification (`verification.incomplete`) → `recovery.warnings[]`.
   - **Red:** an open, undisposed Steering Memo (`coordination.steering-unresolved`) refuses `plan done`.

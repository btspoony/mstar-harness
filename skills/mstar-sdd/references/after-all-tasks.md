# After all SDD tasks

## After all tasks

1. Apply the Direct Contract: one bounded read-only `verifier` (default model) after implementation. Strict Review-Once gives PR-bot repositories zero local static seats after writing and prohibits local static re-review of bot-fix deltas after PR open; no-PR-bot/offline repositories may optionally run one unified `code-reviewer` (`mstar-audit/references/pr-review-operations.md`).
2. Package code: run affected `typecheck`/`typecheck:src` (else `bunx tsc --noEmit`); build only if it runs tsc; record command/result.
3. Do not dispatch formal plan QC or dual seats. Record the verifier evidence and any optional unified review in the activated lifecycle bundle (`mstar-artifacts/references/plan-files-and-reports.md`).
4. Author-owned fixes address findings. PR-bot fix deltas go back to the bot/CI; never start a local static re-review after PR open.
5. Before acceptance/Done: `mstar verify status --workflow <id>`; resolve memos via `mstar verify resolve-memo`. Acceptance → `skills/pm/references/acceptance.md`; Done does not discharge delivery → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`.
   - **Yellow:** absent/imperfect optional review or acceptance reports and incomplete verification (`verification.incomplete`) → `recovery.warnings[]`.
   - **Red:** an open, undisposed Steering Memo (`coordination.steering-unresolved`) refuses `plan done`.

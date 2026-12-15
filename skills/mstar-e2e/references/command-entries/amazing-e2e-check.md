# `amazing-e2e-check` direct card

## Entry

- Mode: `direct · verification`; View: `ops-engineer`; one seat, no second seat.
- Authorization: explicit-scenario authorization before any run is mandatory — only the user's explicitly authorized scenarios and environment may be run. A development AC, UI diff, missing screenshot, failed unit test or reviewer suggestion never authorizes E2E; full-suite permission does not imply E2E. Production changes, installs, restarts, destructive steps or deployment/rollback need scope-specific authorization.
- Authority: execute only the named scenarios and write one evidence report to the caller's named path (else an existing workflow's report path, else the path stated before the first check); no workflow/plan/scenario row registration, source edits, commits or repair plans.
- Escalation: repair plans, multi-plan work or delivery stops and names the `pm` skill or the `pm-iteration` skill.
- Exit: evidence report with per-scenario `passed | failed | not-run | blocked` outcomes, actual build/environment identity, actions and observed output, excluded capabilities and a completion recommendation separate from product pass/fail.
- Constraints: missing capability or input is `blocked` or `not-run`, never a simulated pass; never substitute mocks, static checks, old screenshots or workflow status for real evidence; keep secrets out; defects go to bounded repair handoffs and never automatically reopen another workflow.

## Inputs and triggers

- Input `[environment/device] [scenarios]`: the request itself supplies the authorized scenario scope and permitted side effects.
- Open `method` (`references/direct/verification.md`) for scope selection, reusable drivers, execution/concurrency boundaries, outcome handling and failure handoff.
- Open `report` (`references/report-template.md`) before writing the report for the required fields and outcome semantics.

## Workflow

1. Confirm the explicit authorization, named scenarios, build/ref, environment/device, expected results and permitted side effects; stop when authorization or scope is missing.
2. Select the scenarios from the project's feature map (or state that no map exists); drive with the project's reusable driver when one exists.
3. Run only the authorized scenarios; record actual commands/actions and observed evidence; mark missing prerequisites `blocked`/`not-run`.
4. Write the report with the opened `report` reference, hand off defects to bounded repair, and stop when the assigned scenarios finish.

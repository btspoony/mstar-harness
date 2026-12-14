# Direct E2E verification method

Routed by the `/amazing-e2e-check` direct card at `references/command-entries/amazing-e2e-check.md`.

Method for `/amazing-e2e-check`. The session is one `ops-engineer` view executing only explicitly authorized scenarios; it registers no workflow, plan row or scenario row and writes the evidence report to the caller's named path.

## Scope and authorization

Record the existing user authorization, build/ref, environment/device, named scenarios and expected results, permitted side effects, capability and report path. Explicit E2E permission authorizes only those named scenarios; it never authorizes a full unit suite. Routine development acceptance, a UI diff, a missing screenshot, a failed unit test or a reviewer suggestion is not this workflow. Production changes, installs, restarts, destructive steps, deployment and rollback each need scope-specific authorization.

Select scenarios from the target project's feature map: the user-visible feature, the path that reaches it, and the evidence that proves it. When the project keeps no map, scope each scenario from what the user named and record in the report that no map exists, so this run is the only record of the path. Drive with the project's reusable driver when one exists; ad hoc driving costs tokens and leaves unrepeatable steps. This selection governs this workflow only and never becomes a development acceptance gate.

A request needing repair plans, multi-plan work or delivery stops and names `pm`; the direct entry never creates that work. A request that names an existing workflow's report path may use it; otherwise state the report path before the first check and use the caller's path when given.

## Execution

Run independent scenarios concurrently only when sessions, devices, data and writable state are isolated; serialize shared state. Stop when the assigned scenarios finish; new environments or a broader suite need matching user authorization. Record actual build/environment identity, each action or command, and observed output or artifact links. Distinguish new evidence from reused evidence and explain its applicability. Never substitute mocks, static checks, old-build screenshots or workflow status for real scenario results. Keep secrets out.

A missing capability or input is `blocked` or `not-run`, never a simulated pass: report the exact missing prerequisite without improvising another environment. A failed product scenario can still be a completed verification run when all assigned scenarios have determinate results and findings are handed off; workflow completion never means product pass. Defects go to bounded repair assignments or plans; retest only authorized scenarios after a fix, and never automatically reopen or block the originating work.

## Report

Use the direct card's `report` reference for the template. Fill Scope (authorization and permitted side effects, build/ref, actual environment/device/session, assigned scenario IDs), Results (one row per scenario with expected, actual, outcome and evidence), Evidence, Findings and handoff, Not verified, and Completion recommendation. Outcome is exactly `passed`, `failed`, `not-run` or `blocked`; for blocked/not-run state the missing prerequisite instead of a pass claim. Record assigned/completed/blocked counts and pending actions, and keep the completion recommendation separate from the product pass/fail result. Do not claim plan or workflow state; the caller owns any lifecycle outcome.
